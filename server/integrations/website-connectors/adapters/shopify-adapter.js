import { BaseProviderAdapter, mapProbeResult } from './base-adapter.js';
import { categorizeProviderError } from '../security/safe-api-http.js';

export class ShopifyAdapter extends BaseProviderAdapter {
  constructor() {
    super({ provider: 'shopify', adapterVersion: '1.0' });
  }

  describeCapabilities() {
    return [
      { capability: 'website.identity.read', access: 'read', supported: true, description: 'Verify Shopify shop identity via Admin API' },
      { capability: 'content.pages.read', access: 'read', supported: true, description: 'Read Shopify Online Store pages' },
      { capability: 'content.posts.read', access: 'read', supported: false, description: 'Blog articles require separate blog scope configuration' },
      { capability: 'seo.metadata.read', access: 'read', supported: true, description: 'Read page/product SEO metafields when exposed' },
      { capability: 'content.drafts.write', access: 'write', supported: false, description: 'Shopify draft writes require explicit later-phase approval' }
    ];
  }

  async verifyReadCapabilities({ integration, secretResolver, httpClient, signal }) {
    const apiVersion = integration.config?.apiVersion || '2025-01';
    const prefix = `/admin/api/${apiVersion}`;
    const secret = await secretResolver();
    if (!secret?.value) {
      return {
        authenticated: false,
        status: 'pending_authorization',
        errorCategory: 'AUTHENTICATION_FAILED',
        providerIdentity: {},
        capabilities: [
          { capability: 'website.identity.read', access: 'read', status: 'unverified', evidenceSummary: 'Shopify Admin API access token required in Vault.' }
        ]
      };
    }

    const headers = { 'X-Shopify-Access-Token': secret.value };
    const capabilities = [];
    let authenticated = false;
    let providerIdentity = {};
    let errorCategory = null;

    try {
      const res = await httpClient.request({ baseUrl: integration.baseUrl, path: `${prefix}/shop.json`, allowedPathPrefixes: [prefix], method: 'GET', headers, readOnly: true, signal });
      const mapped = mapProbeResult(res, { okSummary: 'Shopify shop identity verified' });
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
      if (mapped.status === 'granted') {
        authenticated = true;
        providerIdentity = { shopName: res.json?.shop?.name || null, domain: res.json?.shop?.domain || null };
      } else {
        errorCategory = mapped.errorCategory || 'AUTHENTICATION_FAILED';
      }
    } catch (error) {
      errorCategory = categorizeProviderError(error);
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'Shopify identity check failed' });
    }

    if (!authenticated) {
      capabilities.push({ capability: 'content.pages.read', access: 'read', status: 'unverified', evidenceSummary: 'Skipped because Shopify authentication failed.' });
      return { authenticated: false, status: 'failed', errorCategory, providerIdentity, capabilities };
    }

    try {
      const pagesRes = await httpClient.request({ baseUrl: integration.baseUrl, path: `${prefix}/pages.json?limit=5`, allowedPathPrefixes: [prefix], method: 'GET', headers, readOnly: true, signal });
      const mapped = mapProbeResult(pagesRes, { okSummary: 'Shopify pages read verified', missingSummary: 'Missing read_content scope' });
      capabilities.push({ capability: 'content.pages.read', access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
    } catch (error) {
      capabilities.push({ capability: 'content.pages.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'Pages probe failed' });
    }

    capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unsupported', evidenceSummary: 'Shopify mutations are not enabled.' });
    const allGranted = capabilities.filter(c => c.access === 'read').every(c => c.status === 'granted');
    return { authenticated: true, status: allGranted ? 'connected' : 'partial', errorCategory: allGranted ? null : 'PARTIAL_CAPABILITIES', providerIdentity, capabilities };
  }

  async readContentList({ integration, secretResolver, httpClient, signal }) {
    const apiVersion = integration.config?.apiVersion || '2025-01';
    const prefix = `/admin/api/${apiVersion}`;
    const secret = await secretResolver();
    const headers = { 'X-Shopify-Access-Token': secret?.value || '' };
    const res = await httpClient.request({ baseUrl: integration.baseUrl, path: `${prefix}/pages.json?limit=25`, allowedPathPrefixes: [prefix], method: 'GET', headers, readOnly: true, signal });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`Shopify returned HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    return (res.json?.pages || []).map(p => ({
      remoteId: String(p.id),
      contentType: 'pages',
      title: String(p.title || ''),
      slug: String(p.handle || ''),
      status: p.published_at ? 'publish' : 'draft',
      revision: p.updated_at || null
    }));
  }
}
