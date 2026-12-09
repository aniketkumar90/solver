import { BaseProviderAdapter, buildAuthHeaders, mapProbeResult } from './base-adapter.js';
import { categorizeProviderError } from '../security/safe-api-http.js';

export class CustomRestAdapter extends BaseProviderAdapter {
  constructor() {
    super({ provider: 'custom_rest', adapterVersion: '1.0' });
  }

  describeCapabilities() {
    return [
      { capability: 'website.identity.read', access: 'read', supported: true, description: 'Verify custom REST identity/health endpoint' },
      { capability: 'content.pages.read', access: 'read', supported: true, description: 'Read pages from configured REST endpoint' },
      { capability: 'content.posts.read', access: 'read', supported: true, description: 'Read posts from configured REST endpoint' },
      { capability: 'seo.metadata.read', access: 'read', supported: true, description: 'Read SEO metadata from configured REST endpoint' },
      { capability: 'content.drafts.write', access: 'write', supported: true, description: 'Update/create drafts via allowlisted endpoint (later phase)' },
      { capability: 'content.publish.write', access: 'write', supported: false, description: 'Requires explicit publish endpoint configuration' },
      { capability: 'content.delete.write', access: 'write', supported: false, description: 'Deletion is disabled by default' }
    ];
  }

  async verifyReadCapabilities({ integration, secretResolver, httpClient, signal }) {
    const config = integration.config || {};
    const endpoints = config.endpoints || {};
    const identityPath = endpoints.identity || config.identityPath || '';
    const pagesPath = endpoints.pages || config.pagesPath || '';
    const postsPath = endpoints.posts || config.postsPath || '';
    const seoPath = endpoints.seo || config.seoPath || '';
    const allowedPaths = [
      ...(Array.isArray(config.allowedPaths) ? config.allowedPaths : []),
      identityPath, pagesPath, postsPath, seoPath
    ].filter(Boolean);

    if (!identityPath) {
      return {
        authenticated: false,
        status: 'not_configured',
        errorCategory: 'ENDPOINT_BLOCKED',
        providerIdentity: {},
        capabilities: [
          { capability: 'website.identity.read', access: 'read', status: 'unverified', evidenceSummary: 'Configure an allowlisted identity endpoint path before verifying.' }
        ]
      };
    }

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
            { capability: 'content.pages.read', access: 'read', status: pagesPath ? 'unverified' : 'unsupported', evidenceSummary: pagesPath ? 'Pending authentication.' : 'No pages endpoint configured.' },
            { capability: 'content.posts.read', access: 'read', status: postsPath ? 'unverified' : 'unsupported', evidenceSummary: postsPath ? 'Pending authentication.' : 'No posts endpoint configured.' },
            { capability: 'seo.metadata.read', access: 'read', status: seoPath ? 'unverified' : 'unsupported', evidenceSummary: seoPath ? 'Pending authentication.' : 'No SEO endpoint configured.' }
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
      const res = await httpClient.request({ baseUrl: integration.baseUrl, path: identityPath, allowedPathPrefixes: allowedPaths, method: 'GET', headers, readOnly: true, signal });
      const mapped = mapProbeResult(res, { okSummary: `Identity endpoint verified (${identityPath})` });
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
      if (mapped.status === 'granted') {
        authenticated = true;
        providerIdentity = {
          name: res.json?.name || res.json?.siteName || res.json?.title || null,
          service: res.json?.service || null
        };
      } else {
        errorCategory = mapped.errorCategory || 'AUTHENTICATION_FAILED';
      }
    } catch (error) {
      errorCategory = categorizeProviderError(error);
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'Identity probe failed' });
    }

    const optionalProbes = [
      ['content.pages.read', pagesPath, 'Pages endpoint'],
      ['content.posts.read', postsPath, 'Posts endpoint'],
      ['seo.metadata.read', seoPath, 'SEO metadata endpoint']
    ];

    if (!authenticated) {
      for (const [capability, path, label] of optionalProbes) {
        capabilities.push({
          capability,
          access: 'read',
          status: path ? 'unverified' : 'unsupported',
          evidenceSummary: path ? 'Skipped because identity authentication failed.' : `${label} not configured.`
        });
      }
      capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' });
      return { authenticated: false, status: 'failed', errorCategory, providerIdentity, capabilities };
    }

    for (const [capability, path, label] of optionalProbes) {
      if (!path) {
        capabilities.push({ capability, access: 'read', status: 'unsupported', evidenceSummary: `${label} not configured.` });
        continue;
      }
      try {
        const res = await httpClient.request({ baseUrl: integration.baseUrl, path, allowedPathPrefixes: allowedPaths, method: 'GET', headers, readOnly: true, signal });
        const mapped = mapProbeResult(res, { okSummary: `${label} verified (${path})` });
        capabilities.push({ capability, access: 'read', status: mapped.status, evidenceSummary: mapped.evidenceSummary });
      } catch (error) {
        capabilities.push({ capability, access: 'read', status: 'failed', evidenceSummary: error.message || `${label} probe failed` });
      }
    }

    capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unverified', evidenceSummary: 'Write capabilities are not probed during read-only verification.' });
    const configuredReads = capabilities.filter(c => c.access === 'read' && c.status !== 'unsupported');
    const allGranted = configuredReads.length > 0 && configuredReads.every(c => c.status === 'granted');
    return {
      authenticated: true,
      status: allGranted ? 'connected' : 'partial',
      errorCategory: allGranted ? null : 'PARTIAL_CAPABILITIES',
      providerIdentity,
      capabilities
    };
  }

  async readContentList({ integration, secretResolver, httpClient, contentType = 'pages', signal }) {
    const config = integration.config || {};
    const endpoints = config.endpoints || {};
    const path = contentType === 'posts' ? (endpoints.posts || config.postsPath) : (endpoints.pages || config.pagesPath);
    if (!path) {
      const err = new Error(`No ${contentType} endpoint configured.`);
      err.code = 'UNSUPPORTED';
      throw err;
    }
    const allowedPaths = [...(Array.isArray(config.allowedPaths) ? config.allowedPaths : []), path].filter(Boolean);
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const res = await httpClient.request({ baseUrl: integration.baseUrl, path, allowedPathPrefixes: allowedPaths, method: 'GET', headers, readOnly: true, signal });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`Provider returned HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const rawItems = Array.isArray(res.json?.items) ? res.json.items : (Array.isArray(res.json) ? res.json : []);
    return rawItems.slice(0, 50).map(item => ({
      remoteId: String(item.id || item._id || item.slug || ''),
      contentType,
      title: String(item.title || item.name || ''),
      slug: String(item.slug || ''),
      status: String(item.status || 'unknown'),
      revision: item.revision || item.version || item.updatedAt || null,
      url: item.url || null,
      seo: item.seo || null
    }));
  }

  async readContentDetail({ integration, secretResolver, httpClient, contentType = 'pages', remoteId, signal }) {
    const config = integration.config || {};
    const endpoints = config.endpoints || {};
    const basePath = contentType === 'posts' ? (endpoints.posts || config.postsPath) : (endpoints.pages || config.pagesPath);
    if (!basePath) {
      const err = new Error(`No ${contentType} endpoint configured.`);
      err.code = 'UNSUPPORTED';
      throw err;
    }
    const detailPath = `${basePath.replace(/\/+$/, '')}/${encodeURIComponent(String(remoteId))}`;
    const allowedPaths = [...(Array.isArray(config.allowedPaths) ? config.allowedPaths : []), basePath].filter(Boolean);
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const res = await httpClient.request({ baseUrl: integration.baseUrl, path: detailPath, allowedPathPrefixes: allowedPaths, method: 'GET', headers, readOnly: true, signal });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`Provider returned HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json?.item || res.json || {};
    return {
      remoteId: String(item.id || item._id || remoteId),
      contentType,
      title: String(item.title || item.name || ''),
      slug: String(item.slug || ''),
      status: String(item.status || 'unknown'),
      revision: item.revision || item.version || item.updatedAt || null,
      fields: item
    };
  }

  async applyApprovedChange({ integration, secretResolver, httpClient, proposal, signal }) {
    const config = integration.config || {};
    const endpoints = config.endpoints || {};
    const basePath = proposal.remoteContentType === 'posts' ? (endpoints.posts || config.postsPath) : (endpoints.pages || config.pagesPath);
    if (!basePath || config.allowWrites !== true) {
      const err = new Error('Write operations are not enabled on this custom REST integration.');
      err.code = 'UNSUPPORTED';
      throw err;
    }
    const isCreate = proposal.action === 'create_draft';
    const path = isCreate ? basePath : `${basePath.replace(/\/+$/, '')}/${encodeURIComponent(String(proposal.remoteId))}`;
    const allowedPaths = [...(Array.isArray(config.allowedPaths) ? config.allowedPaths : []), basePath].filter(Boolean);
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const method = proposal.action === 'delete' ? 'DELETE' : (isCreate ? 'POST' : 'PATCH');
    const res = await httpClient.request({
      baseUrl: integration.baseUrl,
      path,
      allowedPathPrefixes: allowedPaths,
      method,
      headers,
      body: method === 'DELETE' ? null : proposal.proposedFields,
      readOnly: false,
      signal
    });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`Custom REST write failed with HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json?.item || res.json || {};
    return {
      remoteId: String(item.id || item._id || proposal.remoteId || ''),
      remoteRevisionAfter: String(item.revision || item.version || item.updatedAt || Date.now()),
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
    const config = integration.config || {};
    const endpoints = config.endpoints || {};
    const basePath = operation.remoteContentType === 'posts' ? (endpoints.posts || config.postsPath) : (endpoints.pages || config.pagesPath);
    if (!basePath || config.allowWrites !== true || !operation.remoteId || !operation.beforeSnapshot) {
      const err = new Error('Rollback is not supported for this custom REST operation.');
      err.code = 'UNSUPPORTED';
      throw err;
    }
    const path = `${basePath.replace(/\/+$/, '')}/${encodeURIComponent(String(operation.remoteId))}`;
    const allowedPaths = [...(Array.isArray(config.allowedPaths) ? config.allowedPaths : []), basePath].filter(Boolean);
    const secret = integration.authMethod === 'none' ? null : await secretResolver();
    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const res = await httpClient.request({
      baseUrl: integration.baseUrl,
      path,
      allowedPathPrefixes: allowedPaths,
      method: 'PATCH',
      headers,
      body: operation.beforeSnapshot,
      readOnly: false,
      signal
    });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`Custom REST rollback failed with HTTP ${res.status}`);
      err.code = categorizeProviderError(res.status) || 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    const item = res.json?.item || res.json || {};
    return { remoteId: String(item.id || item._id || operation.remoteId), remoteRevisionAfter: String(item.revision || item.version || Date.now()) };
  }
}
