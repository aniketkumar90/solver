import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import express from 'express';
import {
  AutomationExecution,
  Backup,
  ConnectorActivity,
  ContentChangeProposal,
  ContentOperation,
  DateRecord,
  KeywordHistory,
  SeoAudit,
  SeoIssue,
  SeoRecommendation,
  SystemLog,
  UpdateHistory,
  User,
  Website,
  WebsiteCapabilityGrant,
  WebsiteIntegration,
  WebsitePage
} from '../models/index.js';
import { computeSnapshotHash } from '../integrations/website-connectors/adapters/proposal-helpers.js';
import workspaceModuleRoutes from '../routes/workspace-modules.js';

async function withServer(app, fn) {
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('workspace modules cover Keywords, Backups verification, History pagination, Dates, AI SEO Agent, and Profile', async t => {
  const prevSecret = process.env.JWT_SECRET;
  const saved = {
    userFindById: User.findById,
    userUpdate: User.findByIdAndUpdate,
    websiteFindOne: Website.findOne,
    kwFind: KeywordHistory.find,
    kwCreate: KeywordHistory.create,
    kwDelete: KeywordHistory.deleteOne,
    pageFind: WebsitePage.find,
    bkpFind: Backup.find,
    bkpFindOne: Backup.findOne,
    bkpUpdate: Backup.findOneAndUpdate,
    updFind: UpdateHistory.find,
    audFind: SeoAudit.find,
    audFindOne: SeoAudit.findOne,
    opFind: ContentOperation.find,
    execFind: AutomationExecution.find,
    actFind: ConnectorActivity.find,
    logFind: SystemLog.find,
    logCreate: SystemLog.create,
    dateFind: DateRecord.find,
    dateCreate: DateRecord.create,
    issueFind: SeoIssue.find,
    recFind: SeoRecommendation.find,
    intFind: WebsiteIntegration.find,
    grantFind: WebsiteCapabilityGrant.find,
    propCreate: ContentChangeProposal.create
  };

  t.after(() => {
    process.env.JWT_SECRET = prevSecret;
    User.findById = saved.userFindById;
    User.findByIdAndUpdate = saved.userUpdate;
    Website.findOne = saved.websiteFindOne;
    KeywordHistory.find = saved.kwFind;
    KeywordHistory.create = saved.kwCreate;
    KeywordHistory.deleteOne = saved.kwDelete;
    WebsitePage.find = saved.pageFind;
    Backup.find = saved.bkpFind;
    Backup.findOne = saved.bkpFindOne;
    Backup.findOneAndUpdate = saved.bkpUpdate;
    UpdateHistory.find = saved.updFind;
    SeoAudit.find = saved.audFind;
    SeoAudit.findOne = saved.audFindOne;
    ContentOperation.find = saved.opFind;
    AutomationExecution.find = saved.execFind;
    ConnectorActivity.find = saved.actFind;
    SystemLog.find = saved.logFind;
    SystemLog.create = saved.logCreate;
    DateRecord.find = saved.dateFind;
    DateRecord.create = saved.dateCreate;
    SeoIssue.find = saved.issueFind;
    SeoRecommendation.find = saved.recFind;
    WebsiteIntegration.find = saved.intFind;
    WebsiteCapabilityGrant.find = saved.grantFind;
    ContentChangeProposal.create = saved.propCreate;
  });

  process.env.JWT_SECRET = 'workspace-modules-secret';
  const ownerId = new mongoose.Types.ObjectId();
  User.findById = () => ({ select: async () => ({ _id: ownerId, name: 'Aniket', email: 'a@example.com', role: 'website_manager', status: 'active' }) });
  User.findByIdAndUpdate = () => ({ select: async () => ({ _id: ownerId, name: 'Updated Name', email: 'a@example.com', role: 'website_manager' }) });
  Website.findOne = () => Promise.resolve({ owner: ownerId, websiteId: 'SITE-W', name: 'Site W' });

  const keywords = [];
  KeywordHistory.create = async doc => { const row = { _id: new mongoose.Types.ObjectId(), ...doc }; keywords.push(row); return row; };
  KeywordHistory.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => keywords }) }), limit: () => ({ lean: async () => keywords }), lean: async () => keywords });
  KeywordHistory.deleteOne = async () => ({ deletedCount: 1 });
  WebsitePage.find = () => ({ select: () => ({ lean: async () => [{ url: 'https://example.com/a', title: 'A' }] }), limit: () => ({ lean: async () => [{ url: 'https://example.com/a', title: 'A' }] }) });

  const snap = { title: 'Saved Title' };
  const bkp = { _id: new mongoose.Types.ObjectId(), owner: ownerId, websiteId: 'SITE-W', reference: 'BKP-1', checksumSha256: computeSnapshotHash(snap), snapshotData: snap, status: 'captured' };
  Backup.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [bkp] }) }) });
  Backup.findOne = () => ({ lean: async () => bkp });
  Backup.findOneAndUpdate = async (_f, u) => { Object.assign(bkp, u.$set); return bkp; };

  UpdateHistory.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  SeoAudit.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  SeoAudit.findOne = () => ({ sort: () => ({ lean: async () => ({ status: 'completed' }) }) });
  ContentOperation.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  AutomationExecution.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  ConnectorActivity.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  SystemLog.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  SystemLog.create = async doc => doc;

  const dates = [];
  DateRecord.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => dates }) }), limit: () => ({ lean: async () => dates }) });
  DateRecord.create = async doc => { const row = { _id: new mongoose.Types.ObjectId(), ...doc }; dates.push(row); return row; };

  SeoIssue.find = () => ({ limit: () => ({ lean: async () => [{ severity: 'high', type: 'title_missing' }] }) });
  SeoRecommendation.find = () => ({ limit: () => ({ lean: async () => [{ _id: new mongoose.Types.ObjectId(), severity: 'high', type: 'title_missing', pageUrl: 'https://example.com/a' }] }) });
  WebsiteIntegration.find = () => ({ lean: async () => [{ integrationId: 'INT-1', environmentId: 'ENV-1', status: 'connected' }] });
  WebsiteCapabilityGrant.find = () => ({ lean: async () => [{ capability: 'content.drafts.write', status: 'granted' }] });
  const proposals = [];
  ContentChangeProposal.create = async doc => { proposals.push(doc); return doc; };

  const app = express();
  app.use(express.json());
  app.use('/api', workspaceModuleRoutes);
  const token = jwt.sign({ sub: String(ownerId) }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  await withServer(app, async base => {
    const kw1 = await fetch(`${base}/api/websites/SITE-W/keywords`, { method: 'POST', headers, body: JSON.stringify({ keyword: 'seo tool', targetUrl: 'https://example.com/a' }) });
    assert.equal(kw1.status, 201);
    await fetch(`${base}/api/websites/SITE-W/keywords`, { method: 'POST', headers, body: JSON.stringify({ keyword: 'seo tool', targetUrl: 'https://example.com/b' }) });

    const an = await fetch(`${base}/api/websites/SITE-W/keywords/analysis`, { headers });
    assert.equal(an.status, 200);
    assert.equal((await an.json()).cannibalization.length, 1);

    // Unverified backup cannot be restored
    const badRestore = await fetch(`${base}/api/websites/SITE-W/backups/${bkp._id}/restore`, { method: 'POST', headers });
    assert.equal(badRestore.status, 409);

    const ver = await fetch(`${base}/api/websites/SITE-W/backups/${bkp._id}/verify`, { method: 'POST', headers });
    assert.equal(ver.status, 200);
    assert.equal((await ver.json()).verified, true);

    const ai = await fetch(`${base}/api/websites/SITE-W/ai-agent/analyze`, { method: 'POST', headers, body: JSON.stringify({ generateProposals: true }) });
    assert.equal(ai.status, 200);
    const aiBody = await ai.json();
    assert.equal(aiBody.createdProposals.length, 1);
    assert.equal(aiBody.createdProposals[0].status, 'pending_approval');

    const sched = await fetch(`${base}/api/websites/SITE-W/schedule`, { method: 'POST', headers, body: JSON.stringify({ title: 'Q4 Audit', scheduledAt: '2026-12-15T10:00:00Z', category: 'seo_review' }) });
    assert.equal(sched.status, 201);

    const prof = await fetch(`${base}/api/auth/profile`, { method: 'PATCH', headers, body: JSON.stringify({ name: 'Updated Name' }) });
    assert.equal(prof.status, 200);
    assert.equal((await prof.json()).user.name, 'Updated Name');
  });
});

