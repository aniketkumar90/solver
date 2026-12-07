# Phase 2 completion report

Date: 2026-12-07

## Result

Phase 2 implementation checks are complete, but a fresh Atlas-backed confirmation is still outstanding. The mocked Phase 2 suite passes. The live check was attempted after the final changes, but stopped before running any API checks because DNS resolution for the configured MongoDB Atlas SRV record timed out (`querySrv ETIMEOUT _mongodb._tcp.cluster0.eesmfyz.mongodb.net`). No conclusion from that failed run should be read as an API failure.

The project owner reported that the live WordPress.org connector test and Atlas-backed API tests had succeeded before this final review. Those results are noted as prior results; the latest implementation changes could not be rechecked against Atlas in this environment.

## Checks

- `cd server && npm test`: **pass**, 13 tests, 0 failures.
- `node --check` on connector routes, models, and the live verification script: **pass**.
- Five-page live-test cap: configurable with `SOLVER_TEST_MAX_PAGES` (integer 1–40, default 5). The API accepts `maxPages` 1–40; discovery defaults to 20 and clamps to 40. The live script now checks that returned page count respects the configured value.
- Sitemap persistence: discovery copies `output.sitemapUrls` onto the `WebsiteDiscovery` record. The live script now compares the API result with the stored MongoDB record; this assertion awaits a successful Atlas-backed rerun.
- Ownership state: token issuance initializes `verifiedAt` to null. Owner and admin connection views report `pending` and `authorized: false` until the live HTTPS proof endpoint succeeds. Failed proof does not set verification state. The verifier only sets `verifiedAt` after the real HTTP proof succeeds. Mocked utility tests do not write to website or token records.
- Phase 1: Phase 2 live smoke script still covers registration, login, user dashboard, super-admin login/dashboard, and tenant isolation. The user-reported successful Atlas-backed run included API checks. The latest attempted rerun failed during Atlas DNS lookup before these checks could run. No Phase 1 application files were changed in this review.

## Completion gate

Rerun `cd server && SOLVER_RUN_LIVE_CONNECTOR_CHECKS=yes node scripts/verify-phase2-live.js` when Atlas DNS/network access is available. This will exercise the configurable page cap, persisted sitemap URL comparison, pending ownership state before and after absent proof, revocation, and the Phase 1 smoke checks, then clean up its temporary users and website records. Do not start Phase 3 until that rerun passes.

## Follow-up DNS and network diagnosis

The documented live command was retried on 2026-12-07. It again stopped before connecting to MongoDB or running any API checks: Node reported `querySrv ETIMEOUT` for `_mongodb._tcp.cluster0.eesmfyz.mongodb.net`.

The configured hostname is `cluster0.eesmfyz.mongodb.net`. Windows `Resolve-DnsName` successfully returned three SRV records, targeting `ac-gmogj3y-shard-00-00.eesmfyz.mongodb.net`, `ac-gmogj3y-shard-00-01.eesmfyz.mongodb.net`, and `ac-gmogj3y-shard-00-02.eesmfyz.mongodb.net`; each target resolved. TCP connectivity to all three targets on port 27017 failed. Node's DNS resolver still timed out on the SRV query, so resolver behavior is inconsistent across these checks, and Atlas connectivity is not restored. No API tests ran in this retry. No application code was changed.

## Backend Atlas diagnostic capability

Added `GET /api/admin/system/atlas-diagnostics`, protected by the existing authentication middleware and restricted to `super_admin`. It uses the existing Mongoose connection and configured MongoDB URI; it does not open a second pool. The server reports driver connection state, Node SRV resolution, shard hostname resolution, bounded TCP checks to the SRV ports, an authenticated MongoDB `ping`, and insert/read/delete of a uniquely identified temporary document in the dedicated `solver_diagnostic_checks` collection. The diagnostic removes only its own probe record and never touches user collections. Individual operations have bounded timeouts.

The API response contains only check statuses, elapsed times, fixed safe messages, and actionable failure categories. Server logs include internal DNS/TCP details and error codes for operator diagnosis; URI credentials and raw exception messages/stacks are excluded. The Super Admin dashboard now has a System Health link/card and page showing last checked time, total duration, per-check status, and failure guidance. No MongoDB access was added to React.

Added mocked tests for unauthenticated and non-admin denial, SRV and shard DNS failures, DNS timeout, TCP failure, authenticated ping success/failure, and safe read/write probe behavior. These tests use fakes and did not contact or modify production Atlas. `cd server && npm test`: **pass**, 20 tests, 0 failures. The client production bundle built successfully with `npx vite build --configLoader runner` after the default Vite config bundler hit a sandbox access error.

This capability is implemented locally but has not been deployed or run against the live Atlas connection. **Connectivity is not verified as restored.** A successful authenticated ping from the deployed Super Admin endpoint is still required before claiming live connectivity. Phase 3 remains unstarted.

## Vercel compatibility engineering

The Express route and middleware definitions were moved intact from the former combined startup file into `server/app.js`, which exports `createApp()` and the default reusable Express app. `server/index.js` is now the Vercel entry and default-exports the app without listening or opening a database connection during module initialization. `server/dev.js` is the local-only startup; `npm run dev` and `npm start` invoke it, and it is the only file that calls `app.listen()`.

`server/database.js` supplies a module-scoped connection manager. It returns the existing connected Mongoose default connection, shares an in-flight connection promise among concurrent cold requests, and retries after a rejected connection. Connection and server-selection timeouts are 8 seconds. The `/api` middleware awaits this connection before routing. `MONGODB_URI` remains the production setting; a localhost fallback remains for non-production local development, while production fails closed if the setting is missing.

Separate deployment roots are configured for the monorepo: `server/vercel.json` sets a 60-second maximum for the Express function, and `client/vercel.json` sets the Vite build command/output directory and SPA fallback. Deploy these as separate Vercel projects with Root Directory `server` and `client`, respectively. Required Vercel environment variables are the existing names `MONGODB_URI`, `JWT_SECRET`, and `CLIENT_ORIGIN` for the server, and `VITE_API_URL` for the client. Values must be set in the Vercel project dashboard; none are embedded in source.

Added serverless tests for import-time initialization without a listener or database connection, API health and authentication behavior, connection reuse across concurrent and subsequent calls, and connection retry after failure. Atlas diagnostic tests remain fully mocked. Latest checks: `cd server && npm test` **pass, 24 tests, 0 failures**; `cd client && npx vite build --configLoader runner` **pass**. The normal `npm run build` command was also attempted but esbuild could not access the Vite config under the local workspace sandbox; the runner-based build completed successfully.

No deployment was performed and no production database was contacted. Live Atlas connectivity remains unverified until the deployed diagnostic reports a successful authenticated ping. Manual Vercel project creation/linking, production environment-variable configuration, and Atlas network access configuration remain required. Phase 3 remains unstarted.
