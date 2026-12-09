import { randomUUID } from 'node:crypto';
import {
  AutomationExecution,
  AutomationJob,
  Backup,
  ContentChangeProposal,
  Notification,
  SeoRecommendation,
  SystemLog,
  Website,
  WebsiteCredential,
  WebsiteIntegration,
  WebsitePage
} from '../models/index.js';
import { buildDeterministicSeoFix } from '../seo/optimizer.js';
import { computeFieldDiff, computeSnapshotHash } from '../integrations/website-connectors/adapters/proposal-helpers.js';

export const AUTOMATION_LEASE_MS = 90_000;

export function validateTimezone(tz = 'UTC') {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function getZonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });
  const map = Object.fromEntries(fmt.formatToParts(date).map(p => [p.type, p.value]));
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
    weekday: WEEKDAYS[map.weekday] ?? 0
  };
}

function addCalendarDays(year, month, day, deltaDays) {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/**
 * Deterministically resolves local wall-clock (year, month, day, hour, minute) in `timeZone` to UTC:
 * - Ambiguous fall-back times: picks the earliest instant strictly > `afterMs` (standard/earlier occurrence if still future, else later).
 * - Nonexistent spring-forward times: advances deterministically to the first valid local instant >= target wall-clock.
 */
export function resolveZonedWallClock({ year, month, day, hour = 9, minute = 0, timeZone = 'UTC', afterMs = 0 }) {
  const tz = validateTimezone(timeZone);
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

  let guess = targetAsUtc;
  for (let i = 0; i < 3; i++) {
    const p = getZonedParts(new Date(guess), tz);
    const localAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    guess += targetAsUtc - localAsUtc;
  }

  const resolvedParts = getZonedParts(new Date(guess), tz);
  const matchesTarget =
    resolvedParts.year === year &&
    resolvedParts.month === month &&
    resolvedParts.day === day &&
    resolvedParts.hour === hour &&
    resolvedParts.minute === minute;

  if (matchesTarget) {
    // Check for fall-back ambiguity (an hour earlier may map to the same local wall-clock)
    const earlier = guess - 3600_000;
    const ep = getZonedParts(new Date(earlier), tz);
    if (ep.year === year && ep.month === month && ep.day === day && ep.hour === hour && ep.minute === minute && earlier > afterMs) {
      return new Date(earlier);
    }
    if (guess <= afterMs) {
      const later = guess + 3600_000;
      const lp = getZonedParts(new Date(later), tz);
      if (lp.year === year && lp.month === month && lp.day === day && lp.hour === hour && lp.minute === minute) {
        return new Date(later);
      }
    }
    return new Date(guess);
  }

  // Spring-forward gap: find the first valid instant at or after the skipped local wall-clock
  let cursor = targetAsUtc - 14 * 3600_000;
  const end = targetAsUtc + 14 * 3600_000;
  while (cursor <= end) {
    const p = getZonedParts(new Date(cursor), tz);
    const pKey = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
    if (pKey >= targetAsUtc) {
      return new Date(cursor);
    }
    cursor += 60_000;
  }
  return new Date(guess);
}

export function computeNextExecution(frequency, timezone = 'UTC', fromDate = new Date(), options = {}) {
  if (frequency === 'manual') return null;
  const tz = validateTimezone(timezone);
  const base = fromDate instanceof Date ? fromDate : new Date(fromDate);
  const baseMs = base.getTime();

  if (frequency === 'hourly') {
    return new Date(baseMs + 60 * 60 * 1000);
  }

  const localNow = getZonedParts(base, tz);
  const hour = Number.isInteger(options.hour) ? options.hour : 9;
  const minute = Number.isInteger(options.minute) ? options.minute : 0;

  if (frequency === 'weekly') {
    const targetWeekday = Number.isInteger(options.weekday) ? options.weekday : localNow.weekday;
    let deltaDays = (targetWeekday - localNow.weekday + 7) % 7;
    if (deltaDays === 0) {
      const candidateToday = resolveZonedWallClock({ year: localNow.year, month: localNow.month, day: localNow.day, hour, minute, timeZone: tz, afterMs: baseMs });
      if (candidateToday.getTime() > baseMs) return candidateToday;
      deltaDays = 7;
    }
    const nextDate = addCalendarDays(localNow.year, localNow.month, localNow.day, deltaDays);
    return resolveZonedWallClock({ ...nextDate, hour, minute, timeZone: tz, afterMs: baseMs });
  }

  // Daily at configured local wall-clock time
  const todayCandidate = resolveZonedWallClock({ year: localNow.year, month: localNow.month, day: localNow.day, hour, minute, timeZone: tz, afterMs: baseMs });
  if (todayCandidate.getTime() > baseMs) return todayCandidate;
  const tomorrow = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
  return resolveZonedWallClock({ ...tomorrow, hour, minute, timeZone: tz, afterMs: baseMs });
}

export async function claimDueAutomationJob(jobId = null, now = new Date()) {
  const leaseId = `LEASE-${randomUUID()}`;
  const leaseUntil = new Date(now.getTime() + AUTOMATION_LEASE_MS);
  const filter = {
    permitted: true,
    status: { $in: ['scheduled', 'running', 'completed'] },
    $and: [
      { $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: null }, { leaseUntil: { $lte: now } }] },
      ...(jobId ? [{ _id: jobId }] : [{ frequency: { $ne: 'manual' }, nextExecution: { $lte: now } }])
    ]
  };
  const claimed = await AutomationJob.findOneAndUpdate(
    filter,
    { $set: { status: 'running', leaseId, leaseUntil } },
    { new: true }
  );
  if (!claimed) return null;
  return { job: claimed, leaseId };
}

