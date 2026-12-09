import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import {
  AutomationExecution,
  Backup,
  ConnectorActivity,
  ContentOperation,
  DateRecord,
  KeywordHistory,
  SeoAudit,
  SystemLog,
  UpdateHistory,
  User,
  Website,
  WebsitePage
} from '../models/index.js';
import { allowRoles, authenticate } from '../middleware/auth.js';
import { websiteAccessFilter } from '../integrations/website-connectors/security/access.js';
import { computeSnapshotHash } from '../integrations/website-connectors/adapters/proposal-helpers.js';
import { runAiSeoAgent } from '../seo/ai-agent.js';
import { autoDiscoverKeywords } from '../seo/keyword-extractor.js';

const router = Router();
const writeRoles = allowRoles('website_manager', 'super_admin');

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

// --- Keywords ---
const keywordSchema = z.object({
  keyword: z.string().trim().min(1).max(200),
  group: z.string().trim().min(1).max(80).default('general'),
  intent: z.enum(['informational', 'commercial', 'transactional', 'navigational']).default('informational'),
  targetUrl: z.string().trim().max(500).optional(),
  position: z.number().min(0).optional(),
  impressions: z.number().min(0).optional(),
  clicks: z.number().min(0).optional()
}).strict();

router.get('/websites/:websiteId/keywords', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const filter = { owner: website.owner, websiteId: website.websiteId, status: { $ne: 'archived' } };
    if (req.query.group) filter.group = String(req.query.group);
    if (req.query.intent) filter.intent = String(req.query.intent);
    const items = await KeywordHistory.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ items });
  } catch (error) {
    next(error);
  }
});

router.post('/websites/:websiteId/keywords', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = keywordSchema.parse(req.body);
    const created = await KeywordHistory.create({
      owner: website.owner,
      websiteId: website.websiteId,
      ...input,
      landingPage: input.targetUrl || undefined,
      date: new Date()
    });
    res.status(201).json({ keyword: created });
  } catch (error) {
    next(error);
  }
});

router.patch('/websites/:websiteId/keywords/:keywordId', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = keywordSchema.partial().parse(req.body);
    const updated = await KeywordHistory.findOneAndUpdate(
      { _id: req.params.keywordId, owner: website.owner, websiteId: website.websiteId },
      { $set: { ...input, ...(input.targetUrl !== undefined ? { landingPage: input.targetUrl } : {}) } },
      { new: true }
    );
    if (!updated) return res.status(404).json({ error: 'Keyword not found.' });
    res.json({ keyword: updated });
  } catch (error) {
    next(error);
  }
});

router.delete('/websites/:websiteId/keywords/:keywordId', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const deleted = await KeywordHistory.deleteOne({ _id: req.params.keywordId, owner: website.owner, websiteId: website.websiteId });
    if (!deleted.deletedCount) return res.status(404).json({ error: 'Keyword not found.' });
    res.json({ deleted: true });
  } catch (error) {
    next(error);
  }
});

router.post('/websites/:websiteId/keywords/auto-discover', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const result = await autoDiscoverKeywords({ owner: website.owner, websiteId: website.websiteId });
    await SystemLog.create({
      actor: req.user._id,
      action: 'keywords.auto_discovered',
      targetType: 'Website',
      targetId: website.websiteId,
      details: { added: result.added, skipped: result.skipped, totalPages: result.totalPages }
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.get('/websites/:websiteId/keywords/analysis', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const scope = { owner: website.owner, websiteId: website.websiteId };
    const [keywords, pages] = await Promise.all([
      KeywordHistory.find({ ...scope, status: { $ne: 'archived' } }).lean(),
      WebsitePage.find(scope).select('url title').lean()
    ]);

    const byKeyword = new Map();
    for (const kw of keywords) {
      const key = String(kw.keyword || '').toLowerCase();
      if (!byKeyword.has(key)) byKeyword.set(key, new Set());
      const mapped = kw.targetUrl || kw.landingPage;
      if (mapped) byKeyword.get(key).add(mapped);
    }
    const cannibalization = [...byKeyword.entries()]
      .filter(([, urls]) => urls.size > 1)
      .map(([keyword, urls]) => ({ keyword, urls: [...urls] }));

    const mappedUrls = new Set(keywords.map(k => k.targetUrl || k.landingPage).filter(Boolean));
    const contentGaps = pages.filter(p => !mappedUrls.has(p.url)).slice(0, 20).map(p => ({ url: p.url, title: p.title || '' }));

    res.json({ cannibalization, contentGaps, totalKeywords: keywords.length, totalPages: pages.length });
  } catch (error) {
    next(error);
  }
});

// --- Backups ---
router.get('/websites/:websiteId/backups', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const items = await Backup.find({ owner: website.owner, websiteId: website.websiteId }).sort({ createdAt: -1 }).limit(100).lean();
    res.json({ items });
  } catch (error) {
    next(error);
  }
});