test('POST /websites/:websiteId/keywords/auto-discover extracts keywords, infers intent, and skips duplicates', async t => {
  const prevSecret = process.env.JWT_SECRET;
  const saved = {
    userFindById: User.findById,
    websiteFindOne: Website.findOne,
    pageFind: WebsitePage.find,
    kwFind: KeywordHistory.find,
    kwInsert: KeywordHistory.insertMany,
    logCreate: SystemLog.create
  };
  t.after(() => {
    process.env.JWT_SECRET = prevSecret;
    User.findById = saved.userFindById;
    Website.findOne = saved.websiteFindOne;
    WebsitePage.find = saved.pageFind;
    KeywordHistory.find = saved.kwFind;
    KeywordHistory.insertMany = saved.kwInsert;
    SystemLog.create = saved.logCreate;
  });

  process.env.JWT_SECRET = 'kw-auto-test-secret';
  const ownerId = new mongoose.Types.ObjectId();
  User.findById = () => ({ select: async () => ({ _id: ownerId, role: 'website_manager', status: 'active' }) });
  Website.findOne = async () => ({ owner: ownerId, websiteId: 'SITE-KW' });

  const discovered = [
    { url: 'https://dleducationconnect.in/', title: 'Distance Education Admission | DL Connect', h1: ['Distance Education Admission 2026'] },
    { url: 'https://dleducationconnect.in/courses/distance-mba', title: 'Distance MBA Fees & Eligibility | DL Connect', h1: ['Distance MBA Program'] },
    { url: 'https://dleducationconnect.in/already-mapped', title: 'Existing Keyword', h1: ['Existing Keyword'] }
  ];
  const existingKws = [
    { keyword: 'existing keyword', targetUrl: 'https://dleducationconnect.in/already-mapped' }
  ];
  const insertedDocs = [];

  WebsitePage.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => discovered }) }) });
  KeywordHistory.find = () => ({ select: () => ({ lean: async () => existingKws }) });
  KeywordHistory.insertMany = async docs => { insertedDocs.push(...docs); return docs; };
  SystemLog.create = async doc => doc;

  const app = express();
  app.use(express.json());
  app.use('/api', workspaceModuleRoutes);
  const token = jwt.sign({ sub: String(ownerId) }, process.env.JWT_SECRET, { expiresIn: '5m' });

  await withServer(app, async base => {
    const res = await fetch(`${base}/api/websites/SITE-KW/keywords/auto-discover`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}'
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.added, 2);
    assert.equal(data.skipped, 1);
    assert.equal(data.totalPages, 3);
    assert.equal(insertedDocs[0].keyword, 'distance education admission 2026');
    assert.equal(insertedDocs[0].intent, 'transactional');
    assert.equal(insertedDocs[1].keyword, 'distance mba program');
    assert.equal(insertedDocs[1].group, 'courses');
    assert.equal(insertedDocs[1].intent, 'commercial');
  });
});
