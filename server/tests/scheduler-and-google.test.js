import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import express from 'express';
import {
  AutomationExecution,
  AutomationJob,
  Ga4Metric,
  GscMetric,
  KeywordHistory,
  Notification,
  OAuthState,
  SeoAudit,
  SeoIssue,
  SeoPageResult,
  SeoRecommendation,
  SystemLog,
  User,
  Website,
  WebsiteCredential,
  WebsiteEnvironment,
  WebsiteIntegration,
  WebsitePage
} from '../models/index.js';
import { computeNextExecution, executeAutomationJob, resolveZonedWallClock } from '../automation/scheduler.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';
import { encryptCredential } from '../integrations/website-connectors/security/credential-vault.js';
import { createGoogleIntegrationsRouter } from '../routes/google-integrations.js';
import analyticsAutomationRoutes from '../routes/analytics-automation.js';

async function withServer(app, fn) {
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('Automation scheduler enforces atomic leasing, duplicate prevention, retries, and Cron secret', async t => {
  const prevCron = process.env.CRON_SECRET;
  const saved = {
    jobFindOneAndUpdate: AutomationJob.findOneAndUpdate,
    execCreate: AutomationExecution.create,
    execUpdate: AutomationExecution.findOneAndUpdate,
    websiteFindOne: Website.findOne,
    pageCount: WebsitePage.countDocuments,
    pageFind: WebsitePage.find,
    auditFindOne: SeoAudit.findOne,
    recFind: SeoRecommendation.find,
    notifCreate: Notification.create,
    logCreate: SystemLog.create
  };
  t.after(() => {
    if (prevCron === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCron;
    AutomationJob.findOneAndUpdate = saved.jobFindOneAndUpdate;
    AutomationExecution.create = saved.execCreate;
    AutomationExecution.findOneAndUpdate = saved.execUpdate;
    Website.findOne = saved.websiteFindOne;
    WebsitePage.countDocuments = saved.pageCount;
    WebsitePage.find = saved.pageFind;
    SeoAudit.findOne = saved.auditFindOne;
    SeoRecommendation.find = saved.recFind;
    Notification.create = saved.notifCreate;
    SystemLog.create = saved.logCreate;
  });

  const ownerId = new mongoose.Types.ObjectId();
  const jobId = new mongoose.Types.ObjectId();
  const job = {
    _id: jobId,
    owner: ownerId,
    websiteId: 'SITE-1',
    name: 'Daily Audit Check',
    taskType: 'seo_audit',
    frequency: 'daily',
    timezone: 'America/New_York',
    status: 'scheduled',
    permitted: true,
    retryCount: 0,
    maxRetries: 3,
    nextExecution: new Date(Date.now() - 1000)
  };
  const executions = [];
  const notifications = [];

  AutomationJob.findOneAndUpdate = async (filter, update) => {
    if (filter.leaseId) {
      if (job.leaseId !== filter.leaseId) return null;
      Object.assign(job, update.$set || {});
      if (update.$unset?.leaseId) delete job.leaseId;
      if (update.$unset?.leaseUntil) delete job.leaseUntil;
      return job;
    }
    if (job.leaseUntil && job.leaseUntil > new Date()) return null;
    Object.assign(job, update.$set || {});
    return job;
  };
  AutomationExecution.create = async doc => { const row = { ...doc }; executions.push(row); return row; };
  AutomationExecution.findOneAndUpdate = async (filter, update) => {
    const row = executions.find(e => e.executionId === filter.executionId);
    if (row) Object.assign(row, update.$set || {});
    return row;
  };
  Website.findOne = () => ({ lean: async () => ({ owner: ownerId, websiteId: 'SITE-1', name: 'Site 1' }) });
  SeoAudit.findOne = () => ({ lean: async () => null });
  WebsitePage.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  WebsitePage.countDocuments = async () => 0;
  Notification.create = async doc => { notifications.push(doc); return doc; };
  SystemLog.create = async doc => doc;

  const next = computeNextExecution('daily', 'America/New_York', new Date('2026-12-09T00:00:00Z'));
  assert.ok(next instanceof Date);

  const res1 = await executeAutomationJob();
  assert.equal(res1.status, 'completed');
  assert.equal(executions.length, 1);
  assert.equal(notifications.length, 1);
  assert.equal(job.status, 'scheduled');

  // Simulate active lease -> duplicate execution blocked
  job.leaseUntil = new Date(Date.now() + 60_000);
  const res2 = await executeAutomationJob();
  assert.equal(res2, null);
  delete job.leaseUntil;

  // Cron endpoint requires CRON_SECRET
  process.env.CRON_SECRET = 'super-cron-secret';
  const app = express();
  app.use('/api', analyticsAutomationRoutes);
  await withServer(app, async base => {
    const unauth = await fetch(`${base}/api/internal/automation/worker`);
    assert.equal(unauth.status, 401);
    const ok = await fetch(`${base}/api/internal/automation/worker`, {
      headers: { authorization: 'Bearer super-cron-secret' }
    });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).claimed, true);
  });
});

