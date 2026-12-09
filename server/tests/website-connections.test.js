import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import express from 'express';
import {
  OAuthState,
  SystemLog,
  User,
  Website,
  WebsiteCapabilityGrant,
  WebsiteConnection,
  WebsiteCredential,
  WebsiteEnvironment,
  WebsiteIntegration
} from '../models/index.js';
import { SafeApiHttpClient, redactHeaders, validateApiBaseUrl } from '../integrations/website-connectors/security/safe-api-http.js';
import { encryptCredential } from '../integrations/website-connectors/security/credential-vault.js';
import { createWebsiteConnectionsRouter } from '../routes/website-connections.js';
import { authenticate } from '../middleware/auth.js';

async function withServer(app, fn) {
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('SafeApiHttpClient enforces HTTPS, blocks SSRF/query-secrets/redirects, and blocks writes in readOnly mode', async () => {
  assert.throws(() => validateApiBaseUrl('http://api.example.com'), /HTTPS/);
  assert.throws(() => validateApiBaseUrl('https://user:pass@api.example.com'), /embedded credentials/);
  assert.throws(() => validateApiBaseUrl('https://api.example.com?token=abc'), /query parameters/);
  assert.throws(() => validateApiBaseUrl('https://127.0.0.1/api'), /private network/);

  const client = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async (url) => {
      if (url.pathname === '/redirect') return { status: 302, headers: { location: 'https://evil.example/' }, body: '' };
      return { status: 200, headers: {}, body: '{"ok":true}', json: { ok: true } };
    }
  });

  await assert.rejects(
    client.request({ baseUrl: 'https://api.example.com', path: '/admin', allowedPathPrefixes: ['/v1'], readOnly: true }),
    err => err.code === 'ENDPOINT_BLOCKED'
  );
  await assert.rejects(
    client.request({ baseUrl: 'https://api.example.com', path: '/v1/items', allowedPathPrefixes: ['/v1'], method: 'POST', readOnly: true }),
    err => err.code === 'ENDPOINT_BLOCKED'
  );
  await assert.rejects(
    client.request({ baseUrl: 'https://api.example.com', path: '/redirect', allowedPathPrefixes: ['/redirect'], readOnly: true }),
    err => err.code === 'REDIRECT_BLOCKED'
  );
  const redacted = redactHeaders({ Authorization: 'Bearer super-secret', Accept: 'application/json' });
  assert.equal(redacted.Authorization, '[REDACTED]');
  assert.equal(redacted.Accept, 'application/json');
});

