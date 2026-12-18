import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';

export function getAiWriterConfig(env = process.env) {
  const groqKey = String(env.GROQ_API_KEY || '').trim();
  if (groqKey) {
    return {
      configured: true,
      provider: 'groq',
      baseUrl: 'https://api.groq.com',
      path: '/openai/v1/chat/completions',
      model: String(env.GROQ_MODEL || 'llama-3.3-70b-versatile').trim(),
      apiKey: groqKey
    };
  }
  const xaiKey = String(env.XAI_API_KEY || '').trim();
  if (xaiKey) {
    return {
      configured: true,
      provider: 'grok_xai',
      baseUrl: 'https://api.x.ai',
      path: '/v1/chat/completions',
      model: String(env.XAI_MODEL || 'grok-2-latest').trim(),
      apiKey: xaiKey
    };
  }
  const openaiKey = String(env.OPENAI_API_KEY || '').trim();
  if (openaiKey) {
    return {
      configured: true,
      provider: 'openai',
      baseUrl: 'https://api.openai.com',
      path: '/v1/chat/completions',
      model: String(env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
      apiKey: openaiKey
    };
  }
  return { configured: false, provider: 'none' };
}

export function auditRemotePost(item = {}) {
  const title = String(item.title || '').replace(/&#038;/g, '&').trim();
  const metaTitle = String(item.metaTitle || title).replace(/&#038;/g, '&').trim();
  const metaDescription = String(item.metaDescription || item.excerpt || '').trim();
  const content = String(item.content || '');
  const plainText = content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const wordCount = plainText ? plainText.split(' ').length : 0;
  const focusKeyword = String(item.focusKeyword || '').trim();
  const currentYearNum = new Date().getUTCFullYear();
  const currentYear = String(currentYearNum);
  const yearMatches = `${title} ${metaDescription} ${plainText}`.match(/\b20\d{2}\b/g) || [];
  const hasOutdatedYears = yearMatches.some(y => Number(y) >= 2020 && Number(y) < currentYearNum);

  const issues = [];
  let score = 100;

  if (!title || title.length < 20) {
    issues.push('Title is missing or too short (< 20 chars).');
    score -= 15;
  } else if (title.length > 70) {
    issues.push(`Title is too long (${title.length} chars; recommended 40-70).`);
    score -= 10;
  }
  if (/&#038;|&amp;|&nbsp;/.test(String(item.title || ''))) {
    issues.push('Title contains raw HTML entity encoding.');
    score -= 5;
  }
  if (!metaDescription || metaDescription.length < 80) {
    issues.push('Meta description is missing or too short (< 80 chars).');
    score -= 15;
  } else if (metaDescription.length > 165) {
    issues.push(`Meta description is too long (${metaDescription.length} chars; recommended 120-165).`);
    score -= 8;
  }
  if (!focusKeyword) {
    issues.push('Focus keyword is missing.');
    score -= 10;
  }
  if (wordCount < 300) {
    issues.push(`Content is thin (${wordCount} words; recommended 600+).`);
    score -= 20;
  }
  if (!/<h[23][^>]*>/i.test(content)) {
    issues.push('Missing H2/H3 subheadings in content.');
    score -= 10;
  }
  if (hasOutdatedYears) {
    issues.push(`Content or title contains older year references instead of ${currentYear}.`);
    score -= 10;
  }

  return {
    score: Math.max(0, score),
    wordCount,
    hasOutdatedYears,
    issues
  };
}

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'
];
const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

export function refreshOutdatedContentDates(text = '', now = new Date()) {
  const future = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
  const currentYear = now.getUTCMonth() === 11 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  const nextSession = `${currentYear}-${String(currentYear + 1).slice(-2)}`;
  const futureLabel = `${future.getUTCDate()} ${MONTH_LABELS[future.getUTCMonth()]} ${future.getUTCFullYear()}`;
  const futureShort = `${String(future.getUTCDate()).padStart(2, '0')}/${String(future.getUTCMonth() + 1).padStart(2, '0')}/${future.getUTCFullYear()}`;

  let out = String(text || '');
  // Replace "15 November 2026" / "15 Nov, 2025" style dates that are in the past relative to `now`
  out = out.replace(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec),?\s+(20\d{2})\b/gi, (full, dStr, mStr, yStr) => {
    const mNorm = mStr.toLowerCase().slice(0, 3);
    const mIdx = MONTHS.findIndex(m => m.startsWith(mNorm === 'sep' ? 'sep' : mNorm));
    if (mIdx < 0) return full;
    const parsed = new Date(Date.UTC(Number(yStr), mIdx, Number(dStr)));
    if (Number.isNaN(parsed.getTime())) return full;
    return parsed.getTime() < now.getTime() ? futureLabel : full;
  });
  // Replace DD/MM/YYYY or DD-MM-YYYY past dates
  out = out.replace(/\b(\d{1,2})([/-])(\d{1,2})\2(20\d{2})\b/g, (full, dStr, sep, mStr, yStr) => {
    const d = Number(dStr), m = Number(mStr), y = Number(yStr);
    if (m < 1 || m > 12 || d < 1 || d > 31) return full;
    const parsed = new Date(Date.UTC(y, m - 1, d));
    if (parsed.getTime() < now.getTime()) {
      return sep === '-' ? futureShort.replace(/\//g, '-') : futureShort;
    }
    return full;
  });
  // Replace academic session ranges (e.g. 2026-27 -> 2027-28) and older years (2020 .. currentYear - 1)
  out = out.replace(/\b20\d{2}\s*[-–]\s*\d{2,4}\b/g, nextSession);
  out = out.replace(/\b(20\d{2})\b/g, (full, yStr) => {
    const y = Number(yStr);
    return y >= 2020 && y < currentYear ? String(currentYear) : full;
  });
  // 3. Ensure FAQ section is always at the very bottom (never followed by a body heading)
  const faqHeadingRe = /<h[23][^>]*>(?:<[^>]+>|\s)*(?:Frequently Asked Questions|FAQ['’]?s)\b[\s\S]*?<\/h[23]>/i;
  const faqMatch = out.match(faqHeadingRe);
  if (faqMatch && faqMatch.index >= 0) {
    const afterFaq = out.slice(faqMatch.index + faqMatch[0].length);
    const nextNonFaqH = afterFaq.search(/<h[23][^>]*>(?![^<]*(?:Frequently Asked Questions|FAQ['’]?s))/i);
    if (nextNonFaqH >= 0) {
      const faqBlock = out.slice(faqMatch.index, faqMatch.index + faqMatch[0].length + nextNonFaqH).trim();
      const rest = `${out.slice(0, faqMatch.index)}${afterFaq.slice(nextNonFaqH)}`.trim();
      out = `${rest}\n${faqBlock}`;
    }
  }
  return out;
}

export const DEFAULT_AI_RULES = {
  mode: 'auto', // 'auto' | 'education' | 'custom'
  niche: '',
  tone: 'human_counselor', // 'human_counselor' | 'professional' | 'friendly' | 'editorial'
  introMaxWords: 95,
  noLinksInIntro: true,
  internalLinksInBodyOnly: true,
  linkMode: 'both', // 'both' | 'internal_only' | 'external_only' | 'none'
  fallbackLinksHeading: '',
  latestUpdatesStyle: 'short_2_sentences', // 'short_2_sentences' | 'key_takeaways' | 'none'
  faqEnrichment: true,
  customInstructions: '',
  learnedProfile: null,
  learnedAt: null
};

export function learnWebsiteAiRulesFromPosts(posts = [], siteBaseUrl = '') {
  const sampleText = posts
    .map(p => `${p.title || ''} ${p.focusKeyword || ''} ${String(p.content || p.contentHtml || '').replace(/<[^>]+>/g, ' ').slice(0, 600)}`)
    .join(' ');
  const isEdu = /(?:university|college|distance|admission|course|education|dleducationconnect|ugc-deb|b\.?sc|m\.?sc|mba|bba|bca|mca)/i.test(`${siteBaseUrl} ${sampleText}`);
  const isTech = /(?:software|saas|api|react|node|cloud|developer|ai|javascript|python|app)/i.test(sampleText);
  const isEcom = /(?:price|buy|shop|cart|product|shipping|review|discount|store)/i.test(sampleText);
  const detectedNiche = isEdu
    ? 'Distance Education, Universities & Courses'
    : (isTech ? 'Technology, Software & SaaS' : (isEcom ? 'E-commerce & Product Guides' : 'General Informational Blog'));

  const allHeadings = [];
  const introWordCounts = [];
  for (const p of posts) {
    const html = String(p.content || p.contentHtml || p.body || '');
    const hs = [...html.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)]
      .map(m => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    allHeadings.push(...hs);
    const firstH = html.search(/<h[23][^>]*>/i);
    const intro = (firstH > 0 ? html.slice(0, firstH) : html.slice(0, 900)).replace(/<[^>]+>/g, ' ').trim();
    const wc = intro.split(/\s+/).filter(Boolean).length;
    if (wc > 15) introWordCounts.push(wc);
  }
  const avgIntroWords = introWordCounts.length
    ? Math.max(60, Math.min(115, Math.round(introWordCounts.reduce((a, b) => a + b, 0) / introWordCounts.length)))
    : 95;
  const hasLatestUpdates = allHeadings.some(h => /latest\s+update/i.test(h));
  const hasFaqs = allHeadings.some(h => /faq|frequently asked/i.test(h));

  return {
    mode: isEdu ? 'education' : 'custom',
    niche: detectedNiche,
    introMaxWords: isEdu ? 95 : avgIntroWords,
    latestUpdatesStyle: (isEdu || hasLatestUpdates) ? 'short_2_sentences' : 'key_takeaways',
    faqEnrichment: true,
    fallbackLinksHeading: isEdu ? 'Students can check some other courses' : 'Related articles you may find helpful',
    learnedProfile: {
      detectedNiche,
      sampleCount: posts.length,
      avgIntroWords,
      hasLatestUpdates,
      hasFaqs,
      commonHeadings: [...new Set(allHeadings)].slice(0, 10)
    },
    learnedAt: new Date().toISOString()
  };
}

function injectInternalLinks(html = '', internalLinks = [], siteBaseUrl = '', categoryType = 'University', customHeading = '') {
  const base = String(siteBaseUrl || '').replace(/\/+(?:api|wp-json|graphql)\/?$/i, '').replace(/\/+$/, '');
  if (!base || !Array.isArray(internalLinks) || !internalLinks.length) return html;
  let out = String(html || '');
  const existingHrefs = new Set(
    [...out.matchAll(/href=["']([^"']+)["']/gi)].map(m => m[1].toLowerCase())
  );
  const existingInternalCount = [...existingHrefs].filter(h => h.includes('/blog/')).length;
  if (existingInternalCount >= 3) return out;

  const firstH = out.search(/<h[23][^>]*>/i);
  let bodyStart = firstH > 0 ? firstH : 0;
  const latestUpdateMatch = out.slice(bodyStart).match(/^<h[23][^>]*>(?:<[^>]+>|\s)*[^<]*Latest\s+Updates?[^<]*<\/h[23]>/i);
  if (latestUpdateMatch) {
    const afterLatest = bodyStart + latestUpdateMatch[0].length;
    const nextH = out.slice(afterLatest).search(/<h[23][^>]*>/i);
    if (nextH >= 0) bodyStart = afterLatest + nextH;
  }
  const faqMatch = out.slice(bodyStart).search(/<(?:h[23]|p)[^>]*>(?:<[^>]+>|\s)*(?:Frequently Asked Questions|FAQ['’]?s)\b/i);
  const faqStart = faqMatch >= 0 ? bodyStart + faqMatch : -1;

  const headPart = out.slice(0, bodyStart);
  let bodyPart = faqStart > bodyStart ? out.slice(bodyStart, faqStart) : out.slice(bodyStart);
  const tailPart = faqStart > bodyStart ? out.slice(faqStart) : '';

  let added = 0;
  const maxAdd = 3 - existingInternalCount;
  const usedCandidates = [];
  for (const link of internalLinks) {
    if (added >= maxAdd) break;
    const slug = String(link.slug || '').replace(/^\/?blog\/?/i, '').trim();
    if (!slug) continue;
    const targetUrl = `${base}/blog/${slug}`;
    if (existingHrefs.has(targetUrl.toLowerCase())) continue;

    const kw = String(link.focusKeyword || link.title || '').split('|')[0].replace(/\s+20\d{2}.*$/i, '').trim();
    if (kw.length < 4) continue;
    const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(<(?:p|li)[^>]*>(?:(?!<\\/a>|<a\\s).)*?)\\b(${esc})\\b`, 'i');
    if (rx.test(bodyPart)) {
      bodyPart = bodyPart.replace(rx, `$1<a href="${targetUrl}" target="_blank" rel="noopener noreferrer">$2</a>`);
      existingHrefs.add(targetUrl.toLowerCase());
      added++;
    } else {
      usedCandidates.push({ label: kw, url: targetUrl });
    }
  }

  if (existingInternalCount + added < 2 && usedCandidates.length > 0 && !/Students can check(?: out)? some other|Related articles/i.test(bodyPart)) {
    const isCourseItem = (label, url) => /\b(b\.?a|b\.?sc|b\.?com|b\.?ed|bba|bca|bsw|bjmc|m\.?a|m\.?sc|m\.?com|mba|mca|diploma|pg\s*diploma|certificate|phd|blis|mlis)\b/i.test(`${label} ${url}`) && !/\buniversity\b/i.test(`${label} ${url}`);
    const sameCat = usedCandidates.filter(c => categoryType === 'Courses' ? isCourseItem(c.label, c.url) : !isCourseItem(c.label, c.url));
    const pool = sameCat.length > 0 ? sameCat : usedCandidates;
    const picks = pool.slice(0, Math.min(3, 3 - (existingInternalCount + added)));
    const labelNoun = categoryType === 'Courses' ? 'courses' : 'universities';
    const headingText = (customHeading && !/Students can check some other (?:courses|universities)/i.test(customHeading))
      ? String(customHeading).trim()
      : `Students can check some other ${labelNoun}`;
    const linksBlock = `\n<h3><strong>${headingText}</strong></h3>\n<ul>\n${picks.map(p => `<li><p style="text-align: justify;"><a href="${p.url}" target="_blank" rel="noopener noreferrer">${p.label}</a></p></li>`).join('\n')}\n</ul>\n`;
    bodyPart = `${bodyPart.trimEnd()}${linksBlock}`;
  }

  return `${headPart}${bodyPart}${tailPart}`;
}

function ensureJustifiedParagraphs(html = '') {
  return String(html || '')
    .replace(/<p(\s+[^>]*)?>/gi, (match, attrs = '') => {
      if (!attrs) return '<p style="text-align: justify;">';
      if (/style\s*=/i.test(attrs)) {
        if (/text-align\s*:\s*(left|start)\b/i.test(attrs)) {
          return match.replace(/text-align\s*:\s*(left|start)\b/i, 'text-align: justify');
        }
        if (/text-align\s*:/i.test(attrs)) return match;
        return match.replace(/style\s*=\s*(["'])/i, 'style=$1text-align: justify; ');
      }
      return `<p${attrs} style="text-align: justify;">`;
    });
}

function deterministicOptimizePost(item, gscQueries = []) {
  const now = new Date();
  const currentYear = String(now.getUTCMonth() === 11 ? now.getUTCFullYear() + 1 : now.getUTCFullYear());
  const clean = s => refreshOutdatedContentDates(String(s || '').replace(/&#038;/g, '&'), now)
    .replace(/\s+/g, ' ')
    .trim();

  let title = clean(item.title || 'Untitled Post');
  if (title.length > 75) {
    title = title.slice(0, 70).replace(/\s+\S*$/, '').trim();
  }
  const focusKeyword = String(item.focusKeyword || gscQueries[0] || title.split('|')[0]).trim().slice(0, 80);
  let metaTitle = clean(item.metaTitle || title);
  if (metaTitle.length > 70) {
    metaTitle = metaTitle.slice(0, 70).replace(/\s+\S*$/, '').trim();
  }

  let metaDescription = clean(item.metaDescription || item.excerpt || '');
  if (metaDescription.length < 80) {
    metaDescription = `${title} — UGC-DEB approved ${currentYear} admission guide with fees, eligibility & last date. Apply before deadline!`;
  }
  if (metaDescription.length > 165) {
    metaDescription = `${metaDescription.slice(0, 162).replace(/\s+\S*$/, '').trim()}...`;
  }

  let content = ensureJustifiedParagraphs(refreshOutdatedContentDates(String(item.content || item.contentHtml || item.body || ''), now));
  const firstHIdx = content.search(/<h[23][^>]*>/i);
  if (firstHIdx > 0) {
    const introParas = [...content.slice(0, firstHIdx).matchAll(/<p[^>]*>[\s\S]*?<\/p>/gi)].map(m => m[0]);
    if (introParas.length > 1) {
      const withDate = introParas.find(p => /\b\d{1,2}\s+[A-Za-z]+\s+20\d{2}\*?/.test(p)) || introParas[0];
      content = `${withDate}\n${content.slice(firstHIdx)}`;
    }
  }
  const latestRx = /(<h[23][^>]*>[\s\S]*?Latest\s+Updates?[\s\S]*?<\/h[23]>\s*(?:<ul[^>]*>[\s\S]*?<\/ul>|<p[^>]*>[\s\S]*?<\/p>)?)/i;
  const detLatest = content.match(latestRx);
  if (detLatest && detLatest[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length > 220) {
    const srcM = detLatest[0].match(/href=["'](https?:\/\/[^"']+)["']/i);
    const srcHtml = srcM ? ` <b><font color="#2563eb"><a href="${srcM[1]}" target="_blank" rel="noopener noreferrer">Source</a></font></b>` : '';
    const future = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
    const fallbackDate = `${future.getUTCDate()} ${MONTH_LABELS[future.getUTCMonth()]} ${future.getUTCFullYear()}`;
    const existingDateM = detLatest[0].match(/\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+20\d{2}\*?/i);
    const deadlineLabel = existingDateM ? existingDateM[0].replace(/\*$/, '') : fallbackDate;
    const topicPrefix = focusKeyword.replace(/\s+(?:Admission|20\d{2}).*$/i, '').trim() || 'Admission';
    const seedIdx = topicPrefix.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 4;
    const variants = [
      `${topicPrefix} has opened registrations for the ${currentYear}-${String(Number(currentYear.slice(-2)) + 1)} intake. Interested applicants can submit their forms before ${deadlineLabel}*.`,
      `Admissions are now open at ${topicPrefix} for the current academic cycle. Eligible candidates should apply online prior to the tentative deadline of ${deadlineLabel}*.`,
      `Online applications for ${topicPrefix} ${currentYear} programmes are currently underway. Prospective learners must complete registration before ${deadlineLabel}*.`,
      `${topicPrefix} has started accepting applications for its ${currentYear} distance learning batch. Students can apply on or before ${deadlineLabel}*.`
    ];
    const simpleBlock = `<h3><strong><font color="#2563eb">${topicPrefix} Latest Updates ${currentYear}:</font></strong></h3>\n<ul><li><p style="text-align: justify;">${variants[seedIdx]}${srcHtml}</p></li></ul>`;
    content = content.replace(latestRx, simpleBlock);
  }

  return {
    title,
    metaTitle,
    metaDescription,
    focusKeyword,
    content,
    summary: `Refreshed dates to ${currentYear}, cleaned title/meta length, and integrated ${gscQueries.length ? 'GSC keywords' : 'SEO structure'}.`
  };
}

async function fetchGoogleRelatedQueries(focusKeyword = '', title = '', httpClient) {
  try {
    const seed = String(focusKeyword || title || '').replace(/\s+(?:Admission|20\d{2}|Courses.*|\|.*)$/gi, '').trim();
    if (!seed) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await httpClient.request({
        baseUrl: 'https://suggestqueries.google.com',
        path: `/complete/search?client=firefox&q=${encodeURIComponent(seed)}`,
        allowedPathPrefixes: ['/complete/search'],
        method: 'GET',
        readOnly: true,
        signal: controller.signal
      });
      const suggestions = Array.isArray(res.json?.[1]) ? res.json[1] : [];
      return [...new Set(suggestions.map(s => String(s || '').trim()).filter(Boolean))].slice(0, 8);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

async function fetchOfficialUniversityDates(content = '', httpClient, now = new Date()) {
  try {
    const urls = [...String(content || '').matchAll(/https:\/\/([a-z0-9.-]+\.(?:ac\.in|edu\.in|edu|ernet\.in))(\/[^"'\s<>)]*)?/gi)];
    if (!urls.length) return [];
    const target = new URL(urls[0][0]);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await httpClient.request({
        baseUrl: `${target.protocol}//${target.host}`,
        path: `${target.pathname || '/'}${target.search || ''}`,
        allowedPathPrefixes: ['/'],
        method: 'GET',
        readOnly: true,
        signal: controller.signal
      });
      const text = String(res.text || res.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const found = [];
      const matches = text.matchAll(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec),?\s+(20\d{2})\b/gi);
      for (const m of matches) {
        const mNorm = m[2].toLowerCase().slice(0, 3);
        const mIdx = MONTHS.findIndex(x => x.startsWith(mNorm));
        if (mIdx < 0) continue;
        const parsed = new Date(Date.UTC(Number(m[3]), mIdx, Number(m[1])));
        if (!Number.isNaN(parsed.getTime()) && parsed.getTime() >= now.getTime()) {
          found.push(m[0]);
          if (found.length >= 5) break;
        }
      }
      return [...new Set(found)];
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

function detectBlogBlueprint(item = {}) {
  const cat = String(item.category || '').toLowerCase();
  const titleSlug = `${item.title || ''} ${item.slug || ''}`.toLowerCase();
  const isCourse = cat.includes('course') || /\b(mba|mca|bba|bca|ba|bcom|ma|mcom|msc|msw|bed|b\.ed|pgdm|diploma|certificate)\b/.test(titleSlug) && !titleSlug.includes('university');
  const existingHeadings = [...String(item.content || '').matchAll(/<h[23][^>]*>(.*?)<\/h[23]>/gi)]
    .map(m => m[1].replace(/<[^>]+>/g, '').trim())
    .filter(Boolean);

  if (isCourse) {
    return {
      type: 'Courses',
      existingHeadings,
      blueprint: [
        'Intro paragraph (<p style="text-align: justify;">) with course scope & deadline',
        'Latest Updates <h3><strong><font color="#2563eb">... Latest Updates YYYY:</font></strong></h3> + <ul><li>... <b><font color="#2563eb"><a href="..." target="_blank" rel="noopener noreferrer">Source</a></font></b></li></ul>',
        'Overview & Highlights YYYY',
        'Eligibility Criteria YYYY',
        'Top Universities & Fee Structure (<table>)',
        'Distance vs Regular Comparison (<table>)',
        'Admission Process YYYY (Step-by-Step)',
        'Documents Required',
        'Degree Recognition, Govt Job Validity & Career Scope / Salary',
        "FAQ's: (Q: / Ans:)"
      ]
    };
  }
  return {
    type: 'University',
    existingHeadings,
    blueprint: [
      'Intro paragraph (<p style="text-align: justify;">) with university accreditation (UGC-DEB/NAAC) & deadline',
      'Latest Updates <h3><strong><font color="#2563eb">... Latest Updates YYYY:</font></strong></h3> + <ul><li>... <b><font color="#2563eb"><a href="..." target="_blank" rel="noopener noreferrer">Source</a></font></b></li></ul>',
      'University Overview / Highlights YYYY & About University',
      'UG / PG / Diploma Admission YYYY & Courses, Eligibility & Fee List (<table>)',
      'Admission Process YYYY (Step-by-Step) & Documents Required',
      'Benefits, LMS, Scholarships, Degree Validity & Placement Support',
      "FAQ's: (Q: / Ans:)"
    ]
  };
}

export async function generateAiPostOptimization({
  item,
  gscQueries = [],
  internalLinks = [],
  siteBaseUrl = '',
  publish = true,
  aiRules = null,
  httpClient = new SafeApiHttpClient(),
  env = process.env
}) {
  const now = new Date();
  const rawHtml = String(item.content || item.contentHtml || item.body || '');
  const normalizedItem = { ...item, content: rawHtml };
  const audit = auditRemotePost(normalizedItem);
  const cfg = getAiWriterConfig(env);
  const effRules = { ...DEFAULT_AI_RULES, ...(aiRules || {}) };
  const currentYear = String(now.getUTCMonth() === 11 ? now.getUTCFullYear() + 1 : now.getUTCFullYear());
  const todayIso = now.toISOString();
  const [officialDates, googleQueries] = await Promise.all([
    fetchOfficialUniversityDates(item.content || '', httpClient, now),
    fetchGoogleRelatedQueries(item.focusKeyword, item.title, httpClient)
  ]);
  const combinedQueries = [...new Set([...gscQueries, ...googleQueries])].slice(0, 10);

  let optimized = null;
  let usedAi = false;
  let aiProvider = cfg.provider;
  let aiWarning = null;

  if (cfg.configured) {
    try {
      const future = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
      const todayLabel = `${now.getUTCDate()} ${MONTH_LABELS[now.getUTCMonth()]} ${currentYear}`;
      const futureLabel = `${future.getUTCDate()} ${MONTH_LABELS[future.getUTCMonth()]} ${future.getUTCFullYear()}`;
      const bp = detectBlogBlueprint(normalizedItem);
      const latestRx = /(<h[23][^>]*>[\s\S]*?Latest\s+Updates?[\s\S]*?<\/h[23]>\s*(?:<ul[^>]*>[\s\S]*?<\/ul>|<p[^>]*>[\s\S]*?<\/p>)?)/i;
      const latestMatch = rawHtml.match(latestRx);
      const firstHeadingIdx = rawHtml.search(/<h[23][^>]*>/i);
      const introSlice = firstHeadingIdx > 0 ? rawHtml.slice(0, firstHeadingIdx) : rawHtml.slice(0, 1400);
      const sourceHrefMatch = (latestMatch?.[0] || rawHtml).match(/href=["'](https?:\/\/[^"']+)["']/i);
      const sourceHref = sourceHrefMatch ? sourceHrefMatch[1] : '';

      const isEducationSite = effRules.mode === 'education' || (effRules.mode === 'auto' && /(?:university|college|distance|admission|course|education|dleducationconnect|b\.?sc|m\.?sc|mba|bba|bca|mca)/i.test(`${siteBaseUrl} ${item.title || ''} ${effRules.niche || ''}`));
      const introWordCap = Math.max(55, Math.min(140, Number(effRules.introMaxWords) || 95));
      const introMinWords = Math.max(45, introWordCap - 20);
      const toneLabel = effRules.tone === 'professional'
        ? 'clear, authoritative editorial'
        : (effRules.tone === 'friendly' ? 'warm, approachable, helpful' : (effRules.tone === 'editorial' ? 'concise, journalistic' : (effRules.tone === 'professional' ? 'clear, authoritative, professional' : (effRules.tone && effRules.tone !== 'human_counselor' ? effRules.tone : (effRules.mode === 'education' ? 'natural human Indian education counselor' : 'natural, helpful human domain expert matching the website topic')))));

      const prompt = [
        `You are an expert human SEO editor${siteBaseUrl ? ` for ${siteBaseUrl}` : ''}. Optimize this ${isEducationSite ? bp.type : (effRules.niche || 'website')} blog post for ${currentYear} freshness (Today is ${todayLabel}) WITHOUT deleting or shortening existing sections/tables/headings.`,
        `Return ONLY valid JSON with keys: title, metaTitle, metaDescription, focusKeyword, introHtml, latestUpdateText, newFaqItems, summary.`,
        `Detected Category: ${isEducationSite ? bp.type : (effRules.niche || 'General')}`,
        `Writing Tone: ${toneLabel}`,
        `Existing Headings (keep ALL intact): ${bp.existingHeadings.join(' | ') || 'None'}`,
        `Strict Rules:`,
        `1. DO NOT SHORTEN TITLES OR HEADINGS: Keep the original title/metaTitle intact if it is <= 70 chars (only update old years (< ${currentYear}) to ${currentYear} and strip HTML entities like &#038;).`,
        `2. SINGLE PARAGRAPH INTRO ONLY (introHtml): Write EXACTLY ONE (1) natural, human-written <p style="text-align: justify;">...</p> paragraph of ${introMinWords}-${introWordCap} words (STRICTLY 6 to 7 lines max, NEVER more than ${introWordCap} words, NEVER 2 paragraphs${effRules.noLinksInIntro !== false ? ', and NO <a> links or clickable URLs inside the intro' : ''}). Write in clear, simple ${toneLabel} language—NEVER use robotic AI buzzwords ("evolving rapidly", "democratize", "cutting-edge", "unmatched flexibility", "powerhouse"). ${isEducationSite ? (bp.type === 'Courses' ? `Follow the BSc ZBC Distance Education style: explain what the course is, which students it suits, and state that ${currentYear} admission is open with the official or tentative (*) last date (e.g. ${futureLabel}*).` : `Follow the Madras University Distance Education style: cover the university's ${currentYear} UG, PG, Diploma & Certificate admissions, key recognition/highlights, and the official or tentative (*) admission last date (e.g. ${futureLabel}*).`) : `Summarize what the article covers for ${currentYear} readers, why it matters, and match the website's own style (${effRules.learnedProfile?.commonHeadings?.slice(0, 4).join(', ') || 'existing headings'}).`} Include focusKeyword and 1-2 trending Google/GSC keywords (${combinedQueries.slice(0, 4).join(', ') || 'none'}) naturally.`,
        effRules.latestUpdatesStyle === 'none'
          ? `3. LATEST UPDATES: Return latestUpdateText as "" (empty string).`
          : (isEducationSite
            ? `3. SHORT, SIMPLE & VARIED LATEST UPDATES (latestUpdateText): Return ONLY 2 short, plain sentences (max 34 words total, NO HTML tags). NEVER write "No new updates" or "No updates". ALWAYS state that admissions are open/ongoing with the University/Course name, offered program types (e.g., UG, PG, Diploma, Certificate, PhD), and the official or tentative (*) deadline (e.g. ${futureLabel}*).`
            : `3. SHORT KEY UPDATE (latestUpdateText): Return ONLY 1-2 short, plain sentences (max 28 words total, NO HTML tags) highlighting what is updated for ${currentYear}.`),
        `4. CONSISTENT REAL DATES FIRST, FALLBACK +15 DAYS: ${officialDates.length ? `Official site upcoming dates: ${officialDates.join(', ')} — use the real official date if valid.` : `If a valid upcoming date (>= ${todayLabel}) exists, keep it.`} Only if a date is past (< ${todayLabel}) or missing, move it forward ~15 days (${futureLabel}).`,
        `5. HIGH-CTR META TITLE & META DESCRIPTION: Make metaTitle (<= 65 chars) click-worthy with ${currentYear} + Fees/Last Date hook. Make metaDescription (125-160 chars) include focusKeyword${isEducationSite ? ', fee range from the article (if available), UGC-DEB/NAAC approval (if applicable), and admission deadline' : ' and a clear reader benefit'}.`,
        effRules.faqEnrichment === false
          ? `6. FAQs: Return newFaqItems as [].`
          : `6. GOOGLE SEARCH & FAQ ENRICHMENT (newFaqItems): Using these real Google Search & GSC queries (${combinedQueries.join(', ') || 'none'}), return newFaqItems as an array of 1-2 objects [{"q":"...","a":"..."}] answering trending reader questions not already covered in the article. Ensure introHtml + latestUpdateText + newFaqItems together refresh at least 40-80 words.`,
        internalLinks.length ? `7. INTERNAL LINKING: Do NOT put links or mention unrelated topics inside introHtml or newFaqItems. Keep FAQs strictly focused on this post's topic.` : '',
        isEducationSite ? `10. E-E-A-T & UGC-DEB AUTHORITY: Explicitly mention UGC-DEB recognition/entitlement verification where relevant, include specific structured details (eligibility, fee structure, documents, admission steps, tentative/official last date), and write with fact-checked editorial authority so the guide beats competing portals.` : '',
        `11. WORD COUNT TARGET (2000+ WORDS): Ensure the overall article depth reaches 2,000+ words when expanded; if the existing article is under 2,000 words, add thorough, non-repetitive details in Latest Updates and FAQs while keeping every body paragraph <= 5 lines and every FAQ answer <= 2 lines.`,
        `8. 100% PLAGIARISM-FREE ORIGINAL WRITING: Write all new/updated text in completely fresh, original human sentences from scratch. NEVER copy-paste sentences verbatim.`,
        effRules.customInstructions ? `9. WEBSITE-SPECIFIC CUSTOM RULES: ${String(effRules.customInstructions).slice(0, 800)}` : '',
        `Current Title: ${item.title || ''}`,
        `Current Meta Title: ${item.metaTitle || ''}`,
        `Current Meta Description: ${item.metaDescription || item.excerpt || ''}`,
        `Current Focus Keyword: ${item.focusKeyword || ''}`,
        `Current Intro HTML: ${introSlice.slice(0, 1800)}`,
        `Current Latest Updates HTML: ${(latestMatch?.[0] || '').slice(0, 800)}`
      ].join('\n');

      const aiHttp = new SafeApiHttpClient({ timeoutMs: 25000 });
      const callCompletion = (modelName, useJsonMode = true) => aiHttp.request({
        baseUrl: cfg.baseUrl,
        path: cfg.path,
        allowedPathPrefixes: [cfg.path],
        method: 'POST',
        headers: {
          authorization: `Bearer ${cfg.apiKey}`,
          'content-type': 'application/json'
        },
        body: {
          model: modelName,
          temperature: 0.65,
          max_tokens: 1800,
          ...(useJsonMode && (cfg.provider === 'groq' || cfg.provider === 'openai') ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: 'You output strict valid JSON only without markdown fences.' },
            { role: 'user', content: prompt }
          ]
        },
        readOnly: false
      });

      const extractParsedAi = (response) => {
        if (!response || response.status < 200 || response.status >= 300) return null;
        const raw = String(response.json?.choices?.[0]?.message?.content || '')
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .replace(/```json\s*/gi, '')
          .replace(/```/g, '')
          .trim();
        const match = raw.match(/\{[\s\S]*\}/);
        if (!match) return null;
        try {
          const obj = JSON.parse(match[0]);
          if (obj && obj.title && (obj.introHtml || obj.intro)) return obj;
        } catch {
          return null;
        }
        return null;
      };

      let res = await callCompletion(cfg.model, true);
      let parsed = extractParsedAi(res);

      if (!parsed && cfg.provider === 'groq') {
        const modelsRes = await aiHttp.request({
          baseUrl: cfg.baseUrl,
          path: '/openai/v1/models',
          allowedPathPrefixes: ['/openai/v1/models'],
          method: 'GET',
          headers: { authorization: `Bearer ${cfg.apiKey}` },
          readOnly: true
        }).catch(() => null);
        const available = (Array.isArray(modelsRes?.json?.data) ? modelsRes.json.data : [])
          .map(m => String(m?.id || ''))
          .filter(id => id && id !== cfg.model && !/whisper|guard|tts|safeguard|orpheus|playai/i.test(id));
        const preferredOrder = [
          'llama-3.1-8b-instant',
          'meta-llama/llama-4-scout-17b-16e-instruct',
          'meta-llama/llama-4-maverick-17b-128e-instruct',
          'openai/gpt-oss-120b',
          'openai/gpt-oss-20b',
          'qwen/qwen3-32b',
          'gemma2-9b-it'
        ];
        const candidates = [
          ...preferredOrder.filter(p => available.length === 0 || available.includes(p)),
          ...available.filter(a => !preferredOrder.includes(a))
        ].slice(0, 3);

        for (const fallbackModel of candidates) {
          res = await callCompletion(fallbackModel, true);
          parsed = extractParsedAi(res);
          if (parsed) break;
          if (res.status === 400) {
            res = await callCompletion(fallbackModel, false);
            parsed = extractParsedAi(res);
            if (parsed) break;
          }
        }
      }

      if (res.status < 200 || res.status >= 300) {
        const errMsg = res.json?.error?.message || String(res.body || '').replace(/<[^>]+>/g, ' ').trim().slice(0, 180) || `HTTP ${res.status}`;
        throw new Error(`HTTP ${res.status}: ${errMsg}`);
      }
      if (parsed) {
        const aiIntro = parsed.introHtml || parsed.intro || '';
        if (parsed.title && aiIntro) {
          let mergedContent = rawHtml;
          const firstParaM = String(aiIntro).trim().match(/<p[^>]*>[\s\S]*?<\/p>/i);
          const rawIntroText = String(firstParaM ? firstParaM[0] : aiIntro)
            .replace(/<\/?a\b[^>]*>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .replace(/\s+([?.!,])/g, '$1')
            .trim();
          const introWords = rawIntroText.split(/\s+/).filter(Boolean);
          let cappedIntroText = rawIntroText;
          if (introWords.length > introWordCap + 3) {
            const sliced = introWords.slice(0, introWordCap).join(' ');
            const lastStop = Math.max(sliced.lastIndexOf('.'), sliced.lastIndexOf('!*'), sliced.lastIndexOf('*'));
            cappedIntroText = lastStop > 200 ? sliced.slice(0, lastStop + 1).trim() : `${sliced.replace(/[,\s]+$/, '')}.`;
          }
          let boldedIntroText = cappedIntroText;
          if (isEducationSite) {
            const leadPrefix = (String(parsed.focusKeyword || item.focusKeyword || '').trim() || String(item.title || '').split(':')[0].trim()).replace(/[:\s]+$/, '');
            if (leadPrefix) {
              const escapedPrefix = leadPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              if (new RegExp(`^${escapedPrefix}\\s*:`, 'i').test(boldedIntroText)) {
                boldedIntroText = boldedIntroText.replace(new RegExp(`^(${escapedPrefix}\\s*:)`, 'i'), '<strong>$1</strong>');
              } else {
                boldedIntroText = `<strong>${leadPrefix}:</strong> ${boldedIntroText}`;
              }
            }
          }
          const fkEsc = String(parsed.focusKeyword || item.focusKeyword || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (fkEsc.length >= 3) {
            boldedIntroText = boldedIntroText.replace(new RegExp(`(?<!<strong>)\\b(${fkEsc})\\b(?![^<]*<\\/strong>)`, 'i'), '<strong>$1</strong>');
          }
          if (isEducationSite) {
            boldedIntroText = boldedIntroText.replace(/(?<!<strong>)\b(admissions?(?:\s+are\s+open|\s+open)?)\b(?![^<]*<\/strong>)/gi, '<strong>$1</strong>');
          }
          const cleanIntro = ensureJustifiedParagraphs(`<p style="text-align: justify;">${boldedIntroText}</p>`);
          if (firstHeadingIdx > 0) {
            mergedContent = `${cleanIntro}\n${rawHtml.slice(firstHeadingIdx)}`;
          } else {
            mergedContent = `${cleanIntro}\n${rawHtml}`;
          }
          if (parsed.latestUpdateText) {
            let shortUpdate = String(parsed.latestUpdateText).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
            const topicPrefix = String(item.focusKeyword || parsed.title || '').replace(/\s+(?:Admission|20\d{2}).*$/i, '').trim() || 'Admission';
            if (isEducationSite && (/no\s+(?:new\s+)?updates?/i.test(shortUpdate) || !/\b\d{1,2}\s+[A-Za-z]+\s+20\d{2}\*?/.test(shortUpdate))) {
              shortUpdate = `${topicPrefix} has started admission for the ${currentYear}-${String(Number(currentYear.slice(-2)) + 1)} session. Applicants can submit their forms before ${futureLabel}*.`;
            }
            const sourceLink = sourceHref ? ` <b><font color="#2563eb"><a href="${sourceHref}" target="_blank" rel="noopener noreferrer">Source</a></font></b>` : '';
            const latestBlock = `<h3><strong><font color="#2563eb">${topicPrefix} Latest Updates ${currentYear}:</font></strong></h3>\n<ul><li><p style="text-align: justify;">${shortUpdate}${sourceLink}</p></li></ul>`;
            if (latestRx.test(mergedContent)) {
              mergedContent = mergedContent.replace(latestRx, latestBlock);
            } else {
              const firstH = mergedContent.search(/<h[23][^>]*>/i);
              mergedContent = firstH > 0
                ? `${mergedContent.slice(0, firstH)}${latestBlock}\n${mergedContent.slice(firstH)}`
                : `${cleanIntro}\n${latestBlock}\n${rawHtml}`;
            }
          }
          // Deduplicate if both "FAQ's:" and "Frequently Asked Questions" headings already exist (in h2/h3/h4 or p)
          let faqHeadingSeen = false;
          mergedContent = mergedContent.replace(/<(h[234]|p)[^>]*>(?:<[^>]+>|\s)*(?:Frequently Asked Questions|FAQ['’]?s)\s*:?\s*(?:<\/[^>]+>|\s)*<\/\1>/gi, (m) => {
            if (!faqHeadingSeen) {
              faqHeadingSeen = true;
              return m;
            }
            return '';
          });
          if (Array.isArray(parsed.newFaqItems) && parsed.newFaqItems.length > 0) {
            const faqItemsHtml = parsed.newFaqItems
              .slice(0, 2)
              .filter(f => f && f.q && f.a)
              .map(f => `<p style="text-align: justify;"><strong>Q: ${String(f.q).replace(/<[^>]+>/g, '').trim()}</strong><br>Ans: ${String(f.a).replace(/<[^>]+>/g, '').trim()}</p>`)
              .join('\n');
            if (faqItemsHtml) {
              if (/Frequently Asked Questions|FAQ['’]?s/i.test(mergedContent)) {
                mergedContent = `${mergedContent}\n${faqItemsHtml}`;
              } else {
                mergedContent = `${mergedContent}\n<h2><strong>Frequently Asked Questions</strong></h2>\n${faqItemsHtml}`;
              }
            }
          }
function enforceBodyAndFaqLimits(html = '') {
  if (!html) return html;
  const raw = String(html);
  const firstH = raw.search(/<h[23][^>]*>/i);
  const introPart = firstH > 0 ? raw.slice(0, firstH) : '';
  let out = firstH > 0 ? raw.slice(firstH) : raw;
  // 1. Split long body paragraphs (> 75 words) at sentence boundaries so each paragraph stays <= 5 lines
  out = out.replace(/<p([^>]*)>([\s\S]*?)<\/p>/gi, (full, attrs, inner) => {
    if (/^\s*(?:<strong>)?\s*(?:Q:|A:)/i.test(inner)) return full;
    const plain = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const words = plain.split(/\s+/).filter(Boolean);
    if (words.length <= 75) return full;
    const sentences = inner.split(/(?<=[.!?])\s+(?=[A-Z0-9<])/);
    if (sentences.length <= 1) return full;
    const chunks = [];
    let cur = '';
    for (const s of sentences) {
      const next = cur ? `${cur} ${s}` : s;
      if (next.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length > 70 && cur) {
        chunks.push(cur);
        cur = s;
      } else {
        cur = next;
      }
    }
    if (cur) chunks.push(cur);
    return chunks.map(c => `<p${attrs}>${c}</p>`).join('\n');
  });
  // 2. Cap FAQ answers (A: ...) to <= 32 words (~2 lines)
  out = out.replace(/(<strong>\s*A:\s*<\/strong>|A:\s*)([\s\S]*?)(<\/p>|<br\s*\/?>)/gi, (full, prefix, ans, endTag) => {
    const plain = ans.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const words = plain.split(/\s+/).filter(Boolean);
    if (words.length <= 32) return full;
    const sliced = words.slice(0, 30).join(' ').replace(/[,;:\s]+$/, '');
    const clean = /[.!?]$/.test(sliced) ? sliced : `${sliced}.`;
    return `${prefix}${clean}${endTag}`;
  });
  // 3. Ensure FAQ section is always at the very bottom (never followed by a body heading)
  const faqHeadingRe = /<h[23][^>]*>(?:<[^>]+>|\s)*(?:Frequently Asked Questions|FAQ['’]?s)\b[\s\S]*?<\/h[23]>/i;
  const faqMatch = out.match(faqHeadingRe);
  if (faqMatch && faqMatch.index >= 0) {
    const afterFaq = out.slice(faqMatch.index + faqMatch[0].length);
    const nextNonFaqH = afterFaq.search(/<h[23][^>]*>(?![^<]*(?:Frequently Asked Questions|FAQ['’]?s))/i);
    if (nextNonFaqH >= 0) {
      const faqBlock = out.slice(faqMatch.index, faqMatch.index + faqMatch[0].length + nextNonFaqH).trim();
      const rest = `${out.slice(0, faqMatch.index)}${afterFaq.slice(nextNonFaqH)}`.trim();
      out = `${rest}\n${faqBlock}`;
    }
  }
  return introPart ? `${introPart}${out}` : out;
}

function enforceLinkModeHtml(html = '', linkMode = 'both', siteBaseUrl = '') {
  if (!html || linkMode === 'both') return html;
  let siteHost = '';
  try {
    if (siteBaseUrl) siteHost = new URL(siteBaseUrl).hostname.replace(/^www\./i, '').toLowerCase();
  } catch { /* ignore */ }
  return String(html).replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (full, attrs, inner) => {
    if (linkMode === 'none') return inner;
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    const href = hrefMatch ? hrefMatch[1].trim() : '';
    if (!href) return inner;
    let isInternal = href.startsWith('/') || href.startsWith('#');
    if (!isInternal && /^https?:\/\//i.test(href) && siteHost) {
      try {
        const h = new URL(href).hostname.replace(/^www\./i, '').toLowerCase();
        isInternal = h === siteHost || h.endsWith(`.${siteHost}`);
      } catch { /* ignore */ }
    }
    if (linkMode === 'internal_only' && !isInternal) return inner;
    if (linkMode === 'external_only' && isInternal) return inner;
    return full;
  });
}

function normalizeHeadingTitle(rawTitle, maxLen = 115) {
  let out = String(rawTitle || '').replace(/&#038;/g, '&').replace(/\s+/g, ' ').trim();
  out = out.replace(/[,&:\-|/.;!?\s]+$/, '').trim();
  const colonIdx = out.indexOf(':');
  if (colonIdx !== -1) {
    const prefix = out.slice(0, colonIdx).trim();
    let suffix = out.slice(colonIdx + 1).replace(/[,&:\-|/.;!?\s]+$/, '').trim();
    const suffixWords = suffix.split(/\s+/).filter(Boolean);
    if (suffixWords.length < 2) {
      const highSearchKeywords = ['Courses', 'Fees', 'Eligibility', 'Last Date'].filter(
        k => !new RegExp(`\\b${k}\\b`, 'i').test(suffix)
      );
      const additions = highSearchKeywords.slice(0, 2);
      suffix = suffix ? `${suffix}, ${additions.join(', ')}` : additions.join(', ');
    }
    out = `${prefix}: ${suffix}`;
  }
  if (out.length > maxLen) {
    out = out.slice(0, maxLen - 3).replace(/\s+\S*$/, '').replace(/[,&:\-|/.;!?\s]+$/, '').trim();
  }
  return out.replace(/[,&:\-|/.;!?\s]+$/, '').trim();
}

          const origTitle = String(item.title || '').replace(/&#038;/g, '&').trim();
          const aiTitle = String(parsed.title || origTitle).replace(/&#038;/g, '&').trim();
          let finalTitle = normalizeHeadingTitle(
            origTitle.length >= 40 && origTitle.length <= 115
              ? refreshOutdatedContentDates(origTitle, now)
              : refreshOutdatedContentDates(aiTitle, now),
            115
          );
          let finalMetaTitle = normalizeHeadingTitle(finalTitle, 65);
          let finalMetaDesc = refreshOutdatedContentDates(String(parsed.metaDescription || '').trim(), now);
          if (finalMetaDesc.length < 80) {
            finalMetaDesc = `${finalTitle} — Complete ${currentYear} admission guide covering eligibility, fees, courses, and important dates.`;
          }
          if (finalMetaDesc.length > 165) {
            finalMetaDesc = `${finalMetaDesc.slice(0, 162).replace(/\s+\S*$/, '').trim()}...`;
          }
          optimized = {
            title: finalTitle,
            metaTitle: finalMetaTitle,
            metaDescription: finalMetaDesc,
            focusKeyword: String(parsed.focusKeyword || item.focusKeyword || '').trim(),
            content: enforceBodyAndFaqLimits(
              ensureJustifiedParagraphs(
                (effRules.linkMode !== 'external_only' && effRules.linkMode !== 'none')
                  ? injectInternalLinks(
                      enforceLinkModeHtml(refreshOutdatedContentDates(mergedContent, now), effRules.linkMode, siteBaseUrl),
                      internalLinks,
                      siteBaseUrl,
                      bp.type,
                      effRules.fallbackLinksHeading
                    )
                  : enforceLinkModeHtml(refreshOutdatedContentDates(mergedContent, now), effRules.linkMode, siteBaseUrl)
              )
            ),
            summary: String(parsed.summary || 'Optimized intro, Latest Updates, dates & SEO meta with SOLVER AI while preserving full article').trim()
          };
          usedAi = true;
        } else {
          aiWarning = 'SOLVER AI returned an incomplete response; used built-in SEO optimizer instead.';
        }
      } else {
        aiWarning = 'SOLVER AI returned an invalid response; used built-in SEO optimizer instead.';
      }
    } catch {
      aiWarning = 'SOLVER AI is temporarily busy; used built-in SEO optimizer instead.';
    }
  } else {
    aiWarning = 'SOLVER AI engine is not configured yet; used built-in SEO & date optimizer.';
  }

  if (!optimized) {
    optimized = deterministicOptimizePost(item, gscQueries);
    if (effRules.linkMode !== 'external_only' && effRules.linkMode !== 'none') {
    optimized.content = injectInternalLinks(optimized.content, internalLinks, siteBaseUrl);
  }
  }

  const proposedFields = {
    title: optimized.title,
    metaTitle: optimized.metaTitle,
    metaDescription: optimized.metaDescription,
    focusKeyword: optimized.focusKeyword,
    content: optimized.content,
    ...(publish ? { status: 'Published', publishDate: todayIso, refreshPublishDate: true } : {})
  };

  return {
    audit,
    usedAi,
    aiProvider: usedAi ? aiProvider : 'deterministic',
    aiWarning,
    summary: optimized.summary,
    proposedFields
  };
}

export async function generateNewBlogPost({
  topic,
  category = 'University',
  focusKeyword = '',
  internalLinks = [],
  siteBaseUrl = '',
  aiRules = null,
  httpClient = new SafeApiHttpClient(),
  env = process.env
}) {
  const now = new Date();
  const currentYear = String(now.getUTCMonth() === 11 ? now.getUTCFullYear() + 1 : now.getUTCFullYear());
  const future = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
  const futureLabel = `${future.getUTCDate()} ${MONTH_LABELS[future.getUTCMonth()]} ${future.getUTCFullYear()}`;
  const effRules = { ...DEFAULT_AI_RULES, ...(aiRules || {}) };
  const cfg = getAiWriterConfig(env);
  const kw = String(focusKeyword || topic).trim();
  const slugBase = kw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

  if (!cfg.configured) {
    throw new Error('SOLVER AI engine is not configured yet.');
  }

  const isEdu = effRules.mode === 'education' || (effRules.mode === 'auto' && /(?:university|college|distance|course|education|dleducationconnect)/i.test(`${siteBaseUrl} ${topic} ${category}`));
  const prompt = [
    `You are an expert human SEO writer${siteBaseUrl ? ` for ${siteBaseUrl}` : ''}. Write a complete, original, high-converting ${category} blog post for "${topic}" (Focus Keyword: "${kw}", Year: ${currentYear}).`,
    `Return ONLY valid JSON with keys: title, slug, metaTitle, metaDescription, focusKeyword, contentHtml.`,
    `Rules:`,
    `1. Title: Complete, natural, high-CTR title (never cut off mid-phrase).`,
    `2. Intro: Single justified <p style="text-align: justify;">...</p> of 75-95 words (6-7 lines, zero <a> links).`,
    isEdu
      ? `3. Structure: Include <h3><strong><font color="#2563eb">${kw} Latest Updates ${currentYear}:</font></strong></h3> with 2 short sentences + tentative deadline ${futureLabel}*, followed by Highlights/Overview <table>, Eligibility, Fees, Admission Process, Documents Required, and <h2><strong>Frequently Asked Questions</strong></h2> (4-5 Q&As).`
      : `3. Structure: Include clear <h2>/<h3> sections, a summary <table>, practical bullet points, and <h2><strong>Frequently Asked Questions</strong></h2> (3-4 Q&As).`,
    `4. All <p> tags must have style="text-align: justify;".`,
    `5. Meta Title <= 65 chars, Meta Description 125-160 chars.`,
    effRules.customInstructions ? `6. Custom Rules: ${effRules.customInstructions}` : ''
  ].join('\n');

  const aiHttp = new SafeApiHttpClient({ timeoutMs: 30000 });
  const models = [cfg.model, 'llama-3.1-8b-instant', 'meta-llama/llama-4-scout-17b-16e-instruct'];
  let parsed = null;
  for (const m of models) {
    const res = await aiHttp.request({
      baseUrl: cfg.baseUrl,
      path: cfg.path,
      allowedPathPrefixes: [cfg.path],
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: { model: m, temperature: 0.65, max_tokens: 3200, messages: [{ role: 'user', content: prompt }] },
      readOnly: false
    }).catch(() => null);
    if (!res || res.status < 200 || res.status >= 300) continue;
    const raw = String(res.json?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```json\s*/gi, '').replace(/```/g, '').trim();
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) continue;
    try {
      const obj = JSON.parse(match[0]);
      if (obj && obj.title && obj.contentHtml) {
        parsed = obj;
        break;
      }
    } catch { continue; }
  }
  if (!parsed) throw new Error('AI failed to generate a complete blog post. Please try again.');

  const content = ensureJustifiedParagraphs(
    (effRules.linkMode !== 'external_only' && effRules.linkMode !== 'none')
      ? injectInternalLinks(String(parsed.contentHtml), internalLinks, siteBaseUrl, category, effRules.fallbackLinksHeading)
      : String(parsed.contentHtml)
  );
  return {
    title: String(parsed.title).replace(/[,&:\-|/\s]+$/, '').trim(),
    slug: String(parsed.slug || slugBase).replace(/^\/+|\/+$/g, ''),
    metaTitle: String(parsed.metaTitle || parsed.title).slice(0, 72).trim(),
    metaDescription: String(parsed.metaDescription || '').slice(0, 165).trim(),
    focusKeyword: String(parsed.focusKeyword || kw).trim(),
    category,
    content
  };
}
