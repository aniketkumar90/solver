import { KeywordHistory, WebsitePage } from '../models/index.js';


const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function inferIntent(text, url) {
  const haystack = `${text} ${url}`.toLowerCase();
  if (/\b(apply|admission|enroll|register|contact|book|buy|pricing|enquiry|inquiry)\b/.test(haystack)) {
    return 'transactional';
  }
  if (/\b(course|courses|program|programs|mba|bba|mca|bca|bcom|mcom|ma|ba|fee|fees|best|top|compare|consultancy|university|universities)\b/.test(haystack)) {
    return 'commercial';
  }
  if (/\b(about|home)\b/.test(haystack)) {
    return 'navigational';
  }
  return 'informational';
}

function inferGroup(url) {
  try {
    const seg = new URL(url).pathname.split('/').filter(Boolean)[0];
    if (seg && /^[a-z0-9_-]{2,32}$/i.test(seg)) return seg.toLowerCase();
  } catch {}
  return 'general';
}

export function extractKeywordCandidate(page) {
  const h1 = Array.isArray(page.h1) ? clean(page.h1[0]) : '';
  let rawTitle = clean(page.title);
  if (rawTitle) {
    // Strip trailing brand suffix such as "Page Title | Brand" or "Page Title - Brand"
    const parts = rawTitle.split(/\s+[|\-—]\s+/);
    if (parts.length > 1 && clean(parts[0]).length >= 4) {
      rawTitle = clean(parts[0]);
    }
  }

  let keyword = h1 || rawTitle;
  if (!keyword) {
    try {
      const parsed = new URL(page.url);
      const segments = parsed.pathname.split('/').filter(Boolean);
      const last = segments[segments.length - 1] || parsed.hostname.replace(/^www\./, '').split('.')[0];
      keyword = clean(String(last || '').replace(/[-_]+/g, ' ').replace(/\.[a-z0-9]+$/i, ''));
    } catch {}
  }

  keyword = clean(keyword).slice(0, 120);
  if (keyword.length < 2) return null;

  return {
    keyword: keyword.toLowerCase(),
    group: inferGroup(page.url),
    intent: inferIntent(keyword, page.url),
    targetUrl: page.url
  };
}

export async function autoDiscoverKeywords({ owner, websiteId, maxPages = 100 } = {}) {
  const pages = await WebsitePage.find({ owner, websiteId }).sort({ url: 1 }).limit(maxPages).lean();
  if (!pages.length) {
    return { added: 0, skipped: 0, totalPages: 0, items: [] };
  }

  const existing = await KeywordHistory.find({ owner, websiteId, status: { $ne: 'archived' } })
    .select('keyword targetUrl landingPage')
    .lean();
  const seenKeywords = new Set(existing.map(k => clean(k.keyword).toLowerCase()).filter(Boolean));
  const seenUrls = new Set(existing.map(k => clean(k.targetUrl || k.landingPage)).filter(Boolean));

  const toInsert = [];
  let skipped = 0;
  const now = new Date();

  for (const page of pages) {
    if (seenUrls.has(clean(page.url))) {
      skipped++;
      continue;
    }
    const candidate = extractKeywordCandidate(page);
    if (!candidate || seenKeywords.has(candidate.keyword)) {
      skipped++;
      continue;
    }
    seenKeywords.add(candidate.keyword);
    seenUrls.add(candidate.targetUrl);
    toInsert.push({
      owner,
      websiteId,
      keyword: candidate.keyword,
      group: candidate.group,
      intent: candidate.intent,
      targetUrl: candidate.targetUrl,
      landingPage: candidate.targetUrl,
      status: 'active',
      date: now
    });
  }

  let created = [];
  if (toInsert.length) {
    created = await KeywordHistory.insertMany(toInsert);
  }
  return {
    added: created.length,
    skipped,
    totalPages: pages.length,
    items: created
  };
}
