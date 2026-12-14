import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  OAuthState,
  SystemLog,
  Website,
  WebsiteCredential,
  WebsiteIntegration,
  WebsiteSetting
} from '../models/index.js';
import { allowRoles, authenticate } from '../middleware/auth.js';
import { websiteAccessFilter } from '../integrations/website-connectors/security/access.js';
import { ConnectorManager } from '../integrations/website-connectors/connector-manager/index.js';
import { createWebsiteCredential, resolveActiveCredentialSecret } from '../integrations/website-connectors/credential-service.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';
import { generateNewBlogPost } from '../seo/ai-writer.js';
import {
  buildCanvaAuthorizeUrl,
  buildCanvaPkcePair,
  getCanvaUserProfile,
  exchangeCanvaCode,
  generateCanvaFeaturedWebp,
  isCanvaConfigured
} from '../integrations/canva/canva-client.js';
import { requestCrawlAfterPublish } from '../integrations/google/google-indexing.js';

const router = Router();
const writeRoles = allowRoles('website_manager', 'super_admin');
const connectorManager = new ConnectorManager();

const generateSchema = z.object({
  topic: z.string().trim().min(2).max(200),
  category: z.string().trim().max(80).default('University'),
  focusKeyword: z.string().trim().max(120).optional(),
  generateCanvaImage: z.boolean().default(true),
  brandTemplateId: z.string().trim().max(120).optional(),
  designId: z.string().trim().max(120).optional()
}).strict();

const publishSchema = z.object({
  title: z.string().trim().min(3).max(200),
  slug: z.string().trim().min(2).max(160),
  metaTitle: z.string().trim().max(120).optional(),
  metaDescription: z.string().trim().max(220).optional(),
  focusKeyword: z.string().trim().max(120).optional(),
  category: z.string().trim().max(80).optional(),
  content: z.string().min(50),
  featuredImage: z.string().max(1_500_000).optional(),
  publish: z.boolean().default(false)
}).strict();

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

router.get('/websites/:websiteId/canva/status', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const setting = await WebsiteSetting.findOne({ owner: website.owner, websiteId: website.websiteId }).lean();
    const canvaCfg = setting?.configuration?.canva || {};
    const cred = await WebsiteCredential.findOne({
      owner: website.owner,
      websiteId: website.websiteId,
      environmentId: 'GLOBAL',
      integrationKey: 'canva',
      keyName: 'access_token',
      status: 'active'
    }).lean();
    res.json({
      configuredOnServer: isCanvaConfigured(),
      connected: Boolean(cred),
      accountName: canvaCfg.accountName || '',
      brandTemplateId: canvaCfg.brandTemplateId || '',
      connectedAt: canvaCfg.connectedAt || null
    });
  } catch (error) {
    next(error);
  }
});

router.get('/websites/:websiteId/canva/oauth/start', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    if (!isCanvaConfigured()) {
      return res.status(400).json({ error: 'CANVA_CLIENT_ID and CANVA_CLIENT_SECRET are not configured on solver-api yet.' });
    }
    const { verifier, challenge } = buildCanvaPkcePair();
    const state = randomUUID();
    const redirectUri = `${req.protocol}://${req.get('host')}/api/canva/oauth/callback`;
    await OAuthState.create({
      state,
      owner: website.owner,
      userId: req.user._id,
      websiteId: website.websiteId,
      environmentId: 'GLOBAL',
      integrationId: 'CANVA-GLOBAL',
      provider: 'canva',
      redirectUri,
      codeVerifier: verifier,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000)
    });
    const url = buildCanvaAuthorizeUrl({
      clientId: process.env.CANVA_CLIENT_ID,
      redirectUri,
      state,
      codeChallenge: challenge
    });
    res.json({ url });
  } catch (error) {
    next(error);
  }
});

