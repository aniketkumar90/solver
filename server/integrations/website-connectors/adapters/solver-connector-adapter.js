import { BaseProviderAdapter, buildAuthHeaders, mapProbeResult } from './base-adapter.js';
import { categorizeProviderError } from '../security/safe-api-http.js';

export class SolverConnectorAdapter extends BaseProviderAdapter {
  constructor() {
    super({ provider: 'solver_connector', adapterVersion: '1.0' });
  }

  describeCapabilities() {
    return [
      { capability: 'website.identity.read', access: 'read', supported: true, description: 'Verify SOLVER connector identity and site metadata' },
      { capability: 'content.pages.read', access: 'read', supported: true, description: 'List pages via SOLVER connector endpoint' },
      { capability: 'content.drafts.read', access: 'read', supported: true, description: 'List draft content when permitted by connector scope' },
      { capability: 'seo.metadata.read', access: 'read', supported: true, description: 'Read SEO metadata via SOLVER connector' },
      { capability: 'content.drafts.write', access: 'write', supported: true, description: 'Create/update drafts via approved proposals' },
      { capability: 'content.publish.write', access: 'write', supported: false, description: 'Publishing requires explicit site-level support' },
      { capability: 'content.delete.write', access: 'write', supported: false, description: 'Deletion is disabled by default' }
    ];
  }

  async verifyReadCapabilities({ integration, secretResolver, httpClient, signal }) {
    const config = integration.config || {};
    const identityPath = config.identityPath || '/solver-connector/v1/identity';
    const pagesPath = config.pagesPath || '/solver-connector/v1/pages';
    const seoPath = config.seoPath || '/solver-connector/v1/seo';
    const allowedPaths = [identityPath, pagesPath, seoPath];

    let secret = null;
    if (integration.authMethod !== 'none') {
      secret = await secretResolver();
      if (!secret?.value) {
        return {
          authenticated: false,
          status: 'pending_authorization',
          errorCategory: 'AUTHENTICATION_FAILED',
          providerIdentity: {},
          capabilities: [
            { capability: 'website.identity.read', access: 'read', status: 'unverified', evidenceSummary: 'Active credential is required in Vault before verification.' },
            { capability: 'content.pages.read', access: 'read', status: 'unverified', evidenceSummary: 'Active credential is required.' },
            { capability: 'seo.metadata.read', access: 'read', status: 'unverified', evidenceSummary: 'Active credential is required.' },
            { capability: 'content.drafts.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' }
          ]
        };
      }
    }

    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const capabilities = [];
    let authenticated = false;
    let providerIdentity = {};
    let errorCategory = null;

    try {
      const idRes = await httpClient.request({ baseUrl: integration.baseUrl, path: identityPath, allowedPathPrefixes: allowedPaths, method: 'GET', headers, readOnly: true, signal });
      const idMapped = mapProbeResult(idRes, { okSummary: 'SOLVER connector identity verified' });
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: idMapped.status, evidenceSummary: idMapped.evidenceSummary });
      if (idMapped.status === 'granted') {
        authenticated = true;
        providerIdentity = { siteName: idRes.json?.siteName || null, siteId: idRes.json?.siteId || null, version: idRes.json?.version || null };
      } else {
        errorCategory = idMapped.errorCategory || 'AUTHENTICATION_FAILED';
      }
    } catch (error) {
      errorCategory = categorizeProviderError(error);
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'Identity probe failed' });
    }

    if (!authenticated) {
      capabilities.push(
        { capability: 'content.pages.read', access: 'read', status: 'unverified', evidenceSummary: 'Skipped because identity authentication failed.' },
        { capability: 'seo.metadata.read', access: 'read', status: 'unverified', evidenceSummary: 'Skipped because identity authentication failed.' },
        { capability: 'content.drafts.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' }
      );
      return { authenticated: false, status: 'failed', errorCategory, providerIdentity, capabilities };
    }

    for (const [capability, path, label] of [
      ['content.pages.read', pagesPath, 'Pages read endpoint verified'],
      ['seo.metadata.read', seoPath, 'SEO metadata endpoint verified']
    ]) {
      try {
        const res = await httpClient.request({ baseUrl: integration.baseUrl, path, allowedPathPrefixes: allowedPaths, method: 'GET', headers, readOnly: true, signal });
        const mapped = mapProbeResult(res, { okSummary: label });
        capabilities.push({ capability, access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
      } catch (error) {
        capabilities.push({ capability, access: 'read', status: 'failed', evidenceSummary: error.message || 'Probe failed' });
      }
    }

    capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' });
    const readResults = capabilities.filter(c => c.access === 'read');
    const allReadGranted = readResults.every(c => c.status === 'granted');
    return {
      authenticated: true,
      status: allReadGranted ? 'connected' : 'partial',
      errorCategory: allReadGranted ? null : 'PARTIAL_CAPABILITIES',
      providerIdentity,
      capabilities
    };
  }
}
