# SOLVER Add Website Module — Implementation Report

## Status

Implementation is complete locally. No production database, connected website, Vercel setting, or external website content was changed. No deployment or Git push was performed.

## Files changed

- `client/src/App.jsx` — five-step Add Website wizard, per-website environment manager, website details editing and confirmation-based archive UI, and configured versus detected technology display.
- `client/src/style.css` — responsive wizard and environment styles.
- `server/app.js` — active website list/detail queries now omit archived websites by default.
- `server/integrations/website-connectors/routes.js` — validated creation, read-only URL verification, environment lifecycle, website edit/archive/restore APIs, safe per-environment checks and activity logging.
- `server/models/index.js` — `WebsiteEnvironment`, technology profile and archive fields, and website/environment uniqueness indexes.
- `server/tests/website-environments.test.js` — authorization, tenant-scope and index regression checks.

`docs/SOLVER_FINAL_ARCHITECTURE_PLAN.md` was already untracked before this implementation and was not changed as part of this work.

## Database changes

- Extended the existing `Website` model with a structured `technologyProfile`, `archivedAt`, and `archivedBy`. The existing `websiteId` remains the stable website identifier.
- Added `WebsiteEnvironment`, scoped by `owner` and `websiteId`, with unique `environmentId`, Production/Staging/Development key, URL, enabled/disabled/removed lifecycle, sanitized verification results, timestamps and actor IDs. It has unique indexes on `(owner, websiteId, environmentKey)` and `(owner, websiteId, environmentId)`.
- Added a unique `(owner, url)` index to `Website` to enforce the current per-owner URL rule under concurrent creation.
- Environment records intentionally have no credential/configuration secret field. Credential Vault storage remains out of scope.
- Website archive is a soft archive. Website pages, audits, settings, discoveries and connection history are retained.

## API endpoints

All routes use the existing `/api` prefix, authentication and role model.

- `POST /api/websites` — creates the website, Production environment and any optional environments; performs read-only verification and preserves the existing initial discovery behavior.
- `POST /api/websites/verify` — bounded, read-only pre-save checks; creates no website or environment records.
- `GET /api/websites/:websiteId/environments` — owner-scoped environment list.
- `POST /api/websites/:websiteId/environments` — add or restore Staging/Development environment.
- `PATCH /api/websites/:websiteId/environments/:environmentId` — edit URL or enable/disable.
- `POST /api/websites/:websiteId/environments/:environmentId/verify` — reconnect/recheck an enabled environment.
- `DELETE /api/websites/:websiteId/environments/:environmentId` — soft-remove optional environments; Production cannot be removed.
- `PATCH /api/websites/:websiteId` — update website name/description and configured technology selections.
- `DELETE /api/websites/:websiteId` — requires typed website ID confirmation and soft-archives while retaining records.
- `POST /api/websites/:websiteId/restore` — owner-scoped restore endpoint.

Existing connector, ownership proof, sitemap discovery and SEO APIs remain in place.

## UI and security

- The wizard collects website details, Production/Staging/Development URLs, independent technology selections, verification results and final save confirmation. The website list uses the server pagination endpoint so it can grow without a small hard-coded site count.
- Technology configuration and detected signals are stored separately. React/Next.js are not treated as evidence of backend or database technology.
- Pre-save verification and reconnect use the existing `SafeHttpClient` and public-only SSRF checks, including an HTTPS probe when the submitted environment URL is HTTP. The UI/API do not collect administrator passwords or CMS credentials.
- Production and each enabled optional environment are checked independently. Optional environment failures do not block saving the website.
- Creation continues to run the existing bounded read-only discovery flow for a reachable Production site, preserving Phase 2 behavior.
- Website Manager writes remain owner-scoped by `websiteAccessFilter`; Viewer can read but write endpoints require Website Manager or Super Admin. Super Admin uses the existing platform-wide access behavior.
- Verification responses contain status categories, HTTP codes, durations, sitemap counts and bounded detection evidence; they omit raw errors/stacks and credentials.
- Removal actions require confirmation and preserve records. Environment removal is soft; website archive disables its connector and enabled environments.

## Tests and builds

- Backend: `server` → `npm test` — **60 tests passed, 0 failed**. This includes new duplicate URL, environment create/update/remove, owner scoping, optional environment failure, role/index checks and all existing Phase 1–3 tests. New route tests use local mocked users and mocked HTTP responses or SSRF-blocked loopback targets; no external website was contacted.
- Client: `client` → `npm test` — **3 tests passed, 0 failed**.
- Client production build: `npm run build -- --configLoader runner` — **passed**; Vite transformed 1,651 modules and emitted the production bundle.
- The standard `npm run build` invocation could not bundle the Vite config in this restricted workspace (`Access is denied` while esbuild traversed a parent directory). The runner config loader bypasses that local config-bundling restriction. Vercel's supported build command/config was not changed. The successful runner build confirms the current client sources compile, but the standard command should be checked in ordinary CI before deployment.
- No live API, MongoDB Atlas, or external site verification was run. Tests use local code, model/index inspection, mocked/auth-only paths and existing SafeHttpClient fixtures; they are not evidence that any real website is reachable.

## Known limitations and manual setup