router.get('/canva/oauth/callback', async (req, res, next) => {
  try {
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    const oauthError = String(req.query.error || '');
    const clientOrigin = String(process.env.CLIENT_ORIGIN || 'https://solver-client-iota.vercel.app').split(',')[0].trim();
    if (oauthError) return res.redirect(`${clientOrigin}/app/canva?canva=error&reason=${encodeURIComponent(oauthError)}`);
    if (!code || !state) return res.redirect(`${clientOrigin}/app/canva?canva=error`);

    const oauth = await OAuthState.findOne({ state, provider: 'canva', consumedAt: { $exists: false }, expiresAt: { $gt: new Date() } }).select('+codeVerifier').lean();
    if (!oauth) return res.redirect(`${clientOrigin}/app/canva?canva=expired`);
    await OAuthState.updateOne({ _id: oauth._id }, { $set: { consumedAt: new Date() } });

    const tokenData = await exchangeCanvaCode({
      code,
      codeVerifier: oauth.codeVerifier,
      redirectUri: oauth.redirectUri
    });

    await createWebsiteCredential({
      owner: oauth.owner,
      websiteId: oauth.websiteId,
      environmentId: 'GLOBAL',
      integrationKey: 'canva',
      keyName: 'access_token',
      credentialType: 'oauth_access_token',
      value: tokenData.access_token,
      actor: oauth.userId
    });

    const profile = await getCanvaUserProfile({ accessToken: tokenData.access_token }).catch(() => null);
    const existing = await WebsiteSetting.findOne({ owner: oauth.owner, websiteId: oauth.websiteId }).lean();
    const nextConfig = {
      ...(existing?.configuration || { seo: {}, connector: { status: 'setup_required' }, automation: { enabled: false } }),
      canva: {
        ...(existing?.configuration?.canva || {}),
        accountName: profile?.display_name || existing?.configuration?.canva?.accountName || '',
        connectedAt: new Date().toISOString()
      }
    };
    await WebsiteSetting.findOneAndUpdate(
      { owner: oauth.owner, websiteId: oauth.websiteId },
      { $set: { owner: oauth.owner, websiteId: oauth.websiteId, configuration: nextConfig } },
      { upsert: true }
    );
    res.redirect(`${clientOrigin}/app/canva?canva=connected`);
  } catch (error) {
    next(error);
  }
});

router.post('/websites/:websiteId/blog-writer/generate', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = generateSchema.parse(req.body || {});
    const setting = await WebsiteSetting.findOne({ owner: website.owner, websiteId: website.websiteId }).lean();
    const aiRules = setting?.configuration?.aiRules || null;

    const integration = await WebsiteIntegration.findOne({
      owner: website.owner,
      websiteId: website.websiteId,
      provider: { $in: ['solver_connector', 'wordpress', 'shopify', 'wix', 'webflow', 'custom_rest', 'custom_graphql'] },
      status: { $in: ['connected', 'partial'] }
    }).sort({ updatedAt: -1 }).lean();

    let internalLinks = [];
    if (integration) {
      const adapter = connectorManager.forIntegration(integration.provider);
      if (adapter) {
        const httpClient = new SafeApiHttpClient({ timeoutMs: 15000 });
        const secretResolver = async () => {
          if (integration.authMethod === 'none') return null;
          const cred = await WebsiteCredential.findOne({
            owner: website.owner, websiteId: website.websiteId, environmentId: integration.environmentId, status: 'active'
          }).sort({ updatedAt: -1 }).lean();
          if (!cred) return null;
          return resolveActiveCredentialSecret({
            owner: website.owner, websiteId: website.websiteId, environmentId: cred.environmentId, integrationKey: cred.integrationKey, keyName: cred.keyName
          });
        };
        const list = await adapter.readContentList({ integration, secretResolver, httpClient, contentType: 'posts' }).catch(() => []);
        internalLinks = (Array.isArray(list) ? list : []).filter(x => String(x.status || '').toLowerCase() === 'published').slice(0, 20);
      }
    }

    const draft = await generateNewBlogPost({
      topic: input.topic,
      category: input.category,
      focusKeyword: input.focusKeyword || input.topic,
      internalLinks,
      siteBaseUrl: website.url,
      aiRules
    });

    let featuredImageWebp = null;
    let canvaWarning = null;
    if (input.generateCanvaImage) {
      const brandTemplateId = input.brandTemplateId || setting?.configuration?.canva?.brandTemplateId || '';
      const designId = input.designId || '';
      const canvaCred = await resolveActiveCredentialSecret({
        owner: website.owner, websiteId: website.websiteId, environmentId: 'GLOBAL', integrationKey: 'canva', keyName: 'access_token'
      }).catch(() => null);

      if (!canvaCred?.value) {
        canvaWarning = 'Canva is not connected yet. Connect Canva above to auto-generate & convert featured image to WebP.';
      } else if (!brandTemplateId && !designId) {
        canvaWarning = 'Enter a Canva Brand Template ID or Design ID to generate the WebP featured image.';
      } else {
        try {
          if (input.brandTemplateId && setting) {
            await WebsiteSetting.updateOne(
              { _id: setting._id },
              { $set: { 'configuration.canva.brandTemplateId': input.brandTemplateId } }
            );
          }
          const img = await generateCanvaFeaturedWebp({
            accessToken: canvaCred.value,
            brandTemplateId,
            designId,
            title: draft.title,
            subtitle: draft.focusKeyword
          });
          featuredImageWebp = img.base64DataUrl;
        } catch (err) {
          canvaWarning = err.message || 'Canva image generation failed.';
        }
      }
    }

    res.json({ ok: true, draft, featuredImageWebp, canvaWarning });
  } catch (error) {
    next(error);
  }
});

