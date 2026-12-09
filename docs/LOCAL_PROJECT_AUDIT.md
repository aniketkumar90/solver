# SOLVER Local Project Audit

**Audit date:** 2026-12-09  
**Scope:** Local repository, tracked source, existing documentation, Git metadata, and safe local test/build commands.  
**Mode:** Read-only audit. No source files were edited. `docs/LOCAL_PROJECT_AUDIT.md` is the only requested deliverable created by this audit. Build output is ignored under `client/dist/`.

## Executive status

SOLVER is a React/Vite frontend and Express/Mongoose API foundation for multi-website registration, read-only public site discovery, and SEO auditing. The Add Website and connector flows have substantial implementation and passing automated tests. It is not yet a complete autonomous SEO platform: provider integrations, search/analytics data ingestion, action planning/execution, durable general-purpose automation, and meaningful recovery/publishing workflows are absent or only represented by data models/plans.

The checked out `main` branch matches its locally recorded `origin/main` ref. The worktree contains existing uncommitted Credential Vault changes that were left intact. The Preview feature branch has one local commit beyond its recorded remote; the Phase 3 branch has six commits beyond the recorded `origin/main`. Remote refs were not fetched, so these counts describe local Git metadata only.

| Area | Classification | Evidence and limits |
|---|---|---|
| Frontend/backend architecture | Implemented foundation | React 18, Vite, React Router, Axios, Express, Mongoose, JWT, and role middleware. Separate client and server deployment configs. |
| Add Website | Implemented, with asynchronous setup | Wizard saves website/environment records and queues bounded verification/discovery work. UI supports website/environment management and lifecycle actions. Unit/integration tests exercise routes, commonly with stubbed models and network clients. |
| Public connector | Implemented read-only crawler | Generic HTTP(S) connector includes URL/IP/redirect checks, robots handling, bounded discovery, and domain-control proof token. It does not grant content write access. Provider-specific WordPress/PHP/React adapters are not implemented. |
| Credential Vault | Partial, uncommitted | AES-GCM envelope encryption and scoped credential APIs are present in local changes; API tests pass. No UI, provider adapter consumption, OAuth flow, capability verification, or production key management/recovery evidence. |
| SEO audit | Partial but substantive | Snapshot-based analyzer, issue/recommendation storage, and batched processing routes exist. Search Console/Analytics imports and continuously refreshed ranking/backlink data do not. Recommendations are advisory; no safe action execution exists. |
| MongoDB diagnostics | Implemented read-only | Admin-only diagnostics use DNS/TCP checks, authenticated ping, and `listCollections`; no write probe remains. Regression tests use injected fake connections. No Preview connection was attempted. |
| Authentication/tenant isolation | Implemented baseline | JWT auth reloads active user and current role on each request; role middleware and owner-scoped website lookups are present. No refresh/revocation token system or MFA. Super Admin has broad cross-tenant access. |
| Vercel configuration | Present, deployment unverified | Client SPA rewrite/build config and API function duration/Cron config exist. Project linkage, deployed env values, Cron execution, and production behavior were not inspected. |
| Browser automation | Present, not run | Playwright workflow requires `server/.env.test`, local services and accounts; it creates and removes records. It has an environment safety guard requiring `solver_preview` and explicit isolation flags. Not run. |

## Architecture and module findings

### Frontend

- `client/src/App.jsx` contains most routing, auth pages, dashboards, website management, Add Website wizard, and environment UI; components are relatively concentrated in a large file.
- `client/src/api.js` centralizes API calls and browser-held JWT handling. Authentication is bearer-token based.
- `client/src/SeoDashboard.jsx`, `client/src/seoAudit.js`, `client/src/WebsiteList.jsx`, and `client/src/website-module.js` provide SEO reporting, website state, and client-side workflow helpers.
- Vite builds a static SPA. Client routes fall back to `index.html` in `client/vercel.json`.
- There is no Credential Vault or provider-connection management UI in the audited client source.

### Backend and data