test('connection routes enforce tenant scope, Viewer read-only, verify read capabilities with Vault secret, and OAuth one-time state', async t => {
  const prevSecret = process.env.JWT_SECRET;
  const prevKeyring = process.env.CREDENTIAL_VAULT_KEYRING;
  const prevVersion = process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION;
  const prevMethods = {
    user: User.findById,
    website: Website.findOne,
    env: WebsiteEnvironment.findOne,
    intCreate: WebsiteIntegration.create,
    intFind: WebsiteIntegration.find,
    intFindOne: WebsiteIntegration.findOne,
    intUpdate: WebsiteIntegration.findOneAndUpdate,
    intDelete: WebsiteIntegration.deleteOne,
    capFind: WebsiteCapabilityGrant.find,
    capUpdate: WebsiteCapabilityGrant.findOneAndUpdate,
    capUpdateMany: WebsiteCapabilityGrant.updateMany,
    capDeleteMany: WebsiteCapabilityGrant.deleteMany,
    connCreate: WebsiteConnection.create,
    credFindOne: WebsiteCredential.findOne,
    oauthCreate: OAuthState.create,
    oauthFindOne: OAuthState.findOne,
    logCreate: SystemLog.create
  };

  t.after(() => {
    process.env.JWT_SECRET = prevSecret;
    process.env.CREDENTIAL_VAULT_KEYRING = prevKeyring;
    process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = prevVersion;
    User.findById = prevMethods.user;
    Website.findOne = prevMethods.website;
    WebsiteEnvironment.findOne = prevMethods.env;
    WebsiteIntegration.create = prevMethods.intCreate;
    WebsiteIntegration.find = prevMethods.intFind;
    WebsiteIntegration.findOne = prevMethods.intFindOne;
    WebsiteIntegration.findOneAndUpdate = prevMethods.intUpdate;
    WebsiteIntegration.deleteOne = prevMethods.intDelete;
    WebsiteCapabilityGrant.find = prevMethods.capFind;
    WebsiteCapabilityGrant.findOneAndUpdate = prevMethods.capUpdate;
    WebsiteCapabilityGrant.updateMany = prevMethods.capUpdateMany;
    WebsiteCapabilityGrant.deleteMany = prevMethods.capDeleteMany;
    WebsiteConnection.create = prevMethods.connCreate;
    WebsiteCredential.findOne = prevMethods.credFindOne;
    OAuthState.create = prevMethods.oauthCreate;
    OAuthState.findOne = prevMethods.oauthFindOne;
    SystemLog.create = prevMethods.logCreate;
  });

  process.env.JWT_SECRET = 'connections-test-secret';
  const kek = randomBytes(32).toString('base64');
  process.env.CREDENTIAL_VAULT_KEYRING = JSON.stringify({ v1: kek });
  process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION = 'v1';

  const ownerId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const viewerId = new mongoose.Types.ObjectId();
  const users = new Map([
    [String(ownerId), { _id: ownerId, name: 'Owner', role: 'website_manager', status: 'active' }],
    [String(otherId), { _id: otherId, name: 'Other', role: 'website_manager', status: 'active' }],
    [String(viewerId), { _id: viewerId, name: 'Viewer', role: 'viewer', status: 'active' }]
  ]);
  User.findById = id => ({ select: async () => users.get(String(id)) || null });
  Website.findOne = filter => Promise.resolve(
    filter.websiteId === 'SITE-1' && (!filter.owner || String(filter.owner) === String(ownerId))
      ? { owner: ownerId, websiteId: 'SITE-1' }
      : null
  );
  WebsiteEnvironment.findOne = filter => ({
    lean: async () => String(filter.owner) === String(ownerId) && filter.websiteId === 'SITE-1' && filter.environmentId === 'ENV-1'
      ? { owner: ownerId, websiteId: 'SITE-1', environmentId: 'ENV-1', environmentKey: 'production', status: 'enabled' }
      : null
  });

  const integrations = [];
  const grants = [];
  const oauthStates = [];
  const logs = [];
  const secretValue = 'super-secret-bearer-token-value';
  const scope = { owner: String(ownerId), websiteId: 'SITE-1', environmentId: 'ENV-1', integrationKey: 'custom-rest', keyName: 'primary' };
  const encrypted = encryptCredential(secretValue, scope, { env: process.env });
  const storedCredential = { ...scope, ...encrypted, credentialType: 'api_token', status: 'active' };

  const match = (row, filter) => Object.entries(filter).every(([k, v]) => {
    if (v && typeof v === 'object' && v.$ne !== undefined) return row[k] !== v.$ne;
    return String(row[k]) === String(v);
  });

  WebsiteIntegration.create = async doc => { const row = { ...doc, createdAt: new Date(), updatedAt: new Date() }; integrations.push(row); return row; };
  WebsiteIntegration.find = filter => ({ sort: () => ({ lean: async () => integrations.filter(r => match(r, filter)) }) });
  WebsiteIntegration.findOne = filter => ({ lean: async () => integrations.find(r => match(r, filter)) || null });
  WebsiteIntegration.findOneAndUpdate = async (filter, update) => {
    const row = integrations.find(r => match(r, filter));
    if (!row) return null;
    Object.assign(row, update.$set || {}, { updatedAt: new Date() });
    return row;
  };
  WebsiteIntegration.deleteOne = async filter => {
    const idx = integrations.findIndex(r => match(r, filter));
    if (idx >= 0) integrations.splice(idx, 1);
  };
  WebsiteCapabilityGrant.find = filter => ({ lean: async () => grants.filter(r => match(r, filter)) });
  WebsiteCapabilityGrant.findOneAndUpdate = async (filter, update) => {
    let row = grants.find(r => match(r, filter));
    if (!row) { row = { ...update.$set }; grants.push(row); }
    else Object.assign(row, update.$set || {});
    return row;
  };
  WebsiteCapabilityGrant.updateMany = async (filter, update) => {
    for (const r of grants.filter(x => match(x, filter))) Object.assign(r, update.$set || {});
  };
  WebsiteCapabilityGrant.deleteMany = async filter => {
    for (let i = grants.length - 1; i >= 0; i--) if (match(grants[i], filter)) grants.splice(i, 1);
  };
  WebsiteConnection.create = async doc => doc;
  WebsiteCredential.findOne = () => ({ select: () => ({ lean: async () => storedCredential }) });
  OAuthState.create = async doc => { const row = { ...doc, save: async () => {} }; oauthStates.push(row); return row; };
  OAuthState.findOne = filter => ({
    select: async () => oauthStates.find(s =>
      s.state === filter.state &&
      s.provider === filter.provider &&
      String(s.userId) === String(filter.userId) &&
      !s.consumedAt &&
      s.expiresAt > new Date()
    ) || null
  });
  SystemLog.create = async doc => { logs.push(doc); return doc; };

  let seenAuthHeader = null;
  let seenMethods = [];
  const fakeHttpClient = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async (url, _addr, opts) => {
      seenAuthHeader = opts.headers.Authorization;
      seenMethods.push(opts.method);
      if (url.pathname === '/api/identity') return { status: 200, headers: {}, json: { siteName: 'My React App' }, body: '{}' };
      if (url.pathname === '/api/pages') return { status: 403, headers: {}, json: { error: 'Forbidden' }, body: '{}' };
      return { status: 404, headers: {}, json: {}, body: '{}' };
    }
  });

  const app = express();
  app.use(express.json());
  app.use('/api', createWebsiteConnectionsRouter({ apiHttpClientFactory: () => fakeHttpClient }));

  const tokenFor = u => jwt.sign({ sub: String(u._id) }, process.env.JWT_SECRET, { expiresIn: '5m' });

  await withServer(app, async base => {
    const connBase = `${base}/api/websites/SITE-1/environments/ENV-1/connections`;

    const unauth = await fetch(connBase, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(unauth.status, 401);

    const viewerPost = await fetch(connBase, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(users.get(String(viewerId)))}`, 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'custom_rest', baseUrl: 'https://api.example.com', config: { endpoints: { identity: '/api/identity' } } })
    });
    assert.equal(viewerPost.status, 403);

    const idorPost = await fetch(connBase, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(users.get(String(otherId)))}`, 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'custom_rest', baseUrl: 'https://api.example.com', config: { endpoints: { identity: '/api/identity' } } })
    });
    assert.equal(idorPost.status, 404);

    const createdRes = await fetch(connBase, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(users.get(String(ownerId)))}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'custom_rest',
        baseUrl: 'https://api.example.com',
        authMethod: 'bearer_token',
        config: { endpoints: { identity: '/api/identity', pages: '/api/pages' } }
      })
    });
    assert.equal(createdRes.status, 201);
    const createdBody = await createdRes.json();
    const integrationId = createdBody.connection.integrationId;

    const verifyRes = await fetch(`${connBase}/${integrationId}/verify`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(users.get(String(ownerId)))}` }
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.equal(verifyBody.connection.status, 'partial');
    assert.equal(seenAuthHeader, `Bearer ${secretValue}`);
    assert.ok(seenMethods.every(m => m === 'GET'));
    assert.equal(JSON.stringify(verifyBody).includes(secretValue), false);
    assert.equal(JSON.stringify(logs).includes(secretValue), false);

    const idCap = verifyBody.capabilities.find(c => c.capability === 'website.identity.read');
    const pagesCap = verifyBody.capabilities.find(c => c.capability === 'content.pages.read');
    const writeCap = verifyBody.capabilities.find(c => c.capability === 'content.drafts.write');
    assert.equal(idCap.status, 'granted');
    assert.equal(pagesCap.status, 'missing');
    assert.equal(writeCap.status, 'unverified');

    // OAuth state one-time binding & replay protection
    const oauthStart = await fetch(`${connBase}/${integrationId}/oauth/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(users.get(String(ownerId)))}`, 'content-type': 'application/json' },
      body: JSON.stringify({ redirectUri: 'http://localhost:5173/app/websites/SITE-1' })
    });
    assert.equal(oauthStart.status, 201);
    const { state } = await oauthStart.json();

    const cb1 = await fetch(`${base}/api/connections/oauth/custom_rest/callback?state=${encodeURIComponent(state)}&code=abc`, {
      headers: { authorization: `Bearer ${tokenFor(users.get(String(ownerId)))}` }
    });
    assert.equal(cb1.status, 200);
    const cb2 = await fetch(`${base}/api/connections/oauth/custom_rest/callback?state=${encodeURIComponent(state)}&code=abc`, {
      headers: { authorization: `Bearer ${tokenFor(users.get(String(ownerId)))}` }
    });
    assert.equal(cb2.status, 400);

    const disconnectRes = await fetch(`${connBase}/${integrationId}/disconnect`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(users.get(String(ownerId)))}` }
    });
    assert.equal(disconnectRes.status, 200);
    assert.equal((await disconnectRes.json()).connection.status, 'revoked');
  });
});
