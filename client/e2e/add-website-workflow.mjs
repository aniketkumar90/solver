import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadVerifiedTestConfig } from './test-config.js';

const here = path.dirname(fileURLToPath(import.meta.url));

async function login(page, baseUrl, email, password) {
  await page.goto(`${baseUrl}/login`);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /Log in/ }).click();
  await page.waitForURL(url => !url.pathname.endsWith('/login'), { timeout: 15000 });
}

async function capture(page, filename) {
  const directory = path.join(here, 'artifacts');
  fs.mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, filename), fullPage: true });
}

async function verifyEnvironment(page, row) {
  const response = page.waitForResponse(response =>
    response.request().method() === 'POST' && /\/environments\/[^/]+\/verify$/.test(new URL(response.url()).pathname)
  );
  await row.getByRole('button', { name: 'Verify', exact: true }).click();
  const result = await response;
  assert.equal(result.status(), 200, 'Environment verification endpoint should complete with a safe result.');
}

async function runWorkflow() {
  const config = loadVerifiedTestConfig({ requireAccounts: true });
  const { chromium } = await import('playwright');
  const { baseUrl } = config;
  const browserEnvironment = {};
  for (const key of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA']) {
    if (process.env[key]) browserEnvironment[key] = process.env[key];
  }
  const browser = await chromium.launch({ headless: true, channel: 'chrome', env: browserEnvironment });
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const siteName = `SOLVER Browser Test ${suffix}`;
  const domain = `solver-${suffix}.invalid`;
  const stagingDomain = `staging-${suffix}.invalid`;
  const developmentDomain = `development-${suffix}.invalid`;
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });

  try {
    const page = await context.newPage();
    await login(page, baseUrl, config.managerEmail, config.managerPassword);

    // Add through every wizard step. Reserved .invalid names cannot identify a live external site.
    await page.goto(`${baseUrl}/app/add-website`);
    await page.getByLabel('Website name').fill(siteName);
    await page.getByLabel('Main website URL').fill(`https://${domain}`);
    await page.getByRole('button', { name: /Continue/ }).click();
    await page.getByLabel('Add Staging environment').check();
    await page.getByLabel('Staging URL').fill(`https://${stagingDomain}`);
    await page.getByLabel('Add Development environment').check();
    await page.getByLabel('Development URL').fill(`https://${developmentDomain}`);
    await page.getByRole('button', { name: /Continue/ }).click();
    await page.getByRole('button', { name: /Continue/ }).click();
    await page.getByRole('button', { name: /Review website/ }).click();
    await capture(page, '01-website-review.png');
    await page.getByRole('button', { name: /Save website and queue checks/ }).click();
    await page.getByText('Website saved as').waitFor({ state: 'visible', timeout: 20000 });
    const websiteId = (await page.locator('.alert.success b').first().innerText()).trim();
    assert.ok(websiteId, 'Creation response should provide the saved website ID.');
    await capture(page, '02-website-saved.png');
    await page.getByRole('link', { name: /Manage website/ }).click();
    await page.getByRole('heading', { name: siteName }).waitFor();

    // Edit website metadata and persist it through the real UI/API.
    await page.getByRole('button', { name: 'Edit website details' }).click();
    const editDialog = page.getByRole('dialog', { name: 'Edit website details' });
    await editDialog.getByLabel('Name').fill(`${siteName} Edited`);
    await editDialog.getByLabel('Description').fill('Browser verification record in the isolated Preview database.');
    await editDialog.getByRole('button', { name: 'Save changes' }).click();
    await page.getByRole('heading', { name: `${siteName} Edited` }).waitFor();
    await capture(page, '03-website-edited.png');

    const stagingRow = page.locator('.environment-row').filter({ hasText: 'Staging' });
    const developmentRow = page.locator('.environment-row').filter({ hasText: 'Development' });
    await stagingRow.getByRole('button', { name: 'Edit', exact: true }).click();
    const environmentDialog = page.getByRole('dialog', { name: 'Edit environment' });
    await environmentDialog.getByLabel('Environment URL').fill(`https://staging-edited-${suffix}.invalid`);
    await environmentDialog.getByRole('button', { name: /Save changes/ }).click();
    await verifyEnvironment(page, stagingRow);
    await verifyEnvironment(page, developmentRow);

    // Disabled status must be explicit and can never be presented as Verified.
    await stagingRow.getByRole('button', { name: 'Edit', exact: true }).click();
    const disableDialog = page.getByRole('dialog', { name: 'Edit environment' });
    await disableDialog.getByLabel('Enabled').uncheck();
    await disableDialog.getByRole('button', { name: 'Save disabled environment' }).click();
    await stagingRow.getByText('Disabled', { exact: true }).waitFor();
    assert.equal(await stagingRow.getByText('Verified', { exact: true }).count(), 0);
    await capture(page, '04-disabled-environment.png');

    await stagingRow.getByRole('button', { name: 'Edit', exact: true }).click();
    const enableDialog = page.getByRole('dialog', { name: 'Edit environment' });
    await enableDialog.getByLabel('Enabled').check();
    await enableDialog.getByRole('button', { name: /Save changes/ }).click();
    await verifyEnvironment(page, stagingRow);

    await developmentRow.getByRole('button', { name: 'Remove', exact: true }).click();
    const removeEnvironmentDialog = page.getByRole('dialog', { name: 'Remove environment' });
    await removeEnvironmentDialog.getByLabel('Remove environment confirmation').fill('Development');
    await removeEnvironmentDialog.getByRole('button', { name: 'Remove environment', exact: true }).click();
    await developmentRow.waitFor({ state: 'detached' });

    // Archive and restore retain the same website ID and records.
    await page.getByRole('button', { name: 'Archive website' }).click();
    const archiveDialog = page.getByRole('dialog', { name: 'Archive website' });
    await archiveDialog.getByLabel('Archive confirmation').fill(websiteId);
    await capture(page, '05-archive-confirmation.png');
    await archiveDialog.getByRole('button', { name: 'Archive', exact: true }).click();
    await page.waitForURL(/state=archived/);
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'was restored' }).waitFor();

    // Removal is a Super Admin action. Verify wrong-domain gating before the exact domain.
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const adminPage = await adminContext.newPage();
    await login(adminPage, baseUrl, config.superAdminEmail, config.superAdminPassword);
    await adminPage.goto(`${baseUrl}/admin/websites`);
    await adminPage.getByLabel('Search websites by name or URL').fill(`${siteName} Edited`);
    const listRow = adminPage.locator('tr').filter({ hasText: `${siteName} Edited` });
    await listRow.getByRole('link').click();
    await adminPage.getByRole('button', { name: 'Remove from SOLVER' }).click();
    const removeWebsiteDialog = adminPage.getByRole('dialog', { name: 'Remove website from SOLVER' });
    const confirmInput = removeWebsiteDialog.getByLabel('Website domain removal confirmation');
    await confirmInput.fill(`wrong-${domain}`);
    assert.equal(await removeWebsiteDialog.getByRole('button', { name: 'Remove from SOLVER' }).isDisabled(), true);
    await confirmInput.fill(domain);
    assert.equal(await removeWebsiteDialog.getByRole('button', { name: 'Remove from SOLVER' }).isDisabled(), false);
    await capture(adminPage, '06-remove-confirmation.png');
    await removeWebsiteDialog.getByRole('button', { name: 'Remove from SOLVER' }).click();
    await adminPage.waitForURL(/\/admin\/websites/);
    await adminContext.close();
  } finally {
    await context.close();
    await browser.close();
  }
}

runWorkflow().catch(error => {
  // Assertion messages are safe; deliberately avoid dumping browser errors or environment values.
  console.error(`Browser workflow did not complete: ${error?.message || 'unknown test failure'}`);
  process.exitCode = 1;
});
