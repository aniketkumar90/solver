import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  Ga4Metric,
  GscMetric,
  OAuthState,
  SystemLog,
  Website,
  WebsiteCredential,
  WebsiteEnvironment,
  WebsiteIntegration
} from '../models/index.js';
import { allowRoles, authenticate } from '../middleware/auth.js';
import { websiteAccessFilter } from '../integrations/website-connectors/security/access.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';
import {
  createWebsiteCredential,
  resolveActiveCredentialSecret,
  revokeWebsiteCredential,
  updateWebsiteCredential
} from '../integrations/website-connectors/credential-service.js';
import {
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  getGoogleOAuthConfig,
  GOOGLE_SCOPES,
  refreshGoogleToken,
  revokeGoogleToken
} from '../integrations/google/google-oauth.js';
import {
  fetchGa4Properties,
  fetchGscProperties,
  syncGa4OrganicReport,
  syncGscSearchAnalytics
} from '../integrations/google/google-sync.js';

function handleGoogleApiError(res, error, next) {
  if (error?.name === 'CredentialVaultError') {
    return res.status(401).json({
      error: 'Google OAuth credential could not be decrypted. Please disconnect and reconnect Google Search Console.',
      code: 'AUTHENTICATION_FAILED'
    });
  }
  if (error?.code === 'SCOPE_MISSING') {
    return res.status(403).json({
      error: `${error.message || 'Google API permission denied.'} Enable Google Search Console API, Google Analytics Admin API, and Google Analytics Data API in Google Cloud Console.`,
      code: 'SCOPE_MISSING'
    });
  }
  if (error?.code === 'AUTHENTICATION_FAILED') {
    return res.status(401).json({
      error: 'Google OAuth token expired or revoked. Please disconnect and reconnect Google Search Console.',
      code: 'AUTHENTICATION_FAILED'
    });
  }
  if (error?.code === 'PROVIDER_UNAVAILABLE') {
    return res.status(502).json({ error: error.message || 'Google API request failed.', code: 'PROVIDER_UNAVAILABLE' });
  }
  return next(error);
}

const writeRoles = allowRoles('website_manager', 'super_admin');

async function resolveWebsiteAndProdEnv(req, res) {
  const website = await Website.findOne({
    ...websiteAccessFilter(req.user, req.params.websiteId),
    archivedAt: { $exists: false },
    removedAt: { $exists: false }
  });
  if (!website) {
    res.status(404).json({ error: 'Website not found.' });
    return null;
  }
  const env = await WebsiteEnvironment.findOne({
    owner: website.owner,
    websiteId: website.websiteId,
    environmentKey: 'production',
    status: { $ne: 'removed' }
  }).lean();
  const environmentId = env?.environmentId || 'ENV-PROD';
  return { website, environmentId };
}

