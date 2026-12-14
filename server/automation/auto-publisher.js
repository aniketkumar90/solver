import { randomUUID } from 'node:crypto';
import {
  ContentOperation,
  GscMetric,
  SystemLog,
  WebsiteCredential,
  WebsiteIntegration,
  WebsiteSetting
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
  if (title.length > 120) issues.push(`Title exceeds 120 chars (${title.length})`);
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
  if (origWords >= 120 && newWords < Math.floor(origWords * 0.5)) {
    issues.push(`Content unexpectedly shortened (${newWords} vs ${origWords} words)`);
  }
  return issues;
}

const COOLDOWN_DAYS = 4;
const COOLDOWN_MS = COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

async function loadConnectorAndContent({ owner, websiteId, httpClient }) {
  const integration = await WebsiteIntegration.findOne({
    owner,
    websiteId,
    provider: { $in: ['solver_connector', 'wordpress', 'shopify', 'wix', 'webflow', 'custom_rest', 'custom_graphql'] },
    status: { $in: ['connected', 'partial'] }
  }).sort({ updatedAt: -1 }).lean();

  if (!integration) {
    return { error: 'No active website connector integration found. Connect your website first.' };
  }
  const adapter = connectorManager.forIntegration(integration.provider);
  if (!adapter) {
    return { error: `Connector adapter for ${integration.provider} is unavailable.` };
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
    if (opTime > 0) lastSolverOpByRemoteId.set(rid, { opTime, action: op.action || '' });
  }
  return { integration, adapter, secretResolver, allItems, lastSolverOpByRemoteId };
}

function computeQueueAndHistory({
  allItems,
  lastSolverOpByRemoteId,
  dailyUpdateLimit = 10,
  dailyDraftPublishLimit = 5,
  excludedRemoteIds = [],
  plannedRemoteIds = null,
  strictPlannedOnly = false,
  now = new Date()
}) {
  const cooldownCutoff = now.getTime() - COOLDOWN_MS;
  const excludedSet = new Set((excludedRemoteIds || []).map(x => String(x)));

  const effectiveUpdatedTime = (item) => {
    const remoteTime = new Date(item.updatedDate || item.publishDate || 0).getTime() || 0;
    const solverTime = lastSolverOpByRemoteId.get(String(item.remoteId || ''))?.opTime || 0;
    return Math.max(remoteTime, solverTime);
  };
  const byOldest = (a, b) => effectiveUpdatedTime(a) - effectiveUpdatedTime(b);

  const eligibleDraftsAll = allItems
    .filter(x => String(x.status || '').toLowerCase() === 'draft')
    .filter(x => !excludedSet.has(String(x.remoteId || '')))
    .sort(byOldest);

  const eligiblePublishedAll = allItems
    .filter(x => String(x.status || '').toLowerCase() === 'published')
    .filter(x => {
      if (excludedSet.has(String(x.remoteId || ''))) return false;
      const t = effectiveUpdatedTime(x);
      return !t || t < cooldownCutoff;
    })
    .sort(byOldest);

  const draftLimit = Math.max(0, Number(dailyDraftPublishLimit) || 0);
  const updateLimit = Math.max(0, Number(dailyUpdateLimit) || 0);

  const itemById = new Map(allItems.map(x => [String(x.remoteId || ''), x]));
  const pickedDraftIds = new Set();
  const pickedPubIds = new Set();
  const plannedDrafts = [];
  const plannedPublished = [];

  if (Array.isArray(plannedRemoteIds) && plannedRemoteIds.length > 0) {
    for (const rid of plannedRemoteIds) {
      const id = String(rid || '');
      if (!id || excludedSet.has(id)) continue;
      const it = itemById.get(id);
      if (!it) continue;
      const st = String(it.status || '').toLowerCase();
      if (st === 'draft' && plannedDrafts.length < draftLimit && !pickedDraftIds.has(id)) {
        plannedDrafts.push(it);
        pickedDraftIds.add(id);
      } else if (st === 'published' && plannedPublished.length < updateLimit && !pickedPubIds.has(id)) {
        const t = effectiveUpdatedTime(it);
        if (!t || t < cooldownCutoff) {
          plannedPublished.push(it);
          pickedPubIds.add(id);
        }
      }
    }
  }

  if (!strictPlannedOnly) {
    for (const it of eligibleDraftsAll) {
      if (plannedDrafts.length >= draftLimit) break;
      const id = String(it.remoteId || '');
      if (!pickedDraftIds.has(id)) {
        plannedDrafts.push(it);
        pickedDraftIds.add(id);
      }
    }
    for (const it of eligiblePublishedAll) {
      if (plannedPublished.length >= updateLimit) break;
      const id = String(it.remoteId || '');
      if (!pickedPubIds.has(id)) {
        plannedPublished.push(it);
        pickedPubIds.add(id);
      }
    }
  }

  const fullQueue = [
    ...plannedDrafts.map(item => ({ item, kind: 'draft_publish' })),
    ...plannedPublished.map(item => ({ item, kind: 'published_refresh' }))
  ];

  const history = allItems
    .map(item => {
      const id = String(item.remoteId || '');
      const solver = lastSolverOpByRemoteId.get(id) || null;
      const effTime = effectiveUpdatedTime(item);
      const st = String(item.status || '').toLowerCase();
      const inCooldown = st === 'published' && effTime >= cooldownCutoff;
      return {
        remoteId: id,
        title: item.title || id,
        slug: item.slug || '',
        status: st,
        lastWorkedAt: effTime > 0 ? new Date(effTime).toISOString() : null,
        workedBySolver: Boolean(solver),
        inCooldown,
        cooldownEndsAt: inCooldown ? new Date(effTime + COOLDOWN_MS).toISOString() : null
      };
    })
    .sort((a, b) => (new Date(b.lastWorkedAt || 0).getTime() || 0) - (new Date(a.lastWorkedAt || 0).getTime() || 0));

  return {
    fullQueue,
    effectiveUpdatedTime,
    history,
    summary: {
      totalPosts: allItems.length,
      publishedInCooldown: history.filter(h => h.inCooldown).length,
      eligiblePublished: eligiblePublishedAll.length,
      eligibleDrafts: eligibleDraftsAll.length,
      cooldownDays: COOLDOWN_DAYS
    }
  };
}

