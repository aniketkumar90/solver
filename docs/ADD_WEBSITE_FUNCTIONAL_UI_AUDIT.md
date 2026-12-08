# SOLVER Add Website Module — Functional and UI/UX Audit

**Audit date:** 2026-12-08
**Reviewed revision:** `979c9b0` on `main`
**Status:** **PARTIAL — implementation review complete; production-quality completion is not verified.**
**Implementation changes:** None. This audit report is the only file created by this audit.

## Executive summary

The Add Website module is connected to authenticated Express APIs. The backend contains owner-scoped website/environment queries, role checks, URL/SSRF protections, lifecycle endpoints, a durable setup-task model, and soft removal that retains SOLVER records and does not modify the external website. Existing backend tests exercise important validation, authorization, lifecycle, and retry paths.

The current tests do not prove database persistence or browser workflows: backend route tests replace Mongoose model methods and HTTP checks with fakes, while frontend tests assert source strings rather than render and interact with the wizard. There is no browser automation dependency configured. No non-production database or test account was used during this audit, and no live website was contacted. Consequently, persistence-after-refresh and visual behavior across actual desktop/tablet/mobile viewports remain unverified.

Two concrete UI defects were found: creating a disabled environment reports that verification was refreshed even though the backend skips verification, and website-list request races can show stale results while failed loads are presented alongside a misleading empty state. The Add Website setup continuation also depends on wizard component memory: the page does not reload the saved task after refresh/navigation, even though a GET task endpoint exists.

## Feature audit

| Area | Status | Evidence and limits |
|---|---|---|
| Add Website wizard | **PARTIAL** | `client/src/App.jsx` posts to `POST /api/websites`, displays the saved response and offers bounded continuation. The server validates input and creates Website/Environment/SetupTask records. Existing setup tests cover retry/idempotency and timeout paths using stubbed model methods. The wizard state is not restored after refresh; UI validation and interaction are not browser-tested. |
| Existing Website list | **PARTIAL** | `client/src/WebsiteList.jsx` calls `GET /api/websites` with search, state, page and limit; it has loading and error text plus lifecycle filtering/pagination. Tests only inspect source contracts. Search fires on every keystroke with no cancellation/debounce; overlapping responses can replace newer results. On request failure, the error and “No websites found” empty state can appear together; no retry control is provided. |
| Website details | **PARTIAL** | User details call `GET /api/websites/:websiteId/connection`; Super Admin details call `GET /api/admin/connectors/:websiteId`. The routes return tenant-scoped website, verification, discovery, pages and activity. Failure rendering and interactive behavior have not been exercised in a browser or against a database. |
| Edit Website | **PARTIAL** | `PATCH /api/websites/:websiteId` validates fields, preserves detected technology separately from configured technology, normalizes/rechecks a changed production URL, and logs activity. Existing route tests use model stubs; save-after-refresh has not been checked against persistent storage. |
| Production/Staging/Development | **PARTIAL** | `WebsiteEnvironment` supports the three keys, scoped to owner and website. Backend prohibits disabling/removing Production; the UI also hides Production Delete and its disable toggle. These safeguards have unit/route coverage, not a real database/browser verification. |
| Add/Edit/Remove Environment | **PARTIAL** | UI maps to `POST`, `PATCH`, verification `POST`, and soft-removal `DELETE` environment routes. Route validation, Viewer denial, and Production protection are covered with stubbed models. **Confirmed defect:** adding a disabled Staging/Development environment still labels the button “Save and verify”; after save the UI says verification was refreshed, but the backend only calls verification when `enabled` is true (`App.jsx` environment manager; `routes.js` environment create handler). |
| Archive/Restore | **PARTIAL** | UI uses typed website-ID confirmation; routes mark records archived, cancel setup, and restore the website. Existing tests assert lifecycle transitions with model stubs. No real persistence or browser-confirmation test was run. |
| Remove Website | **PARTIAL** | Super Admin only. UI fetches a removal summary, requires the exact domain and calls a soft-remove route. Backend retains related records and explicitly reports `externalWebsiteDeleted:false`; it does not call external deletion APIs. Tests cover the handler with stubs. No database deletion or external mutation was performed in this audit. |
| Verification/status | **PARTIAL** | Backend performs bounded public GET checks with redirect/DNS/private-address defenses and stores verification results; authorized ownership proof requires a real token file. Test HTTP clients are mocked. No connected external website was queried. |
| Search/filter/pagination | **PARTIAL** | UI and API parameters exist for active/archived/removed, search and 20-item pages. No component-level test verifies filtering, navigation, query races, or refresh behavior. |
| Tenant/role security | **PASS at code/unit-test level; live data isolation unverified** | Non-Super-Admin website queries use `{websiteId, owner}`; writes require Website Manager or Super Admin; Viewer writes are rejected; removal is Super Admin-only. Existing tests assert filters and route behavior with stubbed user/model methods. No real two-tenant database test was run. |
| External website safety | **PASS at code/unit-test level** | Website removal only changes SOLVER state and preserves records; no external deletion connector is invoked. URL checks reject loopback/private destinations and revalidate redirects. Network tests use injected fake requests, so live reachability is not asserted. |

