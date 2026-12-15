import { Router } from 'express';
import { z } from 'zod';
import {
  AutomationJob,
  SystemLog,
  Website,
  WebsiteSetting
} from '../models/index.js';
import { allowRoles, authenticate } from '../middleware/auth.js';
import { computeNextExecution, validateTimezone } from '../automation/scheduler.js';
import { runAutoPublishForWebsite } from '../automation/auto-publisher.js';
import { DEFAULT_AI_RULES } from '../seo/ai-writer.js';
import { SafeApiHttpClient } from '../integrations/website-connectors/security/safe-api-http.js';

const router = Router();
const assistantRoles = allowRoles('website_manager', 'super_admin');

const chatSchema = z.object({
  message: z.string().trim().min(1).max(1500),
  websiteId: z.string().trim().max(100).optional(),
  confirmAction: z.object({
    action: z.enum(['update_ai_rules', 'schedule_auto_publish', 'run_auto_publish_now']),
    params: z.record(z.any()).default({}),
    websiteId: z.string().trim().min(1)
  }).optional(),
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().max(1500)
  })).max(10).optional()
}).strict();

function buildSitePath(user, websiteId, tab) {
  const base = user.role === 'super_admin'
    ? `/admin/environments/${websiteId}`
    : `/app/websites/${websiteId}`;
  return tab ? `${base}?tab=${encodeURIComponent(tab)}` : base;
}