export async function buildAutoPublishPlan({
  owner,
  websiteId,
  dailyUpdateLimit = 10,
  dailyDraftPublishLimit = 5,
  excludedRemoteIds = [],
  plannedRemoteIds = null,
  httpClient = new SafeApiHttpClient({ timeoutMs: 20000 })
}) {
  const ctx = await loadConnectorAndContent({ owner, websiteId, httpClient });
  if (ctx.error) {
    return {
      ok: false,
      error: ctx.error,
      selectedQueue: [],
      history: [],
      cooldownDays: COOLDOWN_DAYS,
      summary: { totalPosts: 0, publishedInCooldown: 0, eligiblePublished: 0, eligibleDrafts: 0, cooldownDays: COOLDOWN_DAYS }
    };
  }
  const { fullQueue, effectiveUpdatedTime, history, summary } = computeQueueAndHistory({
    allItems: ctx.allItems,
    lastSolverOpByRemoteId: ctx.lastSolverOpByRemoteId,
    dailyUpdateLimit,
    dailyDraftPublishLimit,
    excludedRemoteIds,
    plannedRemoteIds
  });
  const selectedQueue = fullQueue.map(({ item, kind }) => {
    const effTime = effectiveUpdatedTime(item);
    return {
      remoteId: String(item.remoteId || ''),
      title: item.title || item.remoteId,
      slug: item.slug || '',
      kind,
      status: String(item.status || '').toLowerCase(),
      lastUpdatedAt: effTime > 0 ? new Date(effTime).toISOString() : null
    };
  });
  return {
    ok: true,
    selectedQueue,
    history,
    cooldownDays: COOLDOWN_DAYS,
    summary
  };
}

export async function runAutoPublishForWebsite({
  owner,
  websiteId,
  dailyUpdateLimit = 10,
  dailyDraftPublishLimit = 5,
  gapMinutes = 0,
  maxPosts = null,
  excludedRemoteIds = [],
  plannedRemoteIds = null,
  strictPlannedOnly = false,
  requireAi = Boolean(String(process.env.GROQ_API_KEY || process.env.XAI_API_KEY || '').trim()),
  httpClient = new SafeApiHttpClient({ timeoutMs: 20000 })
}) {
  const ctx = await loadConnectorAndContent({ owner, websiteId, httpClient });
  if (ctx.error) {
    return {
      ok: false,
      updatedPublishedCount: 0,
      publishedDraftCount: 0,
      processedCount: 0,
      items: [],
      summary: ctx.error
    };
  }
  const { integration, adapter, secretResolver, allItems, lastSolverOpByRemoteId } = ctx;
  const { fullQueue } = computeQueueAndHistory({
    allItems,
    lastSolverOpByRemoteId,
    dailyUpdateLimit,
    dailyDraftPublishLimit,
    excludedRemoteIds,
    plannedRemoteIds,
    strictPlannedOnly
  });

  const effectiveMax = maxPosts ?? (Number(gapMinutes) > 0 ? 1 : Math.min(3, fullQueue.length));
  const queue = fullQueue.slice(0, Math.max(0, effectiveMax));

  if (!queue.length) {
    return {
      ok: true,
      updatedPublishedCount: 0,
      publishedDraftCount: 0,
      processedCount: 0,
      items: [],
      summary: `All eligible published posts were already updated within the last ${COOLDOWN_DAYS} days and no pending drafts matched the quota.`
    };
  }

  const gscRows = await GscMetric.find({
    owner,
    websiteId,
    query: { $nin: ['', '__DAILY_TOTAL__'] }
  }).sort({ impressions: -1 }).limit(10).lean();
  const gscQueries = [...new Set(gscRows.map(x => x.query).filter(Boolean))];
  const settingDoc = await WebsiteSetting.findOne({ owner, websiteId }).lean().catch(() => null);
  const aiRules = settingDoc?.configuration?.aiRules || null;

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
          aiRules,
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

  const remainingQueue = fullQueue.slice(queue.length);
  const remainingQueueIds = remainingQueue.map(({ item }) => String(item.remoteId || '')).filter(Boolean);

  return {
    ok: true,
    updatedPublishedCount,
    publishedDraftCount,
    processedCount: updatedPublishedCount + publishedDraftCount,
    remainingForToday: remainingQueue.length,
    remainingQueueIds,
    items: results,
    summary: `Auto-Publisher processed ${updatedPublishedCount + publishedDraftCount} post(s) (${publishedDraftCount} drafts published, ${updatedPublishedCount} published posts refreshed with today's date).${gapNote}`
  };
}
