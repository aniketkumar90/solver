import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ContentOperation,
  GscMetric,
  SystemLog,
  WebsiteIntegration
} from '../models/index.js';
import { ConnectorManager } from '../integrations/website-connectors/connector-manager/index.js';
import { buildAutoPublishPlan, runAutoPublishForWebsite } from '../automation/auto-publisher.js';

function makeQuery(rows) {
  return {
    sort() { return this; },
    limit() { return this; },
    lean: async () => rows
  };
}

test('runAutoPublishForWebsite skips posts already updated by SOLVER today and prioritizes untouched older posts', async t => {
  const saved = {
    intFindOne: WebsiteIntegration.findOne,
    opFind: ContentOperation.find,
    opCreate: ContentOperation.create,
    gscFind: GscMetric.find,
    logCreate: SystemLog.create,
    forIntegration: ConnectorManager.prototype.forIntegration
  };

  t.after(() => {
    WebsiteIntegration.findOne = saved.intFindOne;
    ContentOperation.find = saved.opFind;
    ContentOperation.create = saved.opCreate;
    GscMetric.find = saved.gscFind;
    SystemLog.create = saved.logCreate;
    ConnectorManager.prototype.forIntegration = saved.forIntegration;
  });

  const now = Date.now();
  const yesterday = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const todayIso = new Date(now - 60 * 60 * 1000).toISOString();

  WebsiteIntegration.findOne = () => makeQuery({
    integrationId: 'INT-1',
    websiteId: 'SITE-1',
    environmentId: 'ENV-1',
    provider: 'solver_connector',
    authMethod: 'none',
    status: 'connected',
    baseUrl: 'https://example.edu'
  });

  // Both post-1 and post-2 still report an old remote updatedDate (e.g. 2025-10-01),
  // but SOLVER already worked on post-1 today and post-2 yesterday.
  // post-3 has never been touched by SOLVER and has remote updatedDate 2025-11-01.
  ContentOperation.find = () => makeQuery([
    { remoteId: 'post-1', status: 'succeeded', completedAt: todayIso },
    { remoteId: 'post-2', status: 'succeeded', completedAt: yesterday }
  ]);
  ContentOperation.create = async doc => doc;
  GscMetric.find = () => makeQuery([]);
  SystemLog.create = async doc => doc;

  const appliedIds = [];
  ConnectorManager.prototype.forIntegration = () => ({
    readContentList: async () => [
      { remoteId: 'post-1', title: 'MSc Physics', slug: '/msc-physics', status: 'published', updatedDate: '2025-10-01T00:00:00Z' },
      { remoteId: 'post-2', title: 'MBA Distance', slug: '/mba-distance', status: 'published', updatedDate: '2025-10-05T00:00:00Z' },
      { remoteId: 'post-3', title: 'BCA Distance', slug: '/bca-distance', status: 'published', updatedDate: '2025-11-01T00:00:00Z' }
    ],
    readContentDetail: async ({ remoteId }) => ({
      remoteId,
      fields: {
        title: `Title ${remoteId}`,
        slug: `/${remoteId}`,
        contentHtml: '<p>Existing article content.</p>'
      }
    }),
    applyApprovedChange: async ({ proposal }) => {
      appliedIds.push(proposal.remoteId);
      return { remoteRevisionAfter: 'rev-2' };
    }
  });

  const mockHttpClient = {
    request: async () => ({ status: 200, text: '', json: {} })
  };

  const result = await runAutoPublishForWebsite({
    owner: 'owner-1',
    websiteId: 'SITE-1',
    dailyUpdateLimit: 1,
    dailyDraftPublishLimit: 0,
    gapMinutes: 0,
    requireAi: false,
    httpClient: mockHttpClient
  });

  assert.equal(result.ok, true);
  assert.equal(result.processedCount, 1);
  assert.deepEqual(appliedIds, ['post-3']);
});

