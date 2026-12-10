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
      { capability: 'content.publish.write', access: 'write', supported: true, description: 'Publish, unpublish, or schedule content via approved proposals' },
      { capability: 'content.delete.write', access: 'write', supported: true, description: 'Delete content via approved proposals' }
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
        if (capability === 'content.pages.read') {
          capabilities.push({
            capability: 'content.drafts.read',
            access: 'read',
            status: mapped.status,
            evidenceSummary: mapped.status === 'granted' ? 'Draft and published pages read endpoint verified' : mapped.evidenceSummary
          });
        }
      } catch (error) {
        capabilities.push({ capability, access: 'read', status: 'failed', evidenceSummary: error.message || 'Probe failed' });
        if (capability === 'content.pages.read') {
          capabilities.push({ capability: 'content.drafts.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'Probe failed' });
        }
      }
    }

    capabilities.push(
      { capability: 'content.drafts.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' },
      { capability: 'content.publish.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' },
      { capability: 'content.delete.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' }
    );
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

  async readContentList({ integration, secretResolver, httpClient, contentType = 'pages', signal }) {
    const config = integration.config || {};
    const basePath = config.pagesPath || '/solver-connector/v1/pages';
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const res = await httpClient.request({ baseUrl: integration.baseUrl, path: basePath, allowedPathPrefixes: [basePath], method: 'GET', headers, readOnly: true, signal });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`SOLVER connector returned HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const items = Array.isArray(res.json?.items) ? res.json.items : (Array.isArray(res.json) ? res.json : []);
    return items.slice(0, 500).map(item => ({
      remoteId: String(item.id || item.slug || ''),
      contentType,
      title: String(item.title || ''),
      slug: String(item.slug || ''),
      status: String(item.status || 'draft'),
      category: String(item.category || ''),
      focusKeyword: String(item.focusKeyword || ''),
      metaTitle: String(item.metaTitle || ''),
      metaDescription: String(item.metaDescription || ''),
      publishDate: item.publishDate || null,
      updatedDate: item.updatedDate || item.updatedAt || null,
      views: Number(item.views || 0),
      revision: item.revision || item.updatedAt || null
    }));
  }

  async readContentDetail({ integration, secretResolver, httpClient, contentType = 'pages', remoteId, signal }) {
    const config = integration.config || {};
    const basePath = config.pagesPath || '/solver-connector/v1/pages';
    const path = `${basePath.replace(/\/+$/, '')}/${encodeURIComponent(String(remoteId))}`;
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const res = await httpClient.request({ baseUrl: integration.baseUrl, path, allowedPathPrefixes: [basePath], method: 'GET', headers, readOnly: true, signal });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`SOLVER connector returned HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json?.item || res.json || {};
    return {
      remoteId: String(item.id || remoteId),
      contentType,
      title: String(item.title || ''),
      slug: String(item.slug || ''),
      status: String(item.status || 'draft'),
      revision: item.revision || item.updatedAt || null,
      fields: item
    };
  }

  async applyApprovedChange({ integration, secretResolver, httpClient, proposal, signal }) {
    const config = integration.config || {};
    const basePath = config.pagesPath || '/solver-connector/v1/pages';
    const isCreate = proposal.action === 'create_draft';
    const path = isCreate ? basePath : `${basePath.replace(/\/+$/, '')}/${encodeURIComponent(String(proposal.remoteId))}`;
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const method = proposal.action === 'delete' ? 'DELETE' : (isCreate ? 'POST' : 'PATCH');
    const res = await httpClient.request({
      baseUrl: integration.baseUrl,
      path,
      allowedPathPrefixes: [basePath],
      method,
      headers,
      body: method === 'DELETE' ? null : proposal.proposedFields,
      readOnly: false,
      signal
    });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`SOLVER connector write failed (HTTP ${res.status})`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json?.item || res.json || {};
    return {
      remoteId: String(item.id || proposal.remoteId || ''),
      remoteRevisionAfter: String(item.revision || item.updatedAt || Date.now()),
      status: item.status || 'updated'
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
    if (!operation?.remoteId || !operation?.beforeSnapshot) {
      const err = new Error('Rollback is not supported for this operation.');
      err.code = 'UNSUPPORTED';
      throw err;
    }
    const config = integration.config || {};
    const basePath = config.pagesPath || '/solver-connector/v1/pages';
    const path = `${basePath.replace(/\/+$/, '')}/${encodeURIComponent(String(operation.remoteId))}`;
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const res = await httpClient.request({
      baseUrl: integration.baseUrl,
      path,
      allowedPathPrefixes: [basePath],
      method: 'PATCH',
      headers,
      body: operation.beforeSnapshot,
      readOnly: false,
      signal
    });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`SOLVER connector rollback failed (HTTP ${res.status})`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json?.item || res.json || {};
    return { remoteId: String(item.id || operation.remoteId), remoteRevisionAfter: String(item.revision || Date.now()) };
  }
}
