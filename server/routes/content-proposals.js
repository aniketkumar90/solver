import { randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  Backup,
  ContentChangeProposal,
  ContentOperation,
  ContentVersion,
  GscMetric,
  SeoRecommendation,
  SystemLog,
  UpdateHistory,
  Website,
  WebsiteEnvironment,
  WebsiteIntegration,
  WebsiteSetting
} from '../models/index.js';
import { buildDeterministicSeoFix } from '../seo/optimizer.js';
import { generateAiPostOptimization } from '../seo/ai-writer.js';
import { requestCrawlAfterPublish } from '../integrations/google/google-indexing.js';
import { allowRoles, authenticate } from '../middleware/auth.js';
import { websiteAccessFilter } from '../integrations/website-connectors/security/access.js';
import { ConnectorManager } from '../integrations/website-connectors/connector-manager/index.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';
import { resolveActiveCredentialSecret } from '../integrations/website-connectors/credential-service.js';
import { CredentialVaultError } from '../integrations/website-connectors/security/credential-vault.js';
import { SafeHttpError } from '../integrations/website-connectors/security/safe-http.js';
import { computeFieldDiff, computeSnapshotHash } from '../integrations/website-connectors/adapters/proposal-helpers.js';

function handleProposalError(error, res, next) {
  if (error?.code === 'UNSUPPORTED') return res.status(400).json({ error: error.message, code: 'UNSUPPORTED' });
  if (error instanceof SafeHttpError) return res.status(400).json({ error: error.message, code: error.code || 'ENDPOINT_BLOCKED' });
  if (error instanceof CredentialVaultError) return res.status(503).json({ error: 'Credential vault is not available.', code: 'CREDENTIAL_VAULT_UNAVAILABLE' });
  return next(error);
}

const writeRoles = allowRoles('website_manager', 'super_admin');
const actionEnum = z.enum(['create_draft', 'update_draft', 'update_seo_meta', 'publish', 'schedule', 'unpublish', 'delete']);
const PUBLICATION_SENSITIVE_ACTIONS = new Set(['publish', 'schedule', 'unpublish', 'delete']);

const proposalSchema = z.object({
  remoteContentType: z.string().trim().min(1).max(32).default('posts'),
  remoteId: z.string().trim().max(128).optional().default(''),
  action: actionEnum,
  proposedFields: z.record(z.any())
}).strict();

const approveSchema = z.object({
  confirmAction: actionEnum.optional(),
  snapshotHash: z.string().trim().optional()
}).strict().default({});

const applySchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(128).optional()
}).strict().default({});

function publicProposal(doc) {
  if (!doc) return null;
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    proposalId: p.proposalId,
    integrationId: p.integrationId,
    remoteContentType: p.remoteContentType,
    remoteId: p.remoteId || '',
    action: p.action,
    proposedFields: p.proposedFields,
    beforeSnapshot: p.beforeSnapshot || {},
    remoteRevision: p.remoteRevision || '',
    snapshotHash: p.snapshotHash,
    diffSummary: p.diffSummary || [],
    status: p.status,
    requiresPublicationConfirmation: PUBLICATION_SENSITIVE_ACTIONS.has(p.action),
    requestedBy: p.requestedBy,
    approvedBy: p.approvedBy || null,
    approvedAt: p.approvedAt || null,
    expiresAt: p.expiresAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt
  };
}

function publicOperation(doc) {
  if (!doc) return null;
  const o = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    operationId: o.operationId,
    proposalId: o.proposalId,
    integrationId: o.integrationId,
    idempotencyKey: o.idempotencyKey,
    action: o.action,
    status: o.status,
    remoteContentType: o.remoteContentType,
    remoteId: o.remoteId || '',
    remoteRevisionBefore: o.remoteRevisionBefore || '',
    remoteRevisionAfter: o.remoteRevisionAfter || '',
    verificationResult: o.verificationResult || {},
    rollbackOfOperationId: o.rollbackOfOperationId || null,
    errorCategory: o.errorCategory || null,
    startedAt: o.startedAt,
    completedAt: o.completedAt
  };
}

