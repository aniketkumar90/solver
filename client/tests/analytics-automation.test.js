import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('AnalyticsAutomationPanel and ContentWorkspace enforce setup-required honesty and approval workflow', () => {
  const analyticsSource = fs.readFileSync(new URL('../src/AnalyticsAutomationPanel.jsx', import.meta.url), 'utf8');
  assert.match(analyticsSource, /Setup required/);
  assert.match(analyticsSource, /Infrastructure Quotas/);
  assert.match(analyticsSource, /Explicitly permit execution/);
  assert.match(analyticsSource, /Monitoring Notifications/);

  const contentSource = fs.readFileSync(new URL('../src/ContentWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(contentSource, /Create proposal preview/);
  assert.match(contentSource, /Approve/);
  assert.match(contentSource, /Apply/);
  assert.match(contentSource, /Rollback/);
});
