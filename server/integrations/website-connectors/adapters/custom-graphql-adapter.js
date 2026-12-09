import { BaseProviderAdapter, buildAuthHeaders, mapProbeResult } from './base-adapter.js';
import { categorizeProviderError } from '../security/safe-api-http.js';

function isReadOnlyGraphQLQuery(doc) {
  const normalized = String(doc || '').trim();
  if (!normalized || normalized.length > 4096) return false;
  if (/^\s*(mutation|subscription)\b/i.test(normalized)) return false;
  return /^\s*(query\b|\{)/.test(normalized);
}

export class CustomGraphQLAdapter extends BaseProviderAdapter {
  constructor() {
    super({ provider: 'custom_graphql', adapterVersion: '1.0' });
  }

  describeCapabilities() {
    return [
      { capability: 'website.identity.read', access: 'read', supported: true, description: 'Run allowlisted read-only identity GraphQL query' },
      { capability: 'content.pages.read', access: 'read', supported: true, description: 'Run allowlisted read-only pages GraphQL query' },
      { capability: 'seo.metadata.read', access: 'read', supported: true, description: 'Run allowlisted read-only SEO metadata GraphQL query' },
      { capability: 'content.drafts.write', access: 'write', supported: false, description: 'Arbitrary GraphQL mutations are blocked; explicit operation allowlists required' }
    ];
  }

  async verifyReadCapabilities({ integration, secretResolver, httpClient, signal }) {
    const config = integration.config || {};
    const graphqlPath = config.graphqlEndpoint || '/graphql';
    const ops = config.graphqlOperations || {};
    const identityOp = ops.identity || 'query SolverIdentity { __typename }';

    if (!isReadOnlyGraphQLQuery(identityOp)) {
      return {
        authenticated: false,
        status: 'failed',
        errorCategory: 'ENDPOINT_BLOCKED',
        providerIdentity: {},
        capabilities: [
          { capability: 'website.identity.read', access: 'read', status: 'failed', evidenceSummary: 'Only allowlisted read-only GraphQL queries are permitted.' }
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
            { capability: 'website.identity.read', access: 'read', status: 'unverified', evidenceSummary: 'Active credential is required in Vault before verification.' }
          ]
        };
      }
    }

    const headers = buildAuthHeaders(integration.authMethod, secret?.value, config);
    const capabilities = [];
    let authenticated = false;
    let providerIdentity = {};
    let errorCategory = null;

    const runQuery = async (queryText) => {
      if (!isReadOnlyGraphQLQuery(queryText)) {
        return { status: 400, json: { errors: [{ message: 'Non-read-only GraphQL operation rejected.' }] } };
      }
      return httpClient.request({
        baseUrl: integration.baseUrl,
        path: graphqlPath,
        allowedPathPrefixes: [graphqlPath],
        method: 'POST',
        headers,
        body: { query: queryText },
        readOnly: false, // GraphQL queries use POST transport; query text is strictly validated read-only above.
        signal
      });
    };

    try {
      const res = await runQuery(identityOp);
      if (res.status >= 200 && res.status < 300 && res.json && !res.json.errors?.length) {
        authenticated = true;
        providerIdentity = { typename: res.json.data?.__typename || null };
        capabilities.push({ capability: 'website.identity.read', access: 'read', status: 'granted', evidenceSummary: 'Allowlisted GraphQL identity query succeeded' });
      } else {
        const mapped = mapProbeResult(res, { okSummary: 'GraphQL identity query succeeded' });
        errorCategory = mapped.errorCategory || 'AUTHENTICATION_FAILED';
        capabilities.push({ capability: 'website.identity.read', access: 'read', status: res.json?.errors?.length ? 'failed' : mapped.status, evidenceSummary: res.json?.errors?.[0]?.message || mapped.evidenceSummary });
      }
    } catch (error) {
      errorCategory = categorizeProviderError(error);
      capabilities.push({ capability: 'website.identity.read', access: 'read', status: 'failed', evidenceSummary: error.message || 'GraphQL identity probe failed' });
    }

    for (const [capability, queryText, label] of [
      ['content.pages.read', ops.pages, 'Pages GraphQL query'],
      ['seo.metadata.read', ops.seo, 'SEO metadata GraphQL query']
    ]) {
      if (!authenticated) {
        capabilities.push({ capability, access: 'read', status: queryText ? 'unverified' : 'unsupported', evidenceSummary: queryText ? 'Skipped because authentication failed.' : `${label} not configured.` });
        continue;
      }
      if (!queryText) {
        capabilities.push({ capability, access: 'read', status: 'unsupported', evidenceSummary: `${label} not configured.` });
        continue;
      }
      try {
        const res = await runQuery(queryText);
        if (res.status >= 200 && res.status < 300 && res.json && !res.json.errors?.length) {
          capabilities.push({ capability, access: 'read', status: 'granted', evidenceSummary: `${label} succeeded` });
        } else {
          const mapped = mapProbeResult(res);
          capabilities.push({ capability, access: 'read', status: res.json?.errors?.length ? 'failed' : mapped.status, evidenceSummary: res.json?.errors?.[0]?.message || mapped.evidenceSummary });
        }
      } catch (error) {
        capabilities.push({ capability, access: 'read', status: 'failed', evidenceSummary: error.message || `${label} failed` });
      }
    }

    capabilities.push({ capability: 'content.drafts.write', access: 'write', status: 'unsupported', evidenceSummary: 'GraphQL mutations are not enabled.' });
    if (!authenticated) {
      return { authenticated: false, status: 'failed', errorCategory, providerIdentity, capabilities };
    }
    const configuredReads = capabilities.filter(c => c.access === 'read' && c.status !== 'unsupported');
    const allGranted = configuredReads.length > 0 && configuredReads.every(c => c.status === 'granted');
    return { authenticated: true, status: allGranted ? 'connected' : 'partial', errorCategory: allGranted ? null : 'PARTIAL_CAPABILITIES', providerIdentity, capabilities };
  }
}