1. The new unique `(owner, url)` index can fail to build if a deployed database already contains duplicate owner/URL pairs. Before deployment, inspect for duplicates and plan a reviewed cleanup or index migration. No production database was queried or modified here.
2. Existing deployments need the new model indexes created by the normal Mongoose index process or an approved database migration. This change has not been deployed.
3. The UI allows up to the platform's current two optional environment keys (Staging and Development); this is not a hard website-count limit. A website can be removed and re-added by restoring its retained environment record.
4. “Technology detection” is limited to evidence returned by the existing public HTML/header detector. It cannot reliably identify private backend, database or hosting architecture; unknown stays unknown.
5. Live endpoint checks happen when an authorized user invokes verification or saves a website. These checks are bounded public GET requests and may fail because of DNS, robots policies, WAFs or site availability.
6. No vault, CMS OAuth, content mutation, publishing, secret storage, background job, or credential rotation is implemented.
7. The normal local production build remains affected by the sandbox traversal restriction described above; Vercel Preview/CI should validate its own configured build command before production deployment.

## Deployment state

Local changes only. Not committed, not pushed, and not deployed. No manual setup is needed for local review. Deployment requires reviewing existing-URL duplicates/index migration first and then validating the configured CI/Vercel build command in its normal environment.

## Final pre-deployment review

Review completed on 2026-12-07. No application code, database record, Vercel setting, or connected website was changed during this review.

### MongoDB duplicate scan

- Ran a read-only scan against the Atlas SRV URI configured in the local `server/.env`. The URI, host, credentials, website URLs, and raw connection errors were not printed.
- The scan connected with Mongoose automatic index creation disabled and read only `_id`, `websiteId`, `owner`, and `url` from `websites`.
- Result: **1 website record**, **0 exact owner/URL duplicate groups**, **0 normalized owner/URL duplicate groups**, and **0 syntactically invalid URL values**.
- No records or indexes were changed. This result applies to the local `server/.env` target. The review did not establish that it is the same database configured as Vercel Production. Therefore the production database duplicate check remains a deployment gate until its target is securely confirmed and scanned.
- Mongoose has `autoIndex` enabled by default, and the existing `connectToDatabase` call does not override it. A deployed backend connection can therefore attempt schema indexes automatically. Do not connect the new code to an unverified production database until the production target is confirmed and its duplicate scan is complete.

### Implementation review findings

- Wizard path: Details -> Environments -> Technology -> Verify -> Review/Save. Production is prefilled from the main URL and editable. Pre-save checks are read-only; saving runs fresh server checks and keeps existing initial read-only discovery behavior.
- Configured and detected technology are held in separate `technologyProfile` fields. Detection maps only observed technology evidence and leaves backend/database unknown when the public detector has no evidence. No UI or API code infers backend/database from React or another frontend choice.
- Production, Staging and Development have per-website identifiers, owner/website scoping, independent URLs/status/verification records, enable/disable, edit, recheck and soft-removal behavior. Production cannot be disabled or removed. Website archive requires typing the exact website ID and retains related records.
- New and existing website APIs use authentication. Mutations require Website Manager or Super Admin; website-specific operations use the existing owner filter, while Super Admin uses existing platform-wide access. Viewer remains read-only. The website list is paginated and active website detail/list queries omit archived records.
- URL checking uses `SafeHttpClient`: HTTP(S) only, standard ports, public-address DNS validation, DNS timeout, pinned resolved addresses, response limits, redirect limits and destination revalidation. HTTPS is actively probed when the entered URL uses HTTP. Regression tests include loopback rejection and redirect/DNS protections.
- API and unit/integration tests cover duplicate creation, optional environment failure, environment lifecycle, tenant filters, Viewer authorization and index declarations. These are local tests with mocked HTTP/database calls where stated; no browser-driven end-to-end session or real external website check was run.

### Blockers

1. **Serverless total execution time:** Vercel backend configuration sets `maxDuration` to 60 seconds. Each connector request is individually bounded, but `POST /api/websites/verify` checks up to three environments sequentially, each potentially fetching a root page, `robots.txt`, multiple sitemap documents and an HTTPS probe. `POST /api/websites` additionally performs initial discovery of up to 20 pages by default (the request permits up to 40), also sequentially. There is no total-operation deadline or continuation mechanism for these website setup requests. A slow but reachable site can exceed the 60-second Vercel function limit, leaving a create request interrupted after some records have been written. Add a strict total-time budget or move verification/discovery into resumable bounded work before deployment.
2. **Production index target confirmation:** the duplicate scan passed for local `server/.env`, but equivalence with Vercel Production's database has not been confirmed. Because automatic index creation is enabled, confirm the production DB target and run the same read-only duplicate scan against it before deploying.

### Non-blocking warnings

- The configured Vercel client command is `npm run build`. That exact command fails only in this restricted local workspace while esbuild tries to read parent directory `../../../..` and load `vite.config.js`; the error is an access denial. The same source passes `npm run build -- --configLoader runner` locally. This points to a local workspace filesystem restriction rather than an application compile error. Vercel's build worker is not subject to this local workspace boundary, but an actual Vercel Preview/CI build was not run, so verify the configured command in ordinary CI before production.
- Tests compile the wizard and cover the API paths, but do not drive the five visual steps in a real browser. No external website was used for verification.

## Production readiness fixes ? 2026-12-08

### Status

The local timeout and database-safety changes are implemented and tested. Production deployment is **BLOCKED**: no production migration was attempted, the configured Preview and Production MongoDB targets are not isolated, the production database identity is unverified, the background recovery secret is missing, and Vercel CI has not run the standard client build.

No production database records or indexes were changed. No external website was contacted by these tests. No deployment or Git push was performed.

### Website registration and durable setup

