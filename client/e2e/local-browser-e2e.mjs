import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(here, '..', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json'
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0];
    let filePath = path.join(distDir, cleanPath === '/' ? 'index.html' : cleanPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, 'index.html');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function main() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('client/dist/index.html is missing. Run npm run build first.');
  }
  const server = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    let currentRole = 'website_manager';
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      const p = url.pathname.replace(/^\/api/, '');
      const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

      if (p === '/auth/login') {
        return json({ token: 'local-e2e-jwt', user: { id: 'U1', name: 'Test User', email: 'test@example.com', role: currentRole } });
      }
      if (p === '/auth/me') {
        return json({ user: { id: 'U1', name: 'Test User', email: 'test@example.com', role: currentRole } });
      }
      if (p === '/auth/sessions') {
        return json({ sessionType: 'stateless_bearer_jwt', revocationListSupported: false });
      }
      if (p === '/dashboard') {
        return json({ stats: { totalWebsites: 1, reachableWebsites: 1, issueCount: 2, pendingAudits: 0, jobCount: 0, failedJobs: 0 }, totalUsers: 3, activeUsers: 3, websites: [{ websiteId: 'SITE-1', name: 'Demo Site', url: 'https://example.com', connectionStatus: 'connected', createdAt: new Date().toISOString() }], users: [], activity: [] });
      }
      if (p === '/websites') {
        return json({ items: [{ websiteId: 'SITE-1', name: 'Demo Site', url: 'https://example.com', connectionStatus: 'connected', createdAt: new Date().toISOString() }], total: 1, page: 1, limit: 20 });
      }
      if (p === '/websites/SITE-1/analytics/overview') {
        return json({ websiteId: 'SITE-1', gsc: { configured: false, status: 'setup_required', items: [] }, ga4: { configured: false, status: 'setup_required', items: [] }, keywords: { configured: false, status: 'setup_required', items: [] } });
      }
      if (p === '/websites/SITE-1/google/status') {
        return json({ oauthConfigured: false, pendingExternalCredentials: true, connected: false, status: 'not_configured' });
      }
      if (p === '/websites/SITE-1/keywords' || p === '/websites/SITE-1/automation-jobs' || p === '/websites/SITE-1/automation-executions' || p === '/websites/SITE-1/backups' || p === '/websites/SITE-1/schedule' || p === '/notifications') {
        return json({ items: [] });
      }
      if (p === '/websites/SITE-1/keywords/analysis') {
        return json({ cannibalization: [], contentGaps: [], totalKeywords: 0, totalPages: 0 });
      }
      if (p === '/websites/SITE-1/history') {
        return json({ items: [], total: 0, page: 1, limit: 20 });
      }
      if (p === '/admin/system/jobs') {
        return json({ items: [], total: 0, page: 1, limit: 20, executions: [] });
      }
      if (p === '/admin/system/settings') {
        return json({
          platform: { nodeEnv: 'test', vercelRuntime: false, corsOriginCount: 1, rateLimitWindowMinutes: 15, apiRateLimitMax: 300, authRateLimitMax: 20 },
          security: { jwtConfigured: true, vaultConfigured: true, activeKeyVersion: 'v1', cronSecretConfigured: true, mailDeliveryConfigured: false },
          integrations: { googleOAuthConfigured: false, pendingExternalCredentials: true },
          automation: { setupCronSchedule: '0 8 * * *', automationCronSchedule: '0 9 * * *', hobbyCompatible: true, hourlyRequiresProOrExternalScheduler: true, maxJobsPerCronTick: 5 }
        });
      }
      return json({});
    });

    // 1. Login as website_manager
    await page.goto(`${baseUrl}/login`);
    await page.getByLabel('Email address').fill('test@example.com');
    await page.getByLabel('Password').fill('TestPassword123!');
    await page.getByRole('button', { name: /Log in/ }).click();
    await page.waitForURL(u => u.pathname === '/app');

    // 2. Navigate all 9 workspace sidebar pages + notifications
    for (const [routePath, heading] of [
      ['/app/analytics', 'Analytics'],
      ['/app/search-console', 'Search Console'],
      ['/app/keywords', 'Keywords'],
      ['/app/automation', 'Automation'],
      ['/app/history', 'History'],
      ['/app/backups', 'Backups'],
      ['/app/dates', 'Dates & Scheduling'],
      ['/app/notifications', 'Notifications'],
      ['/app/settings', 'Settings'],
      ['/app/profile', 'Profile & Security']
    ]) {
      await page.goto(`${baseUrl}${routePath}`);
      if (routePath === '/app/notifications') {
        await page.locator('.crumb').getByText(heading).waitFor({ timeout: 5000 });
      } else {
        await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 5000 });
      }
    }

    // 3. Verify Viewer hides mutation controls
    currentRole = 'viewer';
    await page.goto(`${baseUrl}/app/keywords`);
    assert.equal(await page.getByRole('button', { name: 'Add keyword' }).count(), 0);

    // 4. Verify Admin Jobs & Admin Settings
    currentRole = 'super_admin';
    await page.goto(`${baseUrl}/admin/jobs`);
    await page.getByRole('heading', { name: 'Background Jobs', exact: true }).waitFor({ timeout: 5000 });
    await page.goto(`${baseUrl}/admin/settings`);
    await page.getByRole('heading', { name: 'Platform Settings', exact: true }).waitFor({ timeout: 5000 });

    // 5. Verify mobile viewport renders cleanly
    currentRole = 'website_manager';
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/app/analytics`);
    await page.getByRole('heading', { name: 'Analytics', exact: true }).waitFor({ timeout: 5000 });

    console.log('PASS: Isolated Playwright browser E2E verified login, all 9 workspace pages, viewer restrictions, admin jobs/settings, and mobile layout.');
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(err => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
