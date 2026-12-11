import { randomUUID } from 'node:crypto';
import {
  ContentOperation,
  GscMetric,
  SystemLog,
  WebsiteCredential,
  WebsiteIntegration
} from '../models/index.js';
import { ConnectorManager } from '../integrations/website-connectors/connector-manager/index.js';
import { resolveActiveCredentialSecret } from '../integrations/website-connectors/credential-service.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';
import { generateAiPostOptimization } from '../seo/ai-writer.js';
import { requestCrawlAfterPublish } from '../integrations/google/google-indexing.js';

const connectorManager = new ConnectorManager();

function makeSecretResolver(owner, websiteId, integration) {
  return async () => {
    if (integration.authMethod === 'none') return null;
    const cred = await WebsiteCredential.findOne({
      owner,
      websiteId,
      environmentId: integration.environmentId,
      status: 'active',
      ...(integration.integrationKey ? { integrationKey: integration.integrationKey } : {})
    }).sort({ updatedAt: -1 }).lean();
    if (!cred) return null;
    return resolveActiveCredentialSecret({
      owner,
      websiteId,
      environmentId: cred.environmentId,
      integrationKey: cred.integrationKey,
      keyName: cred.keyName
    });
  };
}

function verifyProposedPostRules(originalFields = {}, proposedFields = {}) {
  const issues = [];
  const title = String(proposedFields.title || '').trim();
  const metaTitle = String(proposedFields.metaTitle || '').trim();
  const metaDescription = String(proposedFields.metaDescription || '').trim();
  const focusKeyword = String(proposedFields.focusKeyword || '').trim();
  const content = String(proposedFields.content || '').trim();

  if (!title) issues.push('Title is empty');
  if (title.length > 75) issues.push(`Title exceeds 75 chars (${title.length})`);
  if (!metaTitle) issues.push('Meta title is empty');
  if (metaDescription.length < 80 || metaDescription.length > 175) {
    issues.push(`Meta description length (${metaDescription.length}) outside 80-175 chars`);
  }
  if (!focusKeyword) issues.push('Focus keyword is empty');
  if (!content) issues.push('Content HTML is empty');

  const firstH = content.search(/<h[23][^>]*>/i);
  const introPart = firstH > 0 ? content.slice(0, firstH) : content.slice(0, 1200);
  const introParas = introPart.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
  if (introParas.length > 1) issues.push('Intro must be a single paragraph');
  if (/<a\b[^>]*>/i.test(introPart)) issues.push('Intro must not contain links');

  const origWords = String(originalFields.content || originalFields.contentHtml || originalFields.body || '')
    .replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  const newWords = content.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  if (origWords >= 120 && newWords < Math.floor(origWords * 0.8)) {
    issues.push(`Content unexpectedly shortened (${newWords} vs ${origWords} words)`);
  }
  return issues;
}

