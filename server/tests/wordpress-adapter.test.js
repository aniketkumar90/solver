import test from 'node:test';
import assert from 'node:assert/strict';
import { WordPressAdapter } from '../integrations/website-connectors/adapters/wordpress-adapter.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';

test('WordPressAdapter verifies self-hosted Application Password read capabilities and detects Yoast SEO metadata', async () => {
  const adapter = new WordPressAdapter();
  const seen = [];
  const httpClient = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async (url, _addr, opts) => {
      seen.push({ path: url.pathname + url.search, method: opts.method, auth: opts.headers.Authorization });
      if (url.pathname === '/wp-json/wp/v2/users/me') return { status: 200, headers: {}, json: { id: 7, slug: 'solver-bot' } };
      if (url.pathname === '/wp-json/wp/v2/pages') return { status: 200, headers: {}, json: [{ id: 1, title: { rendered: 'Home' }, slug: 'home', status: 'publish', modified_gmt: '2026-12-01T00:00:00', yoast_head_json: { title: 'Home SEO', description: 'Desc' } }] };
      if (url.pathname === '/wp-json/wp/v2/posts' && url.search.includes('status=draft')) return { status: 403, headers: {}, json: { code: 'rest_forbidden' } };
      if (url.pathname === '/wp-json/wp/v2/posts') return { status: 200, headers: {}, json: [] };
      return { status: 404, headers: {}, json: {} };
    }
  });

  const integration = {
    provider: 'wordpress',
    baseUrl: 'https://blog.example.com',
    authMethod: 'basic_auth',
    config: { wordpressMode: 'wordpress_app_password' }
  };
  const result = await adapter.verifyReadCapabilities({
    integration,
    secretResolver: async () => ({ value: 'solver-bot:app-pass-1234' }),
    httpClient
  });

  assert.equal(result.authenticated, true);
  assert.equal(result.status, 'partial');
  assert.equal(result.providerIdentity.username, 'solver-bot');
  assert.ok(seen.every(s => s.method === 'GET' && s.auth.startsWith('Basic ')));

  const draftsCap = result.capabilities.find(c => c.capability === 'content.drafts.read');
  const seoCap = result.capabilities.find(c => c.capability === 'seo.metadata.read');
  assert.equal(draftsCap.status, 'missing');
  assert.equal(seoCap.status, 'granted');

  const pages = await adapter.readContentList({
    integration,
    secretResolver: async () => ({ value: 'solver-bot:app-pass-1234' }),
    httpClient,
    contentType: 'pages'
  });
  assert.equal(pages.length, 1);
  assert.equal(pages[0].seo.source, 'yoast');
});

test('WordPressAdapter handles WordPress.com OAuth mode and marks absent SEO plugin as unsupported', async () => {
  const adapter = new WordPressAdapter();
  const httpClient = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async (url, _addr, opts) => {
      assert.equal(opts.headers.Authorization, 'Bearer wpcom-oauth-token');
      if (url.pathname.endsWith('/users/me')) return { status: 200, headers: {}, json: { id: 12, slug: 'wpcom-user' } };
      if (url.pathname.endsWith('/pages')) return { status: 200, headers: {}, json: [{ id: 10, title: { rendered: 'About' }, slug: 'about', status: 'publish' }] };
      if (url.pathname.endsWith('/posts')) return { status: 200, headers: {}, json: [] };
      return { status: 404, headers: {}, json: {} };
    }
  });

  const integration = {
    provider: 'wordpress',
    baseUrl: 'https://public-api.wordpress.com',
    authMethod: 'oauth2',
    config: { wordpressMode: 'wordpress_oauth', wpcomSiteId: '123456' }
  };

  const result = await adapter.verifyReadCapabilities({
    integration,
    secretResolver: async () => ({ value: 'wpcom-oauth-token' }),
    httpClient
  });

  assert.equal(result.authenticated, true);
  assert.equal(result.status, 'connected');
  assert.equal(result.capabilities.find(c => c.capability === 'seo.metadata.read').status, 'unsupported');
});
