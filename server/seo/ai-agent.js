import { randomUUID } from 'node:crypto';
import {
  ContentChangeProposal,
  DateRecord,
  KeywordHistory,
  SeoAudit,
  SeoIssue,
  SeoRecommendation,
  SystemLog,
  WebsiteCapabilityGrant,
  WebsiteIntegration,
  WebsitePage
} from '../models/index.js';
import { buildDeterministicSeoFix } from './optimizer.js';
import { computeFieldDiff, computeSnapshotHash } from '../integrations/website-connectors/adapters/proposal-helpers.js';

const SEVERITY_WEIGHT = { critical: 4, high: 3, medium: 2, low: 1 };

export async function runAiSeoAgent({ website, actor, generateProposals = false, integrationId = null }) {
  const scope = { owner: website.owner, websiteId: website.websiteId };
  const [pages, latestAudit, issues, recommendations, keywords, outdatedDates, integrations, grants] = await Promise.all([
    WebsitePage.find(scope).limit(100).lean(),
    SeoAudit.findOne(scope).sort({ createdAt: -1 }).lean(),
    SeoIssue.find({ ...scope, status: 'open' }).limit(50).lean(),
    SeoRecommendation.find({ ...scope, status: 'open' }).limit(20).lean(),
    KeywordHistory.find({ ...scope, status: { $ne: 'archived' } }).limit(100).lean(),
    DateRecord.find({ ...scope, status: { $in: ['scheduled', 'missed'] } }).limit(20).lean(),
    WebsiteIntegration.find({ ...scope, status: { $in: ['connected', 'partial'] } }).lean(),
    WebsiteCapabilityGrant.find({ ...scope, status: 'granted' }).lean()
  ]);

  const prioritized = [...recommendations]
    .sort((a, b) => (SEVERITY_WEIGHT[b.severity] || 0) - (SEVERITY_WEIGHT[a.severity] || 0))
    .slice(0, 10)
    .map(rec => ({
      recommendationId: String(rec._id),
      severity: rec.severity || 'medium',
      type: rec.type,
      pageUrl: rec.pageUrl,
      explanation: rec.explanation || rec.recommendedSolution || 'Optimize page SEO metadata and structure.',
      suggestedFix: buildDeterministicSeoFix(rec, {})
    }));

  const staleThreshold = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const stalePages = pages
    .filter(p => p.discoveredAt && new Date(p.discoveredAt).getTime() < staleThreshold)
    .slice(0, 10)
    .map(p => ({ url: p.url, discoveredAt: p.discoveredAt }));

  const targetCounts = new Map();
  for (const kw of keywords) {
    const key = String(kw.keyword || '').toLowerCase();
    if (!key) continue;
    const set = targetCounts.get(key) || new Set();
    if (kw.targetUrl || kw.landingPage) set.add(kw.targetUrl || kw.landingPage);
    targetCounts.set(key, set);
  }
  const cannibalization = [...targetCounts.entries()]
    .filter(([, urls]) => urls.size > 1)
    .map(([keyword, urls]) => ({ keyword, urls: [...urls] }));

  const writeCapGranted = grants.some(g => g.capability === 'content.drafts.write' && g.status === 'granted');
  const targetIntegration = integrationId
    ? integrations.find(i => i.integrationId === integrationId)
    : integrations[0] || null;

  const createdProposals = [];
  if (generateProposals && targetIntegration && prioritized.length) {
    for (const item of prioritized.slice(0, 5)) {
      const proposedFields = item.suggestedFix.proposedFields;
      const snapshotHash = computeSnapshotHash({
        action: 'create_draft',
        remoteContentType: 'pages',
        remoteId: '',
        proposedFields,
        remoteRevision: ''
      });
      const proposal = await ContentChangeProposal.create({
        proposalId: `PROP-${randomUUID()}`,
        owner: website.owner,
        websiteId: website.websiteId,
        environmentId: targetIntegration.environmentId,
        integrationId: targetIntegration.integrationId,
        remoteContentType: 'pages',
        remoteId: '',
        action: 'create_draft',
        proposedFields,
        beforeSnapshot: {},
        remoteRevision: '',
        snapshotHash,
        diffSummary: computeFieldDiff({}, proposedFields),
        status: 'pending_approval',
        requestedBy: actor,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });
      createdProposals.push({
        proposalId: proposal.proposalId,
        action: proposal.action,
        status: proposal.status,
        rationale: item.suggestedFix.rationale
      });
    }
  }

  await SystemLog.create({
    actor,
    action: 'ai_agent.analyzed',
    targetType: 'Website',
    targetId: website.websiteId,
    details: {
      pagesAnalyzed: pages.length,
      openIssues: issues.length,
      prioritizedCount: prioritized.length,
      proposalsCreated: createdProposals.length
    }
  });

  return {
    websiteId: website.websiteId,
    mode: 'deterministic_agent',
    structureSummary: {
      discoveredPages: pages.length,
      latestAuditStatus: latestAudit?.status || 'none',
      openIssues: issues.length,
      openRecommendations: recommendations.length,
      trackedKeywords: keywords.length,
      scheduledItems: outdatedDates.length
    },
    capabilities: {
      connectedIntegrations: integrations.length,
      draftWriteGranted: writeCapGranted
    },
    prioritizedWork: prioritized,
    opportunities: {
      stalePages,
      cannibalization
    },
    createdProposals,
    safetyNotice: 'AI SEO Agent only creates pending-approval draft proposals. Explicit human approval and backup verification remain required before any remote write.'
  };
}
