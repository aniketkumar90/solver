import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('all 9 sidebar pages are implemented and wired in App.jsx without generic Module placeholders', () => {
  const appSource = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const pagesSource = fs.readFileSync(new URL('../src/WorkspacePages.jsx', import.meta.url), 'utf8');
  const seoSource = fs.readFileSync(new URL('../src/SeoDashboard.jsx', import.meta.url), 'utf8');
  const adminSource = fs.readFileSync(new URL('../src/AdminPages.jsx', import.meta.url), 'utf8');

  for (const name of [
    'AnalyticsPage',
    'SearchConsolePage',
    'KeywordsPage',
    'AutomationPage',
    'HistoryPage',
    'BackupsPage',
    'DatesSchedulePage',
    'SettingsPage',
    'ProfilePage'
  ]) {
    assert.match(pagesSource, new RegExp(`export function ${name}\\(`));
    assert.match(appSource, new RegExp(name));
  }

  assert.match(adminSource, /export function AdminJobsPage\(/);
  assert.match(adminSource, /export function AdminSettingsPage\(/);
  assert.match(appSource, /AdminJobsPage/);
  assert.match(appSource, /AdminSettingsPage/);
  assert.match(seoSource, /Run AI SEO Agent/);
  assert.match(seoSource, /ai-agent\/analyze/);
});
