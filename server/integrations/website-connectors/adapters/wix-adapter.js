import { BaseProviderAdapter, buildAuthHeaders, mapProbeResult } from './base-adapter.js';
import { categorizeProviderError } from '../security/safe-api-http.js';

export class WixAdapter extends BaseProviderAdapter {
  constructor() {
    super({ provider: 'wix', adapterVersion: '1.0' });
  }

  describeCapabilities() {
    return [
      { capability: 'website.identity.read', access: 'read', supported: true, description: 'Verify Wix site identity via Wix REST API' },
      { capability: 'content.pages.read', access: 'read', supported: true, description: 'Read Wix site pages/data items when authorized' },
      { capability: 'content.drafts.write', access: 'write', supported: false, description: 'Wix mutations are not enabled' }
    ];
  }

  async verifyReadCapabilities({ integration, secretResolver, httpClient, signal }) {
    const secret = await secretResolver();
    if (!secret?.value) {
      return {
        authenticated: false,
        status: 'pending_authorization',
        errorCategory: 'AUTHENTICATION_FAILED',
        providerIdentity: {},
        capabilities: [
          { capability: 'website.identity.read', access: 'read', status: 'unverified', evidenceSummary: 'Wix OAuth access token required in Vault.' }
        ]
      };
    }
    const headers = buildAuthHeaders('bearer_token', secret.value);
    const capabilities = [];
    let authenticated = false;
    let providerIdentity = {};
    let errorCategory = null;

    try {
      const res = await httpClient.request({ baseUrl: integration.baseUrl, path: '/site-properties/v4/properties', allowedPathPrefixes: ['/site-properties', '/wix-data'], method: 'GET', headers, readOnly: true, signal });
      const mapped = mapProbeResult(res, { okSummary: 'Wix site properties verified' });
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
      if (mapped.status === 'granted') {
        authenticated = true;
        providerIdentity = { siteDisplayName: res.json?.properties?.siteDisplayName || null };
      } else {
        errorCategory = mapped.errorCategory || 'AUTHENTICATION_FAILED';
      }
    } catch (error) {
      errorCategory = categorizeProviderError(error);
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'Wix identity check failed' });
    }

    capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unsupported', evidenceSummary: 'Wix mutations are not enabled.' });
    return {
      authenticated,
      status: authenticated ? 'connected' : 'failed',
      errorCategory,
      providerIdentity,
      capabilities
    };
  }
}