function deterministicFallbackPlan(message) {
  const m = String(message || '').toLowerCase();
  const isQuestion = /\b(kaha|kahan|kidhar|kaise|kya|where|how|what|explain|batao|bataiye)\b|\?/i.test(m);

    if (/\b(feature|features|feture|fetur|kya\s*kya\s*hai|capabilities|kya\s*kar\s*sakta)\b/i.test(m)) {
      return {
        action: 'chat',
        params: {},
        reply: 'SOLVER ke main features: (1) Multi-Website Management & Environments, (2) SEO Audits & Monitoring, (3) Keywords Auto-Discover, (4) Google Search Console & GA4 Analytics, (5) Blogs & Content Editor (AI Fix + Approve & Publish), (6) Daily AI Auto-Publisher (4-day cooldown, Pre-Selected Queue & Reset), (7) Per-Website AI Rules + Auto-Learn, (8) Date Intelligence, Backups & Update History.'
      };
    }
    if (/\b(kya\s*kya|kaise|steps|process|how\s*to)\b/i.test(m) && /\b(add|connect|jod|jode)\b/i.test(m)) {
      return {
        action: 'navigate',
        params: { target: 'add_website' },
        reply: 'Nayi website add karne ke 5 simple steps hain: (1) Add Website par click karein, (2) Website Name aur Main URL daalein, (3) Optional Staging/Dev environment add karein, (4) Technology (Frontend/Backend/CMS) select karein, (5) Checks & Review karke Save kar dein. Uske baad Connections tab se apna plugin/API token connect kar sakte hain.'
      };
    }
    if (/\b(add|new|naya|nayi)\b.*\b(web|website|site)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'add_website' }, reply: 'Nayi website add karne ke liye left sidebar mein "Add Website" page par ja sakte hain. Neeche button par click karein.' };
    }

  // Questions MUST never mutate anything
  if (isQuestion) {
    if (/\b(auto\s*publish|schedule|sedual)\b/i.test(m)) {
      return {
        action: 'navigate',
        params: { target: 'autopublish' },
        reply: 'Auto-Publisher website select karne ke baad mini sidebar mein "Auto Publisher" tab se hota hai. Neeche button par click karke seedha ja sakte hain.'
      };
    }
    if (/\b(rule|rules)\b/i.test(m) && /\b(kaha|kahan|kidhar|where|set)\b/i.test(m)) {
      return {
        action: 'navigate',
        params: { target: 'rules' },
        reply: 'Har website ke AI Content Rules mini sidebar mein "AI Rules" tab se set hote hain.'
      };
    }
    if (/\b(rule|rules|cooldown|intro|faq)\b/i.test(m)) {
      return {
        action: 'explain_rules',
        params: {},
        reply: 'SOLVER AI Rules: (1) Intro 6-7 lines (max 95 words, zero links), (2) 4-day cooldown so recently updated posts do not repeat, (3) Internal links sirf main body mein (FAQs mein nahi), (4) Publish se pehle AI + SEO rules gate check hota hai.'
      };
    }
    if (/\b(blog|blogs|draft|edit|content)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'blogs' }, reply: 'Blogs, drafts aur AI edit/approve "Blogs & Content" tab mein milte hain.' };
    }
    if (/\b(search\s*console|gsc)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'search_console' }, reply: 'Google Search Console data aur sync "Search Console" page par milta hai.' };
    }
    if (/\b(add\s*website|new\s*website|naya\s*website|website\s*add)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'add_website' }, reply: 'Nayi website add karne ke liye left sidebar mein "Add Website" page par ja sakte hain.' };
    }
    if (/\b(audit|audits|seo\s*check|monitoring)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'audits' }, reply: 'SEO Audits left sidebar mein "SEO Audits" (ya Admin mein "SEO Monitoring") page par hote hain. Neeche button par click karke seedha ja sakte hain.' };
    }
    if (/\b(keyword|keywords)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'keywords' }, reply: 'Keywords aur auto-discover "Keywords" page par milte hain.' };
    }
    if (/\b(analytics|ga4|traffic)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'analytics' }, reply: 'Website traffic aur GA4 data "Analytics" page par dikhta hai.' };
    }
    if (/\b(date|dates|deadline)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'dates' }, reply: 'Admission dates aur Date Intelligence "Date Intelligence" page par milta hai.' };
    }
    if (/\b(history|update\s*history)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'history' }, reply: 'Saare content updates ki history "Update History" page par milti hai.' };
    }
    if (/\b(backup|backups|snapshot)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'backups' }, reply: 'Backups aur content snapshots "Backups" page par milte hain.' };
    }
    if (/\b(notification|notifications|alert|alerts)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'notifications' }, reply: 'Saare alerts aur execution notices "Notifications" page par dikhte hain.' };
    }
    if (/\b(credential|vault|password|api\s*key|secret)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'credentials' }, reply: 'Website credentials aur API keys "Credential Vault" tab mein manage hoti hain.' };
    }
    if (/\b(environment|environments|staging|production)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'environments' }, reply: 'Production aur staging environments "Environments" tab mein manage hote hain.' };
    }
    if (/\b(connect|connection|token|plugin)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'connections' }, reply: 'Website connector aur API setup "Connections" tab mein hota hai.' };
    }
    if (/\b(user|users|role|team)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'users' }, reply: 'Users aur roles "Users" page se manage hote hain.' };
    }
    if (/\b(system\s*health|database|mongo|atlas)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'system_health' }, reply: 'Database aur system health diagnostics "System Health" page par milte hain.' };
    }
    if (/\b(profile|account)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'profile' }, reply: 'Aapki account details "Profile" page par hain.' };
    }
    if (/\b(setting|settings)\b/i.test(m)) {
      return { action: 'navigate', params: { target: 'settings' }, reply: 'Settings left sidebar ke "Settings" page par milti hain.' };
    }
  }

  // Explicit schedule command
  if (/\b(auto\s*publish|schedule|sedual)\b/i.test(m) && /\b(set|laga|lagao|karo|kr|update|start|pause|band|enable|disable)\b/i.test(m)) {
    const timeM = m.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
    let hour = 9;
    let minute = 0;
    if (timeM) {
      hour = Number(timeM[1]) || 9;
      minute = Number(timeM[2]) || 0;
      const mer = (timeM[3] || '').toLowerCase();
      if (mer === 'pm' && hour < 12) hour += 12;
      if (mer === 'am' && hour === 12) hour = 0;
      hour = Math.max(0, Math.min(23, hour));
      minute = Math.max(0, Math.min(59, minute));
    }
    const paused = /\b(pause|band|stop|disable)\b/i.test(m);
    return {
      action: 'schedule_auto_publish',
      params: { scheduleHour: hour, scheduleMinute: minute, enabled: !paused },
      reply: paused
        ? 'Auto-Publisher schedule pause kar diya hai.'
        : `Auto-Publisher daily ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} (Asia/Kolkata) par set kar diya hai.`
    };
  }

  // Explicit rule/tone/intro update command (strict word boundaries so "hai" never matches "ai")
  if (/\b(rule|rules|niche|topic|tone|writing|intro|education|sports|tech|software|health|finance|ecommerce)\b/i.test(m) && /\b(set|karo|kr|kar\s*do|change|banao|update|laga|lagao|add)\b/i.test(m)) {
    const params = {};
    if (/\b(professional|profestional|authoritative)\b/i.test(m)) params.tone = 'professional';
    else if (/\b(friendly|helpful)\b/i.test(m)) params.tone = 'friendly';
    else if (/\b(editorial|journalistic)\b/i.test(m)) params.tone = 'editorial';
    else if (/\b(counselor|human)\b/i.test(m)) params.tone = 'human_counselor';

    const wordsM = m.match(/(\d{2,3})\s*words?/i);
    if (wordsM) params.introMaxWords = Math.max(55, Math.min(140, Number(wordsM[1]) || 95));

    if (/\b(education|university|course|college)\b/i.test(m)) {
      params.mode = 'education';
      params.niche = 'Distance Education, Universities & Courses';
      params.fallbackLinksHeading = 'Students can check some other courses';
    } else if (/\b(sports|cricket|football|fitness)\b/i.test(m)) {
      params.mode = 'custom';
      params.niche = 'Sports, Cricket & Fitness';
      params.fallbackLinksHeading = 'Check out more sports articles';
    } else if (/\b(tech|software|saas|coding)\b/i.test(m)) {
      params.mode = 'custom';
      params.niche = 'Technology, Software & SaaS';
      params.fallbackLinksHeading = 'Explore more tech guides';
    } else if (/\b(health|medical|wellness)\b/i.test(m)) {
      params.mode = 'custom';
      params.niche = 'Health & Wellness';
      params.fallbackLinksHeading = 'Read more health guides';
    } else if (/\b(finance|money|loan|tax)\b/i.test(m)) {
      params.mode = 'custom';
      params.niche = 'Personal Finance & Banking';
      params.fallbackLinksHeading = 'Explore more finance guides';
    }

    return {
      action: 'update_ai_rules',
      params,
      reply: `AI Content Rules update karne ke liye ready hai.`
    };
  }

  if (/\b(run|chala|chalao)\b/i.test(m) && /\b(now|abhi|turant|batch)\b/i.test(m)) {
    return { action: 'run_auto_publish_now', params: {}, reply: 'Auto-Publisher batch abhi run kar raha hoon.' };
  }

  return {
    action: 'chat',
    params: {},
    reply: 'Main aapki website manage karne mein madad kar sakta hoon: kisi bhi page par jaane ka button de sakta hoon, website ke AI rules (Education, Sports, Tech, etc.) set kar sakta hoon, ya Auto-Publish schedule kar sakta hoon. Aap kya karna chahte hain?'
  };
}