router.post('/websites/:websiteId/backups/:backupId/verify', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const backup = await Backup.findOne({ _id: req.params.backupId, owner: website.owner, websiteId: website.websiteId }).lean();
    if (!backup) return res.status(404).json({ error: 'Backup not found.' });
    if (!backup.checksumSha256 || !backup.snapshotData) {
      return res.status(409).json({ error: 'Backup has no verifiable checksum or snapshot payload.', verified: false });
    }
    const computed = computeSnapshotHash(backup.snapshotData);
    const valid = computed === backup.checksumSha256;
    const updated = await Backup.findOneAndUpdate(
      { _id: backup._id, owner: website.owner },
      { $set: { status: valid ? 'verified' : 'failed', verifiedAt: new Date() } },
      { new: true }
    );
    res.json({ verified: valid, backup: updated });
  } catch (error) {
    next(error);
  }
});

router.post('/websites/:websiteId/backups/:backupId/restore', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const backup = await Backup.findOne({ _id: req.params.backupId, owner: website.owner, websiteId: website.websiteId }).lean();
    if (!backup) return res.status(404).json({ error: 'Backup not found.' });
    if (backup.status !== 'verified') {
      return res.status(409).json({ error: 'Backup must pass integrity verification before restore is permitted.', code: 'BACKUP_UNVERIFIED' });
    }
    res.status(400).json({
      error: 'Direct backup restore must be executed through the Content Workspace rollback operation for the associated integration so remote revision checks and audit logging run.',
      code: 'USE_CONTENT_ROLLBACK',
      reference: backup.reference,
      remoteId: backup.remoteId || null
    });
  } catch (error) {
    next(error);
  }
});

// --- Unified History ---
router.get('/websites/:websiteId/history', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const typeFilter = String(req.query.type || 'all');
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const scope = { owner: website.owner, websiteId: website.websiteId };

    const [updates, audits, operations, executions, activities, logs] = await Promise.all([
      typeFilter === 'all' || typeFilter === 'content' ? UpdateHistory.find(scope).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([]),
      typeFilter === 'all' || typeFilter === 'seo' ? SeoAudit.find(scope).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([]),
      typeFilter === 'all' || typeFilter === 'content' ? ContentOperation.find(scope).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([]),
      typeFilter === 'all' || typeFilter === 'automation' ? AutomationExecution.find(scope).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([]),
      typeFilter === 'all' || typeFilter === 'connector' ? ConnectorActivity.find(scope).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([]),
      typeFilter === 'all' || typeFilter === 'security' ? SystemLog.find({ 'details.websiteId': website.websiteId }).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([])
    ]);

    const timeline = [
      ...updates.map(u => ({ id: String(u._id), category: 'content', action: u.changeType, summary: `${u.changeType} (${u.verificationStatus || 'unverified'})`, timestamp: u.createdAt })),
      ...audits.map(a => ({ id: String(a._id), category: 'seo', action: 'seo.audit', summary: `SEO audit ${a.status} (${a.processedPages || 0}/${a.totalPages || 0} pages)`, timestamp: a.createdAt })),
      ...operations.map(o => ({ id: o.operationId, category: 'content', action: o.action, summary: `Operation ${o.action}: ${o.status}`, timestamp: o.completedAt || o.createdAt })),
      ...executions.map(e => ({ id: e.executionId, category: 'automation', action: e.taskType || 'automation', summary: e.summary || e.status, timestamp: e.completedAt || e.startedAt })),
      ...activities.map(a => ({ id: String(a._id), category: 'connector', action: a.action, summary: `${a.action} (${a.status || 'ok'})`, timestamp: a.createdAt })),
      ...logs.map(l => ({ id: String(l._id), category: 'security', action: l.action, summary: l.action, timestamp: l.createdAt }))
    ].sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));

    const total = timeline.length;
    const paged = timeline.slice((page - 1) * limit, page * limit);
    res.json({ items: paged, total, page, limit });
  } catch (error) {
    next(error);
  }
});