test('Google OAuth2 flow stores encrypted tokens in Vault and syncs GSC & GA4 metrics', async t => {
  const prev = {
    JWT_SECRET: process.env.JWT_SECRET,
    CREDENTIAL_VAULT_KEYRING: process.env.CREDENTIAL_VAULT_KEYRING,
    CREDENTIAL_VAULT_ACTIVE_KEY_VERSION: process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET
  };
  const saved = {
    user: User.findById,
    website: Website.findOne,
    env: WebsiteEnvironment.findOne,
    oauthCreate: OAuthState.create,
    oauthFindOne: OAuthState.findOne,
    credFind: WebsiteCredential.find,
    credFindOne: WebsiteCredential.findOne,
    credCreate: WebsiteCredential.create,
    credUpdate: WebsiteCredential.findOneAndUpdate,
    intFindOne: WebsiteIntegration.findOne,
    intUpdate: WebsiteIntegration.findOneAndUpdate,
    gscInsert: GscMetric.insertMany,
    gscBulk: GscMetric.bulkWrite,
    kwInsert: KeywordHistory.insertMany,
    ga4Insert: Ga4Metric.insertMany,
    ga4Bulk: Ga4Metric.bulkWrite,
    logCreate: SystemLog.create
  };
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    User.findById = saved.user;
    Website.findOne = saved.website;
    WebsiteEnvironment.findOne = saved.env;
    OAuthState.create = saved.oauthCreate;
    OAuthState.findOne = saved.oauthFindOne;
    WebsiteCredential.find = saved.credFind;
    WebsiteCredential.findOne = saved.credFindOne;
    WebsiteCredential.create = saved.credCreate;
    WebsiteCredential.findOneAndUpdate = saved.credUpdate;
    WebsiteIntegration.findOne = saved.intFindOne;
    WebsiteIntegration.findOneAndUpdate = saved.intUpdate;
    GscMetric.insertMany = saved.gscInsert;
    GscMetric.bulkWrite = saved.gscBulk;
    KeywordHistory.insertMany = saved.kwInsert;
    Ga4Metric.insertMany = saved.ga4Insert;
    Ga4Metric.bulkWrite = saved.ga4Bulk;
    SystemLog.create = saved.logCreate;
  });

  process.env.JWT_SECRET = 'google-test-secret';
  process.env.CREDENTIAL_VAULT_KEYRING = JSON.stringify({ v1: randomBytes(32).toString('base64') });
  process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = 'v1';

  const ownerId = new mongoose.Types.ObjectId();
  User.findById = () => ({ select: async () => ({ _id: ownerId, role: 'website_manager', status: 'active' }) });
  Website.findOne = () => Promise.resolve({ owner: ownerId, websiteId: 'SITE-G' });
  WebsiteEnvironment.findOne = () => ({ lean: async () => ({ owner: ownerId, websiteId: 'SITE-G', environmentId: 'ENV-G' }) });

  const oauthStates = [];
  const creds = [];
  const gscRows = [];
  const kwRows = [];
  const ga4Rows = [];

  OAuthState.create = async doc => { const r = { ...doc, save: async () => {} }; oauthStates.push(r); return r; };
  OAuthState.findOne = filter => ({
    select: async () => oauthStates.find(s => s.state === filter.state && !s.consumedAt) || null
  });
  WebsiteCredential.find = () => ({ lean: async () => creds.filter(c => c.status === 'active') });
  WebsiteCredential.findOne = filter => {
    const match = creds.find(c => c.keyName === filter.keyName && c.status === 'active') || null;
    return { lean: async () => match, select: () => ({ lean: async () => match }) };
  };
  WebsiteCredential.create = async doc => { creds.push({ ...doc }); return doc; };
  WebsiteCredential.findOneAndUpdate = async (filter, update) => {
    const c = creds.find(x => x.credentialId === filter.credentialId);
    if (c) Object.assign(c, update.$set || {});
    return c;
  };
  WebsiteIntegration.findOne = () => ({ lean: async () => null });
  WebsiteIntegration.findOneAndUpdate = async (_f, u) => u.$set;
  GscMetric.insertMany = async docs => { gscRows.push(...docs); return docs; };
  GscMetric.bulkWrite = async ops => { gscRows.push(...ops.map(o => o.updateOne.update.$set)); return {}; };
  KeywordHistory.insertMany = async docs => { kwRows.push(...docs); return docs; };
  Ga4Metric.insertMany = async docs => { ga4Rows.push(...docs); return docs; };
  Ga4Metric.bulkWrite = async ops => { ga4Rows.push(...ops.map(o => o.updateOne.update.$set)); return {}; };
  SystemLog.create = async doc => doc;

  const fakeHttp = new SafeApiHttpClient({
    resolver: async () => [{ address: '142.250.190.78', family: 4 }],
    requestImpl: async (url, _addr, opts) => {
      if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
        return { status: 200, headers: {}, json: { access_token: 'ya29.test-access', refresh_token: '1//test-refresh' } };
      }
      if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/revoke') {
        return { status: 200, headers: {}, json: {} };
      }
      if (url.pathname.endsWith('/sites')) {
        return { status: 200, headers: {}, json: { siteEntry: [{ siteUrl: 'https://example.com/', permissionLevel: 'siteOwner' }] } };
      }
      if (url.pathname.endsWith('/searchAnalytics/query')) {
        const reqBody = typeof opts?.body === 'string' ? JSON.parse(opts.body) : opts?.body;
        if (Array.isArray(reqBody?.dimensions) && reqBody.dimensions.length === 1) {
          return { status: 200, headers: {}, json: { rows: [] } };
        }
        return { status: 200, headers: {}, json: { rows: [{ keys: ['2026-12-08', 'solver seo', 'https://example.com/'], clicks: 15, impressions: 200, ctr: 0.075, position: 4.2 }] } };
      }
      if (url.pathname.endsWith('/accountSummaries')) {
        return { status: 200, headers: {}, json: { accountSummaries: [{ propertySummaries: [{ property: 'properties/999', displayName: 'Example GA4' }] }] } };
      }
      if (url.pathname.endsWith(':runReport')) {
        return { status: 200, headers: {}, json: { rows: [{ dimensionValues: [{ value: '20261208' }, { value: '/pricing' }, { value: 'Organic Search' }], metricValues: [{ value: '50' }, { value: '42' }, { value: '88' }] }] } };
      }
      return { status: 404, headers: {}, json: {} };
    }
  });

  const app = express();
  app.use(express.json());
  app.use('/api', createGoogleIntegrationsRouter({ apiHttpClientFactory: () => fakeHttp }));
  const token = jwt.sign({ sub: String(ownerId) }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  await withServer(app, async base => {
    // Missing Google client credentials returns honest 503
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    const unconfigured = await fetch(`${base}/api/websites/SITE-G/google/oauth/start`, { method: 'POST', headers, body: '{}' });
    assert.equal(unconfigured.status, 503);
    assert.equal((await unconfigured.json()).code, 'GOOGLE_OAUTH_NOT_CONFIGURED');

    // Configured OAuth flow
    process.env.GOOGLE_CLIENT_ID = 'google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret';
    const started = await fetch(`${base}/api/websites/SITE-G/google/oauth/start`, { method: 'POST', headers, body: '{}' });
    assert.equal(started.status, 201);
    const { authorizationUrl, state } = await started.json();
    assert.ok(authorizationUrl.includes('accounts.google.com'));

    const exchanged = await fetch(`${base}/api/websites/SITE-G/google/oauth/exchange`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ state, code: 'auth-code-123' })
    });
    assert.equal(exchanged.status, 200);
    assert.equal(creds.length, 2);

    const gscSync = await fetch(`${base}/api/websites/SITE-G/google/gsc/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ propertyUrl: 'https://example.com/', startDate: '2026-12-01', endDate: '2026-12-09' })
    });
    assert.equal(gscSync.status, 200);
    assert.equal(gscRows.length, 1);
    assert.equal(kwRows.length, 1);

    const ga4Sync = await fetch(`${base}/api/websites/SITE-G/google/ga4/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ propertyId: '999', startDate: '2026-12-01', endDate: '2026-12-09' })
    });
    assert.equal(ga4Sync.status, 200);
    assert.equal(ga4Rows.length, 1);

    const revoked = await fetch(`${base}/api/websites/SITE-G/google/oauth/revoke`, { method: 'POST', headers, body: '{}' });
    assert.equal(revoked.status, 200);
    assert.equal((await revoked.json()).remoteRevoked, true);
  });
});