async function planWithGroq(message, context) {
  const groqKey = String(process.env.GROQ_API_KEY || '').trim();
  if (!groqKey) return null;

  const siteListText = context.websites.map(w => `${w.name} (${w.url})`).join(', ') || 'None';
  const systemPrompt = [
    'You are SOLVER AI Assistant — an intelligent, helpful assistant built into the SOLVER SEO & Website Management platform.',
    'Understand Hinglish, Hindi, and English naturally, even with heavy spelling mistakes, broken grammar, or shorthand (e.g., "web" = website, "sedual" = schedule, "rul" = rule, "kanva" = Canva, "likhwana" = Blog Writer, "htana" = remove). Always infer the user\'s true intent and match it to the closest SOLVER feature.',
    'SOLVER Platform Capabilities you know:',
    '- Left Sidebar: Overview, My Websites, Add Website (/app/add-website), SEO Audits (/app/audits or /admin/seo), Keywords, Search Console (GSC), Analytics (GA4), Canva (/app/canva — connect one or multiple Canva accounts for WebP featured images), Date Intelligence, Automation, Update History, Backups, Notifications, Settings, Profile. Super Admin also has Users, All Websites, Website Environments, SEO Monitoring, Automation Control, Google Integrations, Background Jobs, System Health, System Logs.',
    '- Website Mini Sidebar (after selecting a website): Overview & Discovery (500+ page discovery & sitemap count), Blogs & Content (drafts/published edit, AI Fix, Draft/Publish mode & Proposals), Blog Writer (generate brand-new SEO blogs with AI Rules + Canva .webp featured image), Auto Publisher (daily auto-update/publish with 4-day cooldown, pre-selected queue & Reset button), AI Rules (per-website niche, custom writing tone, intro max words, Linking Preference: both/internal_only/external_only/none, Updates Block Style, Auto-Learn from Website, Custom Rules), Connections (connector token/API), Environments, Credential Vault, Analytics & Jobs, Settings.',
    'CRITICAL RULES:',
    '1. If the user is asking a QUESTION or asking where something is (e.g. "kaha set hota hai", "kaise kare", "mujhe naya web add karna hai"), NEVER use update_ai_rules, schedule_auto_publish, or run_auto_publish_now. Use "navigate", "explain_rules", or "chat" instead.',
    '2. Only use update_ai_rules, schedule_auto_publish, or run_auto_publish_now when the user explicitly commands you to change/set/run something.',
    '3. Keep replies concise, friendly, and in Hinglish.',
    'Return ONLY valid JSON with keys: action, params, reply, websiteName (optional if user named a website).',
    'Allowed actions:',
    '- "navigate": params { target: "autopublish"|"blogs"|"blog_writer"|"canva"|"rules"|"connections"|"environments"|"credentials"|"automation"|"settings"|"overview"|"audits"|"search_console"|"analytics"|"keywords"|"websites"|"add_website"|"dates"|"history"|"backups"|"notifications"|"profile"|"users"|"system_health" }',
    '- "explain_rules": params {}',
    '- "update_ai_rules": params { mode?: "auto"|"education"|"custom", niche?: string, tone?: "human_counselor"|"professional"|"friendly"|"editorial", introMaxWords?: number, fallbackLinksHeading?: string, customInstructions?: string }',
    '- "schedule_auto_publish": params { scheduleHour?: number (0-23), scheduleMinute?: number (0-59), dailyUpdateLimit?: number (0-25), dailyDraftPublishLimit?: number (0-25), gapMinutes?: number (0-240), enabled?: boolean, timezone?: string }',
    '- "run_auto_publish_now": params {}',
    '- "get_website_status": params {}',
    '- "chat": params {}',
    `User websites: ${siteListText}.`,
    `Selected website: ${context.website ? `${context.website.name} (${context.website.websiteId})` : 'None'}.`
  ].join('\n');

  const http = new SafeApiHttpClient({ timeoutMs: 15000 });
  const models = [
    String(process.env.GROQ_MODEL || 'llama-3.3-70b-versatile').trim(),
    'llama-3.1-8b-instant',
    'meta-llama/llama-4-scout-17b-16e-instruct'
  ];

  for (const model of models) {
    try {
      const res = await http.request({
        baseUrl: 'https://api.groq.com',
        path: '/openai/v1/chat/completions',
        allowedPathPrefixes: ['/openai/v1/chat/completions'],
        method: 'POST',
        headers: {
          authorization: `Bearer ${groqKey}`,
          'content-type': 'application/json'
        },
        body: {
          model,
          temperature: 0.2,
          max_tokens: 500,
          messages: [
            { role: 'system', content: systemPrompt },
            ...(context.history || []).slice(-4),
            { role: 'user', content: message }
          ]
        },
        readOnly: false
      });
      if (res.status < 200 || res.status >= 300) continue;
      const raw = String(res.json?.choices?.[0]?.message?.content || '').trim();
      if (!raw) continue;
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          const parsed = JSON.parse(match[0]);
          if (parsed && parsed.action && parsed.reply) return parsed;
        } catch {
          // fall through to plain-text reply
        }
      }
      return { action: 'chat', params: {}, reply: raw };
    } catch {
      continue;
    }
  }
  return null;
}