// --- Dates / Scheduling ---
const scheduleSchema = z.object({
  title: z.string().trim().min(1).max(200),
  scheduledAt: z.coerce.date(),
  category: z.enum(['content_publish', 'automation_run', 'seo_review', 'general']).default('general'),
  sourceUrl: z.string().trim().max(500).optional()
}).strict();

router.get('/websites/:websiteId/schedule', authenticate, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const items = await DateRecord.find({ owner: website.owner, websiteId: website.websiteId }).sort({ scheduledAt: 1, date: 1 }).limit(100).lean();
    res.json({ items });
  } catch (error) {
    next(error);
  }
});

router.post('/websites/:websiteId/schedule', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = scheduleSchema.parse(req.body);
    const created = await DateRecord.create({
      owner: website.owner,
      websiteId: website.websiteId,
      title: input.title,
      date: input.scheduledAt,
      scheduledAt: input.scheduledAt,
      category: input.category,
      sourceUrl: input.sourceUrl,
      status: 'scheduled'
    });
    res.status(201).json({ item: created });
  } catch (error) {
    next(error);
  }
});

router.patch('/websites/:websiteId/schedule/:dateId', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = z.object({
      scheduledAt: z.coerce.date().optional(),
      status: z.enum(['scheduled', 'completed', 'cancelled', 'missed']).optional(),
      title: z.string().trim().min(1).max(200).optional()
    }).strict().parse(req.body);
    const updates = { ...input, ...(input.scheduledAt ? { date: input.scheduledAt } : {}) };
    const updated = await DateRecord.findOneAndUpdate(
      { _id: req.params.dateId, owner: website.owner, websiteId: website.websiteId },
      { $set: updates },
      { new: true }
    );
    if (!updated) return res.status(404).json({ error: 'Scheduled item not found.' });
    res.json({ item: updated });
  } catch (error) {
    next(error);
  }
});

router.delete('/websites/:websiteId/schedule/:dateId', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const deleted = await DateRecord.deleteOne({ _id: req.params.dateId, owner: website.owner, websiteId: website.websiteId });
    if (!deleted.deletedCount) return res.status(404).json({ error: 'Scheduled item not found.' });
    res.json({ deleted: true });
  } catch (error) {
    next(error);
  }
});

// --- AI SEO Agent ---
router.post('/websites/:websiteId/ai-agent/analyze', authenticate, writeRoles, async (req, res, next) => {
  try {
    const website = await resolveWebsite(req, res);
    if (!website) return;
    const input = z.object({
      generateProposals: z.boolean().default(false),
      integrationId: z.string().trim().optional()
    }).strict().default({}).parse(req.body || {});
    const report = await runAiSeoAgent({
      website,
      actor: req.user._id,
      generateProposals: input.generateProposals,
      integrationId: input.integrationId || null
    });
    res.json(report);
  } catch (error) {
    next(error);
  }
});

// --- Account Profile & Security ---
router.patch('/auth/profile', authenticate, async (req, res, next) => {
  try {
    const input = z.object({ name: z.string().trim().min(1).max(100) }).strict().parse(req.body);
    const updated = await User.findByIdAndUpdate(req.user._id, { $set: { name: input.name } }, { new: true }).select('name email role status');
    await SystemLog.create({ actor: req.user._id, action: 'user.profile_updated', targetType: 'User', targetId: String(req.user._id) });
    res.json({ user: { id: updated._id, name: updated.name, email: updated.email, role: updated.role } });
  } catch (error) {
    next(error);
  }
});

router.post('/auth/change-password', authenticate, async (req, res, next) => {
  try {
    const input = z.object({
      currentPassword: z.string().min(1).max(128),
      newPassword: z.string().min(10).max(128)
    }).strict().parse(req.body);
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user || !(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    user.passwordHash = await bcrypt.hash(input.newPassword, 12);
    await user.save();
    await SystemLog.create({ actor: req.user._id, action: 'user.password_changed', targetType: 'User', targetId: String(user._id) });
    res.json({ updated: true });
  } catch (error) {
    next(error);
  }
});

router.get('/auth/sessions', authenticate, (req, res) => {
  res.json({
    sessionType: 'stateless_bearer_jwt',
    revocationListSupported: false,
    user: { id: req.user._id, email: req.user.email, role: req.user.role, status: req.user.status }
  });
});

export default router;
