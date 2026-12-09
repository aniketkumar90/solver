import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import express from 'express';
import { AutomationJob, Ga4Metric, GscMetric, KeywordHistory, SystemLog, User, Website } from '../models/index.js';
import { createDefaultProviderRegistry } from '../integrations/website-connectors/adapters/registry.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';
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

test('ProviderRegistry includes all 7 official adapters and verifies Shopify, Wix, and Webflow read-only capabilities', async () => {
  const registry = createDefaultProviderRegistry();
  const names = registry.listProviders().map(p => p.provider);
  for (const expected of ['solver_connector', 'custom_rest', 'custom_graphql', 'wordpress', 'shopify', 'wix', 'webflow']) {
    assert.ok(names.includes(expected), `missing ${expected}`);
  }

  const shopifyHttp = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async (url, _a, opts) => {
      assert.equal(opts.headers['X-Shopify-Access-Token'], 'shpat_test');
      if (url.pathname.endsWith('/shop.json')) return { status: 200, headers: {}, json: { shop: { name: 'Test Shop', domain: 'shop.example.com' } } };
      if (url.pathname.endsWith('/pages.json')) return { status: 200, headers: {}, json: { pages: [{ id: 1, title: 'FAQ', handle: 'faq', published_at: '2026-12-01' }] } };
      return { status: 404, headers: {}, json: {} };
    }
  });
  const shopifyRes = await registry.get('shopify').verifyReadCapabilities({
    integration: { provider: 'shopify', baseUrl: 'https://shop.myshopify.com', config: {} },
    secretResolver: async () => ({ value: 'shpat_test' }),
    httpClient: shopifyHttp
  });
  assert.equal(shopifyRes.status, 'connected');
  assert.equal(shopifyRes.providerIdentity.shopName, 'Test Shop');

  const wixHttp = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async () => ({ status: 200, headers: {}, json: { properties: { siteDisplayName: 'Wix Site' } } })
  });
  const wixRes = await registry.get('wix').verifyReadCapabilities({
    integration: { provider: 'wix', baseUrl: 'https://www.wixapis.com', config: {} },
    secretResolver: async () => ({ value: 'wix-token' }),
    httpClient: wixHttp
  });
  assert.equal(wixRes.status, 'connected');

  const webflowHttp = new SafeApiHttpClient({
    resolver: async () => [{ address: '93.184.216.34', family: 4 }],
    requestImpl: async (url) => {
      if (url.pathname.endsWith('/pages')) return { status: 403, headers: {}, json: {} };
      return { status: 200, headers: {}, json: { id: 'wf-1', displayName: 'WF Site' } };
    }
  });
  const webflowRes = await registry.get('webflow').verifyReadCapabilities({
    integration: { provider: 'webflow', baseUrl: 'https://api.webflow.com', config: { webflowSiteId: 'wf-1' } },
    secretResolver: async () => ({ value: 'wf-token' }),
    httpClient: webflowHttp
  });
  assert.equal(webflowRes.status, 'partial');
  assert.equal(webflowRes.capabilities.find(c => c.capability === 'content.pages.read').status, 'missing');
});

test('analytics overview reports setup_required when empty and automation jobs remain tenant scoped', async t => {
  const prevSecret = process.env.JWT_SECRET;
  const prev = {
    user: User.findById,
    website: Website.findOne,
    gsc: GscMetric.find,
    ga4: Ga4Metric.find,
    kw: KeywordHistory.find,
    jobFind: AutomationJob.find,
    jobCreate: AutomationJob.create,
    logCreate: SystemLog.create
  };
  t.after(() => {
    process.env.JWT_SECRET = prevSecret;
    User.findById = prev.user;
    Website.findOne = prev.website;
    GscMetric.find = prev.gsc;
    Ga4Metric.find = prev.ga4;
    KeywordHistory.find = prev.kw;
    AutomationJob.find = prev.jobFind;
    AutomationJob.create = prev.jobCreate;
    SystemLog.create = prev.logCreate;
  });

  process.env.JWT_SECRET = 'analytics-test-secret';
  const ownerId = new mongoose.Types.ObjectId();
  User.findById = () => ({ select: async () => ({ _id: ownerId, role: 'website_manager', status: 'active' }) });
  Website.findOne = filter => Promise.resolve(String(filter.owner) === String(ownerId) ? { owner: ownerId, websiteId: 'SITE-1' } : null);
  GscMetric.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  Ga4Metric.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  KeywordHistory.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
  const jobs = [];
  AutomationJob.find = () => ({ sort: () => ({ lean: async () => jobs }) });
  AutomationJob.create = async doc => { const row = { _id: new mongoose.Types.ObjectId(), ...doc }; jobs.push(row); return row; };
  SystemLog.create = async doc => doc;

  const app = express();
  app.use(express.json());
  app.use('/api', analyticsAutomationRoutes);
  const token = jwt.sign({ sub: String(ownerId) }, process.env.JWT_SECRET, { expiresIn: '5m' });

  await withServer(app, async base => {
    const overviewRes = await fetch(`${base}/api/websites/SITE-1/analytics/overview`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();
    assert.equal(overview.gsc.configured, false);
    assert.equal(overview.gsc.status, 'setup_required');

    const jobRes = await fetch(`${base}/api/websites/SITE-1/automation-jobs`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Weekly SEO snapshot', permitted: false })
    });
    assert.equal(jobRes.status, 201);
    const { job } = await jobRes.json();
    assert.equal(job.status, 'disabled');
    assert.equal(job.permitted, false);
  });
});
