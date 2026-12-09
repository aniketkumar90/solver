import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  OAuthState,
  SystemLog,
  Website,
  WebsiteCapabilityGrant,
  WebsiteConnection,
  WebsiteEnvironment,
  WebsiteIntegration
} from '../models/index.js';
import { allowRoles, authenticate } from '../middleware/auth.js';
import { websiteAccessFilter } from '../integrations/website-connectors/security/access.js';
import { ConnectorManager } from '../integrations/website-connectors/connector-manager/index.js';
import { SafeApiHttpClient, validateApiBaseUrl } from '../integrations/website-connectors/security/safe-api-http.js';
import { resolveActiveCredentialSecret } from '../integrations/website-connectors/credential-service.js';
import { SafeHttpError } from '../integrations/website-connectors/security/safe-http.js';

const router = Router();
const writeRoles = allowRoles('website_manager', 'super_admin');
const providerEnum = z.enum(['solver_connector', 'custom_rest', 'custom_graphql', 'wordpress', 'shopify', 'wix', 'webflow']);
const authMethodEnum = z.enum(['bearer_token', 'api_key_header', 'basic_auth', 'oauth2', 'none']);
const keySchema = z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);

const createSchema = z.object({
  provider: providerEnum,
  integrationKey: keySchema.transform(v => v.toLowerCase()).optional(),
  displayName: z.string().trim().min(1).max(100).optional(),
  baseUrl: z.string().trim().min(1).max(500),
  authMethod: authMethodEnum.default('bearer_token'),
  credentialKeyName: keySchema.default('primary'),
  config: z.record(z.any()).default({})
}).strict();

const updateSchema = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  baseUrl: z.string().trim().min(1).max(500).optional(),
  authMethod: authMethodEnum.optional(),
  credentialKeyName: keySchema.optional(),
  config: z.record(z.any()).optional()
}).strict();

function publicIntegration(record) {
  if (!record) return null;
  const item = typeof record.toObject === 'function' ? record.toObject() : record;
  return {
    integrationId: item.integrationId,
    environmentId: item.environmentId,
    integrationKey: item.integrationKey,
    provider: item.provider,
    adapterVersion: item.adapterVersion,
    displayName: item.displayName || item.provider,
    baseUrl: item.baseUrl,
    authMethod: item.authMethod,
    credentialKeyName: item.credentialKeyName,
    config: item.config || {},
    status: item.status,
    lastVerifiedAt: item.lastVerifiedAt || null,
    lastErrorCategory: item.lastErrorCategory || null,
    providerIdentity: item.providerIdentity || {},
    revokedAt: item.revokedAt || null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt
  };
}

function publicCapability(row) {
  const item = typeof row.toObject === 'function' ? row.toObject() : row;
  return {
    capability: item.capability,
    access: item.access,
    status: item.status,
    evidenceSummary: item.evidenceSummary || '',
    adapterVersion: item.adapterVersion || '1.0',
    verifiedAt: item.verifiedAt || null
  };
}

async function resolveWebsite(req, res) {
  const website = await Website.findOne({
    ...websiteAccessFilter(req.user, req.params.websiteId),
    archivedAt: { $exists: false },
    removedAt: { $exists: false }
  });
  if (!website) {
    res.status(404).json({ error: 'Website not found.' });
    return null;
  }
  return website;
}

async function resolveEnvironment(req, res) {
  const website = await resolveWebsite(req, res);
  if (!website) return null;
  const environment = await WebsiteEnvironment.findOne({
    owner: website.owner,
    websiteId: website.websiteId,
    environmentId: req.params.environmentId,
    status: { $ne: 'removed' }
  }).lean();
  if (!environment) {
    res.status(404).json({ error: 'Environment not found.' });
    return null;
  }
  return { website, environment };
}