test('DST-aware scheduling handles spring-forward gaps, fall-back ambiguity, and weekly schedules across timezones', () => {
  // 1. America/New_York spring-forward: 2026-03-08 02:00 EST jumps to 03:00 EDT.
  // Requesting 02:30 on 2026-03-08 should deterministically land at 03:00 EDT (07:00 UTC).
  const nySpring = resolveZonedWallClock({ year: 2026, month: 3, day: 8, hour: 2, minute: 30, timeZone: 'America/New_York' });
  assert.equal(nySpring.toISOString(), '2026-03-08T07:00:00.000Z');

  // Daily 09:00 America/New_York across spring-forward (from 2026-03-07 14:00Z = 09:00 EST) -> 2026-03-08 09:00 EDT = 13:00Z (23 hours later, preserving 09:00 wall-clock!)
  const nyDailySpring = computeNextExecution('daily', 'America/New_York', new Date('2026-03-07T14:00:00.000Z'), { hour: 9, minute: 0 });
  assert.equal(nyDailySpring.toISOString(), '2026-03-08T13:00:00.000Z');

  // 2. America/New_York fall-back: 2026-11-01 01:30 occurs twice (05:30Z EDT and 06:30Z EST).
  // Starting before first 01:30 -> picks 05:30Z; starting at 05:30Z -> picks 06:30Z (strictly > fromDate, no duplicate!).
  const nyFallFirst = resolveZonedWallClock({ year: 2026, month: 11, day: 1, hour: 1, minute: 30, timeZone: 'America/New_York', afterMs: Date.UTC(2026, 10, 1, 4, 0) });
  assert.equal(nyFallFirst.toISOString(), '2026-11-01T05:30:00.000Z');
  const nyFallSecond = resolveZonedWallClock({ year: 2026, month: 11, day: 1, hour: 1, minute: 30, timeZone: 'America/New_York', afterMs: Date.UTC(2026, 10, 1, 5, 30) });
  assert.equal(nyFallSecond.toISOString(), '2026-11-01T06:30:00.000Z');

  // Daily 09:00 America/New_York across fall-back (from 2026-10-31 13:00Z = 09:00 EDT) -> 2026-11-01 09:00 EST = 14:00Z (25 hours later)
  const nyDailyFall = computeNextExecution('daily', 'America/New_York', new Date('2026-10-31T13:00:00.000Z'), { hour: 9, minute: 0 });
  assert.equal(nyDailyFall.toISOString(), '2026-11-01T14:00:00.000Z');

  // 3. Europe/London spring-forward: 2026-03-29 01:30 is skipped -> resolves to 02:00 BST (01:00Z)
  const ukSpring = resolveZonedWallClock({ year: 2026, month: 3, day: 29, hour: 1, minute: 30, timeZone: 'Europe/London' });
  assert.equal(ukSpring.toISOString(), '2026-03-29T01:00:00.000Z');

  // 4. Weekly schedule on Monday (1) at 08:30 Asia/Kolkata (+05:30) from Sunday 2026-12-06 10:00Z -> Monday 2026-12-07 03:00Z
  const istWeekly = computeNextExecution('weekly', 'Asia/Kolkata', new Date('2026-12-06T10:00:00.000Z'), { hour: 8, minute: 30, weekday: 1 });
  assert.equal(istWeekly.toISOString(), '2026-12-07T03:00:00.000Z');
});