## API action map

- Create website: `POST /api/websites`
- Read list/details: `GET /api/websites`; `GET /api/websites/:websiteId/connection`; Super Admin detail `GET /api/admin/connectors/:websiteId`
- Setup task: `GET /api/websites/:websiteId/setup-task`; continuation `POST /api/websites/:websiteId/setup-task/continue`; worker `GET|POST /api/internal/website-setup/worker`
- Verify/discover: `POST /api/websites/:websiteId/verify`; `POST /api/websites/:websiteId/discover`
- Environment CRUD/status: `GET|POST /api/websites/:websiteId/environments`; `PATCH|DELETE /api/websites/:websiteId/environments/:environmentId`; verification `POST /api/websites/:websiteId/environments/:environmentId/verify`
- Website edit/archive/restore: `PATCH|DELETE /api/websites/:websiteId`; `POST /api/websites/:websiteId/restore`
- Removal: Super Admin `GET /api/websites/:websiteId/removal-summary`; `DELETE /api/websites/:websiteId/remove`
- Super Admin list/status: `GET /api/websites?state=...`; `PATCH /api/admin/websites/:websiteId/status`

## Confirmed gaps and risks

1. **Setup continuation is not recoverable through the UI after leaving the wizard.** `GET /websites/:websiteId/setup-task` exists, but no Add Website or Website Details UI calls it. `continueSetup()` relies on in-memory `result` and `task`, so refresh/navigation removes the Continue action. A durable task can therefore remain pending until a worker runs; the normal user has no visible task-status/retry control in the website details screen.
2. **Disabled environment success copy is inaccurate.** The UI calls a new environment “Save and verify” and reports refreshed verification even when `enabled:false`; the backend intentionally skips checks for disabled environments.
3. **Website list can render stale/misleading state.** Search requests are issued for each keystroke without abort/debounce or response-order protection. A failed list request leaves an error but also falls through to the empty list state; there is no retry button.
4. **Encoding corruption is present in user-visible copy.** `client/src/App.jsx` contains mojibake sequences in multiple lines, including website detail and environment status areas; these can render broken punctuation/characters. The audit found occurrences in lines 6, 8-9, 13, 15, 33, and 74-79. This is broader than Add Website but affects its detail screen.
5. **Visual/accessibility review is incomplete.** Responsive CSS exists for narrow screens and tables scroll horizontally, but no authenticated browser session or screenshot/browser automation was available. Dialog focus trapping, Escape handling, focus restoration, and actual tablet/mobile layouts were not validated.
6. **Production database constraints are unverified.** Schema indexes and an explicit migration exist, and migration tests use a fake database. This audit did not connect to any database or run a migration; the deployed database's active indexes and persistence behavior remain unknown.