async function runTaskLogic(job, website) {
  const taskType = job.taskType || 'seo_proposals';
  const scope = { owner: job.owner, websiteId: job.websiteId };

  if (taskType === 'seo_proposals') {
    const recs = await SeoRecommendation.find({ ...scope, status: 'open' }).limit(5).lean();
    const integration = await WebsiteIntegration.findOne({ ...scope, status: { $in: ['connected', 'partial'] } }).lean();
    if (!recs.length) {
      return { ok: true, summary: 'No open SEO recommendations found; 0 proposals created.' };
    }
    if (!integration) {
      return { ok: true, summary: `Found ${recs.length} open recommendations; connect an authorized CMS integration to generate proposals.` };
    }
    let created = 0;
    for (const rec of recs) {
      const fix = buildDeterministicSeoFix(rec, {});
      const proposedFields = fix.proposedFields;
      const snapshotHash = computeSnapshotHash({ action: 'create_draft', remoteContentType: 'pages', remoteId: '', proposedFields, remoteRevision: '' });
      await ContentChangeProposal.create({
        proposalId: `PROP-${randomUUID()}`,
        owner: job.owner,
        websiteId: job.websiteId,
        environmentId: integration.environmentId,
        integrationId: integration.integrationId,
        remoteContentType: 'pages',
        remoteId: '',
        action: 'create_draft',
        proposedFields,
        beforeSnapshot: {},
        remoteRevision: '',
        snapshotHash,
        diffSummary: computeFieldDiff({}, proposedFields),
        status: 'pending_approval',
        requestedBy: job.owner,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });
      created++;
    }
    return { ok: true, summary: `Generated ${created} pending-approval draft proposals from SEO recommendations.` };
  }

  if (taskType === 'backup_check') {
    const backups = await Backup.find(scope).sort({ createdAt: -1 }).limit(10).lean();
    let verifiedCount = 0;
    for (const b of backups) {
      if (b.checksumSha256 && b.snapshotData) {
        const expected = computeSnapshotHash(b.snapshotData);
        if (expected === b.checksumSha256) {
          await Backup.findOneAndUpdate({ _id: b._id, owner: job.owner }, { $set: { status: 'verified', verifiedAt: new Date() } });
          verifiedCount++;
        } else {
          await Backup.findOneAndUpdate({ _id: b._id, owner: job.owner }, { $set: { status: 'failed' } });
        }
      }
    }
    return { ok: true, summary: `Verified ${verifiedCount} of ${backups.length} backup snapshots.` };
  }

  if (taskType === 'analytics_sync') {
    const hasGoogleCred = await WebsiteCredential.findOne({ ...scope, integrationKey: { $in: ['google-gsc', 'google-ga4'] }, status: 'active' }).lean();
    if (!hasGoogleCred) {
      return { ok: true, summary: 'Google OAuth credential not configured; analytics sync remains pending authorization.' };
    }
    return { ok: true, summary: 'Google OAuth credential active and ready for Search Console / GA4 sync.' };
  }

  // seo_audit readiness check
  const pageCount = await WebsitePage.countDocuments(scope);
  return { ok: true, summary: `SEO readiness check completed for ${website?.name || job.websiteId} (${pageCount} discovered pages).` };
}