test('runAutoPublishForWebsite blocks publish when requireAi is true and AI did not run', async t => {
  const saved = {
    intFindOne: WebsiteIntegration.findOne,
    opFind: ContentOperation.find,
    gscFind: GscMetric.find,
    forIntegration: ConnectorManager.prototype.forIntegration
  };

  t.after(() => {
    WebsiteIntegration.findOne = saved.intFindOne;
    ContentOperation.find = saved.opFind;
    GscMetric.find = saved.gscFind;
    ConnectorManager.prototype.forIntegration = saved.forIntegration;
  });

  WebsiteIntegration.findOne = () => makeQuery({
    integrationId: 'INT-1',
    websiteId: 'SITE-1',
    environmentId: 'ENV-1',
    provider: 'solver_connector',
    authMethod: 'none',
    status: 'connected',
    baseUrl: 'https://example.edu'
  });
  ContentOperation.find = () => makeQuery([]);
  GscMetric.find = () => makeQuery([]);

  let applyCalled = false;
  ConnectorManager.prototype.forIntegration = () => ({
    readContentList: async () => [
      { remoteId: 'post-9', title: 'MBA Distance', slug: '/mba-distance', status: 'published', updatedDate: '2025-10-01T00:00:00Z' }
    ],
    readContentDetail: async ({ remoteId }) => ({
      remoteId,
      fields: {
        title: 'MBA Distance Education Admission 2026',
        slug: '/mba-distance',
        content: '<p>Existing article content.</p>'
      }
    }),
    applyApprovedChange: async () => {
      applyCalled = true;
      return { remoteRevisionAfter: 'rev-2' };
    }
  });

  const result = await runAutoPublishForWebsite({
    owner: 'owner-1',
    websiteId: 'SITE-1',
    dailyUpdateLimit: 1,
    dailyDraftPublishLimit: 0,
    requireAi: true,
    httpClient: { request: async () => ({ status: 200, text: '', json: {} }) }
  });

  assert.equal(applyCalled, false);
  assert.equal(result.processedCount, 0);
  assert.equal(result.items[0]?.status, 'failed');
});

test('buildAutoPublishPlan enforces 4-day cooldown and replaces reset posts with next eligible post', async t => {
  const saved = {
    intFindOne: WebsiteIntegration.findOne,
    opFind: ContentOperation.find,
    forIntegration: ConnectorManager.prototype.forIntegration
  };

  t.after(() => {
    WebsiteIntegration.findOne = saved.intFindOne;
    ContentOperation.find = saved.opFind;
    ConnectorManager.prototype.forIntegration = saved.forIntegration;
  });

  const now = Date.now();
  const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
  const sixDaysAgo = new Date(now - 6 * 24 * 60 * 60 * 1000).toISOString();

  WebsiteIntegration.findOne = () => makeQuery({
    integrationId: 'INT-1',
    websiteId: 'SITE-1',
    environmentId: 'ENV-1',
    provider: 'solver_connector',
    authMethod: 'none',
    status: 'connected',
    baseUrl: 'https://example.edu'
  });

  // post-1 worked on 2 days ago (in 4-day cooldown -> skipped)
  // post-2 worked on 6 days ago (eligible)
  // post-3 never worked on (remote updatedDate 2025-11-01 -> eligible)
  ContentOperation.find = () => makeQuery([
    { remoteId: 'post-1', status: 'succeeded', completedAt: twoDaysAgo },
    { remoteId: 'post-2', status: 'succeeded', completedAt: sixDaysAgo }
  ]);

  ConnectorManager.prototype.forIntegration = () => ({
    readContentList: async () => [
      { remoteId: 'post-1', title: 'Recent Post', slug: '/recent', status: 'published', updatedDate: '2025-10-01T00:00:00Z' },
      { remoteId: 'post-2', title: 'Older Worked Post', slug: '/older', status: 'published', updatedDate: '2025-10-05T00:00:00Z' },
      { remoteId: 'post-3', title: 'Untouched Post', slug: '/untouched', status: 'published', updatedDate: '2025-11-01T00:00:00Z' }
    ]
  });

  const plan1 = await buildAutoPublishPlan({
    owner: 'owner-1',
    websiteId: 'SITE-1',
    dailyUpdateLimit: 1,
    dailyDraftPublishLimit: 0,
    excludedRemoteIds: []
  });

  assert.equal(plan1.ok, true);
  assert.deepEqual(plan1.selectedQueue.map(x => x.remoteId), ['post-3']);
  assert.equal(plan1.history.find(h => h.remoteId === 'post-1')?.inCooldown, true);

  // User clicks Reset on post-3 -> post-3 excluded, post-2 selected instead, post-1 still in 4-day cooldown
  const planAfterReset = await buildAutoPublishPlan({
    owner: 'owner-1',
    websiteId: 'SITE-1',
    dailyUpdateLimit: 1,
    dailyDraftPublishLimit: 0,
    excludedRemoteIds: ['post-3']
  });

  assert.equal(planAfterReset.ok, true);
  assert.deepEqual(planAfterReset.selectedQueue.map(x => x.remoteId), ['post-2']);
});