router.post('/assistant/chat', authenticate, assistantRoles, async (req, res, next) => {
  try {
    const input = chatSchema.parse(req.body || {});
    const websites = await Website.find({
      ...(req.user.role === 'super_admin' ? {} : { owner: req.user._id }),
      archivedAt: { $exists: false },
      removedAt: { $exists: false }
    }).sort({ updatedAt: -1 }).limit(25).lean();

    let selectedWebsite = (input.confirmAction?.websiteId || input.websiteId)
      ? (websites.find(w => w.websiteId === (input.confirmAction?.websiteId || input.websiteId)) || null)
      : null;

    if (!selectedWebsite && !input.confirmAction) {
      const msgLower = input.message.toLowerCase();
      selectedWebsite = websites.find(w =>
        msgLower.includes(String(w.name || '').toLowerCase()) ||
        msgLower.includes(String(w.url || '').replace(/^https?:\/\/(www\.)?/i, '').split('/')[0].toLowerCase())
      ) || null;
    }

    const groqPlan = input.confirmAction
      ? { action: input.confirmAction.action, params: input.confirmAction.params || {}, reply: 'Done.' }
      : await planWithGroq(input.message, {
        website: selectedWebsite,
        websites,
        userRole: req.user.role,
        history: input.history
      });
    const plan = groqPlan || deterministicFallbackPlan(input.message);

    if (!selectedWebsite && plan.websiteName) {
      const wn = String(plan.websiteName).toLowerCase();
      selectedWebsite = websites.find(w => String(w.name || '').toLowerCase().includes(wn)) || null;
    }

    const actions = [];
    let executed = null;
    let reply = String(plan.reply || '');
    const p = plan.params || {};
    const needsWebsite = ['update_ai_rules', 'schedule_auto_publish', 'run_auto_publish_now', 'get_website_status'].includes(plan.action);

    if (needsWebsite && !selectedWebsite) {
      if (websites.length === 0) {
        return res.json({
          reply: 'Aapke account mein abhi koi website added nahi hai. Pehle ek website add karein.',
          actions: [{ label: 'Add Website', path: '/app/add-website' }],
          executed: null,
          websiteId: null
        });
      }
      return res.json({
        reply: 'Kis website par yeh kaam karna hai? Neeche se website select karein:',
        actions: [],
        websiteChoices: websites.map(w => ({ websiteId: w.websiteId, name: w.name })),
        pendingMessage: input.message,
        executed: null,
        websiteId: null
      });
    }

    const mutatingActions = ['update_ai_rules', 'schedule_auto_publish', 'run_auto_publish_now'];
    if (mutatingActions.includes(plan.action) && !input.confirmAction) {
      const summary = plan.action === 'update_ai_rules'
        ? `Update AI Rules (${[p.mode && `mode: ${p.mode}`, p.niche && `niche: ${p.niche}`, p.tone && `tone: ${p.tone}`, p.introMaxWords && `intro: ${p.introMaxWords} words`].filter(Boolean).join(', ') || 'custom'})`
        : (plan.action === 'schedule_auto_publish'
          ? `Schedule Auto-Publish (${p.enabled === false ? 'Paused' : `${String(p.scheduleHour ?? 9).padStart(2, '0')}:${String(p.scheduleMinute ?? 0).padStart(2, '0')} ${p.timezone || 'Asia/Kolkata'}`})`
          : 'Run Auto-Publisher Batch Now');
      return res.json({
        reply: `Kya main **${selectedWebsite.name}** par yeh change kar doon?\n${summary}`,
        actions: [],
        pendingConfirmation: {
          action: plan.action,
          params: p,
          websiteId: selectedWebsite.websiteId,
          summary
        },
        executed: null,
        websiteId: selectedWebsite.websiteId
      });
    }

    const addSiteTabButton = (tab, label) => {
      if (selectedWebsite) {
        actions.push({ label, path: buildSitePath(req.user, selectedWebsite.websiteId, tab) });
      } else if (websites.length === 1) {
        actions.push({ label, path: buildSitePath(req.user, websites[0].websiteId, tab) });
      } else {
        actions.push({ label: 'Select a Website', path: req.user.role === 'super_admin' ? '/admin/websites' : '/app/websites' });
      }
    };

    if (plan.action === 'navigate') {
      const t = String(p.target || 'overview');
      const globalRoutes = {
        audits: req.user.role === 'super_admin' ? '/admin/seo' : '/app/audits',
        search_console: req.user.role === 'super_admin' ? '/admin/integrations' : '/app/search-console',
        analytics: '/app/analytics',
        keywords: '/app/keywords',
        websites: req.user.role === 'super_admin' ? '/admin/websites' : '/app/websites',
        add_website: '/app/add-website',
        dates: '/app/dates',
        history: '/app/history',
        backups: req.user.role === 'super_admin' ? '/admin/backups' : '/app/backups',
        notifications: req.user.role === 'super_admin' ? '/admin/notifications' : '/app/notifications',
        profile: req.user.role === 'super_admin' ? '/admin/profile' : '/app/profile',
        users: req.user.role === 'super_admin' ? '/admin/users' : '/app/profile',
        system_health: req.user.role === 'super_admin' ? '/admin/system-health' : '/app'
      };
      if (globalRoutes[t]) {
        actions.push({ label: `Open ${t.replaceAll('_', ' ')}`, path: globalRoutes[t] });
      } else {
        addSiteTabButton(t, `Open ${t === 'autopublish' ? 'Auto Publisher' : t === 'rules' ? 'AI Rules' : t === 'blogs' ? 'Blogs & Content' : t}`);
      }
    } else if (plan.action === 'explain_rules') {
      addSiteTabButton('rules', 'Open AI Rules');
      addSiteTabButton('autopublish', 'Open Auto Publisher');
    } else if (plan.action === 'update_ai_rules') {
      const existing = await WebsiteSetting.findOne({ owner: selectedWebsite.owner, websiteId: selectedWebsite.websiteId }).lean();
      const prev = existing?.configuration?.aiRules || {};
      const nextRules = {
        ...DEFAULT_AI_RULES,
        ...prev,
        ...(p.mode ? { mode: ['auto', 'education', 'custom'].includes(p.mode) ? p.mode : 'custom' } : {}),
        ...(p.niche !== undefined ? { niche: String(p.niche).slice(0, 160) } : {}),
        ...(p.tone && ['human_counselor', 'professional', 'friendly', 'editorial'].includes(p.tone) ? { tone: p.tone } : {}),
        ...(p.introMaxWords ? { introMaxWords: Math.max(55, Math.min(140, Number(p.introMaxWords) || 95)) } : {}),
        ...(p.fallbackLinksHeading !== undefined ? { fallbackLinksHeading: String(p.fallbackLinksHeading).slice(0, 120) } : {}),
        ...(p.customInstructions !== undefined ? { customInstructions: String(p.customInstructions).slice(0, 1000) } : {})
      };
      const nextConfig = {
        ...(existing?.configuration || { seo: {}, connector: { status: 'setup_required' }, automation: { enabled: false } }),
        aiRules: nextRules
      };
      await WebsiteSetting.findOneAndUpdate(
        { owner: selectedWebsite.owner, websiteId: selectedWebsite.websiteId },
        { $set: { owner: selectedWebsite.owner, websiteId: selectedWebsite.websiteId, configuration: nextConfig } },
        { upsert: true, new: true }
      );
      await SystemLog.create({
        actor: req.user._id,
        action: 'assistant.ai_rules_updated',
        targetType: 'Website',
        targetId: selectedWebsite.websiteId,
        details: { mode: nextRules.mode, niche: nextRules.niche }
      });
      executed = { type: 'update_ai_rules', websiteId: selectedWebsite.websiteId, mode: nextRules.mode, niche: nextRules.niche };
      addSiteTabButton('rules', 'View AI Rules');
    } else if (plan.action === 'schedule_auto_publish') {
      const existingJob = await AutomationJob.findOne({
        owner: selectedWebsite.owner,
        websiteId: selectedWebsite.websiteId,
        taskType: 'auto_publish'
      }).sort({ updatedAt: -1 }).lean();
      const tz = validateTimezone(p.timezone || existingJob?.timezone || 'Asia/Kolkata');
      const hour = p.scheduleHour !== undefined ? Math.max(0, Math.min(23, Number(p.scheduleHour) || 0)) : (existingJob?.scheduleHour ?? 9);
      const minute = p.scheduleMinute !== undefined ? Math.max(0, Math.min(59, Number(p.scheduleMinute) || 0)) : (existingJob?.scheduleMinute ?? 0);
      const enabled = p.enabled !== undefined ? Boolean(p.enabled) : true;
      const config = {
        ...(existingJob?.config || {}),
        dailyUpdateLimit: p.dailyUpdateLimit !== undefined ? Math.max(0, Math.min(25, Number(p.dailyUpdateLimit) || 0)) : (existingJob?.config?.dailyUpdateLimit ?? 10),
        dailyDraftPublishLimit: p.dailyDraftPublishLimit !== undefined ? Math.max(0, Math.min(25, Number(p.dailyDraftPublishLimit) || 0)) : (existingJob?.config?.dailyDraftPublishLimit ?? 5),
        gapMinutes: p.gapMinutes !== undefined ? Math.max(0, Math.min(240, Number(p.gapMinutes) || 0)) : (existingJob?.config?.gapMinutes ?? 5),
        autoApply: true,
        activeBatchIds: null
      };
      const nextExecution = enabled ? computeNextExecution('daily', tz, new Date(), { hour, minute }) : null;
      if (existingJob) {
        await AutomationJob.updateOne(
          { _id: existingJob._id },
          { $set: { timezone: tz, scheduleHour: hour, scheduleMinute: minute, permitted: enabled, status: enabled ? 'scheduled' : 'paused', nextExecution, config } }
        );
      } else {
        await AutomationJob.create({
          owner: selectedWebsite.owner,
          websiteId: selectedWebsite.websiteId,
          name: 'Daily AI Auto-Publisher',
          taskType: 'auto_publish',
          frequency: 'daily',
          timezone: tz,
          scheduleHour: hour,
          scheduleMinute: minute,
          nextExecution,
          status: enabled ? 'scheduled' : 'paused',
          permitted: enabled,
          config
        });
      }
      executed = { type: 'schedule_auto_publish', websiteId: selectedWebsite.websiteId, hour, minute, enabled };
      addSiteTabButton('autopublish', 'Open Auto Publisher');
    } else if (plan.action === 'run_auto_publish_now') {
      const savedJob = await AutomationJob.findOne({
        owner: selectedWebsite.owner,
        websiteId: selectedWebsite.websiteId,
        taskType: 'auto_publish'
      }).sort({ updatedAt: -1 }).lean();
      const result = await runAutoPublishForWebsite({
        owner: selectedWebsite.owner,
        websiteId: selectedWebsite.websiteId,
        dailyUpdateLimit: savedJob?.config?.dailyUpdateLimit ?? 10,
        dailyDraftPublishLimit: savedJob?.config?.dailyDraftPublishLimit ?? 5,
        gapMinutes: savedJob?.config?.gapMinutes ?? 0
      });
      reply = result.summary || reply;
      executed = { type: 'run_auto_publish_now', processedCount: result.processedCount };
      addSiteTabButton('autopublish', 'View Auto Publisher');
    } else if (plan.action === 'get_website_status') {
      const job = await AutomationJob.findOne({ owner: selectedWebsite.owner, websiteId: selectedWebsite.websiteId, taskType: 'auto_publish' }).lean();
      reply = `${selectedWebsite.name} (${selectedWebsite.connectionStatus}) — Auto-Publisher: ${job ? `${job.status} (${String(job.scheduleHour).padStart(2, '0')}:${String(job.scheduleMinute).padStart(2, '0')} ${job.timezone})` : 'Not scheduled yet'}.`;
      addSiteTabButton('overview', 'Open Website Overview');
      addSiteTabButton('autopublish', 'Open Auto Publisher');
    }

    res.json({
      reply,
      actions,
      executed,
      aiPowered: Boolean(groqPlan),
      websiteId: selectedWebsite?.websiteId || null
    });
  } catch (error) {
    next(error);
  }
});

export default router;