export function createGoogleIntegrationsRouter({
  apiHttpClientFactory = () => new SafeApiHttpClient()
} = {}) {
  const r = Router();

  r.get('/integrations/google/status', authenticate, (req, res) => {
    const cfg = getGoogleOAuthConfig();
    res.json({ configured: cfg.configured, pendingExternalCredentials: cfg.pendingExternalCredentials });
  });

  r.get('/websites/:websiteId/google/status', authenticate, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const cfg = getGoogleOAuthConfig();
      const [cred, integration] = await Promise.all([
        WebsiteCredential.findOne({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environmentId,
          integrationKey: 'google-oauth',
          keyName: 'access_token',
          status: 'active'
        }).lean(),
        WebsiteIntegration.findOne({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environmentId,
          integrationKey: 'google-oauth'
        }).lean()
      ]);
      res.json({
        oauthConfigured: cfg.configured,
        pendingExternalCredentials: cfg.pendingExternalCredentials,
        connected: Boolean(cred),
        status: integration?.status || (cred ? 'connected' : 'not_configured'),
        lastVerifiedAt: integration?.lastVerifiedAt || null
      });
    } catch (error) {
      next(error);
    }
  });

  r.post('/websites/:websiteId/google/oauth/start', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const redirectUri = String(req.body?.redirectUri || 'http://localhost:5173/app/search-console').trim();
      let parsed;
      try { parsed = new URL(redirectUri); } catch { return res.status(400).json({ error: 'Invalid redirectUri.' }); }
      const allowedOrigins = String(process.env.CLIENT_ORIGIN || 'http://localhost:5173')
        .split(',')
        .map(s => { try { return new URL(s.trim()).origin; } catch { return null; } })
        .filter(Boolean);
      if (!allowedOrigins.includes(parsed.origin)) {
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
        environmentId: scope.environmentId,
        integrationId: 'google-oauth',
        provider: 'google_gsc',
        redirectUri: parsed.href,
        codeVerifier,
        expiresAt
      });

      const cfg = getGoogleOAuthConfig();
      if (!cfg.configured) {
        return res.status(503).json({
          error: 'Google OAuth client credentials are not configured on the server.',
          code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
          pendingExternalCredentials: true,
          state,
          codeChallenge,
          expiresAt
        });
      }

      const authorizationUrl = buildGoogleAuthUrl({ state, codeChallenge, redirectUri: parsed.href, scopes: GOOGLE_SCOPES });
      res.status(201).json({ authorizationUrl, state, codeChallenge, expiresAt });
    } catch (error) {
      next(error);
    }
  });

  r.post('/websites/:websiteId/google/oauth/exchange', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const input = z.object({ state: z.string().min(8), code: z.string().min(4) }).strict().parse(req.body);
      const stateRecord = await OAuthState.findOne({
        state: input.state,
        websiteId: scope.website.websiteId,
        userId: req.user._id,
        consumedAt: { $exists: false },
        expiresAt: { $gt: new Date() }
      }).select('+codeVerifier');
      if (!stateRecord) {
        return res.status(400).json({ error: 'OAuth state is invalid, expired, or already used.' });
      }
      stateRecord.consumedAt = new Date();
      await stateRecord.save();

      const tokens = await exchangeGoogleCode({
        code: input.code,
        codeVerifier: stateRecord.codeVerifier,
        redirectUri: stateRecord.redirectUri,
        httpClient: apiHttpClientFactory(req)
      });

      const existingAccess = await WebsiteCredential.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environmentId,
        integrationKey: 'google-oauth',
        keyName: 'access_token',
        status: { $in: ['active', 'disabled'] }
      }).lean();

      if (existingAccess) {
        await updateWebsiteCredential({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environmentId,
          credentialId: existingAccess.credentialId,
          value: tokens.access_token,
          actor: req.user._id
        });
      } else {
        await createWebsiteCredential({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environmentId,
          integrationKey: 'google-oauth',
          keyName: 'access_token',
          credentialType: 'oauth_access_token',
          value: tokens.access_token,
          actor: req.user._id
        });
      }

      if (tokens.refresh_token) {
        const existingRefresh = await WebsiteCredential.findOne({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environmentId,
          integrationKey: 'google-oauth',
          keyName: 'refresh_token',
          status: { $in: ['active', 'disabled'] }
        }).lean();
        if (existingRefresh) {
          await updateWebsiteCredential({
            owner: scope.website.owner,
            websiteId: scope.website.websiteId,
            environmentId: scope.environmentId,
            credentialId: existingRefresh.credentialId,
            value: tokens.refresh_token,
            actor: req.user._id
          });
        } else {
          await createWebsiteCredential({
            owner: scope.website.owner,
            websiteId: scope.website.websiteId,
            environmentId: scope.environmentId,
            integrationKey: 'google-oauth',
            keyName: 'refresh_token',
            credentialType: 'oauth_refresh_token',
            value: tokens.refresh_token,
            actor: req.user._id
          });
        }
      }

      await WebsiteIntegration.findOneAndUpdate(
        { owner: scope.website.owner, websiteId: scope.website.websiteId, environmentId: scope.environmentId, integrationKey: 'google-oauth' },
        {
          $set: {
            integrationId: `INT-GOOGLE-${randomUUID().slice(0, 8)}`,
            provider: 'google_gsc',
            displayName: 'Google Search Console & GA4',
            baseUrl: 'https://www.googleapis.com',
            authMethod: 'oauth2',
            credentialKeyName: 'access_token',
            status: 'connected',
            lastVerifiedAt: new Date(),
            updatedBy: req.user._id
          },
          $setOnInsert: { createdBy: req.user._id }
        },
        { upsert: true, new: true }
      );

      await SystemLog.create({
        actor: req.user._id,
        action: 'google_oauth.connected',
        targetType: 'Website',
        targetId: scope.website.websiteId,
        details: { scopes: GOOGLE_SCOPES }
      });

      res.json({ connected: true, status: 'connected' });
    } catch (error) {
      if (error?.code === 'GOOGLE_OAUTH_NOT_CONFIGURED') return res.status(503).json({ error: error.message, code: error.code });
      if (error?.code === 'GOOGLE_OAUTH_EXCHANGE_FAILED') return res.status(400).json({ error: error.message, code: error.code });
      next(error);
    }
  });

  r.post('/websites/:websiteId/google/oauth/refresh', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const refresh = await resolveActiveCredentialSecret({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environmentId,
        integrationKey: 'google-oauth',
        keyName: 'refresh_token'
      });
      if (!refresh?.value) return res.status(404).json({ error: 'No active Google refresh token in Vault.' });
      const tokens = await refreshGoogleToken({ refreshToken: refresh.value, httpClient: apiHttpClientFactory(req) });
      const accessCred = await WebsiteCredential.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environmentId,
        integrationKey: 'google-oauth',
        keyName: 'access_token',
        status: 'active'
      }).lean();
      if (accessCred) {
        await updateWebsiteCredential({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environmentId,
          credentialId: accessCred.credentialId,
          value: tokens.access_token,
          actor: req.user._id
        });
      }
      res.json({ refreshed: true });
    } catch (error) {
      if (error?.code === 'GOOGLE_OAUTH_NOT_CONFIGURED') return res.status(503).json({ error: error.message, code: error.code });
      next(error);
    }
  });

  r.post('/websites/:websiteId/google/oauth/revoke', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const access = await resolveActiveCredentialSecret({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environmentId,
        integrationKey: 'google-oauth',
        keyName: 'access_token'
      }).catch(() => null);

      const remote = access?.value ? await revokeGoogleToken({ token: access.value, httpClient: apiHttpClientFactory(req) }) : { remoteRevoked: false };
      const creds = await WebsiteCredential.find({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environmentId,
        integrationKey: 'google-oauth',
        status: { $in: ['active', 'disabled'] }
      }).lean();
      for (const c of creds) {
        await revokeWebsiteCredential({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environmentId,
          credentialId: c.credentialId,
          actor: req.user._id
        });
      }
      await WebsiteIntegration.findOneAndUpdate(
        { owner: scope.website.owner, websiteId: scope.website.websiteId, environmentId: scope.environmentId, integrationKey: 'google-oauth' },
        { $set: { status: 'revoked', revokedAt: new Date(), updatedBy: req.user._id } }
      );
      if (GscMetric.db?.readyState === 1) {
        await Promise.all([
          GscMetric.deleteMany({ owner: scope.website.owner, websiteId: scope.website.websiteId }),
          Ga4Metric.deleteMany({ owner: scope.website.owner, websiteId: scope.website.websiteId })
        ]);
      }
      res.json({ revoked: true, remoteRevoked: remote.remoteRevoked });
    } catch (error) {
      next(error);
    }
  });

  async function withGoogleAccessToken(scope, req, fn) {
    const httpClient = apiHttpClientFactory(req);
    const access = await resolveActiveCredentialSecret({
      owner: scope.website.owner,
      websiteId: scope.website.websiteId,
      environmentId: scope.environmentId,
      integrationKey: 'google-oauth',
      keyName: 'access_token'
    });
    if (!access?.value) {
      return { notConnected: true };
    }
    try {
      return { data: await fn(access.value, httpClient) };
    } catch (error) {
      if (error?.code !== 'AUTHENTICATION_FAILED') throw error;
      const refresh = await resolveActiveCredentialSecret({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environmentId,
        integrationKey: 'google-oauth',
        keyName: 'refresh_token'
      }).catch(() => null);
      if (!refresh?.value || !getGoogleOAuthConfig().configured) throw error;
      const refreshed = await refreshGoogleToken({ refreshToken: refresh.value, httpClient });
      await updateWebsiteCredential({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environmentId,
        credentialId: access.credentialId,
        value: refreshed.access_token,
        actor: req.user._id
      });
      return { data: await fn(refreshed.access_token, httpClient) };
    }
  }

  r.get('/websites/:websiteId/google/gsc/properties', authenticate, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const out = await withGoogleAccessToken(scope, req, (accessToken, httpClient) =>
        fetchGscProperties({ accessToken, httpClient })
      );
      if (out.notConnected) return res.status(409).json({ error: 'Google OAuth connection is not active.', code: 'GOOGLE_NOT_CONNECTED' });
      res.json({ properties: out.data });
    } catch (error) {
      handleGoogleApiError(res, error, next);
    }
  });

  r.post('/websites/:websiteId/google/gsc/sync', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const input = z.object({
        propertyUrl: z.string().min(1).max(300),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
      }).strict().parse(req.body);
      const out = await withGoogleAccessToken(scope, req, (accessToken, httpClient) =>
        syncGscSearchAnalytics({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          ...input,
          accessToken,
          httpClient
        })
      );
      if (out.notConnected) return res.status(409).json({ error: 'Google OAuth connection is not active.', code: 'GOOGLE_NOT_CONNECTED' });
      const result = out.data;
      await SystemLog.create({
        actor: req.user._id,
        action: 'google_gsc.synced',
        targetType: 'Website',
        targetId: scope.website.websiteId,
        details: { propertyUrl: input.propertyUrl, ...result }
      });
      res.json(result);
    } catch (error) {
      handleGoogleApiError(res, error, next);
    }
  });

  r.get('/websites/:websiteId/google/ga4/properties', authenticate, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const out = await withGoogleAccessToken(scope, req, (accessToken, httpClient) =>
        fetchGa4Properties({ accessToken, httpClient })
      );
      if (out.notConnected) return res.status(409).json({ error: 'Google OAuth connection is not active.', code: 'GOOGLE_NOT_CONNECTED' });
      res.json({ properties: out.data });
    } catch (error) {
      handleGoogleApiError(res, error, next);
    }
  });

  r.post('/websites/:websiteId/google/ga4/sync', authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveWebsiteAndProdEnv(req, res);
      if (!scope) return;
      const input = z.object({
        propertyId: z.string().min(1).max(120),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
      }).strict().parse(req.body);
      const out = await withGoogleAccessToken(scope, req, (accessToken, httpClient) =>
        syncGa4OrganicReport({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          ...input,
          accessToken,
          httpClient
        })
      );
      if (out.notConnected) return res.status(409).json({ error: 'Google OAuth connection is not active.', code: 'GOOGLE_NOT_CONNECTED' });
      const result = out.data;
      await SystemLog.create({
        actor: req.user._id,
        action: 'google_ga4.synced',
        targetType: 'Website',
        targetId: scope.website.websiteId,
        details: { propertyId: input.propertyId, ...result }
      });
      res.json(result);
    } catch (error) {
      handleGoogleApiError(res, error, next);
    }
  });

  return r;
}

export default createGoogleIntegrationsRouter();