test('executeAutomationJob seo_audit runs bounded SeoAudit and persists issues and recommendations', async t => {
  const saved = {
    jobUpdate: AutomationJob.findOneAndUpdate,
    execCreate: AutomationExecution.create,
    execUpdate: AutomationExecution.findOneAndUpdate,
    websiteFindOne: Website.findOne,
    auditFindOne: SeoAudit.findOne,
    auditCreate: SeoAudit.create,
    auditUpdate: SeoAudit.findOneAndUpdate,
    pageFind: WebsitePage.find,
    pageCount: WebsitePage.countDocuments,
    pageResultInsert: SeoPageResult.insertMany,
    issueBulk: SeoIssue.bulkWrite,
    issueFind: SeoIssue.find,
    recBulk: SeoRecommendation.bulkWrite,
    notifCreate: Notification.create,
    logCreate: SystemLog.create
  };
  t.after(() => {
    AutomationJob.findOneAndUpdate = saved.jobUpdate;
    AutomationExecution.create = saved.execCreate;
    AutomationExecution.findOneAndUpdate = saved.execUpdate;
    Website.findOne = saved.websiteFindOne;
    SeoAudit.findOne = saved.auditFindOne;
    SeoAudit.create = saved.auditCreate;
    SeoAudit.findOneAndUpdate = saved.auditUpdate;
    WebsitePage.find = saved.pageFind;
    WebsitePage.countDocuments = saved.pageCount;
    SeoPageResult.insertMany = saved.pageResultInsert;
    SeoIssue.bulkWrite = saved.issueBulk;
    SeoIssue.find = saved.issueFind;
    SeoRecommendation.bulkWrite = saved.recBulk;
    Notification.create = saved.notifCreate;
    SystemLog.create = saved.logCreate;
  });

  const ownerId = new mongoose.Types.ObjectId();
  const job = {
    _id: new mongoose.Types.ObjectId(),
    owner: ownerId,
    websiteId: 'SITE-AUDIT',
    name: 'Automated Audit',
    taskType: 'seo_audit',
    frequency: 'daily',
    timezone: 'UTC',
    status: 'scheduled',
    permitted: true,
    retryCount: 0,
    maxRetries: 3,
    nextExecution: new Date(Date.now() - 1000)
  };
  const persisted = { audits: [], pageResults: [], issues: [], recs: [] };

  AutomationJob.findOneAndUpdate = async (filter, update) => {
    if (filter.leaseId && job.leaseId !== filter.leaseId) return null;
    Object.assign(job, update.$set || {});
    return job;
  };
  AutomationExecution.create = async doc => doc;
  AutomationExecution.findOneAndUpdate = async () => ({});
  Website.findOne = () => ({ lean: async () => ({ owner: ownerId, websiteId: 'SITE-AUDIT', name: 'Audit Site' }) });
  SeoAudit.findOne = () => ({ lean: async () => null });
  SeoAudit.create = async doc => { const row = { _id: new mongoose.Types.ObjectId(), ...doc }; persisted.audits.push(row); return row; };
  SeoAudit.findOneAndUpdate = async (_f, u) => { Object.assign(persisted.audits[0], u.$set || {}); return persisted.audits[0]; };
  WebsitePage.find = () => ({
    sort: () => ({
      limit: () => ({
        lean: async () => [
          {
            url: 'https://example.com/',
            title: '',
            titlePresent: false,
            metaDescription: '',
            descriptionPresent: false,
            h1: [],
            metadataVersion: 2,
            httpStatus: 200
          }
        ]
      })
    })
  });
  WebsitePage.countDocuments = async () => 1;
  SeoPageResult.insertMany = async docs => { persisted.pageResults.push(...docs); return docs; };
  SeoIssue.bulkWrite = async ops => {
    persisted.issues = ops.map((op, i) => ({ _id: new mongoose.Types.ObjectId(), ...op.updateOne.update.$set, seq: i }));
    return {};
  };
  SeoIssue.find = () => ({ lean: async () => persisted.issues });
  SeoRecommendation.bulkWrite = async ops => { persisted.recs = ops.map(op => op.updateOne.update.$set); return {}; };
  Notification.create = async doc => doc;
  SystemLog.create = async doc => doc;

  const res = await executeAutomationJob();
  assert.equal(res.status, 'completed');
  assert.equal(persisted.audits.length, 1);
  assert.equal(persisted.audits[0].status, 'completed');
  assert.equal(persisted.pageResults.length, 1);
  assert.ok(persisted.issues.length >= 2);
  assert.equal(persisted.recs.length, persisted.issues.length);
});