- `server/app.js` composes auth, website, connector, credentials, SEO, admin, health, and error-handling routes. `server/index.js` exports the app for Vercel; `server/dev.js` starts the local service.
- `server/database.js` maintains a shared Mongoose connection and defaults to a local `solver` database outside production if no URI is configured. Production requires `MONGODB_URI`.
- `server/models/index.js` defines users, websites, environments, crawler/discovery/task data, SEO records, credentials, and several future-facing models. Many models (for example GSC/GA4 metrics, content versions, backups, and automation jobs) are not evidence that the corresponding workflows exist.
- Setup tasks use leases, retries, bounded checks, and a Vercel Cron route. This is a real asynchronous website-setup path, not a general autonomous SEO worker.
- `server/seo/analyzer.js` analyzes collected page metadata. It does not measure live Google rankings or import external search/analytics datasets.

## Add Website and connector architecture

The Add Website flow accepts site metadata and public Production/Staging/Development URLs, supports configured technology selection, creates owner-scoped website/environment documents, and queues setup tasks. Verification/discovery uses the generic safe HTTP client and external requests to user-supplied public sites. Website lifecycle actions are mainly soft archive/remove, with restore paths. The tests verify important validation and access behavior, but many route tests replace Mongoose methods and the HTTP client; these are not live database or end-to-end proof.

The connector manager currently selects the generic connector. The generic connector reads public pages and discovery metadata. The optional SOLVER domain proof mechanism stores a hash of a one-time token with `public:read` scope; it verifies control but does not authorize modification. `BaseConnector` is an abstract contract whose methods throw until provider-specific implementations are supplied. Website registration or HTTP reachability must not be interpreted as verified authenticated CMS access.

## Credential Vault local changes

The worktree already contained the following changes before the audit and they remain untouched:

- Modified: `server/.env.example`, `server/app.js`, `server/models/index.js`.
- Untracked: `server/integrations/website-connectors/credential-service.js`, `server/integrations/website-connectors/security/credential-vault.js`, `server/routes/website-credentials.js`, `server/tests/credential-vault.test.js`, `docs/CREDENTIAL_VAULT_IMPLEMENTATION_REPORT.md`, `docs/WEBSITE_CONNECTION_PERMISSIONS_PLAN.md`.
- The vault uses a random data key per credential, AES-256-GCM encryption, a configurable keyring, authenticated scope data, ciphertext fields excluded from ordinary Mongoose selection, and redacted API representations. Update/rotate replaces ciphertext; revoke unsets encrypted fields; delete removes the record.
- API operations are scoped through the website owner and environment and allow write roles for mutations. Read/list exposes metadata only; Viewer can read this safe metadata.
- Critical gap: no live connector or provider consumes these secrets, and no UI or permission/capability verification flow exists. Thus the current vault is a storage primitive, not an operational integration.
- Deployment secrets, key provenance, key backup/rotation/recovery, rollback, and production readiness were not inspected or verified. No secret values were read or reported.

## MongoDB Preview diagnostics and safety

- The Atlas diagnostics endpoint is mounted under `/api/admin/system/atlas-diagnostics` and restricted to Super Admin.
- `runAtlasDiagnostics` accepts the active Mongoose connection and `process.env.MONGODB_URI`; after connectivity checks it inserts, reads, and deletes a uniquely identified diagnostic record. The cleanup is in `finally`, but the operation still writes to the target database.
- This endpoint does **not** enforce a `solver_preview` database name. Do not invoke it against an environment until the target is independently confirmed as Preview and the diagnostic write is approved. It was not invoked here.
- `server/test-environment-safety.js` requires `NODE_ENV=test`, database name exactly `solver_preview`, explicit isolation/account restriction flags, local API/frontend targets, and a non-production runtime. The browser workflow uses this helper.
- The live connector script `server/scripts/verify-phase2-live.js` directly connects to whichever `MONGODB_URI` is supplied and creates/deletes records; it does not use the test safety guard. It is not safe to run without independently constraining its URI to `solver_preview` and checking its cleanup behavior. It was not run.
- `server/.env.test` and `server/.env` exist locally, but their contents were not opened. `.env` values and all local credentials remain private. No MongoDB connection was attempted, including Preview.

