import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import express from 'express';
import {
  Backup,
  ContentChangeProposal,
  ContentOperation,
  ContentVersion,
  SystemLog,
  UpdateHistory,
  User,
  Website,
  WebsiteCredential,
  WebsiteEnvironment,
  WebsiteIntegration
} from '../models/index.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';
import { encryptCredential } from '../integrations/website-connectors/security/credential-vault.js';
import { createContentProposalsRouter } from '../routes/content-proposals.js';

async function withServer(app, fn) {
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('content proposal lifecycle enforces preview, action-bound approval, conflict detection, idempotency, and rollback', async t => {
  const prevSecret = process.env.JWT_SECRET;
  const prevKeyring = process.env.CREDENTIAL_VAULT_KEYRING;
  const prevVersion = process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION;
  const prev = {
    user: User.findById,
    website: Website.findOne,
    env: WebsiteEnvironment.findOne,
    intFindOne: WebsiteIntegration.findOne,
    credFindOne: WebsiteCredential.findOne,
    propCreate: ContentChangeProposal.create,
    propFind: ContentChangeProposal.find,
    propFindOne: ContentChangeProposal.findOne,
    propUpdate: ContentChangeProposal.findOneAndUpdate,
    opCreate: ContentOperation.create,
    opFind: ContentOperation.find,
    opFindOne: ContentOperation.findOne,
    opUpdate: ContentOperation.findOneAndUpdate,
    backupCreate: Backup.create,
    versionCreate: ContentVersion.create,
    historyCreate: UpdateHistory.create,
    logCreate: SystemLog.create
  };

  t.after(() => {
    process.env.JWT_SECRET = prevSecret;
    process.env.CREDENTIAL_VAULT_KEYRING = prevKeyring;
    process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = prevVersion;
    User.findById = prev.user;
    Website.findOne = prev.website;
    WebsiteEnvironment.findOne = prev.env;
    WebsiteIntegration.findOne = prev.intFindOne;
    WebsiteCredential.findOne = prev.credFindOne;
    ContentChangeProposal.create = prev.propCreate;
    ContentChangeProposal.find = prev.propFind;
    ContentChangeProposal.findOne = prev.propFindOne;
    ContentChangeProposal.findOneAndUpdate = prev.propUpdate;
    ContentOperation.create = prev.opCreate;
    ContentOperation.find = prev.opFind;
    ContentOperation.findOne = prev.opFindOne;
    ContentOperation.findOneAndUpdate = prev.opUpdate;
    Backup.create = prev.backupCreate;
    ContentVersion.create = prev.versionCreate;
    UpdateHistory.create = prev.historyCreate;
    SystemLog.create = prev.logCreate;
  });

  process.env.JWT_SECRET = 'proposal-test-secret';
  const kek = randomBytes(32).toString('base64');
  process.env.CREDENTIAL_VAULT_KEYRING = JSON.stringify({ v1: kek });
  process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = 'v1';

  const ownerId = new mongoose.Types.ObjectId();
  User.findById = () => ({ select: async () => ({ _id: ownerId, role: 'website_manager', status: 'active' }) });
  Website.findOne = () => Promise.resolve({ owner: ownerId, websiteId: 'SITE-1' });
  WebsiteEnvironment.findOne = () => ({ lean: async () => ({ owner: ownerId, websiteId: 'SITE-1', environmentId: 'ENV-1', status: 'enabled' }) });
  WebsiteIntegration.findOne = () => ({
    lean: async () => ({
      owner: ownerId,
      websiteId: 'SITE-1',
      environmentId: 'ENV-1',
      integrationId: 'INT-1',
      integrationKey: 'wordpress',
      provider: 'wordpress',
      baseUrl: 'https://blog.example.com',
      authMethod: 'basic_auth',
      credentialKeyName: 'primary',
      config: { wordpressMode: 'wordpress_app_password' }
    })
  });

  const scope = { owner: String(ownerId), websiteId: 'SITE-1', environmentId: 'ENV-1', integrationKey: 'wordpress', keyName: 'primary' };
  const encrypted = encryptCredential('wp-user:wp-app-pass', scope, { env: process.env });
  WebsiteCredential.findOne = () => ({ select: () => ({ lean: async () => ({ ...scope, ...encrypted, credentialType: 'api_token', status: 'active' }) }) });

  const proposals = [];
  const operations = [];
  const backups = [];
  const versions = [];
  const histories = [];

  const match = (row, filter) => Object.entries(filter).every(([k, v]) => (
    v && typeof v === 'object' && Array.isArray(v.$in) ? v.$in.map(String).includes(String(row[k])) : String(row[k]) === String(v)
  ));
  ContentChangeProposal.create = async doc => { const row = { ...doc, createdAt: new Date() }; proposals.push(row); return row; };
  ContentChangeProposal.find = filter => ({ sort: () => ({ lean: async () => proposals.filter(r => match(r, filter)) }) });
  ContentChangeProposal.findOne = filter => ({ lean: async () => proposals.find(r => match(r, filter)) || null });
  ContentChangeProposal.findOneAndUpdate = async (filter, update) => {
    const row = proposals.find(r => match(r, filter));
    if (!row) return null;
    Object.assign(row, update.$set || {});
    return row;
  };
  ContentOperation.create = async doc => { const row = { ...doc, createdAt: new Date() }; operations.push(row); return row; };
  ContentOperation.find = filter => ({ sort: () => ({ lean: async () => operations.filter(r => match(r, filter)) }) });
  ContentOperation.findOne = filter => ({ lean: async () => operations.find(r => match(r, filter)) || null });
  ContentOperation.findOneAndUpdate = async (filter, update) => {
    const row = operations.find(r => match(r, filter));
    if (!row) return null;
    Object.assign(row, update.$set || {});
    return row;
  };
  Backup.create = async doc => { backups.push(doc); return doc; };
  ContentVersion.create = async doc => { versions.push(doc); return doc; };
  UpdateHistory.create = async doc => { histories.push(doc); return doc; };
  SystemLog.create = async doc => doc;

  let remotePost = {
    id: 42,
    title: { raw: 'Original Title', rendered: 'Original Title' },
    content: { raw: 'Original body', rendered: 'Original body' },
    excerpt: { raw: '', rendered: '' },
    slug: 'original-title',
    status: 'draft',
    modified_gmt: 'rev-1'
  };
  let writeCount = 0;

  const fakeHttp = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async (url, _addr, opts) => {
      if (opts.method === 'GET' && url.pathname === '/wp-json/wp/v2/posts/42') {
        return { status: 200, headers: {}, json: remotePost };
      }
      if (opts.method === 'POST' && url.pathname === '/wp-json/wp/v2/posts/42') {
        writeCount++;
        const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
        remotePost = {
          ...remotePost,
          title: { raw: body.title ?? remotePost.title.raw, rendered: body.title ?? remotePost.title.rendered },
          status: body.status || remotePost.status,
          modified_gmt: `rev-${writeCount + 1}`
        };
        return { status: 200, headers: {}, json: remotePost };
      }
      return { status: 404, headers: {}, json: {} };
    }
  });

  const app = express();
  app.use(express.json());
  app.use('/api', createContentProposalsRouter({ apiHttpClientFactory: () => fakeHttp }));
  const token = jwt.sign({ sub: String(ownerId) }, process.env.JWT_SECRET, { expiresIn: '5m' });

  await withServer(app, async base => {
    const connBase = `${base}/api/websites/SITE-1/environments/ENV-1/connections/INT-1`;

    // 1. Create draft update proposal -> zero writes
    const createRes = await fetch(`${connBase}/proposals`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ remoteContentType: 'posts', remoteId: '42', action: 'update_draft', proposedFields: { title: 'Updated SEO Title' } })
    });
    assert.equal(createRes.status, 201);
    assert.equal(writeCount, 0);
    const { proposal } = await createRes.json();
    assert.equal(proposal.beforeSnapshot.title, 'Original Title');
    assert.equal(proposal.remoteRevision, 'rev-1');

    // 2. Unapproved apply fails
    const unapproved = await fetch(`${connBase}/proposals/${proposal.proposalId}/apply`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}'
    });
    assert.equal(unapproved.status, 409);

    // 3. Approve and apply with idempotency
    const approveRes = await fetch(`${connBase}/proposals/${proposal.proposalId}/approve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}'
    });
    assert.equal(approveRes.status, 200);

    const applyRes = await fetch(`${connBase}/proposals/${proposal.proposalId}/apply`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: 'idem-1' })
    });
    assert.equal(applyRes.status, 200);
    const applyBody = await applyRes.json();
    assert.equal(writeCount, 1);
    assert.equal(applyBody.operation.verificationResult.verified, true);
    assert.equal(backups.length, 1);
    assert.equal(versions.length, 1);
    assert.equal(histories.length, 1);

    // Idempotent replay does not write again
    const replayRes = await fetch(`${connBase}/proposals/${proposal.proposalId}/apply`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: 'idem-1' })
    });
    assert.equal(replayRes.status, 200);
    assert.equal((await replayRes.json()).idempotentReplay, true);
    assert.equal(writeCount, 1);

    // 4. Rollback restores original title
    const rbRes = await fetch(`${connBase}/operations/${applyBody.operation.operationId}/rollback`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(rbRes.status, 200);
    assert.equal(writeCount, 2);
    assert.equal(remotePost.title.raw, 'Original Title');

    // 5. Publication-sensitive action requires confirmAction + snapshotHash, and detects revision conflict
    const pubCreate = await fetch(`${connBase}/proposals`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ remoteContentType: 'posts', remoteId: '42', action: 'publish', proposedFields: { title: 'Publish Ready' } })
    });
    const { proposal: pubProp } = await pubCreate.json();
    const missingConfirm = await fetch(`${connBase}/proposals/${pubProp.proposalId}/approve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}'
    });
    assert.equal(missingConfirm.status, 400);

    const pubApprove = await fetch(`${connBase}/proposals/${pubProp.proposalId}/approve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirmAction: 'publish', snapshotHash: pubProp.snapshotHash })
    });
    assert.equal(pubApprove.status, 200);

    // Simulate concurrent remote edit before apply
    remotePost.modified_gmt = 'rev-concurrent-edit';
    const conflictRes = await fetch(`${connBase}/proposals/${pubProp.proposalId}/apply`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: 'idem-pub' })
    });
    assert.equal(conflictRes.status, 409);
    assert.equal((await conflictRes.json()).code, 'REVISION_CONFLICT');
  });
});

test('content proposal supports draft PATCH editing, rejection, and SolverConnectorAdapter apply/verify/rollback', async t => {
  const prevSecret = process.env.JWT_SECRET;
  const prevKeyring = process.env.CREDENTIAL_VAULT_KEYRING;
  const prevVersion = process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION;
  const prev = {
    user: User.findById,
    website: Website.findOne,
    env: WebsiteEnvironment.findOne,
    intFindOne: WebsiteIntegration.findOne,
    credFindOne: WebsiteCredential.findOne,
    propCreate: ContentChangeProposal.create,
    propFind: ContentChangeProposal.find,
    propFindOne: ContentChangeProposal.findOne,
    propUpdate: ContentChangeProposal.findOneAndUpdate,
    opCreate: ContentOperation.create,
    opFindOne: ContentOperation.findOne,
    opUpdate: ContentOperation.findOneAndUpdate,
    backupCreate: Backup.create,
    versionCreate: ContentVersion.create,
    historyCreate: UpdateHistory.create,
    logCreate: SystemLog.create
  };

  t.after(() => {
    process.env.JWT_SECRET = prevSecret;
    process.env.CREDENTIAL_VAULT_KEYRING = prevKeyring;
    process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = prevVersion;
    User.findById = prev.user;
    Website.findOne = prev.website;
    WebsiteEnvironment.findOne = prev.env;
    WebsiteIntegration.findOne = prev.intFindOne;
    WebsiteCredential.findOne = prev.credFindOne;
    ContentChangeProposal.create = prev.propCreate;
    ContentChangeProposal.find = prev.propFind;
    ContentChangeProposal.findOne = prev.propFindOne;
    ContentChangeProposal.findOneAndUpdate = prev.propUpdate;
    ContentOperation.create = prev.opCreate;
    ContentOperation.findOne = prev.opFindOne;
    ContentOperation.findOneAndUpdate = prev.opUpdate;
    Backup.create = prev.backupCreate;
    ContentVersion.create = prev.versionCreate;
    UpdateHistory.create = prev.historyCreate;
    SystemLog.create = prev.logCreate;
  });

  process.env.JWT_SECRET = 'solver-adapter-test-secret';
  process.env.CREDENTIAL_VAULT_KEYRING = JSON.stringify({ v1: randomBytes(32).toString('base64') });
  process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = 'v1';

  const ownerId = new mongoose.Types.ObjectId();
  User.findById = () => ({ select: async () => ({ _id: ownerId, role: 'website_manager', status: 'active' }) });
  Website.findOne = () => Promise.resolve({ owner: ownerId, websiteId: 'SITE-S' });
  WebsiteEnvironment.findOne = () => ({ lean: async () => ({ owner: ownerId, websiteId: 'SITE-S', environmentId: 'ENV-S', status: 'enabled' }) });
  WebsiteIntegration.findOne = () => ({
    lean: async () => ({
      owner: ownerId,
      websiteId: 'SITE-S',
      environmentId: 'ENV-S',
      integrationId: 'INT-S',
      integrationKey: 'solver_connector',
      provider: 'solver_connector',
      baseUrl: 'https://app.example.com',
      authMethod: 'bearer_token',
      credentialKeyName: 'primary',
      config: {}
    })
  });

  const scope = { owner: String(ownerId), websiteId: 'SITE-S', environmentId: 'ENV-S', integrationKey: 'solver_connector', keyName: 'primary' };
  const encrypted = encryptCredential('solver-secret-token', scope, { env: process.env });
  WebsiteCredential.findOne = () => ({ select: () => ({ lean: async () => ({ ...scope, ...encrypted, credentialType: 'bearer_token', status: 'active' }) }) });

  const proposals = [];
  const operations = [];
  const match = (row, filter) => Object.entries(filter).every(([k, v]) => (
    v && typeof v === 'object' && Array.isArray(v.$in) ? v.$in.map(String).includes(String(row[k])) : String(row[k]) === String(v)
  ));
  ContentChangeProposal.create = async doc => { const row = { ...doc, createdAt: new Date() }; proposals.push(row); return row; };
  ContentChangeProposal.find = filter => ({ sort: () => ({ lean: async () => proposals.filter(r => match(r, filter)) }) });
  ContentChangeProposal.findOne = filter => ({ lean: async () => proposals.find(r => match(r, filter)) || null });
  ContentChangeProposal.findOneAndUpdate = async (filter, update) => {
    const row = proposals.find(r => match(r, filter));
    if (!row) return null;
    Object.assign(row, update.$set || {});
    return row;
  };
  ContentOperation.create = async doc => { const row = { ...doc, createdAt: new Date() }; operations.push(row); return row; };
  ContentOperation.findOne = filter => ({ lean: async () => operations.find(r => match(r, filter)) || null });
  ContentOperation.findOneAndUpdate = async (filter, update) => {
    const row = operations.find(r => match(r, filter));
    if (!row) return null;
    Object.assign(row, update.$set || {});
    return row;
  };
  Backup.create = async doc => doc;
  ContentVersion.create = async doc => doc;
  UpdateHistory.create = async doc => doc;
  SystemLog.create = async doc => doc;

  let connectorPage = {
    id: 'page-7',
    title: 'Before Connector Title',
    content: 'Before body',
    excerpt: 'Before excerpt',
    slug: 'before-page',
    status: 'draft',
    revision: 'sc-rev-1'
  };

  const fakeHttp = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async (url, _addr, opts) => {
      if (opts.method === 'GET' && url.pathname === '/solver-connector/v1/pages/page-7') {
        return { status: 200, headers: {}, json: connectorPage };
      }
      if ((opts.method === 'PATCH' || opts.method === 'PUT') && url.pathname === '/solver-connector/v1/pages/page-7') {
        const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
        connectorPage = { ...connectorPage, ...body, revision: body.title === 'Edited Connector Title' ? 'sc-rev-2' : 'sc-rev-3' };
        return { status: 200, headers: {}, json: connectorPage };
      }
      return { status: 404, headers: {}, json: {} };
    }
  });

  const app = express();
  app.use(express.json());
  app.use('/api', createContentProposalsRouter({ apiHttpClientFactory: () => fakeHttp }));
  const token = jwt.sign({ sub: String(ownerId) }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  await withServer(app, async base => {
    const connBase = `${base}/api/websites/SITE-S/environments/ENV-S/connections/INT-S`;

    const c1 = await fetch(`${connBase}/proposals`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ remoteContentType: 'pages', remoteId: 'page-7', action: 'update_draft', proposedFields: { title: 'Initial Draft' } })
    });
    assert.equal(c1.status, 201);
    const { proposal: p1 } = await c1.json();

    // PATCH draft
    const patchRes = await fetch(`${connBase}/proposals/${p1.proposalId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ proposedFields: { title: 'Edited Connector Title' } })
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()).proposal;
    assert.equal(patched.proposedFields.title, 'Edited Connector Title');

    // Approve + Apply + Rollback via SolverConnectorAdapter
    const approve = await fetch(`${connBase}/proposals/${p1.proposalId}/approve`, { method: 'POST', headers, body: '{}' });
    assert.equal(approve.status, 200);
    const apply = await fetch(`${connBase}/proposals/${p1.proposalId}/apply`, { method: 'POST', headers, body: JSON.stringify({ idempotencyKey: 'sc-1' }) });
    assert.equal(apply.status, 200);
    const applyData = await apply.json();
    assert.equal(connectorPage.title, 'Edited Connector Title');
    assert.equal(applyData.operation.verificationResult.verified, true);

    const rollback = await fetch(`${connBase}/operations/${applyData.operation.operationId}/rollback`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    assert.equal(rollback.status, 200);
    assert.equal(connectorPage.title, 'Before Connector Title');

    // Create + Reject
    const c2 = await fetch(`${connBase}/proposals`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ remoteContentType: 'pages', remoteId: 'page-7', action: 'update_draft', proposedFields: { title: 'Discard Me' } })
    });
    const { proposal: p2 } = await c2.json();
    const rej = await fetch(`${connBase}/proposals/${p2.proposalId}/reject`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason: 'Not aligned with brand voice' })
    });
    assert.equal(rej.status, 200);
    assert.equal((await rej.json()).proposal.status, 'rejected');
  });
});