export async function executeAutomationJob({ jobId = null, actor = null, now = new Date() } = {}) {
  const claimed = await claimDueAutomationJob(jobId, now);
  if (!claimed) return null;

  const { job, leaseId } = claimed;
  const startedAt = new Date();
  const executionId = `EXEC-${randomUUID()}`;
  const retryAttempt = Number(job.retryCount || 0);

  await AutomationExecution.create({
    executionId,
    owner: job.owner,
    websiteId: job.websiteId,
    jobId: job._id,
    taskType: job.taskType || 'seo_proposals',
    status: 'running',
    retryAttempt,
    startedAt
  });

  try {
    const website = await Website.findOne({ owner: job.owner, websiteId: job.websiteId, archivedAt: { $exists: false }, removedAt: { $exists: false } }).lean();
    if (!website) {
      throw Object.assign(new Error('Website is archived or unavailable.'), { code: 'WEBSITE_INACTIVE' });
    }

    const result = await runTaskLogic(job, website);
    const completedAt = new Date();
    const nextExecution = computeNextExecution(job.frequency || 'daily', job.timezone || 'UTC', completedAt, {
      hour: job.scheduleHour ?? 9,
      minute: job.scheduleMinute ?? 0,
      weekday: job.scheduleWeekday
    });
    const nextStatus = job.frequency === 'manual' ? 'completed' : 'scheduled';

    const updatedJob = await AutomationJob.findOneAndUpdate(
      { _id: job._id, leaseId },
      {
        $set: {
          status: nextStatus,
          lastExecution: completedAt,
          nextExecution,
          retryCount: 0,
          lastError: null,
          lastResult: { summary: result.summary, completedAt }
        },
        $unset: { leaseId: 1, leaseUntil: 1 }
      },
      { new: true }
    );

    await AutomationExecution.findOneAndUpdate(
      { executionId },
      {
        $set: {
          status: 'completed',
          completedAt,
          durationMs: completedAt.getTime() - startedAt.getTime(),
          summary: result.summary
        }
      }
    );

    await Notification.create({
      owner: job.owner,
      message: `Automation "${job.name}" completed: ${result.summary}`,
      read: false
    });

    await SystemLog.create({
      actor: actor || job.owner,
      action: 'automation_job.executed',
      targetType: 'AutomationJob',
      targetId: String(job._id),
      details: { websiteId: job.websiteId, executionId, taskType: job.taskType }
    });

    return { job: updatedJob, executionId, status: 'completed', summary: result.summary };
  } catch (error) {
    const completedAt = new Date();
    const nextRetry = retryAttempt + 1;
    const maxRetries = Number(job.maxRetries || 3);
    const exhausted = nextRetry >= maxRetries;
    const backoffMs = Math.min(3600_000, 60_000 * 2 ** retryAttempt);

    const updatedJob = await AutomationJob.findOneAndUpdate(
      { _id: job._id, leaseId },
      {
        $set: {
          status: exhausted ? 'failed' : 'scheduled',
          retryCount: nextRetry,
          nextExecution: exhausted ? null : new Date(completedAt.getTime() + backoffMs),
          lastError: error.code || 'EXECUTION_FAILED'
        },
        $unset: { leaseId: 1, leaseUntil: 1 }
      },
      { new: true }
    );

    await AutomationExecution.findOneAndUpdate(
      { executionId },
      {
        $set: {
          status: 'failed',
          completedAt,
          durationMs: completedAt.getTime() - startedAt.getTime(),
          summary: error.message || 'Automation job failed.',
          errorCategory: error.code || 'EXECUTION_FAILED'
        }
      }
    );

    await Notification.create({
      owner: job.owner,
      message: `Automation "${job.name}" failed (${error.code || 'EXECUTION_FAILED'}). ${exhausted ? 'Retry limit reached.' : 'Scheduled for retry.'}`,
      read: false
    });

    return { job: updatedJob, executionId, status: 'failed', error: error.message };
  }
}