export function createWebsiteConnectionsRouter({
  connectorManager = new ConnectorManager(),
  apiHttpClientFactory = () => new SafeApiHttpClient()
} = {}) {
  const r = Router();

  r.get('/connections/providers', authenticate, (req, res) => {
    res.json({ providers: connectorManager.listProviders() });
  });

  r.get('/websites/:websiteId/connections', authenticate, async (req, res, next) => {
    try {
      const website = await resolveWebsite(req, res);
      if (!website) return;
      const filter = { owner: website.owner, websiteId: website.websiteId };
      if (req.query.environmentId) filter.environmentId = String(req.query.environmentId);
      const integrations = await WebsiteIntegration.find(filter).sort({ createdAt: -1 }).lean();
      const grants = await WebsiteCapabilityGrant.find(filter).lean();
      const grantMap = new Map();
      for (const g of grants) {
        const list = grantMap.get(g.integrationId) || [];
        list.push(publicCapability(g));
        grantMap.set(g.integrationId, list);
      }
      res.json({
        items: integrations.map(item => ({
          ...publicIntegration(item),
          capabilities: grantMap.get(item.integrationId) || []
        }))
      });
    } catch (error) {
      next(error);
    }
  });

  r.post('/websites/:websiteId/environments/:environmentId/connections', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveEnvironment(req, res);
      if (!scope) return;
      const input = createSchema.parse(req.body);
      const adapter = connectorManager.forIntegration(input.provider);
      if (!adapter) {
        return res.status(400).json({ error: 'Selected provider adapter is not available yet.', code: 'PROVIDER_UNSUPPORTED' });
      }
      const allowInsecure = Boolean(req.app?.locals?.allowInsecureConnectorHttp && process.env.NODE_ENV !== 'production');
      let validatedUrl;
      try {
        validatedUrl = validateApiBaseUrl(input.baseUrl, { allowInsecureHttp: allowInsecure });
      } catch (err) {
        return res.status(400).json({ error: err.message, code: err.code || 'ENDPOINT_BLOCKED' });
      }

      const integrationKey = input.integrationKey || input.provider.replace(/_/g, '-');
      const integrationId = `INT-${randomUUID()}`;
      const created = await WebsiteIntegration.create({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId,
        integrationKey,
        provider: input.provider,
        adapterVersion: adapter.adapterVersion,
        displayName: input.displayName || input.provider,
        baseUrl: validatedUrl.href.replace(/\/+$/, ''),
        authMethod: input.authMethod,
        credentialKeyName: input.credentialKeyName,
        config: input.config,
        status: input.authMethod === 'none' ? 'pending_authorization' : 'not_configured',
        createdBy: req.user._id,
        updatedBy: req.user._id
      });

      const initialCaps = adapter.describeCapabilities().map(c => ({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId,
        capability: c.capability,
        access: c.access,
        status: c.supported ? 'unverified' : 'unsupported',
        evidenceSummary: c.supported ? 'Not verified yet.' : 'Unsupported by this provider adapter.',
        adapterVersion: adapter.adapterVersion
      }));
      for (const cap of initialCaps) {
        await WebsiteCapabilityGrant.findOneAndUpdate(
          {
            owner: cap.owner,
            websiteId: cap.websiteId,
            environmentId: cap.environmentId,
            integrationId: cap.integrationId,
            capability: cap.capability,
            access: cap.access
          },
          { $set: cap },
          { upsert: true, new: true }
        );
      }

      await SystemLog.create({
        actor: req.user._id,
        action: 'website_connection.created',
        targetType: 'WebsiteIntegration',
        targetId: integrationId,
        details: { websiteId: scope.website.websiteId, environmentId: scope.environment.environmentId, provider: input.provider }
      });

      res.status(201).json({
        connection: publicIntegration(created),
        capabilities: initialCaps.map(publicCapability)
      });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'An integration with this key already exists for this environment.' });
      }
      next(error);
    }
  });

  r.get('/websites/:websiteId/environments/:environmentId/connections/:integrationId', authenticate, async (req, res, next) => {
    try {
      const scope = await resolveEnvironment(req, res);
      if (!scope) return;
      const integration = await WebsiteIntegration.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: req.params.integrationId
      }).lean();
      if (!integration) return res.status(404).json({ error: 'Connection not found.' });
      const grants = await WebsiteCapabilityGrant.find({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: integration.integrationId
      }).lean();
      res.json({ connection: publicIntegration(integration), capabilities: grants.map(publicCapability) });
    } catch (error) {
      next(error);
    }
  });

  r.patch('/websites/:websiteId/environments/:environmentId/connections/:integrationId', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveEnvironment(req, res);
      if (!scope) return;
      const input = updateSchema.parse(req.body);
      const current = await WebsiteIntegration.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: req.params.integrationId,
        status: { $ne: 'revoked' }
      }).lean();
      if (!current) return res.status(404).json({ error: 'Active connection not found.' });

      const updates = { updatedBy: req.user._id };
      if (input.displayName !== undefined) updates.displayName = input.displayName;
      if (input.config !== undefined) updates.config = input.config;
      if (input.credentialKeyName !== undefined) updates.credentialKeyName = input.credentialKeyName;
      if (input.baseUrl !== undefined) {
        const allowInsecure = Boolean(req.app?.locals?.allowInsecureConnectorHttp && process.env.NODE_ENV !== 'production');
        try {
          updates.baseUrl = validateApiBaseUrl(input.baseUrl, { allowInsecureHttp: allowInsecure }).href.replace(/\/+$/, '');
        } catch (err) {
          return res.status(400).json({ error: err.message, code: err.code || 'ENDPOINT_BLOCKED' });
        }
        updates.status = 'pending_authorization';
      }
      if (input.authMethod !== undefined) {
        updates.authMethod = input.authMethod;
        updates.status = 'pending_authorization';
      }

      const updated = await WebsiteIntegration.findOneAndUpdate(
        { owner: scope.website.owner, websiteId: scope.website.websiteId, environmentId: scope.environment.environmentId, integrationId: current.integrationId },
        { $set: updates },
        { new: true }
      );
      res.json({ connection: publicIntegration(updated) });
    } catch (error) {
      next(error);
    }
  });

  r.post('/websites/:websiteId/environments/:environmentId/connections/:integrationId/verify', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveEnvironment(req, res);
      if (!scope) return;
      const integration = await WebsiteIntegration.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: req.params.integrationId
      }).lean();
      if (!integration) return res.status(404).json({ error: 'Connection not found.' });
      if (integration.status === 'revoked' || integration.status === 'disabled') {
        return res.status(409).json({ error: 'Revoked or disabled connections cannot be verified.' });
      }
      const adapter = connectorManager.forIntegration(integration.provider);
      if (!adapter) return res.status(400).json({ error: 'Provider adapter is not available.' });

      const secretResolver = () => resolveActiveCredentialSecret({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationKey: integration.integrationKey,
        keyName: integration.credentialKeyName || 'primary'
      });

      const httpClient = apiHttpClientFactory(req);
      const startedAt = Date.now();
      const result = await adapter.verifyReadCapabilities({ integration, secretResolver, httpClient });
      const now = new Date();

      const updated = await WebsiteIntegration.findOneAndUpdate(
        { owner: scope.website.owner, websiteId: scope.website.websiteId, environmentId: scope.environment.environmentId, integrationId: integration.integrationId },
        {
          $set: {
            status: result.status,
            lastVerifiedAt: now,
            lastErrorCategory: result.errorCategory || null,
            providerIdentity: result.providerIdentity || {},
            updatedBy: req.user._id
          }
        },
        { new: true }
      );

      const savedGrants = [];
      for (const cap of result.capabilities || []) {
        const grant = await WebsiteCapabilityGrant.findOneAndUpdate(
          {
            owner: scope.website.owner,
            websiteId: scope.website.websiteId,
            environmentId: scope.environment.environmentId,
            integrationId: integration.integrationId,
            capability: cap.capability,
            access: cap.access
          },
          {
            $set: {
              owner: scope.website.owner,
              websiteId: scope.website.websiteId,
              environmentId: scope.environment.environmentId,
              integrationId: integration.integrationId,
              capability: cap.capability,
              access: cap.access,
              status: cap.status,
              evidenceSummary: String(cap.evidenceSummary || '').slice(0, 300),
              adapterVersion: adapter.adapterVersion,
              verifiedAt: now
            }
          },
          { upsert: true, new: true }
        );
        savedGrants.push(publicCapability(grant));
      }

      await WebsiteConnection.create({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        method: 'authorized',
        status: result.status === 'connected' ? 'connected' : (result.status === 'partial' ? 'connected' : 'failed'),
        verifiedUrl: integration.baseUrl,
        errorCode: result.errorCategory || undefined,
        lastVerifiedAt: now
      });

      await SystemLog.create({
        actor: req.user._id,
        action: 'website_connection.verified',
        targetType: 'WebsiteIntegration',
        targetId: integration.integrationId,
        details: {
          websiteId: scope.website.websiteId,
          environmentId: scope.environment.environmentId,
          provider: integration.provider,
          status: result.status,
          durationMs: Date.now() - startedAt
        }
      });

      res.json({
        connection: publicIntegration(updated),
        capabilities: savedGrants,
        elapsedMs: Date.now() - startedAt
      });
    } catch (error) {
      if (error instanceof SafeHttpError) {
        return res.status(400).json({ error: error.message, code: error.code });
      }
      next(error);
    }
  });

  r.get('/websites/:websiteId/environments/:environmentId/connections/:integrationId/capabilities', authenticate, async (req, res, next) => {
    try {
      const scope = await resolveEnvironment(req, res);
      if (!scope) return;
      const grants = await WebsiteCapabilityGrant.find({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: req.params.integrationId
      }).lean();
      res.json({ capabilities: grants.map(publicCapability) });
    } catch (error) {
      next(error);
    }
  });

  r.post('/websites/:websiteId/environments/:environmentId/connections/:integrationId/disconnect', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveEnvironment(req, res);
      if (!scope) return;
      const integration = await WebsiteIntegration.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: req.params.integrationId
      }).lean();
      if (!integration) return res.status(404).json({ error: 'Connection not found.' });

      const adapter = connectorManager.forIntegration(integration.provider);
      let remoteOutcome = { remoteRevoked: false, note: 'Local connection disconnected.' };
      if (adapter) {
        const secretResolver = () => resolveActiveCredentialSecret({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environment.environmentId,
          integrationKey: integration.integrationKey,
          keyName: integration.credentialKeyName || 'primary'
        });
        remoteOutcome = await adapter.disconnect({ integration, secretResolver, httpClient: apiHttpClientFactory(req) });
      }

      const now = new Date();
      const updated = await WebsiteIntegration.findOneAndUpdate(
        { owner: scope.website.owner, websiteId: scope.website.websiteId, environmentId: scope.environment.environmentId, integrationId: integration.integrationId },
        { $set: { status: 'revoked', revokedAt: now, updatedBy: req.user._id } },
        { new: true }
      );
      await WebsiteCapabilityGrant.updateMany(
        { owner: scope.website.owner, websiteId: scope.website.websiteId, environmentId: scope.environment.environmentId, integrationId: integration.integrationId },
        { $set: { status: 'revoked', verifiedAt: now } }
      );
      await SystemLog.create({
        actor: req.user._id,
        action: 'website_connection.disconnected',
        targetType: 'WebsiteIntegration',
        targetId: integration.integrationId,
        details: { websiteId: scope.website.websiteId, environmentId: scope.environment.environmentId, remoteRevoked: remoteOutcome.remoteRevoked }
      });

      res.json({ connection: publicIntegration(updated), ...remoteOutcome });
    } catch (error) {
      next(error);
    }
  });

  r.delete('/websites/:websiteId/environments/:environmentId/connections/:integrationId', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveEnvironment(req, res);
      if (!scope) return;
      const filter = {
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: req.params.integrationId
      };
      const existing = await WebsiteIntegration.findOne(filter).lean();
      if (!existing) return res.status(404).json({ error: 'Connection not found.' });
      await WebsiteIntegration.deleteOne(filter);
      await WebsiteCapabilityGrant.deleteMany(filter);
      await SystemLog.create({
        actor: req.user._id,
        action: 'website_connection.deleted',
        targetType: 'WebsiteIntegration',
        targetId: existing.integrationId,
        details: { websiteId: scope.website.websiteId, environmentId: scope.environment.environmentId }
      });
      res.json({ deleted: true, integrationId: existing.integrationId });
    } catch (error) {
      next(error);
    }
  });

  r.post('/websites/:websiteId/environments/:environmentId/connections/:integrationId/oauth/start', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveEnvironment(req, res);
      if (!scope) return;
      const integration = await WebsiteIntegration.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: req.params.integrationId
      }).lean();
      if (!integration) return res.status(404).json({ error: 'Connection not found.' });

      const redirectUri = String(req.body?.redirectUri || '').trim();
      if (!redirectUri) return res.status(400).json({ error: 'redirectUri is required.' });
      let parsedRedirect;
      try {
        parsedRedirect = new URL(redirectUri);
      } catch {
        return res.status(400).json({ error: 'Invalid redirectUri.' });
      }
      const allowedOrigins = String(process.env.CLIENT_ORIGIN || 'http://localhost:5173')
        .split(',')
        .map(s => { try { return new URL(s.trim()).origin; } catch { return null; } })
        .filter(Boolean);
      if (!allowedOrigins.includes(parsedRedirect.origin)) {
        return res.status(400).json({ error: 'Redirect URI origin is not allowlisted.' });
      }

      const state = randomBytes(24).toString('base64url');
      const codeVerifier = randomBytes(32).toString('base64url');
      const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      await OAuthState.create({
        state,
        owner: scope.website.owner,
        userId: req.user._id,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: integration.integrationId,
        provider: integration.provider,
        redirectUri: parsedRedirect.href,
        codeVerifier,
        expiresAt
      });

      res.status(201).json({
        state,
        codeChallenge,
        codeChallengeMethod: 'S256',
        expiresAt
      });
    } catch (error) {
      next(error);
    }
  });

  r.get('/connections/oauth/:provider/callback', authenticate, async (req, res, next) => {
    try {
      const stateParam = String(req.query.state || '').trim();
      const code = String(req.query.code || '').trim();
      if (!stateParam || !code) {
        return res.status(400).json({ error: 'Missing OAuth state or authorization code.' });
      }
      const stateRecord = await OAuthState.findOne({
        state: stateParam,
        provider: req.params.provider,
        userId: req.user._id,
        consumedAt: { $exists: false },
        expiresAt: { $gt: new Date() }
      }).select('+codeVerifier');
      if (!stateRecord) {
        return res.status(400).json({ error: 'OAuth state is invalid, expired, or already used.' });
      }
      stateRecord.consumedAt = new Date();
      await stateRecord.save();
      res.json({
        ok: true,
        provider: stateRecord.provider,
        websiteId: stateRecord.websiteId,
        environmentId: stateRecord.environmentId,
        integrationId: stateRecord.integrationId,
        redirectTo: `/app/websites/${stateRecord.websiteId}`
      });
    } catch (error) {
      next(error);
    }
  });

  return r;
}

export default createWebsiteConnectionsRouter();