## Authentication, roles, and tenant scope

- Roles in use include `super_admin`, `website_manager`, and `viewer`. JWT claims are verified, then the user is reloaded so inactive accounts and changed roles take effect.
- User website queries generally resolve a website through owner-scoped filters; SEO and connector child records are queried using owner and website identifiers. Tests include cross-tenant and Viewer denial cases.
- Super Admin bypasses owner filters by design. That is a privileged platform role and should be paired with auditing and operational controls.
- Logout is client-side token removal with an acknowledgement endpoint; a copied JWT remains valid until expiration. There is no refresh/revocation list, MFA, email verification, or completed password-reset flow. Forgot-password explicitly responds that email delivery is not configured.
- No independent penetration test or live multi-user browser test was run in this audit.

## Vercel and deployment configuration

- Client config builds with `npm run build`, publishes `dist`, and rewrites client paths to the SPA entrypoint.
- Server config gives `index.js` a 60-second function ceiling and schedules `/api/internal/website-setup/worker` daily. A matching GET/POST route exists and checks a server-side Cron bearer secret.
- Cron will not process setup tasks unless its secret is configured correctly in the Vercel environment. No live Vercel settings or logs were queried. Frontend API origin and server CORS settings are environment-driven; correctness in deployed environments is unverified.
- There is no verified CI pipeline or deployment workflow in the tracked file list. No deployment was made.

## Tests, browser automation, and evidence quality

Existing suites use Node's built-in test runner. The backend suite covers HTTP/security helpers, auth/health, connector behavior, SEO analysis/routes, setup task recovery, migration preflights, and vault behavior. Numerous tests use fake connections, stubbed model methods, mocked HTTP, or in-memory servers. They prove local logic under those fixtures, not production/Preview database correctness.

The Playwright E2E workflow is more realistic: it uses local UI/API and a dedicated `solver_preview` config, creates temporary websites/environments, and removes a test website. It was not run because doing so mutates the configured database and requires the local Preview-only safety configuration and test accounts. The live Phase 2 report in the repository records a historical production run dated 2026-12-07; it is documentary evidence only and was not independently repeated or validated in this audit.

## Critical bugs and blockers

1. **Resolved:** Atlas diagnostics uses authenticated ping and read-only `listCollections`; it no longer creates diagnostic records. Failed reads remain failed.
2. **Resolved for live connector verification:** the live verification script loads only `server/.env.test`, clears inherited target values, and calls the shared safety guard before `mongoose.connect`. It was not executed.
3. **Credential Vault is disconnected from product workflows.** It can accept encrypted secrets but no integration uses them. This creates operational risk if users infer that saving a credential means it has been tested or grants verified permissions. Keep status explicitly “stored/unverified” until integration verification exists.
4. **No full autonomous pipeline.** Setup Cron only advances website setup; SEO audits are user-triggered/batched. No scheduler connects data collection, prioritization, approved action, execution, and outcome measurement.
5. **Production readiness is unverified.** Vercel environment configuration, Cron delivery, database indexes/migrations, backup/restore, monitoring, and current deployments were not checked.

## Missing or partial capabilities

- Google Search Console and Google Analytics OAuth, data synchronization, and reporting.
- Provider-specific CMS connections (WordPress, Shopify, Wix, Webflow, custom REST/GraphQL) and honest per-capability permission checks.
- Vault UX, OAuth state/PKCE flows, provider revocation, credential-use auditing, and key management/recovery procedures.
- Scheduled SEO data refresh, keyword/ranking tracking, backlink/competitor data, alerts, and durable generalized workers.
- Recommendation review/approval workflow, preview/diff, safe draft editing, explicit publish/schedule actions, idempotency, snapshots, rollback, and result verification.
- Completed password-reset email flow, email verification, stronger session management, MFA, billing/quotas, and organization/team membership model.
- Live Preview database integration tests and browser E2E run history for current HEAD.
- Deployment/CI checks and verified operational runbooks.

