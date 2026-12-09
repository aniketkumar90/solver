import { BaseProviderAdapter, buildAuthHeaders, mapProbeResult } from './base-adapter.js';
import { categorizeProviderError } from '../security/safe-api-http.js';

function wpBasePrefix(integration) {
  const config = integration.config || {};
  if (config.wordpressMode === 'wordpress_oauth' && config.wpcomSiteId) {
    return `/wp/v2/sites/${encodeURIComponent(String(config.wpcomSiteId))}`;
  }
  return config.wpRestPrefix || '/wp-json/wp/v2';
}

function extractWpSeo(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.yoast_head_json) {
    return {
      source: 'yoast',
      title: item.yoast_head_json.title || null,
      description: item.yoast_head_json.description || null,
      canonical: item.yoast_head_json.canonical || null
    };
  }
  if (item.meta && (item.meta._yoast_wpseo_title || item.meta._yoast_wpseo_metadesc || item.meta.rank_math_title)) {
    return {
      source: item.meta.rank_math_title ? 'rank_math' : 'yoast_meta',
      title: item.meta.rank_math_title || item.meta._yoast_wpseo_title || null,
      description: item.meta.rank_math_description || item.meta._yoast_wpseo_metadesc || null
    };
  }
  return null;
}

export class WordPressAdapter extends BaseProviderAdapter {
  constructor() {
    super({ provider: 'wordpress', adapterVersion: '1.0' });
  }

  describeCapabilities() {
    return [
      { capability: 'website.identity.read', access: 'read', supported: true, description: 'Verify WordPress user/site identity' },
      { capability: 'content.pages.read', access: 'read', supported: true, description: 'Read published WordPress pages' },
      { capability: 'content.posts.read', access: 'read', supported: true, description: 'Read published WordPress posts' },
      { capability: 'content.drafts.read', access: 'read', supported: true, description: 'Read draft posts when permitted by user role/scope' },
      { capability: 'seo.metadata.read', access: 'read', supported: true, description: 'Read exposed SEO plugin metadata (Yoast/RankMath) if present' },
      { capability: 'content.drafts.write', access: 'write', supported: true, description: 'Create/update WordPress drafts via approved proposals' },
      { capability: 'content.publish.write', access: 'write', supported: true, description: 'Publish or unpublish WordPress content with explicit approval' },
      { capability: 'content.delete.write', access: 'write', supported: true, description: 'Move WordPress content to trash with explicit confirmation' }
    ];
  }