## Existing test/build evidence

Ran on the reviewed code before this report was created:

- Backend suite: **83 passed, 0 failed**.
- Client suite: **5 passed, 0 failed**.
- Client production build using `npm run build -- --configLoader runner`: **passed** (Vite transformed 1,652 modules).

Evidence limitation: frontend tests in `client/tests/website-management.test.js` check source-string contracts, not user interactions. Backend environment/lifecycle tests monkey-patch Mongoose model functions and inject fake HTTP clients. These results verify tested logic paths, not persisted production behavior or a complete end-to-end workflow.

## Exact files proposed for the next implementation step

1. `client/src/App.jsx` — restore setup task/status on details load and after refresh; make Continue/retry available; correct disabled-environment labels and success feedback; repair mojibake in the module.
2. `client/src/WebsiteList.jsx` — debounce or cancel search requests, ignore stale responses, separate load errors from empty results, add retry.
3. `client/src/style.css` — refine/responsively validate lifecycle tables, environment rows and confirmation dialogs; add accessible focus/keyboard states if missing.
4. `client/tests/website-management.test.js` — replace/augment source-string checks with component interaction tests for wizard, forms, confirmation, pagination and failure states.
5. `server/tests/website-environments.test.js` and `server/tests/website-setup-tasks.test.js` — retain fast unit tests and add integration tests against an isolated disposable test database for persistence, tenant separation, and resume after reload/API re-read.
6. `client/package.json` (and lockfile only if approved) — add a browser test harness only if the project chooses to support browser-level end-to-end testing.
7. `docs/ADD_WEBSITE_IMPLEMENTATION_REPORT.md` — update implementation status after approved fixes and real isolated-environment verification.

No source files, environment variables, databases, or websites were modified during this audit. No migrations, push, or deployment were performed as part of this audit. Production database identity/indexes and authenticated visual flows remain unverified.

## Recommended step-by-step implementation order

1. Fix setup task recovery and truthful environment verification feedback.
2. Fix list request ordering/error/empty states and visible text encoding.
3. Add rendered UI interaction coverage for Add/Edit/Archive/Restore/Remove and environment CRUD.
4. Use a confirmed isolated test database for API persistence and two-tenant checks; do not point tests at Production.
5. Run browser review at desktop, tablet, and mobile sizes, then repeat all backend/client suites and builds.

**Audit stop:** Findings are provided for review. No implementation work has started.

## Add Website implementation phase 1 — 2026-12-08

**Status: IMPLEMENTED LOCALLY; persistence/browser verification remains PARTIAL.** The four confirmed functional issues from this audit were addressed. No Production database, Production environment variable, connected website, deployment, or Git remote was changed.

### Exact fixes

1. **Wizard and setup-task recovery** — `client/src/App.jsx` now stores the per-user setup pointer and unfinished form draft in `sessionStorage`; it stores no auth token or CMS credential. On return/refresh it reads the saved website through `GET /api/websites/:websiteId/connection` and its task through `GET /api/websites/:websiteId/setup-task`, restoring step 5 or the saved draft step. The task is never re-created during resume. The idempotency key remains attached to the draft; if a create request has an uncertain network/server failure, the inputs are locked and retry reuses the unchanged request. The task view polls saved status while work or backoff is active. Completed, partial, failed, cancelled, and unavailable tasks have distinct terminal messaging; the Continue action is available only when the backend says the task can be claimed.
2. **Expired task leases** — `server/integrations/website-connectors/setup-tasks.js` now returns a safe `canContinue` flag based on status, retry timing, and lease expiry. Atomic claims also recover legacy processing tasks with a missing/null lease. The authenticated worker query uses the same missing/null lease recovery cases. Claiming remains atomic and owner/website/task scoped.
3. **Environment status** — Added `server/integrations/website-connectors/environment-status.js`. API responses include a normalized `displayStatus`: disabled takes precedence over stale connection metadata; enabled + failed is Failed; enabled + connected with a verification timestamp is Verified; all other enabled records are Pending. Disabled records are returned with `connectionStatus: disconnected` while retaining their verification history. `client/src/App.jsx` uses the same status rules and no longer shows a positive verification message for disabled environments; labels and notices reflect whether a check actually ran and its result.
4. **Website search and lifecycle listing** — `client/src/WebsiteList.jsx` now debounces search, aborts superseded requests, ignores out-of-order responses, and separates loading, empty, and error states. Errors have a Retry action; search empty states offer Clear search; page is reset when search/filter changes and corrected if the result count shrinks. Archive/removed filters remain role-gated, including Super Admin restore for removed records. Responsive pagination controls were added in `client/src/style.css`.
5. **Text encoding** — Repaired the corrupted character sequences across `client/src/App.jsx`; the website list text remains correctly encoded. The Vite build completed without encoding warnings.