- `POST /api/websites` validates and stores the website first, then idempotently upserts settings, connector state, Production/Staging/Development environment records, and a `WebsiteSetupTask`. It no longer calls a website before returning, and failures after website insertion never trigger cleanup/deletion.
- The request requires a UUID idempotency key, fingerprints the normalized request, and rejects reuse with a different payload. Website and task unique indexes protect repeat submissions after the migration is applied. The endpoint returns the task status as `pending` and omits internal idempotency/fingerprint fields.
- Existing owner URL checks compare normalized URLs as well as relying on unique indexes. A hidden `normalizedUrl` field backs a unique owner/normalized URL index. The explicit migration checks all existing URLs before it fills this field and creates the index.
- Task states are `pending`, `processing`, `completed`, `partially_completed`, and `failed`. A MongoDB atomic claim sets a lease ID and expiry; release requires the same lease ID and unsets the lease. Expired processing leases can be reclaimed. Retries are capped at five with bounded exponential delay, and all writes use stable task, discovery, or page keys so retries do not create duplicate records.
- A worker invocation has a 25-second execution deadline and a 45-second lease. Each public environment check is limited to 8 seconds; environment checks run at most two at a time. Discovery processes up to five pages per continuation, persists its URL cursor and sitemap list, and resumes at that cursor. The per-website page cap remains configurable from 1 to 40 (default 20).
- Production verification failure leaves the website registered and records a partially completed setup task. Optional environment failures are stored independently and cannot roll back Production registration. Successful Production detection updates the detected profile without overwriting configured technology selections.
- `POST /api/websites/:websiteId/setup-task/continue` and `GET /api/websites/:websiteId/setup-task` are owner-scoped; continuation requires Website Manager or Super Admin. The internal recovery endpoint supports Vercel Cron GET and requires a constant-time checked Bearer `CRON_SECRET`; it exposes no task URLs or raw errors.
- The five-step wizard now saves before any remote request and shows task progress with a user-triggered bounded continuation. Each operation is awaited. It does not use fire-and-forget promises.
- The backend reuses the existing Mongoose connection manager. Automatic index creation is forced off, including when custom connection options are supplied. Mongo server selection/connect/socket/wait-queue timeouts are bounded. No second connection pool or paid queue was added.

### Explicit website index migration

- `npm run db:migrate:website-indexes -- --check-only` is read-only and checks exact and normalized owner/URL duplicates, invalid URLs, duplicate environment identifiers, task idempotency/website/task IDs, and duplicate task discoveries. Reports contain counts and record IDs only, not URLs or MongoDB connection details.
- `--apply` is a separate operation. It requires `ALLOW_WEBSITE_INDEX_CREATION=true`; a Production runtime additionally requires explicit database-identity and migration confirmation variables. It blocks before writes when the preflight finds duplicates or invalid URLs. For a clean preflight, it adds `normalizedUrl` values and then creates the declared indexes. It never deletes, merges, or changes owners. Because a uniqueness check can race concurrent writes, the eventual production procedure must pause website creation between the final duplicate scan, additive backfill, and index creation.
- No migration was applied. The current local `--check-only` attempt failed before reading collections because the configured MongoDB hostname did not resolve and the SRV query failed. It created no indexes and changed no records. A previous local-only review had recorded one website and zero normalized duplicate groups; that older result was not re-established by this run.
- The migration rollback is to drop only the named indexes created by this migration after confirming the dependent application version is rolled back. The additive `normalizedUrl` field can remain; do not unset it while the new application version is active. Verify with `db.websites.getIndexes()`, `db.websiteenvironments.getIndexes()`, `db.websitesetuptasks.getIndexes()`, and `db.websitediscoveries.getIndexes()`, checking the declared names and uniqueness/partial-filter options. Never run rollback or migration against an unverified database.

### Configuration and database findings

