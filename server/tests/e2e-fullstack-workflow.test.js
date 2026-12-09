import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createApp } from '../app.js';
import {
  AutomationExecution,
  AutomationJob,
  Backup,
  ContentChangeProposal,
  ContentOperation,
  ContentVersion,
  Ga4Metric,
  GscMetric,
  KeywordHistory,
  Notification,
  SeoRecommendation,
  SystemLog,
  UpdateHistory,
  User,
  Website,
  WebsiteCredential,
  WebsiteEnvironment,
  WebsiteIntegration,
  WebsitePage
} from '../models/index.js';

async function withServer(app, fn) {
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('full-stack Express workflow: Vault -> Connection -> SEO-to-Proposal -> Analytics -> Quotas -> Automation -> Notifications', async t => {
  const prevSecret = process.env.JWT_SECRET;
  const prevKeyring = process.env.CREDENTIAL_VAULT_KEYRING;
  const prevVersion = process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION;
  const saved = {
    user: User.findById,
    website: Website.findOne,
    env: WebsiteEnvironment.findOne,
    credCreate: WebsiteCredential.create,
    credFind: WebsiteCredential.find,
    credCount: WebsiteCredential.countDocuments,
    intCount: WebsiteIntegration.countDocuments,
    intFindOne: WebsiteIntegration.findOne,
    envCount: WebsiteEnvironment.countDocuments,
    pageCount: WebsitePage.countDocuments,
    jobCount: AutomationJob.countDocuments,
    jobFind: AutomationJob.find,
    jobFindOne: AutomationJob.findOne,
    jobCreate: AutomationJob.create,
    jobUpdate: AutomationJob.findOneAndUpdate,
    execCreate: AutomationExecution.create,
    execUpdate: AutomationExecution.findOneAndUpdate,
    recFind: SeoRecommendation.find,
    gscInsert: GscMetric.insertMany,
    gscFind: GscMetric.find,
    ga4Insert: Ga4Metric.insertMany,
    ga4Find: Ga4Metric.find,
    kwInsert: KeywordHistory.insertMany,
    kwFind: KeywordHistory.find,
    notifCreate: Notification.create,
    notifFind: Notification.find,
    notifUpdate: Notification.findOneAndUpdate,
    recFindOne: SeoRecommendation.findOne,
    propCreate: ContentChangeProposal.create,
    propFindOne: ContentChangeProposal.findOne,
    propUpdate: ContentChangeProposal.findOneAndUpdate,
    opFindOne: ContentOperation.findOne,
    opCreate: ContentOperation.create,
    backupCreate: Backup.create,
    versionCreate: ContentVersion.create,
    historyCreate: UpdateHistory.create,
    logCreate: SystemLog.create
  };

  t.after(() => {
    process.env.JWT_SECRET = prevSecret;
    process.env.CREDENTIAL_VAULT_KEYRING = prevKeyring;
    process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = prevVersion;
    User.findById = saved.user;
    Website.findOne = saved.website;
    WebsiteEnvironment.findOne = saved.env;
    WebsiteCredential.create = saved.credCreate;
    WebsiteCredential.find = saved.credFind;
    WebsiteCredential.countDocuments = saved.credCount;
    WebsiteIntegration.countDocuments = saved.intCount;
    WebsiteIntegration.findOne = saved.intFindOne;
    WebsiteEnvironment.countDocuments = saved.envCount;
    WebsitePage.countDocuments = saved.pageCount;
    AutomationJob.countDocuments = saved.jobCount;
    AutomationJob.find = saved.jobFind;
    AutomationJob.findOne = saved.jobFindOne;
    AutomationJob.create = saved.jobCreate;
    AutomationJob.findOneAndUpdate = saved.jobUpdate;
    AutomationExecution.create = saved.execCreate;
    AutomationExecution.findOneAndUpdate = saved.execUpdate;
    SeoRecommendation.find = saved.recFind;
    GscMetric.insertMany = saved.gscInsert;
    GscMetric.find = saved.gscFind;
    Ga4Metric.insertMany = saved.ga4Insert;
    Ga4Metric.find = saved.ga4Find;
    KeywordHistory.insertMany = saved.kwInsert;
    KeywordHistory.find = saved.kwFind;
    Notification.create = saved.notifCreate;
    Notification.find = saved.notifFind;
    Notification.findOneAndUpdate = saved.notifUpdate;
    SeoRecommendation.findOne = saved.recFindOne;
    ContentChangeProposal.create = saved.propCreate;
    ContentChangeProposal.findOne = saved.propFindOne;
    ContentChangeProposal.findOneAndUpdate = saved.propUpdate;
    ContentOperation.findOne = saved.opFindOne;
    ContentOperation.create = saved.opCreate;
    Backup.create = saved.backupCreate;
    ContentVersion.create = saved.versionCreate;
    UpdateHistory.create = saved.historyCreate;
    SystemLog.create = saved.logCreate;
  });

  process.env.JWT_SECRET = 'e2e-fullstack-secret-key';
  process.env.CREDENTIAL_VAULT_KEYRING = JSON.stringify({ v1: randomBytes(32).toString('base64') });
  process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = 'v1';

  const ownerId = new mongoose.Types.ObjectId();
  const creds = [];
  const gscRows = [];
  const ga4Rows = [];
  const kwRows = [];
  const jobs = [];
  const notifications = [];
  const proposals = [];
  const logs = [];

  User.findById = () => ({ select: async () => ({ _id: ownerId, name: 'Manager', role: 'website_manager', status: 'active' }) });
  Website.findOne = () => {
    const site = { owner: ownerId, websiteId: 'SITE-E2E', name: 'E2E Site' };
    const p = Promise.resolve(site);
    p.lean = async () => site;
    return p;
  };
  WebsiteEnvironment.findOne = () => ({ lean: async () => ({ owner: ownerId, websiteId: 'SITE-E2E', environmentId: 'ENV-E2E', status: 'enabled' }) });
  WebsiteEnvironment.countDocuments = async () => 1;
  WebsitePage.countDocuments = async () => 12;
  WebsiteIntegration.countDocuments = async () => 1;
  WebsiteIntegration.findOne = () => ({
    lean: async () => ({
      owner: ownerId,
      websiteId: 'SITE-E2E',
      environmentId: 'ENV-E2E',
      integrationId: 'INT-E2E',
      integrationKey: 'custom-rest',
      provider: 'custom_rest',
      baseUrl: 'https://api.example.com',
      authMethod: 'bearer_token',
      credentialKeyName: 'primary',
      config: { endpoints: { identity: '/id', pages: '/pages' } }
    })
  });
  WebsiteCredential.create = async doc => { const row = { ...doc, createdAt: new Date(), updatedAt: new Date() }; creds.push(row); return row; };
  WebsiteCredential.find = () => ({ select() { return this; }, sort() { return this; }, lean: async () => creds });
  WebsiteCredential.countDocuments = async () => creds.length;

  const recId = new mongoose.Types.ObjectId();
  SeoRecommendation.find = () => ({ limit: () => ({ lean: async () => [] }) });
  SeoRecommendation.findOne = () => ({
    lean: async () => ({ _id: recId, owner: ownerId, websiteId: 'SITE-E2E', type: 'title_missing', pageUrl: 'https://example.com/pricing' })
  });
  ContentChangeProposal.create = async doc => { proposals.push(doc); return doc; };
  ContentChangeProposal.findOne = filter => ({ lean: async () => proposals.find(p => p.proposalId === filter.proposalId) || null });
  ContentChangeProposal.findOneAndUpdate = async (filter, update) => {
    const p = proposals.find(x => x.proposalId === filter.proposalId);
    if (!p) return null;
    Object.assign(p, update.$set || {});
    return p;
  };
  ContentOperation.findOne = () => ({ lean: async () => null });
  ContentOperation.create = async doc => doc;
  Backup.create = async doc => doc;
  ContentVersion.create = async doc => doc;
  UpdateHistory.create = async doc => doc;

  GscMetric.insertMany = async docs => { gscRows.push(...docs); return docs; };
  GscMetric.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => gscRows }) }) });
  Ga4Metric.insertMany = async docs => { ga4Rows.push(...docs); return docs; };
  Ga4Metric.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => ga4Rows }) }) });
  KeywordHistory.insertMany = async docs => { kwRows.push(...docs); return docs; };
  KeywordHistory.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => kwRows }) }) });

  AutomationJob.countDocuments = async () => jobs.length;
  AutomationJob.find = () => ({ sort: () => ({ lean: async () => jobs }) });
  AutomationJob.findOne = filter => ({ lean: async () => jobs.find(j => String(j._id) === String(filter._id)) || null });
  AutomationJob.create = async doc => { const row = { _id: new mongoose.Types.ObjectId(), ...doc }; jobs.push(row); return row; };
  AutomationJob.findOneAndUpdate = async (filter, update) => {
    const j = jobs[0];
    if (!j) return null;
    Object.assign(j, update.$set || {});
    if (update.$unset?.leaseId) delete j.leaseId;
    if (update.$unset?.leaseUntil) delete j.leaseUntil;
    return j;
  };
  AutomationExecution.create = async doc => doc;
  AutomationExecution.findOneAndUpdate = async () => ({});
  Notification.create = async doc => { const row = { _id: new mongoose.Types.ObjectId(), ...doc }; notifications.push(row); return row; };
  Notification.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => notifications }) }) });
  Notification.findOneAndUpdate = async (filter, update) => {
    const n = notifications.find(x => String(x._id) === String(filter._id));
    if (!n) return null;
    Object.assign(n, update.$set || {});
    return n;
  };
  SystemLog.create = async doc => { logs.push(doc); return doc; };

  const app = createApp({ databaseConnector: async () => ({ readyState: 1 }) });
  const token = jwt.sign({ sub: String(ownerId) }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const authHeaders = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  await withServer(app, async base => {
    // 1. Health
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);

    // 2. Store secret in Vault
    const secretVal = 'e2e-secret-token-value';
    const credRes = await fetch(`${base}/api/websites/SITE-E2E/environments/ENV-E2E/credentials`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ integrationKey: 'custom-rest', keyName: 'primary', credentialType: 'api_token', value: secretVal })
    });
    assert.equal(credRes.status, 201);
    assert.equal(JSON.stringify(await credRes.json()).includes(secretVal), false);

    // 3. Generate deterministic draft proposal from SEO recommendation
    const seoPropRes = await fetch(`${base}/api/websites/SITE-E2E/environments/ENV-E2E/connections/INT-E2E/proposals/from-seo`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ recommendationId: String(recId), remoteContentType: 'pages' })
    });
    assert.equal(seoPropRes.status, 201);
    const seoPropBody = await seoPropRes.json();
    assert.equal(seoPropBody.optimizationMode, 'deterministic');
    assert.equal(seoPropBody.proposal.status, 'pending_approval');

    // 4. Import GSC / GA4 / Keywords & check overview + quotas
    const gscImport = await fetch(`${base}/api/websites/SITE-E2E/analytics/gsc/import`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ items: [{ date: '2026-12-08', property: 'https://example.com', clicks: 120, impressions: 2400, ctr: 0.05, position: 8.4 }] })
    });
    assert.equal(gscImport.status, 201);

    const overviewRes = await fetch(`${base}/api/websites/SITE-E2E/analytics/overview`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();
    assert.equal(overview.gsc.configured, true);
    assert.equal(overview.ga4.configured, false);

    const quotasRes = await fetch(`${base}/api/websites/SITE-E2E/quotas`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(quotasRes.status, 200);
    assert.equal((await quotasRes.json()).usage.storedCredentials.used, 1);

    // 5. Create & run permitted automation job -> generates notification
    const jobRes = await fetch(`${base}/api/websites/SITE-E2E/automation-jobs`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Daily SEO Check', frequency: 'manual', permitted: true })
    });
    assert.equal(jobRes.status, 201);
    const { job } = await jobRes.json();

    const runRes = await fetch(`${base}/api/websites/SITE-E2E/automation-jobs/${job._id}/run`, {
      method: 'POST',
      headers: authHeaders
    });
    assert.equal(runRes.status, 200);
    assert.equal((await runRes.json()).job.status, 'completed');

    const notifRes = await fetch(`${base}/api/notifications`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(notifRes.status, 200);
    const { items: notifItems } = await notifRes.json();
    assert.equal(notifItems.length, 1);

    const readRes = await fetch(`${base}/api/notifications/${notifItems[0]._id}/read`, {
      method: 'PATCH',
      headers: authHeaders
    });
    assert.equal(readRes.status, 200);
    assert.equal((await readRes.json()).notification.read, true);
    assert.equal(JSON.stringify(logs).includes(secretVal), false);
  });
});