### Files changed

- `client/src/App.jsx`
- `client/src/WebsiteList.jsx`
- `client/src/website-module.js` (new)
- `client/src/style.css`
- `client/tests/website-management.test.js`
- `server/integrations/website-connectors/environment-status.js` (new)
- `server/integrations/website-connectors/routes.js`
- `server/integrations/website-connectors/setup-tasks.js`
- `server/tests/environment-status.test.js` (new)
- `server/tests/website-environments.test.js`
- `server/tests/website-setup-recovery.test.js` (new)
- `server/tests/website-setup-tasks.test.js`

### Regression tests and build evidence

- Backend `npm test`: **88 passed, 0 failed**. Added checks cover status normalization, disabled status overriding stale Connected metadata, setup-task reload authorization/tenant scope, eligible expired/missing leases, retry timing, and terminal task states.
- Client `npm test`: **9 passed, 0 failed**. Added checks cover session draft/pointer round trips, malformed/unavailable storage, no credential fields in saved draft data, environment status normalization, and stale request generations.
- Standard client `npm run build`: **failed in the local workspace sandbox** because esbuild could not read parent directory `../../../..` while loading `vite.config.js` (`Access is denied`).
- Supported fallback `npm run build -- --configLoader runner`: **passed**, Vite 6.4.6, 1,653 modules transformed.

### Verification limits and remaining work

- The workspace has no confirmed isolated non-Production MongoDB test database configured. The new API recovery test runs Express and authentication but stubs Mongoose lookups. Existing website CRUD tests also stub model methods and HTTP; therefore persistence against MongoDB, refresh across an actual browser, and two-tenant persisted data separation were **not** exercised. Production was not used as a test database.
- Browser automation is not configured in the client project, and no authenticated browser session was available. Responsive behavior was improved in CSS but not visually inspected at real desktop/tablet/mobile sizes. The client tests remain unit/source-contract tests rather than full rendered E2E workflows.
- The default Vite build failure is consistent with this restricted local workspace; the config-loader fallback passes. A hosted CI/Preview build should confirm the standard command in an unrestricted runner before considering the build path fully verified.
- No migration/index operation, live website request, Production data change, environment-variable edit, push, or deployment was performed in this phase.

**Phase 1 outcome:** all four targeted code defects have local fixes and regression coverage. Full production-quality completion is **not claimed** until an isolated persistent test database and browser-level workflow review are available.

## Add Website Phase 2 — browser verification and UI/UX review — 2026-12-08

**Status: BLOCKED for browser and database evidence; automated local suites pass.** I did not claim the requested real-browser or persistent-database workflows passed.

### Environment and safety checks

- No frontend/backend local listeners were running at the start of review.
- Neither project declares Playwright, Cypress, Puppeteer, or another browser automation dependency; no Chrome, Edge, Firefox, or Chromium executable is available in this workspace. There is no browser-control tool in this session. Therefore, actual rendered interactions, screenshots, desktop/tablet/mobile visual inspection, and the requested workflow sequence could not be performed. **No screenshots were captured.**
- The only local `server/.env` MongoDB URI explicitly selects database `solver`. It does not select the dedicated `solver_preview` database. I did not connect to it, start the backend with it, or run any persistence test because its isolation from Production is not confirmed. No database records or external websites were touched.
- Environment inspection printed variable names only. No secret values, URI, host, credentials, or tokens were printed.