async function resolveScope(req, res) {
  const website = await Website.findOne({
    ...websiteAccessFilter(req.user, req.params.websiteId),
    archivedAt: { $exists: false },
    removedAt: { $exists: false }
  });
  if (!website) {
    res.status(404).json({ error: 'Website not found.' });
    return null;
  }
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
  const integration = await WebsiteIntegration.findOne({
    owner: website.owner,
    websiteId: website.websiteId,
    environmentId: environment.environmentId,
    integrationId: req.params.integrationId
  }).lean();
  if (!integration) {
    res.status(404).json({ error: 'Connection not found.' });
    return null;
  }
  return { website, environment, integration };
}

function makeSecretResolver(scope) {
  return () => resolveActiveCredentialSecret({
    owner: scope.website.owner,
    websiteId: scope.website.websiteId,
    environmentId: scope.environment.environmentId,
    integrationKey: scope.integration.integrationKey,
    keyName: scope.integration.credentialKeyName || 'primary'
  });
}

export function createContentProposalsRouter({
  connectorManager = new ConnectorManager(),
  apiHttpClientFactory = () => new SafeApiHttpClient()
} = {}) {
  const r = Router();
  const base = '/websites/:websiteId/environments/:environmentId/connections/:integrationId';

  r.get(`${base}/content`, authenticate, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const adapter = connectorManager.forIntegration(scope.integration.provider);
      if (!adapter) return res.status(400).json({ error: 'Provider adapter is not available.' });
      const items = await adapter.readContentList({
        integration: scope.integration,
        secretResolver: makeSecretResolver(scope),
        httpClient: apiHttpClientFactory(req),
        contentType: String(req.query.contentType || 'pages'),
        status: String(req.query.status || 'any')
      });
      res.json({ items });
    } catch (error) {
      return handleProposalError(error, res, next);
    }
  });

  r.get(`${base}/content/:remoteId`, authenticate, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const adapter = connectorManager.forIntegration(scope.integration.provider);
      if (!adapter) return res.status(400).json({ error: 'Provider adapter is not available.' });
      const item = await adapter.readContentDetail({
        integration: scope.integration,
        secretResolver: makeSecretResolver(scope),
        httpClient: apiHttpClientFactory(req),
        contentType: String(req.query.contentType || 'pages'),
        remoteId: req.params.remoteId
      });
      res.json({ item });
    } catch (error) {
      if (error?.code === 'UNSUPPORTED') return res.status(400).json({ error: error.message, code: 'UNSUPPORTED' });
      next(error);
    }
  });

  r.post(`${base}/content/:remoteId/ai-optimize`, authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const body = z.object({
        contentType: z.string().trim().min(1).max(32).default('posts'),
        publish: z.boolean().default(true)
      }).strict().default({}).parse(req.body || {});
      const adapter = connectorManager.forIntegration(scope.integration.provider);
      if (!adapter) return res.status(400).json({ error: 'Provider adapter is not available.' });

      const detail = await adapter.readContentDetail({
        integration: scope.integration,
        secretResolver: makeSecretResolver(scope),
        httpClient: apiHttpClientFactory(req),
        contentType: body.contentType,
        remoteId: req.params.remoteId
      });
      const fields = detail.fields || detail || {};
      const [gscRows, listItems, settingDoc] = await Promise.all([
        GscMetric.find({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          query: { $nin: ['', '__DAILY_TOTAL__'] }
        }).sort({ impressions: -1 }).limit(10).lean(),
        adapter.readContentList({
          integration: scope.integration,
          secretResolver: makeSecretResolver(scope),
          httpClient: apiHttpClientFactory(req),
          contentType: body.contentType
        }).catch(() => []),
        WebsiteSetting.findOne({ owner: scope.website.owner, websiteId: scope.website.websiteId }).lean().catch(() => null)
      ]);
      const gscQueries = [...new Set(gscRows.map(x => x.query).filter(Boolean))];
      const internalLinks = (Array.isArray(listItems) ? listItems : [])
        .filter(x => String(x.status || '').toLowerCase() === 'published' && String(x.remoteId) !== String(req.params.remoteId))
        .slice(0, 30);

      const aiResult = await generateAiPostOptimization({
        item: fields,
        gscQueries,
        internalLinks,
        siteBaseUrl: scope.website.url,
        publish: body.publish,
        aiRules: settingDoc?.configuration?.aiRules || null,
        httpClient: apiHttpClientFactory(req)
      });

      const action = body.publish ? 'publish' : 'update_draft';
      const beforeSnapshot = {
        title: fields.title || detail.title || '',
        metaTitle: fields.metaTitle || '',
        metaDescription: fields.metaDescription || '',
        focusKeyword: fields.focusKeyword || '',
        content: fields.content || '',
        status: fields.status || detail.status || 'draft'
      };
      const diffSummary = computeFieldDiff(beforeSnapshot, aiResult.proposedFields);
      const remoteRevision = String(detail.revision || '');
      const snapshotHash = computeSnapshotHash({
        action,
        remoteContentType: body.contentType,
        remoteId: req.params.remoteId,
        proposedFields: aiResult.proposedFields,
        remoteRevision
      });

      const proposal = await ContentChangeProposal.create({
        proposalId: `PROP-${randomUUID()}`,
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        remoteContentType: body.contentType,
        remoteId: req.params.remoteId,
        action,
        proposedFields: aiResult.proposedFields,
        beforeSnapshot,
        remoteRevision,
        snapshotHash,
        diffSummary,
        status: 'pending_approval',
        requestedBy: req.user._id,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });

      await SystemLog.create({
        actor: req.user._id,
        action: 'content.ai_optimized',
        targetType: 'ContentChangeProposal',
        targetId: proposal.proposalId,
        details: {
          websiteId: scope.website.websiteId,
          remoteId: req.params.remoteId,
          aiProvider: aiResult.aiProvider,
          usedAi: aiResult.usedAi,
          auditScore: aiResult.audit.score
        }
      });

      res.status(201).json({
        proposal: publicProposal(proposal),
        audit: aiResult.audit,
        usedAi: aiResult.usedAi,
        aiProvider: aiResult.aiProvider,
        aiWarning: aiResult.aiWarning,
        summary: aiResult.summary
      });
    } catch (error) {
      return handleProposalError(error, res, next);
    }
  });

  r.get(`${base}/proposals`, authenticate, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const items = await ContentChangeProposal.find({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId
      }).sort({ createdAt: -1 }).lean();
      res.json({ items: items.map(publicProposal) });
    } catch (error) {
      next(error);
    }
  });

  r.post(`${base}/proposals`, authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const input = proposalSchema.parse(req.body);
      const adapter = connectorManager.forIntegration(scope.integration.provider);
      if (!adapter) return res.status(400).json({ error: 'Provider adapter is not available.' });

      let beforeSnapshot = {};
      let remoteRevision = '';
      if (input.action !== 'create_draft') {
        if (!input.remoteId) {
          return res.status(400).json({ error: 'remoteId is required for updates, publishing, or deletion.' });
        }
        const current = await adapter.readContentDetail({
          integration: scope.integration,
          secretResolver: makeSecretResolver(scope),
          httpClient: apiHttpClientFactory(req),
          contentType: input.remoteContentType,
          remoteId: input.remoteId
        });
        beforeSnapshot = current.fields || {};
        remoteRevision = String(current.revision || '');
      }

      const diffSummary = computeFieldDiff(beforeSnapshot, input.proposedFields);
      const snapshotHash = computeSnapshotHash({
        action: input.action,
        remoteContentType: input.remoteContentType,
        remoteId: input.remoteId || '',
        proposedFields: input.proposedFields,
        remoteRevision
      });

      const proposal = await ContentChangeProposal.create({
        proposalId: `PROP-${randomUUID()}`,
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        remoteContentType: input.remoteContentType,
        remoteId: input.remoteId || '',
        action: input.action,
        proposedFields: input.proposedFields,
        beforeSnapshot,
        remoteRevision,
        snapshotHash,
        diffSummary,
        status: 'pending_approval',
        requestedBy: req.user._id,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });

      await SystemLog.create({
        actor: req.user._id,
        action: 'content_proposal.created',
        targetType: 'ContentChangeProposal',
        targetId: proposal.proposalId,
        details: { websiteId: scope.website.websiteId, integrationId: scope.integration.integrationId, action: input.action }
      });

      res.status(201).json({ proposal: publicProposal(proposal) });
    } catch (error) {
      if (error?.code === 'UNSUPPORTED') return res.status(400).json({ error: error.message, code: 'UNSUPPORTED' });
      next(error);
    }
  });

  r.post(`${base}/proposals/from-seo`, authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const recommendationId = String(req.body?.recommendationId || '').trim();
      const remoteContentType = String(req.body?.remoteContentType || 'pages').trim();
      const remoteId = String(req.body?.remoteId || '').trim();
      if (!recommendationId) return res.status(400).json({ error: 'recommendationId is required.' });

      const rec = await SeoRecommendation.findOne({
        _id: recommendationId,
        owner: scope.website.owner,
        websiteId: scope.website.websiteId
      }).lean();
      if (!rec) return res.status(404).json({ error: 'SEO recommendation not found.' });

      const adapter = connectorManager.forIntegration(scope.integration.provider);
      if (!adapter) return res.status(400).json({ error: 'Provider adapter is not available.' });

      let beforeSnapshot = {};
      let remoteRevision = '';
      if (remoteId) {
        const current = await adapter.readContentDetail({
          integration: scope.integration,
          secretResolver: makeSecretResolver(scope),
          httpClient: apiHttpClientFactory(req),
          contentType: remoteContentType,
          remoteId
        });
        beforeSnapshot = current.fields || {};
        remoteRevision = String(current.revision || '');
      }

      const fix = buildDeterministicSeoFix(rec, beforeSnapshot);
      const action = remoteId ? fix.action : 'create_draft';
      const diffSummary = computeFieldDiff(beforeSnapshot, fix.proposedFields);
      const snapshotHash = computeSnapshotHash({
        action,
        remoteContentType,
        remoteId,
        proposedFields: fix.proposedFields,
        remoteRevision
      });

      const proposal = await ContentChangeProposal.create({
        proposalId: `PROP-${randomUUID()}`,
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        remoteContentType,
        remoteId,
        action,
        proposedFields: fix.proposedFields,
        beforeSnapshot,
        remoteRevision,
        snapshotHash,
        diffSummary,
        status: 'pending_approval',
        requestedBy: req.user._id,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });

      await SystemLog.create({
        actor: req.user._id,
        action: 'content_proposal.created_from_seo',
        targetType: 'ContentChangeProposal',
        targetId: proposal.proposalId,
        details: { websiteId: scope.website.websiteId, recommendationId, rationale: fix.rationale }
      });

      res.status(201).json({ proposal: publicProposal(proposal), rationale: fix.rationale, optimizationMode: 'deterministic' });
    } catch (error) {
      if (error?.code === 'UNSUPPORTED') return res.status(400).json({ error: error.message, code: 'UNSUPPORTED' });
      next(error);
    }
  });

  r.get(`${base}/proposals/:proposalId`, authenticate, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const proposal = await ContentChangeProposal.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        proposalId: req.params.proposalId
      }).lean();
      if (!proposal) return res.status(404).json({ error: 'Proposal not found.' });
      res.json({ proposal: publicProposal(proposal) });
    } catch (error) {
      next(error);
    }
  });

  r.post(`${base}/proposals/:proposalId/approve`, authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const input = approveSchema.parse(req.body || {});
      const proposal = await ContentChangeProposal.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        proposalId: req.params.proposalId
      }).lean();
      if (!proposal) return res.status(404).json({ error: 'Proposal not found.' });
      if (proposal.status !== 'pending_approval') {
        return res.status(409).json({ error: `Proposal cannot be approved in status ${proposal.status}.` });
      }
      if (proposal.expiresAt && new Date(proposal.expiresAt) <= new Date()) {
        return res.status(409).json({ error: 'Proposal has expired.' });
      }
      if (PUBLICATION_SENSITIVE_ACTIONS.has(proposal.action)) {
        if (input.confirmAction !== proposal.action || input.snapshotHash !== proposal.snapshotHash) {
          return res.status(400).json({
            error: 'Publication-sensitive actions require confirmAction and snapshotHash matching the exact reviewed proposal.',
            code: 'ACTION_CONFIRMATION_REQUIRED'
          });
        }
      }

      const approvalToken = randomBytes(24).toString('base64url');
      const updated = await ContentChangeProposal.findOneAndUpdate(
        {
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environment.environmentId,
          integrationId: scope.integration.integrationId,
          proposalId: proposal.proposalId,
          status: 'pending_approval'
        },
        {
          $set: {
            status: 'approved',
            approvedBy: req.user._id,
            approvedAt: new Date(),
            approvalToken
          }
        },
        { new: true }
      );
      if (!updated) return res.status(409).json({ error: 'Proposal state changed concurrently.' });

      await SystemLog.create({
        actor: req.user._id,
        action: 'content_proposal.approved',
        targetType: 'ContentChangeProposal',
        targetId: proposal.proposalId,
        details: { websiteId: scope.website.websiteId, action: proposal.action, snapshotHash: proposal.snapshotHash }
      });

      res.json({ proposal: publicProposal(updated) });
    } catch (error) {
      next(error);
    }
  });

  r.patch(`${base}/proposals/:proposalId`, authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const input = z.object({ proposedFields: z.record(z.any()) }).strict().parse(req.body);
      const proposal = await ContentChangeProposal.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        proposalId: req.params.proposalId
      }).lean();
      if (!proposal) return res.status(404).json({ error: 'Proposal not found.' });
      if (proposal.status !== 'pending_approval') {
        return res.status(409).json({ error: 'Only pending_approval proposals can be edited.' });
      }
      const diffSummary = computeFieldDiff(proposal.beforeSnapshot || {}, input.proposedFields);
      const snapshotHash = computeSnapshotHash({
        action: proposal.action,
        remoteContentType: proposal.remoteContentType,
        remoteId: proposal.remoteId || '',
        proposedFields: input.proposedFields,
        remoteRevision: proposal.remoteRevision || ''
      });
      const updated = await ContentChangeProposal.findOneAndUpdate(
        { proposalId: proposal.proposalId, status: 'pending_approval' },
        { $set: { proposedFields: input.proposedFields, diffSummary, snapshotHash } },
        { new: true }
      );
      res.json({ proposal: publicProposal(updated) });
    } catch (error) {
      next(error);
    }
  });

  r.post(`${base}/proposals/:proposalId/reject`, authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const updated = await ContentChangeProposal.findOneAndUpdate(
        {
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          environmentId: scope.environment.environmentId,
          integrationId: scope.integration.integrationId,
          proposalId: req.params.proposalId,
          status: { $in: ['pending_approval', 'approved'] }
        },
        { $set: { status: 'rejected' }, $unset: { approvalToken: 1 } },
        { new: true }
      );
      if (!updated) return res.status(404).json({ error: 'Pending or approved proposal not found.' });
      await SystemLog.create({
        actor: req.user._id,
        action: 'content_proposal.rejected',
        targetType: 'ContentChangeProposal',
        targetId: updated.proposalId,
        details: { websiteId: scope.website.websiteId }
      });
      res.json({ proposal: publicProposal(updated) });
    } catch (error) {
      next(error);
    }
  });

  r.post(`${base}/proposals/:proposalId/apply`, authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const input = applySchema.parse(req.body || {});
      const idempotencyKey = input.idempotencyKey || `apply:${req.params.proposalId}`;

      const existingOp = await ContentOperation.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        idempotencyKey
      }).lean();
      if (existingOp) {
        return res.json({ operation: publicOperation(existingOp), idempotentReplay: true });
      }

      const proposal = await ContentChangeProposal.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        proposalId: req.params.proposalId
      }).lean();
      if (!proposal) return res.status(404).json({ error: 'Proposal not found.' });
      if (proposal.status !== 'approved') {
        return res.status(409).json({ error: 'Proposal must be explicitly approved before applying.', code: 'APPROVAL_REQUIRED' });
      }
      if (proposal.expiresAt && new Date(proposal.expiresAt) <= new Date()) {
        return res.status(409).json({ error: 'Approved proposal has expired.' });
      }

      const adapter = connectorManager.forIntegration(scope.integration.provider);
      if (!adapter) return res.status(400).json({ error: 'Provider adapter is not available.' });

      const httpClient = apiHttpClientFactory(req);
      const secretResolver = makeSecretResolver(scope);

      // Remote revision conflict check for existing items
      if (proposal.action !== 'create_draft' && proposal.remoteId && proposal.remoteRevision) {
        const latest = await adapter.readContentDetail({
          integration: scope.integration,
          secretResolver,
          httpClient,
          contentType: proposal.remoteContentType,
          remoteId: proposal.remoteId
        });
        if (String(latest.revision || '') !== String(proposal.remoteRevision)) {
          await ContentChangeProposal.findOneAndUpdate(
            { proposalId: proposal.proposalId },
            { $set: { status: 'conflict' } }
          );
          return res.status(409).json({ error: 'Remote content changed since proposal preview was created.', code: 'REVISION_CONFLICT' });
        }
      }

      const startedAt = new Date();
      const applyResult = await adapter.applyApprovedChange({
        integration: scope.integration,
        secretResolver,
        httpClient,
        proposal
      });

      const remoteId = applyResult.remoteId || proposal.remoteId || '';
      const verificationResult = remoteId
        ? await adapter.verifyChange({
            integration: scope.integration,
            secretResolver,
            httpClient,
            remoteContentType: proposal.remoteContentType,
            remoteId
          })
        : { verified: true };

      if (proposal.action === 'publish' || proposal.action === 'update_seo_meta') {
        const cleanSlug = String(proposal.proposedFields?.slug || '').replace(/^\/?blog\/?/i, '');
        const publishedUrl = cleanSlug && scope.website?.url
          ? `${String(scope.website.url).replace(/\/+$/, '')}/blog/${cleanSlug}`
          : '';
        await requestCrawlAfterPublish({
          owner: scope.website.owner,
          websiteId: scope.website.websiteId,
          websiteUrl: scope.website.url,
          publishedUrl,
          httpClient
        });
      }

      const backupRef = `BKP-${randomUUID()}`;
      const snapshotPayload = proposal.beforeSnapshot || {};
      const checksumSha256 = computeSnapshotHash(snapshotPayload);
      await Backup.create({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        remoteContentType: proposal.remoteContentType,
        remoteId,
        backupType: 'content_snapshot',
        reference: backupRef,
        checksumSha256,
        snapshotData: snapshotPayload,
        status: 'captured',
        createdAt: new Date()
      });
      await ContentVersion.create({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        pageUrl: remoteId || proposal.remoteContentType,
        fields: proposal.beforeSnapshot || {},
        backupReference: backupRef
      });
      await UpdateHistory.create({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        pageUrl: remoteId || proposal.remoteContentType,
        changeType: proposal.action,
        previousValue: proposal.beforeSnapshot || {},
        newValue: proposal.proposedFields,
        executionSource: scope.integration.provider,
        verificationStatus: verificationResult.verified ? 'verified' : 'unverified',
        backupReference: backupRef
      });

      const operation = await ContentOperation.create({
        operationId: `OP-${randomUUID()}`,
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        proposalId: proposal.proposalId,
        idempotencyKey,
        action: proposal.action,
        actor: req.user._id,
        approver: proposal.approvedBy || req.user._id,
        status: 'succeeded',
        remoteContentType: proposal.remoteContentType,
        remoteId,
        remoteRevisionBefore: proposal.remoteRevision || '',
        remoteRevisionAfter: String(applyResult.remoteRevisionAfter || ''),
        beforeSnapshot: proposal.beforeSnapshot || {},
        verificationResult,
        startedAt,
        completedAt: new Date()
      });

      await ContentChangeProposal.findOneAndUpdate(
        { proposalId: proposal.proposalId },
        { $set: { status: 'applied' } }
      );

      await SystemLog.create({
        actor: req.user._id,
        action: 'content_operation.applied',
        targetType: 'ContentOperation',
        targetId: operation.operationId,
        details: { websiteId: scope.website.websiteId, proposalId: proposal.proposalId, action: proposal.action, remoteId }
      });

      res.json({ operation: publicOperation(operation) });
    } catch (error) {
      if (error?.code === 'UNSUPPORTED') return res.status(400).json({ error: error.message, code: 'UNSUPPORTED' });
      next(error);
    }
  });

  r.get(`${base}/history`, authenticate, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const filter = {
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId
      };
      if (req.query.remoteId) filter.remoteId = String(req.query.remoteId);
      const items = await ContentOperation.find(filter).sort({ createdAt: -1 }).lean();
      res.json({ items: items.map(publicOperation) });
    } catch (error) {
      next(error);
    }
  });

  r.post(`${base}/operations/:operationId/rollback`, authenticate, writeRoles, async (req, res, next) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      const original = await ContentOperation.findOne({
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        operationId: req.params.operationId
      }).lean();
      if (!original) return res.status(404).json({ error: 'Operation not found.' });
      if (original.status !== 'succeeded') {
        return res.status(409).json({ error: 'Only succeeded operations can be rolled back.' });
      }
      const adapter = connectorManager.forIntegration(scope.integration.provider);
      if (!adapter) return res.status(400).json({ error: 'Provider adapter is not available.' });

      const startedAt = new Date();
      const rbResult = await adapter.rollback({
        integration: scope.integration,
        secretResolver: makeSecretResolver(scope),
        httpClient: apiHttpClientFactory(req),
        operation: original
      });

      const rollbackOp = await ContentOperation.create({
        operationId: `OP-${randomUUID()}`,
        owner: scope.website.owner,
        websiteId: scope.website.websiteId,
        environmentId: scope.environment.environmentId,
        integrationId: scope.integration.integrationId,
        proposalId: original.proposalId,
        idempotencyKey: `rollback:${original.operationId}`,
        action: `rollback:${original.action}`,
        actor: req.user._id,
        approver: req.user._id,
        status: 'succeeded',
        remoteContentType: original.remoteContentType,
        remoteId: original.remoteId,
        remoteRevisionBefore: original.remoteRevisionAfter || '',
        remoteRevisionAfter: String(rbResult.remoteRevisionAfter || ''),
        beforeSnapshot: original.beforeSnapshot || {},
        verificationResult: { verified: true },
        rollbackOfOperationId: original.operationId,
        startedAt,
        completedAt: new Date()
      });

      await ContentOperation.findOneAndUpdate(
        { operationId: original.operationId },
        { $set: { status: 'rolled_back' } }
      );

      await SystemLog.create({
        actor: req.user._id,
        action: 'content_operation.rolled_back',
        targetType: 'ContentOperation',
        targetId: rollbackOp.operationId,
        details: { websiteId: scope.website.websiteId, rollbackOfOperationId: original.operationId }
      });

      res.json({ operation: publicOperation(rollbackOp) });
    } catch (error) {
      if (error?.code === 'UNSUPPORTED') return res.status(400).json({ error: error.message, code: 'UNSUPPORTED' });
      next(error);
    }
  });

  return r;
}

export default createContentProposalsRouter();
