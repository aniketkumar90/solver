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

function deterministicOptimizePost(item, gscQueries = []) {
  const currentYear = String(new Date().getUTCFullYear());
  const clean = s => String(s || '')
    .replace(/&#038;/g, '&')
    .replace(/\b(2022|2023|2024|2025)\b/g, currentYear)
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

  let content = String(item.content || '')
    .replace(/\b(2022|2023|2024|2025)\b/g, currentYear);
  if (gscQueries.length && !content.toLowerCase().includes('frequently searched')) {
    const kwList = gscQueries.slice(0, 5).map(q => `<li>${q}</li>`).join('');
    content = `${content}\n<h2>${currentYear} Key Search Highlights</h2>\n<ul>${kwList}</ul>`;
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

export async function generateAiPostOptimization({
  item,
  gscQueries = [],
  publish = true,
  httpClient = new SafeApiHttpClient(),
  env = process.env
}) {
  const audit = auditRemotePost(item);
  const cfg = getAiWriterConfig(env);
  const currentYear = String(new Date().getUTCFullYear());
  const todayIso = new Date().toISOString();

  let optimized = null;
  let usedAi = false;
  let aiProvider = cfg.provider;
  let aiWarning = null;

  if (cfg.configured) {
    try {
      const prompt = [
        `You are an expert SEO editor. Optimize this blog post for ${currentYear} search freshness.`,
        `Return ONLY valid JSON with keys: title, metaTitle, metaDescription, focusKeyword, content, summary.`,
        `Rules:`,
        `- title & metaTitle: <= 62 chars, clean text (no HTML entities like &#038;), include ${currentYear} if relevant.`,
        `- metaDescription: 135-155 chars, compelling CTR.`,
        `- Update any outdated years (2022/2023/2024/2025) to ${currentYear}.`,
        `- Naturally weave these top Google Search Console queries if relevant: ${gscQueries.slice(0, 8).join(', ') || 'none'}.`,
        `- Keep HTML clean with <h2>/<h3>/<p>/<ul> tags and preserve factual accuracy.`,
        `Current Title: ${item.title || ''}`,
        `Current Meta Title: ${item.metaTitle || ''}`,
        `Current Meta Description: ${item.metaDescription || item.excerpt || ''}`,
        `Current Focus Keyword: ${item.focusKeyword || ''}`,
        `Current Content (truncated to 7000 chars): ${String(item.content || '').slice(0, 7000)}`
      ].join('\n');

      const res = await httpClient.request({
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
          messages: [
            { role: 'system', content: 'You output strict JSON only without markdown fences.' },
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
            title: String(parsed.title).trim(),
            metaTitle: String(parsed.metaTitle || parsed.title).trim(),
            metaDescription: String(parsed.metaDescription || '').trim(),
            focusKeyword: String(parsed.focusKeyword || item.focusKeyword || '').trim(),
            content: String(parsed.content).trim(),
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