router.post('/websites/:websiteId/blog-writer/publish', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = publishSchema.parse(req.body || {});
    const integration = await WebsiteIntegration.findOne({
      owner: website.owner,
      websiteId: website.websiteId,
      provider: { $in: ['solver_connector', 'wordpress', 'shopify', 'wix', 'webflow', 'custom_rest', 'custom_graphql'] },
      status: { $in: ['connected', 'partial'] }
    }).sort({ updatedAt: -1 }).lean();
    if (!integration) return res.status(400).json({ error: 'Connect your website first before publishing.' });

    const adapter = connectorManager.forIntegration(integration.provider);
    if (!adapter) return res.status(400).json({ error: 'Connector adapter unavailable.' });
    const httpClient = new SafeApiHttpClient({ timeoutMs: 20000 });
    const secretResolver = async () => {
      if (integration.authMethod === 'none') return null;
      const cred = await WebsiteCredential.findOne({
        owner: website.owner, websiteId: website.websiteId, environmentId: integration.environmentId, status: 'active'
      }).sort({ updatedAt: -1 }).lean();
      if (!cred) return null;
      return resolveActiveCredentialSecret({
        owner: website.owner, websiteId: website.websiteId, environmentId: cred.environmentId, integrationKey: cred.integrationKey, keyName: cred.keyName
      });
    };

    const todayIso = new Date().toISOString();
    const applyRes = await adapter.applyApprovedChange({
      integration,
      secretResolver,
      httpClient,
      proposal: {
        action: 'create_draft',
        remoteContentType: 'posts',
        remoteId: '',
        proposedFields: {
          title: input.title,
          slug: input.slug,
          metaTitle: input.metaTitle || input.title,
          metaDescription: input.metaDescription || '',
          focusKeyword: input.focusKeyword || input.title,
          category: input.category || 'University',
          content: input.content,
          ...(input.featuredImage ? { featuredImage: input.featuredImage } : {}),
          status: input.publish ? 'Published' : 'Draft',
          publishDate: todayIso
        }
      }
    });

    if (input.publish && integration.baseUrl) {
      const cleanSlug = String(input.slug || '').replace(/^\/?blog\/?/i, '');
      await requestCrawlAfterPublish({
        owner: website.owner,
        websiteId: website.websiteId,
        websiteUrl: integration.baseUrl,
        publishedUrl: `${String(integration.baseUrl).replace(/\/+$/, '')}/blog/${cleanSlug}`,
        httpClient
      }).catch(() => {});
    }

    await SystemLog.create({
      actor: req.user._id,
      action: input.publish ? 'blog_writer.published' : 'blog_writer.draft_saved',
      targetType: 'Website',
      targetId: website.websiteId,
      details: { title: input.title, remoteId: applyRes.remoteId }
    });

    res.json({ ok: true, remoteId: applyRes.remoteId, status: input.publish ? 'Published' : 'Draft' });
  } catch (error) {
    next(error);
  }
});

export default router;