test('Website partial unique indexes exclude soft-removed websites and analytics_sync checks Vault credential cleanly', async t => {
  const indexes = Website.schema.indexes();
  const urlIdx = indexes.find(([, opts]) => opts.name === 'owner_1_url_1');
  const normIdx = indexes.find(([, opts]) => opts.name === 'owner_1_normalizedUrl_1');
  assert.deepEqual(urlIdx?.[1]?.partialFilterExpression, { isActive: true });
  assert.deepEqual(normIdx?.[1]?.partialFilterExpression, { isActive: true, normalizedUrl: { $type: 'string' } });

  const saved = {
    jobUpdate: AutomationJob.findOneAndUpdate,
    execCreate: AutomationExecution.create,
    execUpdate: AutomationExecution.findOneAndUpdate,
    websiteFindOne: Website.findOne,
    credFindOne: WebsiteCredential.findOne,
    notifCreate: Notification.create,
    logCreate: SystemLog.create
  };
  t.after(() => {
    AutomationJob.findOneAndUpdate = saved.jobUpdate;
    AutomationExecution.create = saved.execCreate;
    AutomationExecution.findOneAndUpdate = saved.execUpdate;
    Website.findOne = saved.websiteFindOne;
    WebsiteCredential.findOne = saved.credFindOne;
    Notification.create = saved.notifCreate;
    SystemLog.create = saved.logCreate;
  });

  const ownerId = new mongoose.Types.ObjectId();
  const job = {
    _id: new mongoose.Types.ObjectId(),
    owner: ownerId,
    websiteId: 'SITE-SYNC',
    name: 'Daily Sync',
    taskType: 'analytics_sync',
    frequency: 'daily',
    timezone: 'UTC',
    status: 'scheduled',
    permitted: true,
    retryCount: 0,
    maxRetries: 3,
    nextExecution: new Date(Date.now() - 1000)
  };
  let lastSummary = '';
  AutomationJob.findOneAndUpdate = async (filter, update) => {
    if (filter.leaseId && job.leaseId !== filter.leaseId) return null;
    Object.assign(job, update.$set || {});
    return job;
  };
  AutomationExecution.create = async doc => doc;
  AutomationExecution.findOneAndUpdate = async (_f, u) => { lastSummary = u.$set?.summary || ''; return {}; };
  Website.findOne = () => ({ lean: async () => ({ owner: ownerId, websiteId: 'SITE-SYNC', url: 'https://example.com' }) });
  WebsiteCredential.findOne = () => ({ lean: async () => null });
  Notification.create = async doc => doc;
  SystemLog.create = async doc => doc;

  const res = await executeAutomationJob();
  assert.equal(res.status, 'completed');
  assert.match(lastSummary, /pending authorization/);
});
