import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  AutomationExecution,
  AutomationJob,
  Ga4Metric,
  GscMetric,
  KeywordHistory,
  Notification,
  SystemLog,
  Website,
  WebsiteCredential,
  WebsiteEnvironment,
  WebsiteIntegration,
  WebsitePage,
  WebsiteSetting
} from '../models/index.js';
import { allowRoles, authenticate } from '../middleware/auth.js';
import { websiteAccessFilter } from '../integrations/website-connectors/security/access.js';
import { computeNextExecution, executeAutomationJob, validateTimezone } from '../automation/scheduler.js';
import { buildAutoPublishPlan, runAutoPublishForWebsite } from '../automation/auto-publisher.js';
import { DEFAULT_AI_RULES, learnWebsiteAiRulesFromPosts } from '../seo/ai-writer.js';
import { ConnectorManager } from '../integrations/website-connectors/connector-manager/index.js';
import { resolveActiveCredentialSecret } from '../integrations/website-connectors/credential-service.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';

const aiRulesConnectorManager = new ConnectorManager();

const router = Router();
const writeRoles = allowRoles('website_manager', 'super_admin');

const autoPublishConfigSchema = z.object({
  dailyUpdateLimit: z.number().int().min(0).max(25).default(10),
  dailyDraftPublishLimit: z.number().int().min(0).max(25).default(5),
  gapMinutes: z.number().min(0).max(240).default(0),
  autoApply: z.boolean().default(true)
}).strict();

const jobCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  taskType: z.enum(['seo_audit', 'seo_proposals', 'analytics_sync', 'backup_check', 'auto_publish']).default('seo_proposals'),
  frequency: z.enum(['manual', 'hourly', 'daily', 'weekly']).default('daily'),
  timezone: z.string().trim().min(1).max(64).default('UTC'),
  scheduleHour: z.number().int().min(0).max(23).default(9),
  scheduleMinute: z.number().int().min(0).max(59).default(0),
  scheduleWeekday: z.number().int().min(0).max(6).optional(),
  permitted: z.boolean().default(false),
  config: autoPublishConfigSchema.optional(),
  details: z.string().trim().max(500).optional()
}).strict();

const jobUpdateSchema = z.object({
  status: z.enum(['scheduled', 'paused', 'disabled']).optional(),
  taskType: z.enum(['seo_audit', 'seo_proposals', 'analytics_sync', 'backup_check', 'auto_publish']).optional(),
  frequency: z.enum(['manual', 'hourly', 'daily', 'weekly']).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  scheduleHour: z.number().int().min(0).max(23).optional(),
  scheduleMinute: z.number().int().min(0).max(59).optional(),
  scheduleWeekday: z.number().int().min(0).max(6).optional(),
  permitted: z.boolean().optional(),
  config: autoPublishConfigSchema.optional(),
  details: z.string().trim().max(500).optional()
}).strict();

const gscImportSchema = z.object({
  items: z.array(z.object({
    date: z.coerce.date(),
    property: z.string().trim().min(1).max(300),
    query: z.string().trim().max(300).optional(),
    page: z.string().trim().max(2048).optional(),
    clicks: z.number().min(0),
    impressions: z.number().min(0),
    ctr: z.number().min(0).max(1),
    position: z.number().min(0)
  }).strict()).min(1).max(100)
}).strict();

const ga4ImportSchema = z.object({
  items: z.array(z.object({
    date: z.coerce.date(),
    property: z.string().trim().min(1).max(300),
    landingPage: z.string().trim().max(2048).optional(),
    channel: z.string().trim().max(120).optional(),
    sessions: z.number().min(0),
    users: z.number().min(0),
    pageViews: z.number().min(0)
  }).strict()).min(1).max(100)
}).strict();