  async verifyReadCapabilities({ integration, secretResolver, httpClient, signal }) {
    const prefix = wpBasePrefix(integration);
    const identityPath = `${prefix}/users/me`;
    const pagesPath = `${prefix}/pages?per_page=5`;
    const postsPath = `${prefix}/posts?per_page=5`;
    const draftsPath = `${prefix}/posts?status=draft&per_page=5`;
    const allowedPaths = [prefix];

    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    if (integration.authMethod !== 'none' && !secret?.value) {
      return {
        authenticated: false,
        status: 'pending_authorization',
        errorCategory: 'AUTHENTICATION_FAILED',
        providerIdentity: {},
        capabilities: [
          { capability: 'website.identity.read', access: 'read', status: 'unverified', evidenceSummary: 'Active WordPress credential (Application Password or OAuth token) is required in Vault.' },
          { capability: 'content.pages.read', access: 'read', status: 'unverified', evidenceSummary: 'Pending authentication.' },
          { capability: 'content.posts.read', access: 'read', status: 'unverified', evidenceSummary: 'Pending authentication.' },
          { capability: 'content.drafts.read', access: 'read', status: 'unverified', evidenceSummary: 'Pending authentication.' },
          { capability: 'seo.metadata.read', access: 'read', status: 'unverified', evidenceSummary: 'Pending authentication.' }
        ]
      };
    }

    const effectiveAuthMethod = integration.config?.wordpressMode === 'wordpress_oauth' ? 'bearer_token' : integration.authMethod;
    const headers = buildAuthHeaders(effectiveAuthMethod, secret?.value, integration.config);
    const capabilities = [];
    let authenticated = false;
    let providerIdentity = {};
    let errorCategory = null;

    try {
      const idRes = await httpClient.request({ baseUrl: integration.baseUrl, path: identityPath, allowedPathPrefixes: allowedPaths, method: 'GET', headers, readOnly: true, signal });
      const mapped = mapProbeResult(idRes, { okSummary: 'WordPress user/site identity verified' });
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
      if (mapped.status === 'granted') {
        authenticated = true;
        providerIdentity = {
          userId: idRes.json?.id || null,
          username: idRes.json?.slug || idRes.json?.name || null,
          mode: integration.config?.wordpressMode || (effectiveAuthMethod === 'basic_auth' ? 'wordpress_app_password' : 'wordpress_oauth')
        };
      } else {
        errorCategory = mapped.errorCategory || 'AUTHENTICATION_FAILED';
      }
    } catch (error) {
      errorCategory = categorizeProviderError(error);
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'WordPress identity probe failed' });
    }

    if (!authenticated) {
      for (const cap of ['content.pages.read', 'content.posts.read', 'content.drafts.read', 'seo.metadata.read']) {
        capabilities.push({ capability: cap, access: 'read', status: 'unverified', evidenceSummary: 'Skipped because WordPress authentication failed.' });
      }
      capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' });
      return { authenticated: false, status: 'failed', errorCategory, providerIdentity, capabilities };
    }

    let seoExposed = false;
    for (const [capability, path, label] of [
      ['content.pages.read', pagesPath, 'WordPress pages read'],
      ['content.posts.read', postsPath, 'WordPress posts read'],
      ['content.drafts.read', draftsPath, 'WordPress drafts read']
    ]) {
      try {
        const res = await httpClient.request({ baseUrl: integration.baseUrl, path, allowedPathPrefixes: allowedPaths, method: 'GET', headers, readOnly: true, signal });
        const mapped = mapProbeResult(res, { okSummary: `${label} verified`, missingSummary: 'WordPress user role lacks permission for this endpoint' });
        capabilities.push({ capability, access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
        if (mapped.status === 'granted' && Array.isArray(res.json) && res.json.some(item => extractWpSeo(item) !== null)) {
          seoExposed = true;
        }
      } catch (error) {
        capabilities.push({ capability, access: 'read', status: 'failed', evidenceSummary: error.message || `${label} failed` });
      }
    }

    capabilities.push(
      seoExposed
        ? { capability: 'seo.metadata.read', access: 'read', status: 'granted', evidenceSummary: 'SEO plugin metadata fields detected in REST response.' }
        : { capability: 'seo.metadata.read', access: 'read', status: 'unsupported', evidenceSummary: 'No SEO plugin metadata fields (Yoast/RankMath) exposed in REST response.' }
    );
    capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' });

    const readResults = capabilities.filter(c => c.access === 'read' && c.status !== 'unsupported');
    const allGranted = readResults.length > 0 && readResults.every(c => c.status === 'granted');
    return {
      authenticated: true,
      status: allGranted ? 'connected' : 'partial',
      errorCategory: allGranted ? null : 'PARTIAL_CAPABILITIES',
      providerIdentity,
      capabilities
    };
  }

  async readContentList({ integration, secretResolver, httpClient, contentType = 'posts', status = 'any', signal }) {
    const prefix = wpBasePrefix(integration);
    const resource = contentType === 'pages' ? 'pages' : 'posts';
    const path = `${prefix}/${resource}?per_page=25${status && status !== 'any' ? `&status=${encodeURIComponent(status)}` : ''}`;
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const effectiveAuthMethod = integration.config?.wordpressMode === 'wordpress_oauth' ? 'bearer_token' : integration.authMethod;
    const headers = buildAuthHeaders(effectiveAuthMethod, secret?.value, integration.config);
    const res = await httpClient.request({ baseUrl: integration.baseUrl, path, allowedPathPrefixes: [prefix], method: 'GET', headers, readOnly: true, signal });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`WordPress returned HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const rows = Array.isArray(res.json) ? res.json : [];
    return rows.map(item => ({
      remoteId: String(item.id),
      contentType: resource,
      title: typeof item.title === 'object' ? (item.title.rendered || item.title.raw || '') : String(item.title || ''),
      slug: String(item.slug || ''),
      status: String(item.status || 'unknown'),
      revision: item.modified_gmt || item.modified || null,
      url: item.link || null,
      seo: extractWpSeo(item)
    }));
  }

  async readContentDetail({ integration, secretResolver, httpClient, contentType = 'posts', remoteId, signal }) {
    const prefix = wpBasePrefix(integration);
    const resource = contentType === 'pages' ? 'pages' : 'posts';
    const path = `${prefix}/${resource}/${encodeURIComponent(String(remoteId))}`;
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const effectiveAuthMethod = integration.config?.wordpressMode === 'wordpress_oauth' ? 'bearer_token' : integration.authMethod;
    const headers = buildAuthHeaders(effectiveAuthMethod, secret?.value, integration.config);
    const res = await httpClient.request({ baseUrl: integration.baseUrl, path, allowedPathPrefixes: [prefix], method: 'GET', headers, readOnly: true, signal });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`WordPress returned HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json || {};
    return {
      remoteId: String(item.id || remoteId),
      contentType: resource,
      title: typeof item.title === 'object' ? (item.title.rendered || item.title.raw || '') : String(item.title || ''),
      slug: String(item.slug || ''),
      status: String(item.status || 'unknown'),
      revision: item.modified_gmt || item.modified || null,
      fields: {
        title: typeof item.title === 'object' ? (item.title.raw || item.title.rendered || '') : String(item.title || ''),
        excerpt: typeof item.excerpt === 'object' ? (item.excerpt.raw || item.excerpt.rendered || '') : String(item.excerpt || ''),
        content: typeof item.content === 'object' ? (item.content.raw || item.content.rendered || '') : String(item.content || ''),
        status: String(item.status || 'draft'),
        slug: String(item.slug || ''),
        seo: extractWpSeo(item)
      }
    };
  }

  async applyApprovedChange({ integration, secretResolver, httpClient, proposal, signal }) {
    const prefix = wpBasePrefix(integration);
    const resource = proposal.remoteContentType === 'pages' ? 'pages' : 'posts';
    const isCreate = proposal.action === 'create_draft';
    const path = isCreate ? `${prefix}/${resource}` : `${prefix}/${resource}/${encodeURIComponent(String(proposal.remoteId))}`;
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const effectiveAuthMethod = integration.config?.wordpressMode === 'wordpress_oauth' ? 'bearer_token' : integration.authMethod;
    const headers = buildAuthHeaders(effectiveAuthMethod, secret?.value, integration.config);

    const payload = { ...(proposal.proposedFields || {}) };
    if (proposal.action === 'create_draft' || proposal.action === 'update_draft') payload.status = 'draft';
    else if (proposal.action === 'publish') payload.status = 'publish';
    else if (proposal.action === 'unpublish') payload.status = 'draft';
    else if (proposal.action === 'schedule') payload.status = 'future';

    const method = proposal.action === 'delete' ? 'DELETE' : 'POST';
    const res = await httpClient.request({
      baseUrl: integration.baseUrl,
      path,
      allowedPathPrefixes: [prefix],
      method,
      headers,
      body: method === 'DELETE' ? null : payload,
      readOnly: false,
      signal
    });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`WordPress write failed with HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json || {};
    return {
      remoteId: String(item.id || proposal.remoteId || ''),
      remoteRevisionAfter: item.modified_gmt || item.modified || String(Date.now()),
      status: item.status || payload.status || 'deleted'
    };
  }

  async verifyChange({ integration, secretResolver, httpClient, remoteContentType, remoteId, signal }) {
    try {
      const detail = await this.readContentDetail({ integration, secretResolver, httpClient, contentType: remoteContentType, remoteId, signal });
      return { verified: true, remoteRevision: detail.revision, status: detail.status };
    } catch (error) {
      return { verified: false, reason: error.code || 'VERIFICATION_FAILED' };
    }
  }

  async rollback({ integration, secretResolver, httpClient, operation, signal }) {
    if (!operation?.remoteId || !operation?.beforeSnapshot || operation.action === 'create_draft') {
      const err = new Error('Rollback is not available for this operation.');
      err.code = 'UNSUPPORTED';
      throw err;
    }
    const prefix = wpBasePrefix(integration);
    const resource = operation.remoteContentType === 'pages' ? 'pages' : 'posts';
    const path = `${prefix}/${resource}/${encodeURIComponent(String(operation.remoteId))}`;
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const effectiveAuthMethod = integration.config?.wordpressMode === 'wordpress_oauth' ? 'bearer_token' : integration.authMethod;
    const headers = buildAuthHeaders(effectiveAuthMethod, secret?.value, integration.config);
    const res = await httpClient.request({
      baseUrl: integration.baseUrl,
      path,
      allowedPathPrefixes: [prefix],
      method: 'POST',
      headers,
      body: operation.beforeSnapshot,
      readOnly: false,
      signal
    });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`WordPress rollback failed with HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json || {};
    return { remoteId: String(item.id || operation.remoteId), remoteRevisionAfter: item.modified_gmt || item.modified || String(Date.now()) };
  }
}
