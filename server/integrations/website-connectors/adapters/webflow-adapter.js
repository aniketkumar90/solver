import { BaseProviderAdapter, buildAuthHeaders, mapProbeResult } from './base-adapter.js';
import { categorizeProviderError } from '../security/safe-api-http.js';

export class WebflowAdapter extends BaseProviderAdapter {
  constructor() {
    super({ provider: 'webflow', adapterVersion: '1.0' });
  }

  describeCapabilities() {
    return [
      { capability: 'website.identity.read', access: 'read', supported: true, description: 'Verify Webflow site/token identity' },
      { capability: 'content.pages.read', access: 'read', supported: true, description: 'Read Webflow site pages via v2 API' },
      { capability: 'content.drafts.write', access: 'write', supported: false, description: 'Webflow mutations require explicit later-phase approval' }
    ];
  }

  async verifyReadCapabilities({ integration, secretResolver, httpClient, signal }) {
    const siteId = integration.config?.webflowSiteId;
    const secret = await secretResolver();
    if (!secret?.value) {
      return {
        authenticated: false,
        status: 'pending_authorization',
        errorCategory: 'AUTHENTICATION_FAILED',
        providerIdentity: {},
        capabilities: [
          { capability: 'website.identity.read', access: 'read', status: 'unverified', evidenceSummary: 'Webflow OAuth/API token required in Vault.' }
        ]
      };
    }

    const headers = buildAuthHeaders('bearer_token', secret.value);
    const identityPath = siteId ? `/v2/sites/${encodeURIComponent(String(siteId))}` : '/v2/token/authorized_by';
    const capabilities = [];
    let authenticated = false;
    let providerIdentity = {};
    let errorCategory = null;

    try {
      const res = await httpClient.request({ baseUrl: integration.baseUrl, path: identityPath, allowedPathPrefixes: ['/v2/'], method: 'GET', headers, readOnly: true, signal });
      const mapped = mapProbeResult(res, { okSummary: 'Webflow identity verified' });
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
      if (mapped.status === 'granted') {
        authenticated = true;
        providerIdentity = { displayName: res.json?.displayName || res.json?.email || null, siteId: res.json?.id || siteId || null };
      } else {
        errorCategory = mapped.errorCategory || 'AUTHENTICATION_FAILED';
      }
    } catch (error) {
      errorCategory = categorizeProviderError(error);
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'Webflow identity check failed' });
    }

    if (authenticated && siteId) {
      try {
        const pagesRes = await httpClient.request({ baseUrl: integration.baseUrl, path: `/v2/sites/${encodeURIComponent(String(siteId))}/pages`, allowedPathPrefixes: ['/v2/'], method: 'GET', headers, readOnly: true, signal });
        const mapped = mapProbeResult(pagesRes, { okSummary: 'Webflow pages read verified', missingSummary: 'Missing pages:read scope' });
        capabilities.push({ capability: 'content.pages.read', access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
      } catch (error) {
        capabilities.push({ capability: 'content.pages.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'Pages probe failed' });
      }
    } else {
      capabilities.push({ capability: 'content.pages.read', access: 'read', status: siteId ? 'unverified' : 'unsupported', evidenceSummary: siteId ? 'Skipped due to auth failure.' : 'Configure webflowSiteId to read pages.' });
    }

    capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unsupported', evidenceSummary: 'Webflow mutations are not enabled.' });
    const readResults = capabilities.filter(c => c.access === 'read' && c.status !== 'unsupported');
    const allGranted = authenticated && readResults.every(c => c.status === 'granted');
    return {
      authenticated,
      status: !authenticated ? 'failed' : (allGranted ? 'connected' : 'partial'),
      errorCategory: !authenticated ? errorCategory : (allGranted ? null : 'PARTIAL_CAPABILITIES'),
      providerIdentity,
      capabilities
    };
  }
}