- Local: the backend process has `MONGODB_URI` configured, but the read-only DNS check returned hostname-not-found and the SRV query failed. The URI, hostname, IPs, credentials, and resolver error were not emitted.
- Vercel backend metadata was inspected without decrypting values. `MONGODB_URI` is one sensitive environment entry targeted to both Preview and Production, so Preview is not confirmed to use a separate test database. Its identity cannot be compared with the local target or verified as the intended Production database from metadata alone.
- Vercel backend metadata does not show `CRON_SECRET`; the recovery cron will return 401 until a secret is configured for the required environment(s). The Vercel team plan could not be verified. The configured daily cron is recovery-only; interactive continuation is the primary path. On Hobby, cron scheduling is once per day with up to 59 minutes of timing variance, and Hobby is limited to personal/non-commercial use. Confirm plan and applicable commercial terms before relying on it. [Vercel Cron and plan limits](https://vercel.com/docs/plans/hobby)
- Production database identity is **unverified**. Do not run `--apply` until the Production target is separately confirmed, its duplicate scan is clean, and the controlled migration has explicit approval.

### Verification results

- Backend: `server` ? `npm test` ? **72 passed, 0 failed**. This includes the existing Phase 1?3 suites plus setup task atomic-claim/concurrent-claim, expired-lease recovery, lease release, timeout, resumable discovery cursor, no-network-on-save, normalized duplicate detection, migration preflight/no-write, and explicit migration tests.
- Client: `client` ? `npm test` ? **3 passed, 0 failed**.
- Client production bundle: `npm run build -- --configLoader runner` ? **passed**, 1,651 modules transformed; JS output 325.34 kB (103.24 kB gzip).
- Standard configured command: `client` ? `npm run build` ? **failed locally** with esbuild `Access is denied` while reading `../../../..` and resolving `vite.config.js`. The runner-mode build passes on the same source. This is consistent with the restricted local workspace boundary, but the actual Vercel build has not been run, so CI/deployment risk is **unverified**, not cleared.
- Local Atlas/index preflight: **BLOCKED before collection inspection** by DNS resolution. No local or Production records/indexes were changed by that attempt.

### Files changed for these fixes

- `client/src/App.jsx`
- `server/database.js`
- `server/integrations/website-connectors/base/base-connector.js`
- `server/integrations/website-connectors/connector-manager/index.js`
- `server/integrations/website-connectors/generic/generic-connector.js`
- `server/integrations/website-connectors/routes.js`
- `server/integrations/website-connectors/security/safe-http.js`
- `server/integrations/website-connectors/security/url-normalization.js`
- `server/integrations/website-connectors/setup-tasks.js`
- `server/models/index.js`
- `server/package.json`
- `server/scripts/migrate-website-indexes.js`
- `server/scripts/website-index-migration.js`
- `server/tests/connectors.test.js`
- `server/tests/serverless.test.js`
- `server/tests/website-environments.test.js`
- `server/tests/website-index-migration.test.js`
- `server/tests/website-setup-tasks.test.js`
- `server/vercel.json`
- `docs/ADD_WEBSITE_IMPLEMENTATION_REPORT.md`

### Remaining blockers and next step

1. Create and configure a separate Preview MongoDB database/URI. The current backend environment entry is shared across Preview and Production.
2. Confirm the Production database identity through authorized Vercel configuration without exposing its value; then run a read-only duplicate preflight against that exact target. Production has not been scanned in this work.
3. Configure `CRON_SECRET` in Vercel for the worker environment. Confirm the intended Vercel plan and commercial use eligibility.
4. In a CI/Vercel Preview build environment, run the configured standard `npm run build` command and confirm it passes.
5. Only after approval, pause website creation, run the duplicate preflight, review its counts, apply and verify the migration against the separately confirmed target, then validate the Preview deployment before Production.

Until these gates are satisfied, Add Website is **locally tested but not deployment-ready**.

## Vercel Preview environment setup review — 2026-12-08

The findings in this section record the initial review and are superseded where noted by the later **Production/Preview MongoDB variable separation** section below.

### Vercel configuration inspected

- The connected projects are `solver-hbc7` (Express backend) and `solver` (Vite frontend). Both currently have latest deployments marked Production; the Vercel deployment query returned **zero Preview deployments** for either project.
- Environment metadata was read without decrypting values. On the backend, `MONGODB_URI`, `JWT_SECRET`, `PORT`, and `CLIENT_ORIGIN` are each targeted to both Preview and Production. The frontend `VITE_API_URL` is also targeted to both Preview and Production. Values were not inspected or recorded, so the frontend's effective API destination and the exact CORS origin are unverified.
- Consequently, Preview is **not proven isolated**: the same MongoDB variable entry applies to Preview and Production. Do not deploy Preview or run Preview writes until a dedicated test database URI is available and scoped only to Preview. Production variables were not edited.

### Recovery worker secret

- Added a cryptographically generated `CRON_SECRET` to the backend project as a Vercel **sensitive** variable targeted only to **Preview**. Its value is not included here or in logs. A post-write metadata check confirmed `target: ["preview"]` and sensitive type. No Production secret or setting was changed.
- The worker at `GET /api/internal/website-setup/worker` rejects missing or incorrect Bearer secrets with 401 and uses constant-time comparison. Backend regression coverage passed for the no-secret rejection and Vercel Cron GET route. The successful authenticated worker path was not exercised against a live Preview deployment because no Preview deployment exists and database isolation is unresolved.
- Production still requires its own separately configured `CRON_SECRET` before the Production recovery cron can run. This task did not change it.

### Build and tests

- Backend tests: **72 passed, 0 failed**.
- Client tests: **3 passed, 0 failed**.
- Standard client `npm run build`: **failed locally** because esbuild could not read the restricted parent directory (`Access is denied`) while resolving `vite.config.js`. There are no Preview deployments to run this command in Vercel's build environment. I did not create a Preview deployment because the shared database setting would allow it to target Production; therefore a Vercel CI/Preview build remains unverified.
- No database migration, database connection, production write, deployment, or external website request was made.

### Remaining setup requirements

1. Create or identify a dedicated Preview MongoDB database and supply its connection URI through the secure Vercel dashboard. Add it as a Preview-only `MONGODB_URI`; the existing Production URI was subsequently restricted to Production only. Verify the environment metadata before any Preview deployment. Do not use the Production database for Preview testing.
2. Review `VITE_API_URL` and `CLIENT_ORIGIN` values privately. Configure Preview-only values so the Preview frontend reaches only the Preview backend and the backend permits the Preview frontend origin. Keep Production values Production-only. These values were not decrypted or changed.
3. Configure a separate sensitive Production `CRON_SECRET` when authorized; Preview already has its own sensitive secret.
4. After Preview database and routing isolation are verified, create a Preview deployment and run the standard `npm run build` there, then verify the worker's authenticated and unauthenticated behavior. Production deployment remains outside this task.

Disposition at the time of this initial review: the worker secret was configured for Preview, but Preview was unsafe to deploy because MongoDB, API URL, and CORS settings had shared or unverified scopes. The MongoDB scope was subsequently restricted to Production in the follow-up section below; Preview remains unready until a dedicated URI and verified API/CORS destinations are configured.

## MongoDB Preview isolation follow-up — 2026-12-08

### Atlas access and database creation

- No MongoDB Atlas administration connector is available in this workspace, and no Atlas project configuration or authorized Atlas management credentials are present in the project files. The Vercel `MONGODB_URI` remains sensitive and was not decrypted. Therefore I could not inspect Atlas projects, check cluster/database permissions, create a database/user, or obtain a dedicated Preview URI.
- No database connection, database creation, migration, index operation, or record change was attempted. The earlier local Atlas DNS failure remains the only connection evidence; it does not establish the identity of Vercel Production's Atlas cluster.
- A dedicated Preview database may be creatable inside the existing Atlas project, but this is **unverified** until an authorized Atlas account owner confirms project access and creates or identifies a test database with a least-privilege application user and network access for the Preview backend.

### Vercel environment scope recheck

- Non-decrypting Vercel metadata still shows the existing backend `MONGODB_URI` environment entry targeted to both `production` and `preview`. Its environment variable ID and `updatedAt` metadata match the prior inspection; this task made no change to that entry. The stored URI value itself was not decrypted, so the confirmation is limited to unchanged Vercel entry metadata. The current scope is **not isolated** and must not be used for Preview writes.
- The backend Preview-only sensitive `CRON_SECRET` remains configured. `CLIENT_ORIGIN` remains a shared Preview/Production entry. On the frontend, `VITE_API_URL` remains a shared Preview/Production entry. No change was made to these unknown URL values.
- No Preview deployment exists for either project. The intended Preview values therefore cannot be verified against actual Preview deployment destinations yet. Once those destinations are established, `VITE_API_URL` must resolve to the backend Preview API (including its `/api` base path), and `CLIENT_ORIGIN` must allow the frontend Preview origin. Keep the Production destinations and scopes separate; do not copy a Production URL into Preview configuration by assumption.

### Manual action required and disposition

1. An Atlas project owner should confirm the authorized Atlas project, create or identify an isolated Preview database, provision a least-privilege Preview database user, and provide the resulting URI through Vercel's sensitive environment-variable UI without sending it in chat or committing it.
2. In the backend Vercel project, restrict the existing `MONGODB_URI` entry to Production only, then add a separate sensitive `MONGODB_URI` targeted only to Preview. Verify the scopes non-decryptingly before any Preview deployment. Leave the Production value unchanged.
3. Privately establish the frontend Preview host and backend Preview host. Configure Preview-only `VITE_API_URL` to the backend Preview `/api` endpoint and Preview-only `CLIENT_ORIGIN` to the actual frontend Preview origin. Preserve Production values and verify the scopes after editing.
4. Only after environment-scope verification, deploy Preview and test the build and worker there. This follow-up did not deploy, run tests, or perform a database operation.

**Result:** The prior environment-scope state described above was superseded by the scope-only update in this section. Atlas permissions and Preview database creation remain **blocked pending verification of the target database and Atlas user scope**. Do not deploy Preview until isolation is verified.

## Production/Preview MongoDB variable separation — 2026-12-08

### Vercel change and verification

- Updated only the existing backend `MONGODB_URI` variable's environment target from Preview + Production to **Production only**. The update request changed the target field only; the stored Production value was not read or replaced. The value remains encrypted/sensitive and was not printed.
- Re-read Vercel environment metadata with decryption disabled. It confirms one sensitive backend `MONGODB_URI` entry targeted only to `production`; no backend `MONGODB_URI` entry is currently targeted to `preview`. `CRON_SECRET` remains sensitive and Preview-only. No deployment, migration, database connection, or index operation was run.
- The previous report's shared-target state is superseded by this scope change. Production is now protected from Preview environment inheritance; Preview has no MongoDB URI configured until its target can be established safely.

### Preview URI not installed

- The supplied URI template identifies an Atlas cluster host but has no explicit database path/name. This application calls `mongoose.connect(MONGODB_URI)` without a separate `dbName` option. From non-decrypting Vercel metadata, I cannot verify the effective database selected by that URI, the Atlas database user's allowed database roles, or whether the supplied credential is confined to a Preview-only database. I therefore did not install it as a confirmed dedicated Preview target.
- Atlas project permissions and the target database/user could not be independently inspected from the connected tools available here. The supplied URI's cluster target also cannot be compared with Production's encrypted URI without decrypting either value. Database isolation is therefore **not confirmed** yet.
- To complete safely, provide the intended Preview database name (or a URI with the database path explicitly set) and confirm the Atlas user is restricted to that Preview database. Then add a sensitive `MONGODB_URI` targeted only to Preview and recheck both scopes without decrypting values. Production's value will remain unchanged.

### Other Preview URLs

- `VITE_API_URL` remains shared across Preview and Production in the frontend project; `CLIENT_ORIGIN` remains shared across Preview and Production in the backend project. Values were not decrypted or changed. Once Preview deployment hosts are known, configure Preview-only `VITE_API_URL` to the backend Preview `/api` endpoint and Preview-only `CLIENT_ORIGIN` to the actual frontend Preview origin. Do not use guessed hosts or Production values.

**Disposition:** Production URI value was preserved and its scope is now Production-only. The supplied URI has not been added to Preview because the actual database target and Atlas role isolation cannot be verified from the URI template/available metadata. No Preview deployment is safe until those details and the Preview-only API/CORS destinations are verified.

## `solver_preview` URI validation follow-up — 2026-12-08

- The URI template supplied earlier ends at the Atlas host with a trailing `/` and contains no database path. It therefore does **not explicitly select `solver_preview`**. No Preview variable was created from it.
- Atlas database-user roles cannot be inspected from the available Vercel integration or repository configuration. The URI itself does not prove the database user's permissions. I did not attempt an Atlas login or database operation; whether the user is restricted to `solver_preview` remains **unverified**.
- Rechecked Vercel environment metadata without decrypting values: the existing sensitive backend `MONGODB_URI` remains Production-only; there is no Preview `MONGODB_URI`. The Production value was not changed. The sensitive Preview-only `CRON_SECRET` remains present.
- No migration, index creation, database connection, or deployment was performed.

**Blocked:** Do not add a Preview URI until an Atlas administrator confirms the database user's `solver_preview`-only role and provides a URI whose database path explicitly selects `solver_preview` (for example, a URI ending in `/solver_preview` with any required query options). Then verify Production-only and Preview-only scopes through non-decrypting Vercel metadata.

## Secure Preview MongoDB configuration attempt — 2026-12-08

**Status: BLOCKED.** This interface does not provide a dedicated secure secret-entry field, and I did not reuse credentials previously shared in chat. No URI was received through a secure input or validated. The previously supplied URI template had no explicit `solver_preview` database path. No Atlas administrator confirmation of `solver_preview`-only user permissions is available, so that restriction remains unverified.

- Rechecked backend Vercel environment metadata with decryption disabled. The sensitive `MONGODB_URI` entry remains targeted only to Production; no Preview `MONGODB_URI` exists. `CRON_SECRET` remains sensitive and Preview-only.
- Production environment configuration was not edited. No database connection, migration, index creation, or deployment was performed.
- No secret or URI was written to this report or terminal output.

To unblock, provide the URI using an approved secure secret input that is not exposed in conversation/logs and provide Atlas administrator confirmation that its database user is restricted to `solver_preview`. Validate that the URI path explicitly selects `solver_preview`; only then add it as a sensitive Preview-only Vercel variable and verify scopes using non-decrypting metadata.

## Atlas connection status recheck — 2026-12-08

- The MongoDB Atlas app now has a connection entry named `Primary`, but the permission inspection reports **no granted scopes**. Atlas project/database administration tools are not available in this session, so I cannot inspect Atlas database users or verify the `solver_preview` restriction.
- No URI was received through a secure secret input. No Atlas or MongoDB operation was attempted. No Vercel environment setting changed; backend `MONGODB_URI` remains Production-only with no Preview entry.
- **Status remains BLOCKED.** Complete/reconnect the Atlas app authorization with access to the intended Atlas project and the necessary permission to inspect database-user roles. Then provide the URI through an approved secure input; do not paste it into chat. Continue only after confirming its explicit `/solver_preview` path and the Atlas user's database-specific role.

## Preview frontend/backend isolation audit — 2026-12-08

### Non-decrypting Vercel metadata

- Backend project `solver-hbc7` now has separate sensitive `MONGODB_URI` entries: one targeted only to **Preview**, and the existing entry targeted only to **Production**. The values were not decrypted. No database connection was made, so database target isolation is inferred only from the independently scoped Vercel entries and remains subject to the Atlas role configuration already recorded above.
- Backend `CLIENT_ORIGIN` remains one encrypted entry targeted to **Preview + Production**. Its value was not decrypted, so neither its Preview origin nor Production origin can be identified from metadata.
- Frontend project `solver` has one encrypted `VITE_API_URL` entry targeted to **Preview + Production**. Its value was not decrypted, so its effective backend URL is unknown.
- Backend `CRON_SECRET` remains sensitive and Preview-only. `JWT_SECRET` is still shared Preview + Production; it is not a database URI, but production and preview authentication secret separation is advisable and was not changed in this audit.

### Domains and deployments

- Backend project domains: `solver-hbc7.vercel.app`, `solver-hbc7-aniketkumar2018ak-3652s-projects.vercel.app`, and `solver-hbc7-git-main-aniketkumar2018ak-3652s-projects.vercel.app`.
- Frontend project domains: `solver-pearl.vercel.app`, `solver-aniketkumar2018ak-3652s-projects.vercel.app`, and `solver-git-main-aniketkumar2018ak-3652s-projects.vercel.app`.
- The project metadata's latest deployments and returned deployment history entries are all marked `production` and point to the `main` branch. No Preview deployment URL was returned for either project.
- Thus there is **no exact Preview frontend or backend URL discoverable yet**. The stable project domains listed above resolve as project/production domains, not evidence of a Preview deployment. Do not configure Preview API/CORS values using these names by assumption. The exact Preview origins become known after Vercel creates Preview deployments for a selected branch/commit; stable custom Preview domains could instead be explicitly configured later.

### Code behavior

- Backend `server/app.js` configures Express CORS from `(CLIENT_ORIGIN || localhost).split(',')`, so it supports an allowlist containing multiple exact origins. Separate Preview and Production origins can be expressed as separate comma-separated entries, but a single environment variable currently applies the same allowlist to both scopes. To isolate scopes, configure two Vercel entries named `CLIENT_ORIGIN`: Preview-only with the actual frontend Preview origin(s), and Production-only with the intended frontend Production origin(s).
- Frontend `client/src/api.js` passes `import.meta.env.VITE_API_URL` directly as Axios `baseURL`, falling back to localhost only when missing. It supports separate Preview and Production values naturally through Vercel scopes. Use the backend origin with `/api` suffix in each value.

### Exact proposed changes and blockers

1. Frontend Vercel project `solver`: change the current `VITE_API_URL` entry to **Production-only**, preserving its current Production value; add a new **Preview-only** `VITE_API_URL` after the backend Preview URL is established. Value format: `https://<backend-preview-origin>/api`.
2. Backend Vercel project `solver-hbc7`: change current `CLIENT_ORIGIN` entry to **Production-only**, preserving its current Production value; add a new **Preview-only** `CLIENT_ORIGIN` containing the exact frontend Preview origin(s), comma-separated only if multiple Preview origins are deliberately supported.
3. Keep backend `MONGODB_URI` Production-only and Preview-only entries as currently scoped. Do not decrypt or overwrite either value. Do not deploy until Atlas confirms the Preview database user's database-specific role.
4. Obtain a real Preview deployment (or explicitly configure stable Preview domains) to learn exact origins, then set and re-read the non-secret environment metadata. No environment variables were changed in this audit.

**Blockers:** exact Preview origins are unavailable because neither project has a returned Preview deployment; `VITE_API_URL` and `CLIENT_ORIGIN` values and targets are shared across Preview/Production; Atlas database-user restriction remains unverified. Configuration changes are proposed only, not applied. No deployment, database connection, migration, index creation, or production setting change occurred.

## Existing Website & Environment Management CRUD — 2026-12-08

### Implementation status

The complete existing-website management workflow is implemented locally. Active websites can be edited, configured environments can be added and updated, optional environments can be soft-removed, websites can be archived/restored, and Super Admins can remove websites from active SOLVER management after reviewing a record summary and typing the exact domain. Removal never deletes the external website or historical SOLVER records.

### Files changed for this module

- Client: `client/src/App.jsx`, `client/src/WebsiteList.jsx`, `client/src/style.css`, `client/tests/website-management.test.js`.
- Server: `server/app.js`, `server/integrations/website-connectors/routes.js`, `server/models/index.js`, `server/routes/seo.js`, `server/scripts/website-index-migration.js`, `server/tests/website-environments.test.js`, `server/tests/website-index-migration.test.js`.
- Report: `docs/ADD_WEBSITE_IMPLEMENTATION_REPORT.md`.
- `docs/SOLVER_FINAL_ARCHITECTURE_PLAN.md` remains an unrelated pre-existing untracked file and was not modified for this module.

### Data and API changes

- `WebsiteEnvironment.name` is now a validated string (1–80 characters), while `environmentKey` remains limited to Production, Staging, or Development. The configured Production/Staging/Development slots remain independent.
- Enabled environments have a partial unique `(owner, websiteId, url)` index. The explicit website-index migration includes a duplicate preflight for normalized enabled-environment URLs and blocks before writing if duplicates are found. No migration or index creation was run.
- `Website` records now carry `removedAt` and `removedBy`. `WebsiteSetupTask` supports a terminal `cancelled` status.
- Updated endpoints: `PATCH /api/websites/:websiteId`, `POST/PATCH/DELETE /api/websites/:websiteId/environments`, `DELETE /api/websites/:websiteId` (archive), `POST /api/websites/:websiteId/restore`, plus active/archive/removed pagination through `GET /api/websites?state=...`.
- Added Super Admin-only `GET /api/websites/:websiteId/removal-summary` and `DELETE /api/websites/:websiteId/remove`. The second endpoint requires a case-insensitive exact hostname confirmation, timestamps the actor, cancels setup tasks, disconnects the SOLVER connector, and retains all historical records. It explicitly returns `externalWebsiteDeleted: false`.
- URL changes on the website or an enabled environment trigger bounded verification and refresh the stored verification result. Name-only edits preserve existing verification. Production cannot be disabled or deleted.
- Archive and remove cancel pending/processing setup tasks by atomically marking them cancelled and unsetting their lease. The worker verifies its lease and active website state before persisting results, preventing a cancelled worker from writing discovery results. Archiving preserves each environment's enabled/disabled state; all scan/management entry points require an active website. Archived website history remains viewable and restorable.
- Website Manager writes remain owner-scoped, Viewer writes remain forbidden, and only Super Admin can view/remove records marked removed. Removal summary exposes counts only, not another tenant's website details to a manager.

### UI

- Website detail/settings page now includes editing of website name, URL, description, and configured technology profile; environment add/edit/verify/delete dialogs; archive/restore controls; and a Super Admin removal preview/typed-domain confirmation.
- Environment rows show type, name, URL, enabled state, verification status, and last checked time. Production controls do not offer disable or delete.
- Website lists support active and archived views for authorized users, removed view for Super Admins, pagination, loading/error states, and restore actions. Archived/removed detail screens disable reverify and discovery.
- Configured and detected technology values remain independent. Changing configured values does not overwrite detection evidence.

### Verification

- Backend `npm test`: **78 passed, 0 failed**. Added/expanded checks cover successful mocked environment verification and persistence scoping, website edits and Production re-verification, configured/detected profile independence, tenant isolation and Viewer writes, environment create/update/soft-delete, Production guard, archive/restore task cancellation and configuration retention, typed Super Admin removal/history retention, and duplicate environment migration preflight.
- Client `npm test`: **5 passed, 0 failed**. New client contract tests cover lifecycle lists, pagination, loading/error states, dialogs, permission gating, and destructive confirmation controls.
- `node --check` for changed backend JavaScript files: **passed**.
- Standard client `npm run build`: **failed in this restricted local workspace** with esbuild `Access is denied` while reading a parent directory/loading `vite.config.js`.
- Supported Vite runner build `npm run build -- --configLoader runner`: **passed**, Vite 6.4.6 transformed 1,652 modules and emitted production assets.
- Test HTTP responses were mocked/local. No production database, external website, DNS, or Vercel deployment was accessed or changed.

### Remaining limitations and deployment gates

1. The new environment uniqueness index is not present in any database until an explicitly approved migration is run. First confirm the intended database, run the read-only duplicate preflight, stop on any duplicate group, and use the documented controlled migration process. No records were automatically changed.
2. The production database identity remains unverified and the Preview Atlas user restriction remains unverified as documented above. This implementation did not connect to MongoDB or run a migration.
3. The standard build failure appears tied to this local workspace's filesystem restriction; the Vite runner build succeeds. Verify the configured standard command in Vercel Preview/CI before production deployment.
4. Frontend tests validate source-level UI contracts; no browser automation was run. All live website checks in tests use mocked HTTP responses.

**Delivery state:** local only; no commit, push, deployment, environment-variable change, MongoDB connection/migration, production data modification, or external website modification occurred. The next step is code review and, separately, a read-only duplicate/index preflight against the explicitly identified Preview database before any approved migration or deployment.

## SOLVER Preview login/API failure investigation — 2026-12-08

### Status

**PARTIAL / BLOCKED for live recovery.** The exact server exception and frontend/backend configuration mismatch were confirmed. Safe health/error handling is fixed locally and Preview URL/CORS variables are now separated in Vercel metadata, while their Production values and Production targets remain unchanged. No deployment was made, so the current Preview deployment still runs the old environment snapshot and remains unverified/unfixed live.

### Evidence and root causes

- Backend project `solver-hbc7`, deployment `dpl_BGU6xph4cRyHTYu5KR7ZS5RgESqL`, is an Express Vercel Preview for branch `feature/add-website-preview`, commit `a3b19783025e7db706a0daa8fb4b7769f47de1a4`.
- A live request to the backend Preview health route returned HTTP 500. The recent Vercel runtime log contains **`MongooseServerSelectionError: Could not connect to any servers in your MongoDB Atlas cluster`**, with a topology reported as **`ReplicaSetNoPrimary`**. The failure occurs in `connectToDatabase` before Express reaches API routes, so health and login requests both fail while Preview MongoDB cannot connect.
- The runtime error text mentions an Atlas IP access list as one common possibility. The log does not include a specific DNS, TCP, TLS, authentication, or Atlas authorization error code, so this investigation does not assert which underlying network/Atlas cause applies.
- The 24-hour runtime-log query was rejected because the Vercel Hobby plan retains only one hour of runtime logs. A recent 30-minute query returned the exception above.
- Before correction, frontend `VITE_API_URL` targeted the stable Production backend (`https://solver-hbc7.vercel.app/api`) and was shared by Preview and Production. Backend `CLIENT_ORIGIN` likewise applied to Preview and Production and its allowlist contained Production frontend origins, not the supplied feature Preview frontend origin. Thus the Preview browser was configured to call Production and that request origin was outside the Production CORS allowlist. Independently, direct calls to the Preview backend fail at MongoDB connection initialization.
- Preview metadata contains `MONGODB_URI`, `JWT_SECRET`, and `CRON_SECRET`; the first two target Preview, and `CRON_SECRET` is Preview-only. Presence/scope does not prove that the URI selects `solver_preview` or that the Atlas user is database-restricted. The deployed Preview connection attempt failed as described. The URI and its value were not printed or included here.

### Changes made

- `server/app.js`: moved `/api` and `/api/health` ahead of the general database middleware. Both now attempt the existing reused Mongoose connection and return a bounded, sanitized service/database status; database failure returns HTTP 503 with a safe category rather than a generic 500. CORS origins are trimmed before matching. Global error logging now records only error class, method, and route, without raw message or stack.
- Added `server/tests/health.test.js`; updated `server/tests/serverless.test.js` for the health response contract.
- Vercel backend project `solver-hbc7`: moved the existing `CLIENT_ORIGIN` entry to Production-only without changing its encrypted value; added Preview-only `CLIENT_ORIGIN` for `https://solver-git-feature-add-ad9552-aniketkumar2018ak-3652s-projects.vercel.app`.
- Vercel frontend project `solver`: moved the existing `VITE_API_URL` entry to Production-only without changing its encrypted value; added Preview-only `VITE_API_URL` targeting `https://solver-hbc7-git-feature-9d8644-aniketkumar2018ak-3652s-projects.vercel.app/api`.
- Re-read non-decrypting Vercel metadata. `CLIENT_ORIGIN` and `VITE_API_URL` now have separate Production-only and Preview-only entries. The stored Production encrypted values compare equal to their prior values. Production `MONGODB_URI` was not changed.

### Test/build results

- Backend `npm test`: **83 passed, 0 failed**.
- Client `npm test`: **5 passed, 0 failed**.
- Client standard `npm run build`: failed locally because esbuild cannot read parent directory `../../../..` / load `vite.config.js` (`Access is denied`).
- Client `npm run build -- --configLoader runner`: **passed**, Vite 6.4.6 transformed 1,652 modules and emitted the production bundle.
- Tests cover health success/disconnection/database exceptions, sanitized client/log responses, CORS allow/deny behavior with trimmed origins, and auth route availability when database access succeeds. They do not establish remote Atlas connectivity.

### Remaining blockers and safety state

1. **Preview Atlas connectivity is not restored.** The current deployment still logs `MongooseServerSelectionError` / `ReplicaSetNoPrimary`. No Atlas tools/permissions are available here to confirm the Preview user's database role or inspect the cluster network access list. Validate the Preview URI's database name and least-privilege role using Atlas administrator access, then diagnose the Atlas/Vercel network path. The exception alone does not prove an IP allowlist cause.
2. **Preview variables are configured for future builds, but the existing deployment has not consumed them.** A new Preview deployment is required to exercise the updated `VITE_API_URL` and `CLIENT_ORIGIN`. This was intentionally not started; the supplied frontend and backend deployment URLs have not been retested against the new code/configuration.
3. Do not claim login or API recovery until the new Preview deployment returns a healthy database status and the backend completes its configured MongoDB connection successfully.

Production values and Production target membership were preserved; the shared `CLIENT_ORIGIN` and `VITE_API_URL` entries were narrowed to Production, with separate Preview entries added. Production `MONGODB_URI` and production database records were not changed. No MongoDB connection was made from this workspace; the observed connection attempt came from the deployed Preview backend. No migration or index creation occurred. The user subsequently approved pushing the feature branch to `main`; that Git operation is expected to trigger the connected frontend and backend Production deployments. The only Vercel configuration writes were the two URL/origin variable scope updates described above.