### Requested workflow evidence

The following browser workflows remain **NOT RUN / BLOCKED**, rather than passed: create through the wizard; leave and resume; refresh recovery; list/details; website edit; add/edit/verify/disable/re-enable/remove Staging and Development environments; disabled status display; archive/restore; exact-domain removal confirmation; search, filters, pagination, and rendered API-failure states. No live persistence, duplicate-prevention, retention, or multi-tenant database behavior was tested in this pass.

### Automated verification actually run

- Backend `npm test`: **88 passed, 0 failed**. These are automated tests, including route/auth, owner scoping, task recovery and environment status tests; model-dependent cases use stubs and are not MongoDB persistence evidence.
- Client `npm test`: **9 passed, 0 failed**. These are Node tests and source/helper contracts, not rendered browser interactions.
- Standard client `npm run build`: **failed** because esbuild could not read the workspace parent directory (`Access is denied`) while loading `vite.config.js`.
- Supported local fallback `npm run build -- --configLoader runner`: **passed**, Vite 6.4.6, 1,653 modules transformed.
- `git diff --check`: **passed**.

### UI/UX findings and remaining requirements

Because no browser renderer was available, this review found no visually confirmed defect and made no speculative UI changes. Responsive CSS and loading/error/empty/status states have automated/source-level coverage only; alignment, contrast, input visibility, dialogs, overflow, and touch usability remain unverified at all requested viewport sizes.

To finish this phase safely, provide an isolated test database configuration that explicitly targets `solver_preview` (and confirm the account is authorized for that test database), plus a browser-capable local environment with a supported browser. Then run the full workflow against that isolated database, capture screenshots at desktop/tablet/mobile sizes, and record actual API/database outcomes. Do not use the current local `solver` database as a substitute.

No code, test, environment, database, external website, deployment, or Git push was changed/performed for this Phase 2 review; only this audit report was updated.

## Phase 2 test environment preparation — 2026-12-08

**Status: browser tooling prepared; browser CRUD and database operations remain blocked by the unverified Preview database configuration.**

### Browser tooling

- Installed the locally cached Playwright **1.64.0** package and its required `playwright-core` dependency as client development dependencies; no unrelated package was added. Playwright successfully launched the already-installed local Chrome in headless mode and opened only `about:blank`. Edge is also installed. No Playwright-managed browser download was performed.
- Added `client/e2e/add-website-workflow.mjs`, a real-browser workflow script for wizard Add, details Edit, Staging/Development CRUD and verification, disabled status, archive, restore, and Super Admin exact-domain removal checks. It uses only `.invalid` example hosts, captures screenshots when run, and loads credentials/configuration only from `server/.env.test`. It has **not** been run. `client/e2e/test-config.js` gates it on the verified test database configuration and local-only API/frontend targets.
- Browser scenario checklist for future expansion/run: navigate away/refresh during setup and verify task recovery and no duplicate; verify list/search/filter/pagination and API failure UI; repeat key screens at desktop/tablet/mobile widths. These remain unexecuted.
- Browser scenario checklist for the next verified run: (1) create website through wizard; (2) navigate away and return; (3) refresh/resume without duplicate; (4) complete and find list entry; (5) open/edit/save details and refresh; (6) create Staging and Development; (7) edit and verify each; (8) disable/re-enable and confirm disabled is never Verified; (9) remove optional environment; (10) archive/restore; (11) validate exact-domain confirmation and cancel/confirm in test data; (12) search/filter/page through results; (13) force API error and inspect recovery UI. Repeat key pages at desktop, tablet, and mobile widths and capture screenshots. Run these only after the database gate below passes.

### Local startup and API routing

