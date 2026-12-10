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
  const currentYear = String(new Date().getUTCFullYear());
  const hasOutdatedYears = /\b(2022|2023|2024|2025)\b/.test(`${title} ${metaDescription} ${plainText}`);

  const issues = [];
  let score = 100;

  if (!title || title.length < 20) {
    issues.push('Title is missing or too short (< 20 chars).');
    score -= 15;
  } else if (title.length > 68) {
    issues.push(`Title is too long (${title.length} chars; recommended <= 65).`);
    score -= 10;
  }
  if (/&#038;|&amp;|&nbsp;/.test(String(item.title || ''))) {
    issues.push('Title contains raw HTML entity encoding.');
    score -= 5;
  }
  if (!metaDescription || metaDescription.length < 70) {
    issues.push('Meta description is missing or too short (< 70 chars).');
    score -= 15;
  } else if (metaDescription.length > 165) {
    issues.push(`Meta description is too long (${metaDescription.length} chars; recommended 140-158).`);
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
  const currentYear = now.getUTCFullYear();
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
  // Replace remaining older years 2022-2025
  out = out.replace(/\b(2022|2023|2024|2025)\b/g, String(currentYear));
  return out;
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
  const currentYear = String(now.getUTCFullYear());
  const clean = s => refreshOutdatedContentDates(String(s || '').replace(/&#038;/g, '&'), now)
    .replace(/\s+/g, ' ')
    .trim();

  let title = clean(item.title || 'Untitled Post');
  if (title.length > 65) {
    title = title.slice(0, 62).replace(/\s+\S*$/, '').trim();
  }
  const focusKeyword = String(item.focusKeyword || gscQueries[0] || title.split('|')[0]).trim().slice(0, 80);
  let metaTitle = clean(item.metaTitle || title);
  if (metaTitle.length > 62) {
    metaTitle = metaTitle.slice(0, 59).replace(/\s+\S*$/, '').trim();
  }

  let metaDescription = clean(item.metaDescription || item.excerpt || '');
  if (metaDescription.length < 70) {
    metaDescription = `${title} — Complete ${currentYear} guide covering eligibility, fees, admission dates, courses, and official application steps.`;
  }
  if (metaDescription.length > 158) {
    metaDescription = `${metaDescription.slice(0, 155).replace(/\s+\S*$/, '').trim()}...`;
  }

  let content = ensureJustifiedParagraphs(refreshOutdatedContentDates(String(item.content || ''), now));

  return {
    title,
    metaTitle,
    metaDescription,
    focusKeyword,
    content,
    summary: `Refreshed dates to ${currentYear}, cleaned title/meta length, and integrated ${gscQueries.length ? 'GSC keywords' : 'SEO structure'}.`
  };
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
  publish = true,
  httpClient = new SafeApiHttpClient(),
  env = process.env
}) {
  const now = new Date();
  const audit = auditRemotePost(item);
  const cfg = getAiWriterConfig(env);
  const currentYear = String(now.getUTCFullYear());
  const todayIso = now.toISOString();
  const officialDates = await fetchOfficialUniversityDates(item.content || '', httpClient, now);

  let optimized = null;
  let usedAi = false;
  let aiProvider = cfg.provider;
  let aiWarning = null;

  if (cfg.configured) {
    try {
      const future = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
      const todayLabel = `${now.getUTCDate()} ${MONTH_LABELS[now.getUTCMonth()]} ${currentYear}`;
      const futureLabel = `${future.getUTCDate()} ${MONTH_LABELS[future.getUTCMonth()]} ${future.getUTCFullYear()}`;
      const bp = detectBlogBlueprint(item);
      const prompt = [
        `You are an expert human SEO editor for dleducationconnect.in. Optimize this ${bp.type} blog post for Google ranking and ${currentYear} freshness (Today is ${todayLabel}).`,
        `Return ONLY valid JSON with keys: title, metaTitle, metaDescription, focusKeyword, content, summary.`,
        `Detected Category: ${bp.type}`,
        `Expected ${bp.type} Section Blueprint: ${bp.blueprint.join(' -> ')}`,
        `Existing Headings in This Post (preserve and improve these, only add missing critical sections like Latest Updates ${currentYear} or FAQ's if absent): ${bp.existingHeadings.join(' | ') || 'None'}`,
        `Strict Rules:`,
        `1. EXACT EDITORIAL FORMAT PRESERVATION & JUSTIFY: Keep the exact HTML formatting intact — every <p> MUST use <p style="text-align: justify;">, plus <h3><strong><font color="#2563eb">... Latest Updates ${currentYear}:</font></strong></h3>, <a href="..." target="_blank" rel="noopener noreferrer">Source</a> links, all <h2>/<h3> sections, <table> course/fee tables, <ul>/<ol> lists, and FAQ's (Q: / Ans:). Do NOT strip inline styles, tables, Source links, or FAQs.`,
        `2. SHORT & SIMPLE LATEST UPDATES (1-2 SENTENCES MAX): Write the Latest Updates section in simple, plain words — 1 to 2 short sentences ONLY (e.g. "[Name] has begun the admission process for the ${currentYear}-${String(Number(currentYear.slice(-2)) + 1)} academic session. Apply before the last date of [Date]*." followed by the Source link). NEVER write a long 5-10 line paragraph in Latest Updates.`,
        `3. REFRESH AT LEAST 35-50 WORDS: Naturally rewrite/improve at least 35-50 words across the introduction, overview, and conclusion like a human editor, keeping facts and fee tables accurate.`,
        `4. CONSISTENT REAL DATES FIRST, FALLBACK +15 DAYS: ${officialDates.length ? `Official university site shows these upcoming dates: ${officialDates.join(', ')} — use the real official date if it fits this admission cycle.` : 'If the article already has a valid upcoming date (>= ' + todayLabel + '), keep that real date.'} Only if a date in the content is in the past (earlier than ${todayLabel}) or missing, update it forward by 10-15 days (around ${futureLabel}), and update older years (2022-2025) to ${currentYear}. Ensure the intro paragraph, Latest Updates ${currentYear} bullet, and FAQ last-date answer all show the SAME consistent deadline date.`,
        `5. SEO META: title & metaTitle <= 62 chars (no HTML entities like &#038;); metaDescription 138-155 chars with high CTR.`,
        `6. KEYWORDS: Naturally weave these Google Search Console queries where relevant: ${gscQueries.slice(0, 8).join(', ') || 'none'}.`,
        `Current Title: ${item.title || ''}`,
        `Current Meta Title: ${item.metaTitle || ''}`,
        `Current Meta Description: ${item.metaDescription || item.excerpt || ''}`,
        `Current Focus Keyword: ${item.focusKeyword || ''}`,
        `Current Content: ${String(item.content || '').slice(0, 14000)}`
      ].join('\n');

      const aiHttp = new SafeApiHttpClient({ timeoutMs: 20000 });
      const res = await aiHttp.request({
        baseUrl: cfg.baseUrl,
        path: cfg.path,
        allowedPathPrefixes: [cfg.path],
        method: 'POST',
        headers: {
          authorization: `Bearer ${cfg.apiKey}`,
          'content-type': 'application/json'
        },
        body: {
          model: cfg.model,
          temperature: 0.3,
          max_tokens: 6000,
          ...(cfg.provider === 'groq' || cfg.provider === 'openai' ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: 'You output strict valid JSON only without markdown fences.' },
            { role: 'user', content: prompt }
          ]
        },
        readOnly: false
      });

      const rawText = res.json?.choices?.[0]?.message?.content || '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.title && parsed.content) {
          optimized = {
            title: refreshOutdatedContentDates(String(parsed.title).trim(), now),
            metaTitle: refreshOutdatedContentDates(String(parsed.metaTitle || parsed.title).trim(), now),
            metaDescription: refreshOutdatedContentDates(String(parsed.metaDescription || '').trim(), now),
            focusKeyword: String(parsed.focusKeyword || item.focusKeyword || '').trim(),
            content: ensureJustifiedParagraphs(refreshOutdatedContentDates(String(parsed.content).trim(), now)),
            summary: String(parsed.summary || `Optimized with ${cfg.provider}`).trim()
          };
          usedAi = true;
        }
      }
    } catch (err) {
      aiWarning = `AI provider (${cfg.provider}) failed (${err.message}); used deterministic SEO optimizer instead.`;
    }
  } else {
    aiWarning = 'GROQ_API_KEY / XAI_API_KEY is not configured yet on solver-api; used deterministic SEO & date optimizer.';
  }

  if (!optimized) {
    optimized = deterministicOptimizePost(item, gscQueries);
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
