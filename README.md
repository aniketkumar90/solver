# SOLVER

SOLVER is a Phase 1 foundation for multi-website SEO operations. The client and API run independently. Website registration creates persistent, owner-scoped website and environment records; actual SEO crawling, Google integrations, scheduled workers, analytics, and password-reset email delivery are intentionally not represented as live features.

## Requirements

- Node.js 20 or newer
- MongoDB 6 or newer, local or hosted
- npm

## Local setup

1. Copy `server/.env.example` to `server/.env`; set `MONGODB_URI`, a long random `JWT_SECRET`, and a strong `ADMIN_PASSWORD` (at least 16 characters). Set `CLIENT_ORIGIN=http://localhost:5173` for local development.
2. Initialize the first administrator: `cd server && npm install && npm run seed:admin`.
3. Start the API in one terminal: `cd server && npm run dev`.
4. Copy `client/.env.example` to `client/.env`, then start the client in another terminal: `cd client && npm install && npm run dev`.
5. Open `http://localhost:5173`. Use the initialized administrator for the admin panel; create ordinary accounts through registration.

For production, use HTTPS, restrict `CLIENT_ORIGIN`, keep `.env` out of source control, use a managed MongoDB with network access restricted to the API, and rotate the JWT secret appropriately. There is no default admin credential.

## API

All endpoints are prefixed by `/api`. Authenticated routes accept `Authorization: Bearer <token>`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | Public | API and MongoDB connection state |
| POST | `/auth/register` | Public, rate limited | Create website-manager account |
| POST | `/auth/login` | Public, rate limited | Login and issue JWT |
| POST | `/auth/logout` | Authenticated | Acknowledge client-side token logout |
| GET | `/auth/me` | Authenticated | Current account |
| POST | `/auth/forgot-password` | Public, rate limited | Privacy-preserving setup-required response; delivery/reset tokens need a configured mail service |
| GET | `/dashboard` | Authenticated | Scoped real website, issue, job, activity counts and recent records |
| GET | `/websites?page=&limit=&search=` | Authenticated | Paginated website list; tenant scoped except super admin |
| POST | `/websites` | website_manager, super_admin | Reachability check and website/environment creation |
| GET | `/websites/:id` | Authenticated | Website details, settings, and audits; owner scoped except super admin |
| GET | `/admin/users?page=&limit=&search=&role=&status=` | super_admin | Paginated user management |
| PATCH | `/admin/users/:id` | super_admin | Set allowed role or active status; protects last active super admin |
| PATCH | `/admin/websites/:id/status` | super_admin | Suspend or reactivate website; logs action |
| GET | `/admin/logs?page=&limit=` | super_admin | Paginated system activity |

Validation errors return HTTP 400, unauthenticated requests 401, forbidden role access 403, and missing/duplicate records 404/409. Unknown server errors are returned without internal details.

## Data model

Mongoose models live in `server/models/index.js`: User, Website, WebsiteSetting, WebsitePage, SeoAudit, SeoIssue, DateRecord, DateSource, GscMetric, Ga4Metric, KeywordHistory, UpdateHistory, ContentVersion, AutomationJob, Backup, Notification, and SystemLog. Tenant data has owner and websiteId fields; user-facing queries filter by the authenticated owner. Website IDs are unique. Collections use timestamps and relevant indexes. The environment stores connector setup state, SEO settings, and automation disabled by default.

## Phase 1 boundaries

- Website reachability uses a bounded HTTP HEAD request; it does not authorize SOLVER to manage a site.
- Technology detection remains `Unknown` until a connector/discovery phase is implemented.
- SEO/audit/analytics screens show empty/setup-required states. No metrics are fabricated.
- Automation records can be modeled and inspected, but no scheduler or worker is active.
- Forgot-password acknowledges requests without revealing account existence, but a mail provider and reset-token workflow must be configured before password reset can complete.
- Logout removes the browser-held JWT. JWT revocation/refresh infrastructure is not included.

## Phase 2 website connections

The generic connector is read-only and fetches public HTTP(S) pages. It blocks private/reserved IPs and non-standard ports, resolves and pins DNS per request, checks each redirect, limits response bytes/timeouts/redirects, runs one request at a time per host, honors robots.txt, and caps discovery at 40 pages (20 by default). Technology is recorded only when its response signals meet a confidence threshold; otherwise it remains `unknown`.

An optional domain-control token is available for HTTPS websites. The owner places the one-time token at `/.well-known/solver-verification.txt`, then asks SOLVER to verify it. The token is high-entropy and only its SHA-256 hash is persisted; its scope is `public:read`. It does not authorize content modification. WordPress/PHP/React provider-specific private API connectors are not implemented yet.

Read [docs/CONNECTORS.md](docs/CONNECTORS.md) for the connection API, scope, security behavior, and limits. Run connector tests with `cd server && npm test`.

## Implemented Platform Modules (Vault, Provider Connections, Content Proposals, Analytics & Automation)

- **Credential Vault:** AES-256-GCM envelope encryption (`server/integrations/website-connectors/security/credential-vault.js`), scoped metadata APIs (`server/routes/website-credentials.js`), `disable`/`enable`/`rotate`/`revoke`/`delete` lifecycle, duplicate-safe index migration (`server/scripts/migrate-credential-indexes.js`), and masked UI (`client/src/CredentialVault.jsx`).
- **Provider Connections & Read-Only Verification:** `SafeApiHttpClient` (`server/integrations/website-connectors/security/safe-api-http.js`), `ProviderRegistry` with 7 adapters (`solver_connector`, `custom_rest`, `custom_graphql`, `wordpress`, `shopify`, `wix`, `webflow`), capability matrix (`WebsiteCapabilityGrant`), OAuth PKCE/state scaffold, and `client/src/WebsiteConnections.jsx`.
- **Content Proposals, History & Rollback:** `ContentChangeProposal` & `ContentOperation`, deterministic SEO-to-proposal generator (`server/seo/optimizer.js`), action-bound approval, remote revision conflict detection, idempotent apply, `Backup`/`ContentVersion`/`UpdateHistory`, compensating rollback (`server/routes/content-proposals.js`), and `client/src/ContentWorkspace.jsx`.
- **Analytics, Quotas, Automation & Monitoring:** Real GSC/GA4/Keyword import & overview (`setup_required` when empty), infrastructure quotas, explicitly permitted `AutomationJob` execution, `Notification` alerts (`server/routes/analytics-automation.js`), and `client/src/AnalyticsAutomationPanel.jsx`.
- **Verification Scope:** All server and client unit/integration tests pass using mocked Mongoose/HTTP doubles and local loopback HTTP servers. Live `solver_preview` MongoDB persistence remains unrun because `server/.env.test` is not yet configured with an isolated `solver_preview` URI.

## Project layout

- `client/` React, Vite, Tailwind, Router, Axios, Recharts, Lucide
- `server/` Express, MongoDB/Mongoose, JWT auth, role and tenant middleware
- `server/scripts/create-admin.js` secure environment-based initial admin creation
- `docs/` implementation and database notes