export async function runAutoPublishForWebsite({
  owner,
  websiteId,
  dailyUpdateLimit = 10,
  dailyDraftPublishLimit = 5,
  gapMinutes = 0,
  maxPosts = null,
  requireAi = Boolean(String(process.env.GROQ_API_KEY || process.env.XAI_API_KEY || '').trim()),
  httpClient = new SafeApiHttpClient({ timeoutMs: 20000 })
}) {
  const integration = await WebsiteIntegration.findOne({
    owner,
    websiteId,
    provider: { $in: ['solver_connector', 'wordpress', 'shopify', 'wix', 'webflow', 'custom_rest', 'custom_graphql'] },
    status: { $in: ['connected', 'partial'] }
  }).sort({ updatedAt: -1 }).lean();

  if (!integration) {
    return {
      ok: false,
      updatedPublishedCount: 0,
      publishedDraftCount: 0,
      processedCount: 0,
      items: [],
      summary: 'No active website connector integration found. Connect your website first.'
    };
  }

  const adapter = connectorManager.forIntegration(integration.provider);
  if (!adapter) {
    return {
      ok: false,
      updatedPublishedCount: 0,
      publishedDraftCount: 0,
      processedCount: 0,
      items: [],
      summary: `Connector adapter for ${integration.provider} is unavailable.`
    };
  }

  const secretResolver = makeSecretResolver(owner, websiteId, integration);
  const allItems = await adapter.readContentList({
    integration,
    secretResolver,
    httpClient,
    contentType: 'posts'
  });

  const recentOps = await ContentOperation.find({
    owner,
    websiteId,
    status: 'succeeded'
  }).sort({ completedAt: -1 }).lean();

  const lastSolverOpByRemoteId = new Map();
  for (const op of recentOps) {
    const rid = String(op.remoteId || '');
    if (!rid || lastSolverOpByRemoteId.has(rid)) continue;
    const opTime = new Date(op.completedAt || op.updatedAt || op.createdAt || 0).getTime() || 0;
    if (opTime > 0) lastSolverOpByRemoteId.set(rid, opTime);
  }

  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);

  const effectiveUpdatedTime = (item) => {
    const remoteTime = new Date(item.updatedDate || item.publishDate || 0).getTime() || 0;
    const solverTime = lastSolverOpByRemoteId.get(String(item.remoteId || '')) || 0;
    return Math.max(remoteTime, solverTime);
  };

  const byOldest = (a, b) => effectiveUpdatedTime(a) - effectiveUpdatedTime(b);

  const publishedToRefresh = allItems
    .filter(x => String(x.status || '').toLowerCase() === 'published')
    .filter(x => {
      const t = effectiveUpdatedTime(x);
      return !t || t < todayStart.getTime();
    })
    .sort(byOldest)
    .slice(0, Math.max(0, Number(dailyUpdateLimit) || 0));

  const draftsToPublish = allItems
    .filter(x => String(x.status || '').toLowerCase() === 'draft')
    .sort(byOldest)
    .slice(0, Math.max(0, Number(dailyDraftPublishLimit) || 0));

  const fullQueue = [
    ...draftsToPublish.map(item => ({ item, kind: 'draft_publish' })),
    ...publishedToRefresh.map(item => ({ item, kind: 'published_refresh' }))
  ];
  const effectiveMax = maxPosts ?? (Number(gapMinutes) > 0 ? 1 : Math.min(3, fullQueue.length));
  const queue = fullQueue.slice(0, Math.max(0, effectiveMax));

  if (!queue.length) {
    return {
      ok: true,
      updatedPublishedCount: 0,
      publishedDraftCount: 0,
      processedCount: 0,
      items: [],
      summary: 'All eligible published posts are already updated today and no pending drafts matched the quota.'
    };
  }

  const gscRows = await GscMetric.find({
    owner,
    websiteId,
    query: { $nin: ['', '__DAILY_TOTAL__'] }
  }).sort({ impressions: -1 }).limit(10).lean();
  const gscQueries = [...new Set(gscRows.map(x => x.query).filter(Boolean))];

  const results = [];
  let updatedPublishedCount = 0;
  let publishedDraftCount = 0;

  const gapMs = Number(gapMinutes) > 0 && Number(gapMinutes) < 1
    ? Math.min(30_000, Math.round(Number(gapMinutes) * 60_000))
    : 0;
  const batchSize = gapMs > 0 ? 1 : 3;
  for (let i = 0; i < queue.length; i += batchSize) {
    if (i > 0 && gapMs > 0) {
      await new Promise(resolve => setTimeout(resolve, gapMs));
    }
    const batch = queue.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map(async ({ item, kind }) => {
      try {
        const detail = await adapter.readContentDetail({
          integration,
          secretResolver,
          httpClient,
          contentType: 'posts',
          remoteId: item.remoteId
        });
        const fields = detail.fields || detail || {};
        const internalLinks = allItems
          .filter(x => String(x.status || '').toLowerCase() === 'published' && String(x.remoteId) !== String(item.remoteId))
          .slice(0, 30);
        const aiResult = await generateAiPostOptimization({
          item: fields,
          gscQueries,
          internalLinks,
          siteBaseUrl: integration.baseUrl,
          publish: true,
          httpClient
        });
        if (requireAi && !aiResult.usedAi) {
          throw new Error(aiResult.aiWarning || 'AI optimization did not complete; skipped publish to protect content quality.');
        }
        const ruleIssues = verifyProposedPostRules(fields, aiResult.proposedFields);
        if (ruleIssues.length > 0) {
          throw new Error(`SEO rule check failed before publish: ${ruleIssues.join('; ')}`);
        }
        const action = kind === 'draft_publish' ? 'publish' : 'update_seo_meta';
        const applyRes = await adapter.applyApprovedChange({
          integration,
          secretResolver,
          httpClient,
          proposal: {
            action,
            remoteContentType: 'posts',
            remoteId: item.remoteId,
            proposedFields: aiResult.proposedFields
          }
        });
        const opId = `OP-${randomUUID()}`;
        await ContentOperation.create({
          operationId: opId,
          owner,
          websiteId,
          environmentId: integration.environmentId,
          integrationId: integration.integrationId,
          proposalId: `AUTO-${opId}`,
          idempotencyKey: `auto:${opId}`,
          remoteContentType: 'posts',
          remoteId: item.remoteId,
          action,
          actor: owner,
          approver: owner,
          status: 'succeeded',
          remoteRevisionAfter: applyRes.remoteRevisionAfter || '',
          verificationResult: { verified: true },
          startedAt: new Date(),
          completedAt: new Date()
        });
        const cleanSlug = String(aiResult.proposedFields.slug || item.slug || '').replace(/^\/?blog\/?/i, '');
        const publishedUrl = cleanSlug && integration.baseUrl
          ? `${String(integration.baseUrl).replace(/\/+$/, '')}/blog/${cleanSlug}`
          : '';
        const crawlStatus = await requestCrawlAfterPublish({
          owner,
          websiteId,
          websiteUrl: integration.baseUrl,
          publishedUrl,
          httpClient
        });
        await SystemLog.create({
          actor: owner,
          action: 'content.auto_published',
          targetType: 'ContentOperation',
          targetId: item.remoteId,
          details: {
            websiteId,
            kind,
            title: aiResult.proposedFields.title,
            aiProvider: aiResult.aiProvider,
            crawlStatus
          }
        });
        if (kind === 'draft_publish') publishedDraftCount++;
        else updatedPublishedCount++;
        return {
          remoteId: item.remoteId,
          title: aiResult.proposedFields.title || item.title,
          slug: item.slug,
          kind,
          aiProvider: aiResult.aiProvider,
          aiWarning: aiResult.aiWarning || null,
          crawlStatus,
          status: 'applied'
        };
      } catch (err) {
        return {
          remoteId: item.remoteId,
          title: item.title,
          slug: item.slug,
          kind,
          status: 'failed',
          error: err.message || 'Auto-publish failed'
        };
      }
    }));
    results.push(...settled);
  }

  const gapNote = Number(gapMinutes) > 0 && fullQueue.length > queue.length
    ? ` Next post scheduled automatically after ${gapMinutes >= 1 ? `${gapMinutes} min` : `${Math.round(gapMinutes * 60)} sec`}.`
    : '';

  return {
    ok: true,
    updatedPublishedCount,
    publishedDraftCount,
    processedCount: updatedPublishedCount + publishedDraftCount,
    remainingForToday: Math.max(0, fullQueue.length - queue.length),
    items: results,
    summary: `Auto-Publisher processed ${updatedPublishedCount + publishedDraftCount} post(s) (${publishedDraftCount} drafts published, ${updatedPublishedCount} published posts refreshed with today's date).${gapNote}`
  };
}
