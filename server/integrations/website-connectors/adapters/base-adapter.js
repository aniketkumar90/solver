import { categorizeProviderError } from '../security/safe-api-http.js';

export const STANDARD_CAPABILITIES = [
  { capability: 'website.identity.read', access: 'read', description: 'Verify authenticated website/account identity' },
  { capability: 'content.pages.read', access: 'read', description: 'Read pages and page metadata' },
  { capability: 'content.posts.read', access: 'read', description: 'Read posts/articles and status fields' },
  { capability: 'content.drafts.read', access: 'read', description: 'Read unpublished or draft content' },
  { capability: 'seo.metadata.read', access: 'read', description: 'Read documented SEO metadata fields' },
  { capability: 'media.read', access: 'read', description: 'Read media library metadata' },
  { capability: 'content.drafts.write', access: 'write', description: 'Create or update draft content via approved proposals' },
  { capability: 'content.publish.write', access: 'write', description: 'Publish, schedule, or unpublish content with explicit approval' },
  { capability: 'content.delete.write', access: 'write', description: 'Trash or delete content with separate confirmation' },
  { capability: 'seo.metadata.write', access: 'write', description: 'Update SEO metadata fields via approved proposals' }
];

export function buildAuthHeaders(authMethod, secretValue, config = {}) {
  if (!authMethod || authMethod === 'none' || !secretValue) return {};
  if (authMethod === 'bearer_token' || authMethod === 'oauth2') {
    return { Authorization: `Bearer ${secretValue}` };
  }
  if (authMethod === 'api_key_header') {
    const headerName = String(config.headerName || 'X-API-Key').trim();
    if (!/^[A-Za-z0-9-]{1,64}$/.test(headerName)) {
      throw new Error('Invalid API key header name.');
    }
    return { [headerName]: secretValue };
  }
  if (authMethod === 'basic_auth') {
    const encoded = Buffer.from(secretValue, 'utf8').toString('base64');
    return { Authorization: `Basic ${encoded}` };
  }
  return {};
}

export function mapProbeResult(response, { okSummary, missingSummary = 'Missing required provider scope or permission', unsupportedSummary = 'Endpoint not exposed by provider' } = {}) {
  if (!response) return { status: 'failed', evidenceSummary: 'No response from provider' };
  if (response.status >= 200 && response.status < 300) {
    return { status: 'granted', evidenceSummary: okSummary || `Verified (HTTP ${response.status})` };
  }
  if (response.status === 401) {
    return { status: 'failed', evidenceSummary: 'Authentication rejected (HTTP 401)', errorCategory: 'AUTHENTICATION_FAILED' };
  }
  if (response.status === 403) {
    return { status: 'missing', evidenceSummary: `${missingSummary} (HTTP 403)`, errorCategory: 'SCOPE_MISSING' };
  }
  if (response.status === 404 || response.status === 405) {
    return { status: 'unsupported', evidenceSummary: `${unsupportedSummary} (HTTP ${response.status})`, errorCategory: 'UNSUPPORTED' };
  }
  const category = categorizeProviderError(response.status);
  return { status: 'failed', evidenceSummary: `Provider error (${category || 'HTTP_' + response.status})`, errorCategory: category };
}

export class BaseProviderAdapter {
  constructor({ provider, adapterVersion = '1.0' }) {
    this.provider = provider;
    this.adapterVersion = adapterVersion;
  }

  describeCapabilities() {
    return STANDARD_CAPABILITIES.map(c => ({ ...c, supported: false }));
  }

  async verifyReadCapabilities() {
    throw new Error('verifyReadCapabilities must be implemented by provider adapter');
  }

  async readContentList() {
    const err = new Error('Content listing is not supported by this adapter.');
    err.code = 'UNSUPPORTED';
    throw err;
  }

  async readContentDetail() {
    const err = new Error('Content detail reading is not supported by this adapter.');
    err.code = 'UNSUPPORTED';
    throw err;
  }

  async prepareChange() {
    const err = new Error('Content proposals are not supported by this adapter.');
    err.code = 'UNSUPPORTED';
    throw err;
  }

  async applyApprovedChange() {
    const err = new Error('Content mutations are not supported by this adapter.');
    err.code = 'UNSUPPORTED';
    throw err;
  }

  async verifyChange() {
    return { verified: false, reason: 'UNSUPPORTED' };
  }

  async rollback() {
    const err = new Error('Rollback is not supported by this adapter.');
    err.code = 'UNSUPPORTED';
    throw err;
  }

  async disconnect() {
    return { remoteRevoked: false, note: 'Local connection disconnected; provider does not expose remote token revocation.' };
  }
}