- Backend ordinary development (not approved for test CRUD because its fallback/local configuration can select `solver`): `npm run dev --prefix server`.
- Guarded isolated test backend: copy `server/.env.test.example` to `server/.env.test`, configure it only after verifying the dedicated Atlas Preview URI and restricted database role, and set the two confirmation fields to `true` only after that verification. Then run `npm run dev:test --prefix server`. The runner reads only `.env.test`, refuses Vercel/Production, requires database path `solver_preview`, and binds only to `127.0.0.1`.
- Guarded test frontend: run `npm run dev:test --prefix client`. It reads and validates the same `server/.env.test`, then starts Vite at localhost:5173 with only `VITE_API_URL=http://localhost:4000/api` passed to the frontend process. No client `.env.local` file is used; `client/src/api.js` is wired to this value.
- With both servers running and the isolated credentials verified: `npm run test:e2e --prefix client`. This script will run actual browser CRUD workflows and persist test records, so it remains unrun until the database gate is passed.

### Database isolation and guard

- Current local `server/.env` target is `solver`; it was not reused. No verified `solver_preview` URI or Atlas confirmation that the test DB user is limited to `solver_preview` is available in the workspace. Therefore the test backend has not been started and no connection, migration, index creation, or database write was attempted.
- Added `server/test-environment-safety.js`, `server/dev-test.js`, and `client/dev-test.js`. The backend runner clears inherited DB/auth values and reads only `server/.env.test`; both local runners refuse unsafe targets and Production/Vercel. The frontend runner passes only the local API URL to Vite, not MongoDB/JWT/E2E credentials.
- The guard was exercised with a temporary `server/.env.test` selecting the existing `solver` database and false confirmation flags. Backend and frontend test startup both exited with `ISOLATED_PREVIEW_DATABASE_REQUIRED` before a connection/browser launch. The temporary file was removed. No confirmation was changed to true.
- The guard and browser preflight require `PORT=4000`, `CLIENT_ORIGIN=http://localhost:5173`, and `VITE_API_URL=http://localhost:4000/api`. The test environment example contains empty credentials and both isolation flags set to `false`. No actual `server/.env.test` was created.
- Added ignored `.env.*` handling with example-file exceptions and ignores for browser screenshots/results. Example templates contain no credentials.

### Validation actually performed

- Added unit tests for rejecting the existing `solver` database, Production/Vercel runtime, missing target, unconfirmed database role, and remote API/origin targets. These tests only parse configuration and do not open a MongoDB connection.
- Backend `npm test`: **94 passed, 0 failed**.
- Client `npm test`: **9 passed, 0 failed**.
- Client `npm run build -- --configLoader runner`: **passed**, 1,653 modules transformed.
- Playwright Chrome launch smoke check: **passed**, `about:blank` only. The workflow script itself was not run.
- Local-only environment guard check: **passed** for both server and client runners against the unsafe `solver` target; both exited before connection. Confirmation flags remain `false`/unset in the sample.
- No browser CRUD workflow, screenshot, DB health check, database read/write, destructive operation, migration, or index command was run. Phase 2 browser/persistence verification remains **BLOCKED** pending the verified Preview URI and Atlas role confirmation.

### Exact remaining Atlas verification requirements

1. Provide the dedicated MongoDB URI through the local ignored `server/.env.test` file only; it must explicitly select `solver_preview`. Do not use the `solver` URI.
2. Have an Atlas administrator verify that the database user is restricted to the `solver_preview` database and has only the read/write role needed for the test workflows. URI path alone does not prove that privilege boundary.
3. Only after that independent verification, set `SOLVER_TEST_DB_ISOLATION_CONFIRMED=true` and `SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW=true` manually in `server/.env.test`. The tools never set these flags automatically.
4. Configure a local JWT secret (at least 32 characters), a test Website Manager account, and a separate test Super Admin account in `server/.env.test`. These app accounts must belong only to the isolated Preview database; the Super Admin account is needed for the Remove workflow.
