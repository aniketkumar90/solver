import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { runAtlasDiagnostics } from '../diagnostics/atlas.js';
import { authenticate, allowRoles } from '../middleware/auth.js';
import { AutomationExecution, AutomationJob, SystemLog } from '../models/index.js';
import { executeAutomationJob } from '../automation/scheduler.js';
import { readVaultKeyring } from '../integrations/website-connectors/security/credential-vault.js';
import { getGoogleOAuthConfig } from '../integrations/google/google-oauth.js';

export function createAdminSystemRouter({
  authenticateMiddleware = authenticate,
  roleMiddleware = allowRoles('super_admin'),
  diagnostics = runAtlasDiagnostics
} = {}) {
  const router = Router();

  router.get('/atlas-diagnostics', authenticateMiddleware, roleMiddleware, async (req, res) => {
    const started = Date.now();
    try {
      const result = await diagnostics({ connection: mongoose.connection, uri: process.env.MONGODB_URI, logger: console });
      res.json(result);
    } catch (error) {
      console.error('atlas-diagnostics internal failure', JSON.stringify({ name: error?.name || 'Error', code: typeof error?.code === 'string' ? error.code : 'UNKNOWN' }));
      res.status(500).json({
        status: 'fail',
        checkedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        failureCategories: ['DIAGNOSTIC_INTERNAL_ERROR'],
        checks: {
          diagnostic: { status: 'fail', durationMs: Date.now() - started, category: 'DIAGNOSTIC_INTERNAL_ERROR', message: 'The diagnostic could not be completed.' }
        }
      });
    }
  });

  router.get('/jobs', authenticateMiddleware, roleMiddleware, async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const filter = {};
      if (req.query.status) filter.status = String(req.query.status);
      if (req.query.websiteId) filter.websiteId = String(req.query.websiteId);

      const [items, total, executions] = await Promise.all([
        AutomationJob.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).populate('owner', 'name email').lean(),
        AutomationJob.countDocuments(filter),
        AutomationExecution.find(req.query.websiteId ? { websiteId: String(req.query.websiteId) } : {}).sort({ createdAt: -1 }).limit(25).lean()
      ]);
      res.json({ items, total, page, limit, executions });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/jobs/:jobId', authenticateMiddleware, roleMiddleware, async (req, res, next) => {
    try {
      const input = z.object({ status: z.enum(['scheduled', 'paused', 'disabled']) }).strict().parse(req.body);
      const updates = { status: input.status, ...(input.status === 'paused' ? { pausedAt: new Date() } : { pausedAt: null }) };
      const updated = await AutomationJob.findOneAndUpdate({ _id: req.params.jobId }, { $set: updates }, { new: true });
      if (!updated) return res.status(404).json({ error: 'Automation job not found.' });
      await SystemLog.create({
        actor: req.user._id,
        action: 'admin.automation_job_updated',
        targetType: 'AutomationJob',
        targetId: String(updated._id),
        details: { status: input.status, websiteId: updated.websiteId }
      });
      res.json({ job: updated });
    } catch (error) {
      next(error);
    }
  });

  router.post('/jobs/:jobId/retry', authenticateMiddleware, roleMiddleware, async (req, res, next) => {
    try {
      const job = await AutomationJob.findOneAndUpdate(
        { _id: req.params.jobId, permitted: true },
        { $set: { status: 'scheduled', retryCount: 0, lastError: null, nextExecution: new Date() } },
        { new: true }
      );
      if (!job) return res.status(404).json({ error: 'Permitted automation job not found.' });
      const execution = await executeAutomationJob({ jobId: job._id, actor: req.user._id });
      res.json({ job: execution?.job || job, execution });
    } catch (error) {
      next(error);
    }
  });

  router.get('/settings', authenticateMiddleware, roleMiddleware, (req, res) => {
    let vaultConfigured = false;
    let activeKeyVersion = null;
    try {
      const ring = readVaultKeyring(process.env);
      vaultConfigured = true;
      activeKeyVersion = ring.activeVersion;
    } catch {
      vaultConfigured = false;
    }
    const google = getGoogleOAuthConfig(process.env);
    const corsOrigins = String(process.env.CLIENT_ORIGIN || 'http://localhost:5173')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    res.json({
      platform: {
        nodeEnv: process.env.NODE_ENV || 'development',
        vercelRuntime: process.env.VERCEL === '1',
        corsOriginCount: corsOrigins.length,
        rateLimitWindowMinutes: 15,
        apiRateLimitMax: 300,
        authRateLimitMax: 20
      },
      security: {
        jwtConfigured: Boolean(process.env.JWT_SECRET),
        vaultConfigured,
        activeKeyVersion,
        cronSecretConfigured: Boolean(process.env.CRON_SECRET),
        mailDeliveryConfigured: false
      },
      integrations: {
        googleOAuthConfigured: google.configured,
        pendingExternalCredentials: google.pendingExternalCredentials
      },
      automation: {
        setupCronSchedule: '0 8 * * *',
        automationCronSchedule: '0 9 * * *',
        hobbyCompatible: true,
        hourlyRequiresProOrExternalScheduler: true,
        maxJobsPerCronTick: 5
      }
    });
  });

  return router;
}

export default createAdminSystemRouter();