const keywordImportSchema = z.object({
  items: z.array(z.object({
    keyword: z.string().trim().min(1).max(200),
    date: z.coerce.date().default(() => new Date()),
    position: z.number().min(0).optional(),
    impressions: z.number().min(0).optional(),
    clicks: z.number().min(0).optional(),
    ctr: z.number().min(0).max(1).optional(),
    landingPage: z.string().trim().max(500).optional()
  }).strict()).min(1).max(100)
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

router.get('/websites/:websiteId/analytics/overview', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const filter = { owner: website.owner, websiteId: website.websiteId };
    const [gscDailyRaw, gscDetailRaw, ga4, keywords] = await Promise.all([
      GscMetric.find({ ...filter, query: '__DAILY_TOTAL__' }).sort({ date: -1 }).limit(365).lean(),
      GscMetric.find({ ...filter, query: { $ne: '__DAILY_TOTAL__' } }).sort({ date: -1 }).limit(2500).lean(),
      Ga4Metric.find(filter).sort({ date: -1 }).limit(1000).lean(),
      KeywordHistory.find(filter).sort({ date: -1 }).limit(500).lean()
    ]);
    const gscDaily = gscDailyRaw.filter(r => r.query === '__DAILY_TOTAL__');
    const gscDetail = gscDetailRaw.filter(r => r.query !== '__DAILY_TOTAL__');
    const gsc = [...gscDaily, ...gscDetail];

    res.json({
      websiteId: website.websiteId,
      gsc: {
        configured: gsc.length > 0,
        status: gsc.length > 0 ? 'available' : 'setup_required',
        items: gsc
      },
      ga4: {
        configured: ga4.length > 0,
        status: ga4.length > 0 ? 'available' : 'setup_required',
        items: ga4
      },
      keywords: {
        configured: keywords.length > 0,
        status: keywords.length > 0 ? 'available' : 'setup_required',
        items: keywords
      }
    });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/analytics/gsc/import', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = gscImportSchema.parse(req.body);
    const docs = input.items.map(item => ({ ...item, owner: website.owner, websiteId: website.websiteId }));
    const inserted = await GscMetric.insertMany(docs);
    await SystemLog.create({
      actor: req.user._id,
      action: 'analytics.gsc_imported',
      targetType: 'Website',
      targetId: website.websiteId,
      details: { count: inserted.length }
    });
    res.status(201).json({ imported: inserted.length });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/analytics/ga4/import', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = ga4ImportSchema.parse(req.body);
    const docs = input.items.map(item => ({ ...item, owner: website.owner, websiteId: website.websiteId }));
    const inserted = await Ga4Metric.insertMany(docs);
    await SystemLog.create({
      actor: req.user._id,
      action: 'analytics.ga4_imported',
      targetType: 'Website',
      targetId: website.websiteId,
      details: { count: inserted.length }
    });
    res.status(201).json({ imported: inserted.length });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/analytics/keywords/import', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = keywordImportSchema.parse(req.body);
    const docs = input.items.map(item => ({ ...item, owner: website.owner, websiteId: website.websiteId }));
    const inserted = await KeywordHistory.insertMany(docs);
    await SystemLog.create({
      actor: req.user._id,
      action: 'analytics.keywords_imported',
      targetType: 'Website',
      targetId: website.websiteId,
      details: { count: inserted.length }
    });
    res.status(201).json({ imported: inserted.length });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.get('/websites/:websiteId/quotas', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const filter = { owner: website.owner, websiteId: website.websiteId };
    const [pages, environments, integrations, credentials, jobs] = await Promise.all([
      WebsitePage.countDocuments(filter),
      WebsiteEnvironment.countDocuments({ ...filter, status: { $ne: 'removed' } }),
      WebsiteIntegration.countDocuments({ ...filter, status: { $ne: 'revoked' } }),
      WebsiteCredential.countDocuments({ ...filter, status: { $ne: 'revoked' } }),
      AutomationJob.countDocuments(filter)
    ]);
    res.json({
      websiteId: website.websiteId,
      usage: {
        discoveredPages: { used: pages, limit: 500 },
        environments: { used: environments, limit: 3 },
        activeIntegrations: { used: integrations, limit: 20 },
        storedCredentials: { used: credentials, limit: 50 },
        automationJobs: { used: jobs, limit: 25 }
      }
    });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/auto-publish/run', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = autoPublishConfigSchema.partial().parse(req.body || {});
    const savedJob = await AutomationJob.findOne({
      owner: website.owner,
      websiteId: website.websiteId,
      taskType: 'auto_publish'
    }).sort({ updatedAt: -1 }).lean();
    const dailyUpdateLimit = input.dailyUpdateLimit ?? savedJob?.config?.dailyUpdateLimit ?? 10;
    const dailyDraftPublishLimit = input.dailyDraftPublishLimit ?? savedJob?.config?.dailyDraftPublishLimit ?? 5;
    const gapMinutes = input.gapMinutes ?? savedJob?.config?.gapMinutes ?? 0;
    const result = await runAutoPublishForWebsite({
      owner: website.owner,
      websiteId: website.websiteId,
      dailyUpdateLimit,
      dailyDraftPublishLimit,
      gapMinutes,
      excludedRemoteIds: savedJob?.config?.excludedRemoteIds || [],
      plannedRemoteIds: savedJob?.config?.plannedRemoteIds || null
    });
    if (savedJob) {
      const nextExec = gapMinutes >= 1 && result.processedCount > 0
        ? new Date(Date.now() + gapMinutes * 60 * 1000)
        : savedJob.nextExecution;
      const failedIds = (result.items || []).filter(i => i.status === 'failed').map(i => String(i.remoteId));
      let nextPlanned = Array.isArray(savedJob.config?.plannedRemoteIds) ? savedJob.config.plannedRemoteIds.map(String) : null;
      if (nextPlanned && failedIds.length > 0) {
        const failedSet = new Set(failedIds);
        nextPlanned = [...nextPlanned.filter(id => !failedSet.has(id)), ...nextPlanned.filter(id => failedSet.has(id))];
      }
      await AutomationJob.updateOne(
        { _id: savedJob._id },
        {
          $set: {
            lastExecution: new Date(),
            lastResult: result,
            ...(nextExec ? { nextExecution: nextExec } : {}),
            ...(nextPlanned ? { 'config.plannedRemoteIds': nextPlanned } : {})
          }
        }
      );
    }
    res.json(result);
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/auto-publish/run-due', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const savedJob = await AutomationJob.findOne({
      owner: website.owner,
      websiteId: website.websiteId,
      taskType: 'auto_publish',
      permitted: true,
      status: 'scheduled',
      nextExecution: { $lte: new Date() }
    }).sort({ updatedAt: -1 }).lean();
    if (!savedJob) {
      return res.json({ executed: false, reason: 'No due auto-publish job.' });
    }
    const execution = await executeAutomationJob({ jobId: savedJob._id, actor: req.user._id });
    if (!execution) {
      return res.json({ executed: false, reason: 'Job already claimed or running.' });
    }
    res.json({ executed: true, execution });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.get('/websites/:websiteId/auto-publish/plan', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const savedJob = await AutomationJob.findOne({
      owner: website.owner,
      websiteId: website.websiteId,
      taskType: 'auto_publish'
    }).sort({ updatedAt: -1 }).lean();
    const dailyUpdateLimit = Number(req.query.dailyUpdateLimit ?? savedJob?.config?.dailyUpdateLimit ?? 10);
    const dailyDraftPublishLimit = Number(req.query.dailyDraftPublishLimit ?? savedJob?.config?.dailyDraftPublishLimit ?? 5);
    const plan = await buildAutoPublishPlan({
      owner: website.owner,
      websiteId: website.websiteId,
      dailyUpdateLimit,
      dailyDraftPublishLimit,
      excludedRemoteIds: savedJob?.config?.excludedRemoteIds || [],
      plannedRemoteIds: savedJob?.config?.plannedRemoteIds || null
    });
    if (savedJob && plan.ok) {
      const nextPlanned = plan.selectedQueue.map(x => x.remoteId);
      await AutomationJob.updateOne(
        { _id: savedJob._id },
        { $set: { 'config.plannedRemoteIds': nextPlanned } }
      );
    }
    res.json(plan);
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/auto-publish/plan/reset', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const remoteId = String(req.body?.remoteId || '').trim();
    const clearAll = Boolean(req.body?.clearAll);
    const savedJob = await AutomationJob.findOne({
      owner: website.owner,
      websiteId: website.websiteId,
      taskType: 'auto_publish'
    }).sort({ updatedAt: -1 }).lean();

    const prevExcluded = Array.isArray(savedJob?.config?.excludedRemoteIds) ? savedJob.config.excludedRemoteIds.map(String) : [];
    const prevPlanned = Array.isArray(savedJob?.config?.plannedRemoteIds) ? savedJob.config.plannedRemoteIds.map(String) : [];
    const nextExcluded = clearAll
      ? []
      : (remoteId && !prevExcluded.includes(remoteId) ? [...prevExcluded, remoteId] : prevExcluded);
    const nextPlannedInput = clearAll
      ? null
      : prevPlanned.filter(id => id !== remoteId);

    const dailyUpdateLimit = Number(req.body?.dailyUpdateLimit ?? savedJob?.config?.dailyUpdateLimit ?? 10);
    const dailyDraftPublishLimit = Number(req.body?.dailyDraftPublishLimit ?? savedJob?.config?.dailyDraftPublishLimit ?? 5);

    const plan = await buildAutoPublishPlan({
      owner: website.owner,
      websiteId: website.websiteId,
      dailyUpdateLimit,
      dailyDraftPublishLimit,
      excludedRemoteIds: nextExcluded,
      plannedRemoteIds: nextPlannedInput
    });

    if (savedJob) {
      await AutomationJob.updateOne(
        { _id: savedJob._id },
        {
          $set: {
            'config.excludedRemoteIds': nextExcluded,
            'config.plannedRemoteIds': plan.ok ? plan.selectedQueue.map(x => x.remoteId) : nextPlannedInput
          }
        }
      );
    }
    res.json({ ...plan, replacedRemoteId: remoteId || null, excludedCount: nextExcluded.length });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

const aiRulesSchema = z.object({
  mode: z.enum(['auto', 'education', 'custom']).default('auto'),
  niche: z.string().trim().max(160).default(''),
  tone: z.string().trim().max(120).default('human_counselor'),
  introMaxWords: z.coerce.number().int().min(55).max(200).default(95),
  noLinksInIntro: z.boolean().default(true),
  internalLinksInBodyOnly: z.boolean().default(true),
  linkMode: z.enum(['both', 'internal_only', 'external_only', 'none']).default('both'),
  fallbackLinksHeading: z.string().trim().max(120).default(''),
  latestUpdatesStyle: z.enum(['short_2_sentences', 'key_takeaways', 'none']).default('short_2_sentences'),
  faqEnrichment: z.boolean().default(true),
  customInstructions: z.string().trim().max(3000).default('')
});

router.get('/websites/:websiteId/ai-rules', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const setting = await WebsiteSetting.findOne({ owner: website.owner, websiteId: website.websiteId }).lean();
    const saved = setting?.configuration?.aiRules || {};
    const isEduDefault = /(?:dleducationconnect|university|college|education|distance)/i.test(`${website.url || ''} ${website.name || ''}`);
    const rules = {
      ...DEFAULT_AI_RULES,
      ...(isEduDefault ? { mode: 'education', niche: 'Distance Education, Universities & Courses', fallbackLinksHeading: 'Students can check some other courses' } : {}),
      ...saved
    };
    res.json({ websiteId: website.websiteId, rules });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.put('/websites/:websiteId/ai-rules', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = aiRulesSchema.parse(req.body || {});
    const existing = await WebsiteSetting.findOne({ owner: website.owner, websiteId: website.websiteId }).lean();
    const prevRules = existing?.configuration?.aiRules || {};
    const nextRules = {
      ...DEFAULT_AI_RULES,
      ...prevRules,
      ...input
    };
    const nextConfig = {
      ...(existing?.configuration || { seo: {}, connector: { status: 'setup_required' }, automation: { enabled: false } }),
      aiRules: nextRules
    };
    await WebsiteSetting.findOneAndUpdate(
      { owner: website.owner, websiteId: website.websiteId },
      { $set: { owner: website.owner, websiteId: website.websiteId, configuration: nextConfig } },
      { upsert: true, new: true }
    );
    await SystemLog.create({
      actor: req.user._id,
      action: 'website.ai_rules_updated',
      targetType: 'Website',
      targetId: website.websiteId,
      details: { mode: nextRules.mode, niche: nextRules.niche }
    });
    res.json({ ok: true, rules: nextRules });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/ai-rules/learn', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const integration = await WebsiteIntegration.findOne({
      owner: website.owner,
      websiteId: website.websiteId,
      provider: { $in: ['solver_connector', 'wordpress', 'shopify', 'wix', 'webflow', 'custom_rest', 'custom_graphql'] },
      status: { $in: ['connected', 'partial'] }
    }).sort({ updatedAt: -1 }).lean();
    if (!integration) {
      return res.status(400).json({ error: 'Connect your website first so SOLVER can read published posts and learn its layout.' });
    }
    const adapter = aiRulesConnectorManager.forIntegration(integration.provider);
    if (!adapter) return res.status(400).json({ error: 'Connector adapter is unavailable.' });

    const httpClient = new SafeApiHttpClient({ timeoutMs: 20000 });
    const secretResolver = async () => {
      if (integration.authMethod === 'none') return null;
      const cred = await WebsiteCredential.findOne({
        owner: website.owner,
        websiteId: website.websiteId,
        environmentId: integration.environmentId,
        status: 'active',
        ...(integration.integrationKey ? { integrationKey: integration.integrationKey } : {})
      }).sort({ updatedAt: -1 }).lean();
      if (!cred) return null;
      return resolveActiveCredentialSecret({
        owner: website.owner,
        websiteId: website.websiteId,
        environmentId: cred.environmentId,
        integrationKey: cred.integrationKey,
        keyName: cred.keyName
      });
    };

    const list = await adapter.readContentList({ integration, secretResolver, httpClient, contentType: 'posts' });
    const sampleItems = (Array.isArray(list) ? list : [])
      .filter(x => String(x.status || '').toLowerCase() === 'published')
      .slice(0, 3);
    const details = await Promise.all(sampleItems.map(it =>
      adapter.readContentDetail({ integration, secretResolver, httpClient, contentType: 'posts', remoteId: it.remoteId })
        .then(d => d.fields || d || it)
        .catch(() => it)
    ));
    const learned = learnWebsiteAiRulesFromPosts(details, website.url);
    const existing = await WebsiteSetting.findOne({ owner: website.owner, websiteId: website.websiteId }).lean();
    const prevRules = existing?.configuration?.aiRules || {};
    const nextRules = {
      ...DEFAULT_AI_RULES,
      ...prevRules,
      ...learned,
      customInstructions: prevRules.customInstructions || ''
    };
    const nextConfig = {
      ...(existing?.configuration || { seo: {}, connector: { status: 'setup_required' }, automation: { enabled: false } }),
      aiRules: nextRules
    };
    await WebsiteSetting.findOneAndUpdate(
      { owner: website.owner, websiteId: website.websiteId },
      { $set: { owner: website.owner, websiteId: website.websiteId, configuration: nextConfig } },
      { upsert: true, new: true }
    );
    res.json({ ok: true, rules: nextRules });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.get('/websites/:websiteId/automation-jobs', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const items = await AutomationJob.find({ owner: website.owner, websiteId: website.websiteId }).sort({ createdAt: -1 }).lean();
    res.json({ items });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/automation-jobs', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = jobCreateSchema.parse(req.body);
    const timezone = validateTimezone(input.timezone);
    const nextExecution = input.permitted && input.frequency !== 'manual'
      ? computeNextExecution(input.frequency, timezone, new Date(), {
        hour: input.scheduleHour,
        minute: input.scheduleMinute,
        weekday: input.scheduleWeekday
      })
      : null;
    const job = await AutomationJob.create({
      owner: website.owner,
      websiteId: website.websiteId,
      name: input.name,
      taskType: input.taskType,
      frequency: input.frequency,
      timezone,
      scheduleHour: input.scheduleHour,
      scheduleMinute: input.scheduleMinute,
      scheduleWeekday: input.scheduleWeekday,
      nextExecution,
      status: input.permitted ? 'scheduled' : 'disabled',
      permitted: input.permitted,
      config: input.config || undefined,
      details: input.details || ''
    });
    await SystemLog.create({
      actor: req.user._id,
      action: 'automation_job.created',
      targetType: 'AutomationJob',
      targetId: String(job._id),
      details: { websiteId: website.websiteId, name: input.name, taskType: input.taskType, frequency: input.frequency, permitted: input.permitted }
    });
    res.status(201).json({ job });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.patch('/websites/:websiteId/automation-jobs/:jobId', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = jobUpdateSchema.parse(req.body);
    const existing = await AutomationJob.findOne({ _id: req.params.jobId, owner: website.owner, websiteId: website.websiteId }).lean();
    if (!existing) return res.status(404).json({ error: 'Automation job not found.' });
    const updates = { ...input };
    if (input.config && existing.config) {
      updates.config = { ...existing.config, ...input.config, activeBatchIds: null };
    } else if (input.config) {
      updates.config = { ...input.config, activeBatchIds: null };
    }
    if (input.timezone) updates.timezone = validateTimezone(input.timezone);
    if (input.status === 'paused') updates.pausedAt = new Date();
    if (input.status === 'scheduled' || input.scheduleHour !== undefined || input.scheduleMinute !== undefined || input.timezone !== undefined) {
      if (input.status === 'scheduled') updates.pausedAt = null;
      const effFreq = input.frequency || existing.frequency || 'daily';
      const effTz = updates.timezone || existing.timezone || 'UTC';
      const effStatus = updates.status || existing.status;
      if (effFreq !== 'manual' && effStatus === 'scheduled') {
        const effHour = input.scheduleHour ?? existing.scheduleHour ?? 9;
        const effMinute = input.scheduleMinute ?? existing.scheduleMinute ?? 0;
        const nowDate = new Date();
        const computed = computeNextExecution(effFreq, effTz, nowDate, {
          hour: effHour,
          minute: effMinute,
          weekday: input.scheduleWeekday ?? existing.scheduleWeekday
        });
        // If user saved the current local minute (e.g., 11:20 at 11:20:15), run in 3s today instead of tomorrow
        const localParts = new Intl.DateTimeFormat('en-US', {
          timeZone: effTz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }).formatToParts(nowDate);
        const curH = Number(localParts.find(p => p.type === 'hour')?.value);
        const curM = Number(localParts.find(p => p.type === 'minute')?.value);
        updates.nextExecution = (effFreq === 'daily' && curH === effHour && curM === effMinute)
          ? new Date(nowDate.getTime() + 3000)
          : computed;
      }
    }
    const updated = await AutomationJob.findOneAndUpdate(
      { _id: req.params.jobId, owner: website.owner, websiteId: website.websiteId },
      { $set: updates },
      { new: true }
    );
    if (!updated) return res.status(404).json({ error: 'Automation job not found.' });
    res.json({ job: updated });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.delete('/websites/:websiteId/automation-jobs/:jobId', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const deleted = await AutomationJob.deleteOne({ _id: req.params.jobId, owner: website.owner, websiteId: website.websiteId });
    if (!deleted.deletedCount) return res.status(404).json({ error: 'Automation job not found.' });
    await SystemLog.create({
      actor: req.user._id,
      action: 'automation_job.deleted',
      targetType: 'AutomationJob',
      targetId: req.params.jobId,
      details: { websiteId: website.websiteId }
    });
    res.json({ deleted: true });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/automation-jobs/:jobId/retry', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const job = await AutomationJob.findOneAndUpdate(
      { _id: req.params.jobId, owner: website.owner, websiteId: website.websiteId, permitted: true },
      { $set: { status: 'scheduled', retryCount: 0, lastError: null, nextExecution: new Date() } },
      { new: true }
    );
    if (!job) return res.status(404).json({ error: 'Permitted automation job not found.' });
    const result = await executeAutomationJob({ jobId: job._id, actor: req.user._id });
    res.json({ job: result?.job || job, execution: result });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.post('/websites/:websiteId/automation-jobs/:jobId/run', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const job = await AutomationJob.findOne({ _id: req.params.jobId, owner: website.owner, websiteId: website.websiteId }).lean();
    if (!job) return res.status(404).json({ error: 'Automation job not found.' });
    if (!job.permitted || job.status === 'disabled' || job.status === 'paused') {
      return res.status(409).json({ error: 'Automation job is paused, disabled, or not explicitly permitted.', code: 'AUTOMATION_NOT_PERMITTED' });
    }
    const result = await executeAutomationJob({ jobId: job._id, actor: req.user._id });
    if (!result) {
      return res.status(409).json({ error: 'Automation job is currently leased by another runner.', code: 'JOB_BUSY' });
    }
    res.json({ job: result.job, execution: result });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.get('/websites/:websiteId/automation-executions', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const items = await AutomationExecution.find({ owner: website.owner, websiteId: website.websiteId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json({ items });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

async function runAutomationCronWorker(req, res) {
  const secret = process.env.CRON_SECRET || '';
  const supplied = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(secret);
  const b = Buffer.from(supplied);
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const deadline = Date.now() + 45_000;
    const executions = [];
    for (let i = 0; i < 5 && Date.now() < deadline; i++) {
      const result = await executeAutomationJob();
      if (!result) break;
      executions.push(result);
    }
    res.json({ claimed: executions.length > 0, count: executions.length, execution: executions[0] || null, executions });
  } catch {
    res.status(503).json({ error: 'Automation worker unavailable' });
  }
}

router.get('/internal/automation/worker', runAutomationCronWorker);
router.post('/internal/automation/worker', runAutomationCronWorker);

router.get('/notifications', authenticate, async (req, res, next) => {
  try {
    const items = await Notification.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(30).lean();
    res.json({ items });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

router.patch('/notifications/:id/read', authenticate, async (req, res, next) => {
  try {
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, owner: req.user._id },
      { $set: { read: true } },
      { new: true }
    );
    if (!updated) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ notification: updated });
  } catch (error) {
    if (error?.name === 'ZodError') return next(error);
    return res.status(400).json({ error: error?.message || 'Auto-publish failed.' });
  }
});

export default router;