## Recommended implementation order

1. **Close database safety gaps:** enforce exact `solver_preview` targeting and explicit isolation checks for every diagnostic/integration script capable of database writes; add non-writing diagnostic mode where possible. Never run current live scripts with an unknown URI.
2. **Establish verifiable Preview operations:** confirm the Preview DB identity and restricted DB user outside this audit; run migrations/index preflight; document backup/restore; run the guarded E2E once those preconditions are met.
3. **Finish the Vault foundation:** review the existing uncommitted work; add credential scope/IDOR and secret-redaction coverage; define KMS/key rotation/recovery, retention, and safe deletion; then add a UI that labels stored credentials unverified.
4. **Implement one read-only provider adapter:** define supported provider endpoints/scopes, SSRF-safe authenticated transport, OAuth/credential handling, and independent capability results. Test tenant, Viewer, redirect, timeout, and zero-write behavior against controlled fixtures and an isolated Preview DB.
5. **Complete useful SEO data:** first ship GSC/GA4 OAuth and refresh with stable read-only reporting, then keyword and alert workflows. Clearly label missing or stale data.
6. **Build durable automation with human approval:** schedule collection/audits, use idempotent jobs and retries, present action previews, and require explicit approval for every external mutation. Begin with draft-only operations and verified recovery before publishing.
7. **Harden operations and identity:** complete email/password recovery, session revocation, MFA as needed, monitoring, quotas, CI, deployment smoke checks, and runbooks before broad production use.

## Exact commands and results

Commands were run from the stated directories. No command connected to MongoDB or accessed Production services.

| Command | Result |
|---|---|
| `cd server && npm test` | **PASS** — 104 tests, 0 failures, 0 skipped; duration 9.37 s with approved loopback access. Tests used fakes/in-memory HTTP; no DB connection was made. |
| `cd client && npm test` | **PASS** — 9 tests, 0 failures, 0 skipped; duration 0.27 s. |
| `cd client && npm run build` | **PASS** — Vite transformed 1,653 modules and built `dist` successfully in 18.47 s. |
| `git diff --check` | **PASS** — no whitespace errors; Git emitted only LF-to-CRLF conversion warnings for modified files. |
| `node e2e/add-website-workflow.mjs` | **NOT RUN** — would mutate the configured database; requires validated `solver_preview` credentials, local services, accounts, and explicit isolation flags. |
| `node scripts/verify-phase2-live.js` | **NOT RUN** — directly connects using configured URI and performs record creation/deletion; not protected by the test DB guard. |
| `/api/admin/system/atlas-diagnostics` | **NOT RUN** — performs insert/read/delete against whichever DB the API is connected to. |

## Git and change preservation

- Current branch: `main`; HEAD `63ba6e5` (`Complete Add Website testing readiness`). Local recorded `origin/main` is the same commit (0 ahead, 0 behind).
- `feature/add-website-preview` is 1 commit ahead of its recorded `origin/feature/add-website-preview`; `feature/phase-3-seo-intelligence` is 6 commits ahead of recorded `origin/main`. Remote refs may be stale because no fetch was performed.
- Existing dirty worktree: modified `server/.env.example`, `server/app.js`, `server/models/index.js`; untracked Vault code/test and two existing Vault/connection planning documents. None were edited, staged, reset, or removed by the audit.
- `client/dist/` from the successful production build is ignored by Git. No push, merge, deployment, branch switch, or remote operation occurred.

## Audit limits

This audit inspected local files and the locally available Git refs only. It did not inspect Vercel account settings, fetch remote commits, connect to any database, run live provider checks, launch a browser, or read local `.env` contents. Claims from existing implementation/live-verification reports are treated as reported history unless independently established by the local code/tests above.
