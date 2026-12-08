# SOLVER Final Architecture Plan

**Status:** Revised proposal for approval. This document consolidates the current Phase 1–3 architecture reports and the proposed multi-website, Connection Vault, multi-technology connector, and CMS content-management direction. The first authorized integration is a custom React website only after its actual backend and API are inspected. No implementation or production changes are included.

## 1. Executive design

SOLVER remains one multi-tenant application. A customer can add many websites from the dashboard without creating a backend, deployment, or code change for each site. Website count is constrained by the plan's published resource quotas and actual infrastructure capacity, not a hard-coded limit of three or four sites.

Every website has a generated unique `websiteId` and separate owner-scoped settings, crawl/discovery records, SEO audits/issues/recommendations, connector records, environments, credentials, permissions, and content history. All records are queried through the existing website ownership check. Super Admin may operate across tenants through explicitly privileged, audited routes.

Technology discovery is evidence, not a connector grant. Frontend framework, backend/runtime, database, hosting, and CMS are separate fields. A React site does not imply Node.js, a particular database, or a CMS. The existing shared SEO analyzer continues to consume read-only page snapshots regardless of the technology used to serve them. Authorized CMS operations are separate adapters and require an explicit, verified connection.

The Connection Vault stores website/environment-specific values in MongoDB only as envelope-encrypted ciphertext. Vercel project variables remain for platform-level configuration (for example, MongoDB connection setup and KMS access), never as the dynamic store for every customer's site credentials.

## 2. Existing architecture and current state

Inspected current source and the existing `PHASE2_COMPLETION_REPORT.md`, `PHASE2_LIVE_VERIFICATION_REPORT.md`, `PHASE3_IMPLEMENTATION_REPORT.md`, `DATABASE.md`, `CONNECTORS.md`, and `API.md`.

- The backend is Express on Vercel, using a reusable app entry and a module-scoped Mongoose connection manager. The server function has a configured 60-second duration. The client and server are separately rooted Vercel projects.
- `Website` has a unique `websiteId`, owner, URL, connection status, and technology-detection fields. Website list APIs paginate; the website-creation endpoint does not impose a three- or four-site cap. Discovery is separately bounded to a page count.
- `WebsiteSetting` is per owner and website. Keep it for non-secret SOLVER settings; do not place CMS credentials or tokens in its mixed configuration document.
- `WebsiteConnector` currently has a unique-per-website constraint, is read-only by default, and records basic provider/status/permission information. It will need a compatible evolution for multiple providers and environments.
- `WebsiteConnection` stores connection attempts/status; `ConnectorActivity` and `SystemLog` record actions. Reuse and extend these rather than creating parallel connection-history/audit systems.
- `ConnectorToken` is a hashed, one-time domain-ownership proof with `public:read` scope. It is not a CMS credential and must remain separate.
- `GenericConnector` and the existing safe HTTP client provide public read-only verification, robots/sitemap/page discovery, and SSRF protections. `ConnectorManager` currently returns only this generic adapter. No CMS content read/write adapter is currently implemented.
- `ContentVersion`, `UpdateHistory`, and `Backup` exist as generic records, but do not yet provide the proposal, immutable before-image, approval, provider revision, and rollback lifecycle described here.
- The existing roles are `super_admin`, `website_manager`, and `viewer`. Website Manager access currently follows ownership; Viewer is read-only. Continue resolving site ownership server-side using the existing access-filter pattern.
- Phase 2 reports record live connector and Atlas checks, plus retained production audit entries. Phase 3 follow-up fixes have local test evidence. Production deployment and production verification are outside this plan.

### Technology dimensions

Represent these independently, each with `detected`, `configured`, `confidence/source`, and `lastVerifiedAt` where applicable:

| Dimension | Examples | Meaning |
|---|---|---|
| Frontend | React, Next.js, Angular, Vue, unknown | Rendering/UI technology only; not proof of backend or CMS. |
| Backend/runtime | Node.js, PHP, Laravel, Python, other, unknown | Runtime/API technology; not permission to access its database. |
| Database | MongoDB, PostgreSQL, MySQL, other, none/unknown | Informational unless a separately approved supported API requires it. No direct database credentials by default. |
| Hosting | Vercel, other known host, custom, unknown | Hosting/deployment metadata; does not grant host-account access. |
| CMS/content provider | WordPress, Shopify, Wix, Webflow, custom, none/unknown | A provider integration exists only after authorization and capability verification. |

React, Next.js, Angular, Vue, PHP, Laravel, Node.js, and Python are not all CMS providers. A site using one of these technologies may use any backend or external CMS. For such sites, generic public crawling remains available; authenticated management requires a documented, authorized API adapter or supported CMS connector.

## 3. Dynamic multi-website management

- Website creation is dashboard-driven, generates a stable unique ID, and creates isolated defaults for settings and public crawling. It does not create infrastructure per website.
- Pagination, indexed owner-scoped queries, retention, and bounded discovery/audit batches scale with the number of records.
- Do not add a fixed site-count limit. Apply transparent infrastructure-aware quotas to expensive dimensions: pages per discovery/audit, concurrent work per tenant, API call rates, encrypted storage, and retention. A subscription tier may define these limits; it must not present an infrastructure cap as an arbitrary product limit.
- Keep audit histories and connector capabilities site-specific. A user's other website, credential, setting, or audit must never be visible through a guessed ID.
- Website removal, transfer, and owner changes need a later lifecycle policy covering credential revocation, retention/export, and related records. Do not cascade-delete production audit history without explicit user policy.

## 4. Connection Vault data model

### Reuse and evolve existing models

| Existing model | Planned role |
|---|---|
| `Website` | Tenant root and technology profile. Add independent frontend/backend/database/hosting/CMS profile fields without inferring one from another. |
| `WebsiteSetting` | Non-secret SOLVER configuration only. |
| `WebsiteConnector` | Evolve from one connector per website to a provider connection scoped to website and environment. Keep connection status and verified capabilities, never token values. Add a compound unique key instead of its current unique `websiteId` key. |
| `WebsiteConnection` | Keep connection-test and authorization history; add connector/environment references and sanitized status categories. |
| `ConnectorToken` | Keep solely for ownership proof. Do not repurpose it for OAuth or CMS credentials. |
| `ConnectorActivity` / `SystemLog` | Reuse for credential, environment, authorization, approval, and connector events. Enforce redaction and tenant scoping; never store secret-bearing request/response data. |
| `ContentVersion`, `UpdateHistory`, `Backup` | Extend for CMS remote object identity, before/after versions, provider revisions, proposal/operation references, verification, and rollback state. |

### New model proposals

1. **`WebsiteEnvironment`** — owner, websiteId, environment key (`development`, `preview`, `production`), label, status, creation/update metadata. Compound unique index `(owner, websiteId, key)`. Create environments only when needed. They have no automatic inheritance or credential copying.
2. **`WebsiteCredential`** — owner, websiteId, environmentId, connectorId (optional for general integration variables), logical key/name, credential type, sensitivity, status, secret version, timestamps, last-tested timestamp/status, and encryption envelope fields. Secret fields include ciphertext, nonce/IV, authentication tag, wrapped DEK, KMS key reference/version, and algorithm. Never persist plaintext in a secondary field, MongoDB logs, or audit details. Compound indexes scope by tenant/site/environment; never make credential names globally unique.
3. **`ContentChangeProposal`** — owner, websiteId, environmentId, connectorId, remote content type/ID, exact proposed field diff, action, remote revision/hash, preview metadata, requester, expiry, state, and approval reference. Do not put credentials in snapshots.
4. **`ContentOperation`** — owner, websiteId, environmentId, proposalId, idempotency key, action, actor/approver, status, start/end timestamps, sanitized provider result category, remote revision, verification result, and rollback reference.

The model names are proposals, not code already present. Credential values are encrypted; safe metadata such as labels, type, status, dates, provider, and capability state can be queried without decrypting them.

## 5. Encryption and credential lifecycle

Use envelope encryption with an external KMS as the preferred production design:

1. Generate a random per-secret or narrowly scoped DEK.
2. Encrypt the value with authenticated encryption such as AES-256-GCM.
3. Wrap the DEK using a KMS-managed key; store only ciphertext and envelope metadata in MongoDB.
4. Keep KMS master keys outside MongoDB and source control. A server-side environment variable may contain a KMS key reference or credentials to access the KMS; a directly configured master key is a fallback only with a documented rotation and access-control procedure.
5. Decrypt only in backend memory after route authentication, role checks, website ownership resolution, environment/connector checks, and operation authorization. Pass connectors an allowlisted secret resolver, not a database model or unrestricted vault API.

Credential actions:

- **Add:** accept secret once over HTTPS; validate type/size/endpoint; encrypt before persistence; return masked metadata only.
- **Update/rotate:** write a new version, validate it if requested, atomically switch active version, then revoke the previous provider credential where supported. Never return the prior or new value.
- **Disable:** prevent new connector use immediately; preserve an audited disabled state.
- **Revoke/disconnect:** call the provider's official revocation operation when available, sanitize result, and disable local use even if remote revocation fails. Report the two outcomes separately.
- **Delete:** explicit user action, soft-disable first, then retention-aware purge. Deletion does not imply remote provider revocation; show that status.
- **Expiry:** record expiry metadata; refresh tokens only on the backend and only when the provider supports the flow. Handle invalid/revoked refresh credentials by pausing the connection and requiring reconnection.
- **Key rotation:** version KMS key references and rewrap DEKs. If decryption fails or KMS is unavailable, fail closed.

Encrypt all credential values and sensitive endpoint configuration. Reject URL user-info and secret query parameters; separate authentication from endpoint fields. Do not log secrets, passwords, OAuth codes/state, access/refresh tokens, Basic Authorization, or provider request headers.

## 6. Connector and capability architecture

Keep three paths separate:

1. **Public SEO crawl:** existing `GenericConnector` and SSRF-safe public GET behavior; always read-only.
2. **Authorized read connector:** official CMS/API authentication for permitted drafts, pages, products, terms, media, or metadata.
3. **Authorized mutation connector:** explicit proposal, preview, approval, write, verification, and rollback capability. This is independently declared per provider and operation.

Define a common interface with provider-specific capability discovery and explicit methods for `connect`, `test`, `listCapabilities`, `readContent`, `prepareChange`, `applyApprovedChange`, `verifyChange`, `rollback`, and `disconnect`. A provider may implement only a subset. Never expose a button or success state for an unsupported method.

### Connector implementation order

1. **Generic custom REST/GraphQL framework first.** It must be configuration-driven and allowlisted: named endpoints, HTTP methods, schemas, auth references, pagination rules, and explicitly declared read/write operations. Do not accept arbitrary user-supplied GraphQL mutation text or turn a URL into an unrestricted proxy. Require an API contract, validate each operation and response, and route all outbound calls through SSRF controls. Generic SEO remains read-only.
2. **First real integration: the user's custom React website.** Before configuring it, inspect the actual website, backend, API documentation/schema, authentication method, content model, and deployment setup. React is only the frontend signal; do not presume Node, a database, or a particular API. Build and verify only the endpoints and capabilities that the inspected backend actually supports. Keep the initial integration read-only until capability and authorization checks pass; draft writes follow only after Vault and proposal/preview gates are complete.
3. **WordPress next.** Implement WordPress.com OAuth and self-hosted WordPress REST/Application Password as separate modes, after the generic connector contract is exercised against the actual custom site.
4. **Shopify, Wix, Webflow, and other custom APIs** follow as separate adapters with their own official authorization and capability evidence.

Provider plan:

- **Custom React website (first real integration):** inspect the actual backend and API first. Define its API contract and credentials only from verified documentation/owner authorization; do not infer backend technology from React. Start read-only and add only proven operations.
- **WordPress (after the first custom integration):** distinct WordPress.com OAuth and self-hosted REST/Application Password modes. Self-hosted Application Passwords inherit the dedicated WordPress user's capabilities; they are not granular OAuth scopes. Discover private/draft/scheduled content only when authorized. Treat SEO plugin fields as optional and verify that metadata is exposed by that site/plugin.
- **Shopify, Wix, Webflow:** separate official OAuth/API adapters, scope maps, and capability tests. Do not equate platform detection with an installed connector.
- **React/Next.js/Angular/Vue and PHP/Laravel/Node.js/Python sites:** generic crawler works for public pages; private content management needs that site's CMS or a configured, verified custom API. No direct database access merely because its technology was detected.
- **Custom APIs:** require explicit endpoint, authentication mode, schema/operation definition, and permission declaration. Support REST or GraphQL only through bounded, SSRF-safe adapters; don't offer arbitrary unaudited mutation queries. Database connectivity is not a default integration feature.

The shared SEO engine consumes normalized page/content snapshots and remains independent from connector implementation.

## 7. API plan

All routes authenticate first, resolve the website and owner server-side, and scope every query by owner, website, and environment/connection. Super Admin cross-tenant endpoints are separate and audited. Viewer may read non-secret status/capability metadata but cannot add, replace, rotate, disable, revoke, test privileged connections, approve changes, or decrypt credentials.

### Websites and profiles

- Existing `GET/POST /api/websites` and `GET /api/websites/:websiteId` remain the dynamic site-management surface; preserve pagination and owner isolation.
- Add `PATCH /api/websites/:websiteId/technology-profile` for independent frontend/backend/database/hosting/CMS classifications with provenance and confidence. Detection must not manufacture connection permissions.

### Environments and secrets

- `GET/POST /api/websites/:websiteId/environments`
- `GET /api/websites/:websiteId/environments/:environmentId/credentials` — masked metadata only.
- `POST /api/websites/:websiteId/environments/:environmentId/credentials` — create; one-time secret submission.
- `PUT /api/websites/:websiteId/environments/:environmentId/credentials/:credentialId` — replace/rotate, never read back.
- `POST .../:credentialId/test` — bounded safe connectivity/capability test; return category/status only.
- `POST .../:credentialId/disable`, `POST .../:credentialId/revoke`, `DELETE .../:credentialId` — lifecycle endpoints with audit records and safe remote-revocation reporting.

### Provider connections

- `POST /api/websites/:websiteId/connections/:provider/oauth/start` — server creates short-lived one-time state bound to user, site, environment, provider, redirect URI, and PKCE verifier where supported.
- `GET /api/connections/oauth/:provider/callback` — validates exact redirect/state, consumes state once, exchanges code server-side, encrypts resulting tokens, and redirects to a safe dashboard route.
- `GET /api/websites/:websiteId/connections` and `GET .../:connectionId/capabilities` — sanitized connection state, granted/missing/unsupported capability list.
- `POST .../:connectionId/test` and `POST .../:connectionId/disconnect` — sanitized testing and revocation workflow.

OAuth state records should expire quickly, be single-use, and bind to the initiating session/user. Callback routes must not accept arbitrary redirect destinations. Use CSRF protections for cookie-authenticated flows; the current bearer-token API retains its existing authentication pattern.

### Content management (later phases)

- `GET .../:connectionId/content` — paginated authorized content by type/status.
- `GET .../:connectionId/content/:remoteId` — authorized detail.
- `POST .../:connectionId/proposals` — create/edit/draft/schedule/publish/unpublish/delete proposal and preview, not a write.
- `GET .../proposals/:proposalId` — sanitized preview/diff and current approval state.
- `POST .../proposals/:proposalId/approve` — explicit operation/action approval; publication-sensitive actions need a separate confirmation bound to the exact content snapshot.
- `POST .../proposals/:proposalId/apply` — verify approval, permissions, current remote revision, and idempotency, then apply and verify.
- `GET .../content/:remoteId/history`; `POST .../operations/:operationId/rollback` — only where provider capability and stored version support rollback; rollback is itself an audited compensating write.

Draft creation and draft updates still require an affirmative user action after preview. Publishing, scheduling, unpublishing, and deleting require explicit approval. Never silently publish, overwrite, or permanently delete.

## 8. UI flow

1. **Websites list:** paginated, searchable, “Add website”; no fixed site-count display or code deployment step. Report plan/infrastructure quota with a clear reason if a request is limited.
2. **Website setup:** URL and name; optional independent technology selections or evidence-based detection. Frontend, backend, database, hosting, and CMS have separate fields and may remain unknown.
3. **Connection settings:** choose provider and environment; show required authorization method before starting. Public crawler and private CMS authorization are clearly distinct.
4. **Vault:** Development / Preview-Staging / Production tabs; variable-style rows show key, type, environment, status, created/updated times, and masked value. Add/replace/rotate/disable/revoke/delete actions are explicit. The UI never reveals saved values and never copies Production values into Preview.
5. **Permissions:** per-operation Granted / Missing / Unsupported list, with provider permissions and why a capability is unavailable. A successful connection test does not imply write access.
6. **Content workspace:** authorized draft and content discovery, editable proposal, rendered preview, exact field diff, current remote version, and “Save draft” confirmation. Publication-sensitive operations use a separate explicit approval.
7. **History:** who requested/approved/applied each change, before/after field summary, remote verification, and rollback availability/result. Never expose credentials in history.

## 9. Security threat model

| Threat | Required control |
|---|---|
| Tenant IDOR or guessed website/environment/credential ID | Resolve website ownership before lookup; compound tenant filters for every read/write; tests for cross-tenant IDs and Super Admin separation. |
| Database dump or backup reveals credentials | Envelope encryption; KMS outside MongoDB; encrypted backups; restore/key-access tests. |
| Secret appears in API/UI/logs/traces | Metadata-only reads, schema exclusions, centralized redaction, safe provider error mapping, tests scanning response/log output. |
| SSRF via website URL, endpoint, redirect, webhook, or GraphQL endpoint | Reuse SafeHttpClient; public-address validation and socket pinning; validate every redirect; bounded protocol/port, timeout, response size, and concurrency. Block cloud metadata/private targets. |
| OAuth CSRF, code substitution, replay, or open redirect | One-time expiring state, user/site/environment binding, PKCE where supported, exact redirect URI and allowlisted post-callback dashboard target. |
| Excessive provider authority | Request least privilege; dedicated low-privilege self-hosted accounts; per-capability checks; show missing scopes; never request all/global by default. |
| Lost update or silent overwrite | Proposal preview, remote version/hash check at apply, explicit action confirmation, idempotency key, conflict response, no automatic retry of writes. |
| Unauthorized publishing/deletion | Separate action-bound approval; no implicit publish; soft-delete/trash by default where available; permanent delete requires separately approved capability and confirmation. |
| Rotation/revocation race | Credential versioning and atomic active-version switch; immediately disable local use; report remote revocation independently. |
| KMS outage or key loss | Fail closed; documented key backup/rotation/recovery; never fall back to plaintext. |
| Vercel serverless scaling exhausts Atlas connections | Reuse module-scoped Mongoose connection; cap per-instance pool based on instance concurrency and Atlas connection budget; bounded operations; alert on connection headroom. |
| Public repository/deployment logs expose platform secrets | No secrets in Git or client `VITE_*`; server-only deployment variables; secret scanning; restrict Vercel/GitHub access and redact deployment output. |

## 10. Infrastructure and free-tier strategy

### Zero-cost pilot proposal for 3–4 managed websites

The following is a candidate **$0/month pilot**, not a guarantee of free production. It assumes low traffic, small data volume, existing GitHub access, and strict usage limits. It is deliberately separate from the deployed application until migration is tested and approved.

| Layer | Candidate at $0 | Limits and security conditions |
|---|---|---|
| Hosting | **Netlify Free** for the static client and an Express-compatible function adapter. Netlify currently states that Free may be used commercially. | 300 monthly credits with a hard stop; currently 10,000 web requests and 1 GB web bandwidth in the plan table, 15 credits per production deploy, and compute/bandwidth also consume credits. Projects pause when credits are exhausted; there is no SLA. Verify secret-variable access controls and function support on the actual account before putting any sensitive server key there. This requires a parallel migration test; do not move current production first. [Netlify commercial-use statement](https://www.netlify.com/platform/), [Free plan/credit limits](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/), [credit calculation](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/how-credits-work/).
| Database | **MongoDB Atlas Free** for a separate pilot database/cluster where available. | Current Free limits include 0.5 GB storage, 500 connections, 100 operations/second, 10 GB inbound and 10 GB outbound transfer per rolling seven days, one Free cluster per project, and automatic pause after 30 days with no connections. It has no production availability guarantee; exceeding limits can throttle/fail work. Confirm current eligibility and terms. [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/).
| Key management | **Zero-extra-service-cost baseline:** envelope encryption with a versioned high-entropy KEK injected only into the backend as a secret deployment variable; keep a separately controlled offline recovery copy. Generate per-credential DEKs and wrap them with the KEK. | This is not an HSM/KMS: a runtime or deployment administrator who can read/invoke the backend may access the wrapping key. Confirm the selected host's secret-variable controls and admin access before using it. If those controls are insufficient, do not store production credentials on that host. **Optional KMS:** Google Cloud KMS Autokey has a published free allowance up to 100 active Autokey key versions and 10,000 cryptographic operations/month, only for eligible Autokey-created keys; a billing account is required and overages can cost money. [Cloud KMS pricing/free tier](https://cloud.google.com/kms/pricing), [Autokey free-tier conditions](https://docs.cloud.google.com/free/docs/free-cloud-features).
| Backups | **Client-side encrypted daily `mongodump` archives in a private Cloudflare R2 Standard bucket**, scoped API token, with lifecycle retention and usage monitoring. | R2 currently includes 10 GB-month storage, 1 million Class A and 10 million Class B operations/month, with free egress. Above the included tier, charges apply. R2 is object storage, not a managed MongoDB backup/PITR service. Atlas Free backup support is limited/preview and must not be assumed. [R2 pricing/free tier](https://developers.cloudflare.com/r2/pricing/), [Atlas Free backup conditions](https://www.mongodb.com/docs/atlas/backup/cloud-backup/free-cluster-backup/).
| Scheduler/source | Existing GitHub repository and a restricted scheduled backup workflow, or a controlled operator-run scheduled backup if workflow secret controls are not adequate. | Keep the workflow trusted-branch-only, pin third-party actions, minimize permissions, use a read-only database account for dumps, and scope R2 credentials to the backup bucket. Do not expose secrets to pull-request workflows. Since the current repo is public, anyone with permission to change the trusted workflow could alter it to exfiltrate secrets; restrict write access and review changes. GitHub Actions private-repo usage has plan allowances/limits. [GitHub Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage).
| AI/queues | No paid AI API and no Redis/queue in the pilot. Use deterministic SEO rules and bounded MongoDB-backed continuation. | Lower capability and throughput are intentional. Stop/queue work safely when quotas are reached; never silently drop audit or backup data. |

For 3–4 low-traffic websites, this may be technically viable if the websites have small crawl/page counts and the shared application remains well below provider limits. It is not a per-website compute allocation, does not include reliability commitments, and cannot promise zero charges if plan terms, eligibility, or usage change. Apply spend alerts/budgets where available, use Netlify Free's hard credit limit to stop rather than auto-charge, and enforce a backup-size ceiling before uploading to R2. The baseline KEK-in-deployment-secret option avoids KMS service charges but has weaker key isolation; Cloud KMS free-tier eligibility is conditional. Reassess after measuring actual build, request, bandwidth, database, KMS, and backup usage.

### Preserve the current deployment; test migration separately

- Keep the existing Vercel client/server projects and Atlas deployment unchanged while building a separate Preview/staging copy. Use a dedicated Preview database with no production URI or production credentials.
- The current Vercel Hobby plan is not an acceptable commercial SaaS steady state under its published personal/non-commercial terms. Keep it unchanged during evaluation; do not interpret that as commercial approval. A migration candidate such as Netlify Free must pass build, routing, auth, CORS, OAuth callback, KMS, Atlas connection reuse, timeout, secret-access, and rollback tests before any migration approval. [Vercel pricing/terms](https://vercel.com/pricing), [Hobby restrictions](https://vercel.com/docs/plans/hobby), [Vercel terms](https://vercel.com/legal/terms).
- Do not create one backend, database, or deployment per customer website. One multi-tenant backend serves all websites.
- Keep or reproduce bounded API requests and continuation batches. Avoid Redis, a paid queue, microservices, and long-running crawlers initially. Add a worker/queue only after load evidence supports the cost and operational burden.
- Keep deterministic SEO checks available without paid AI. Optional future AI uses per-tenant Vault credentials, is disabled by default, and has explicit cost limits.
- The migration is a reversible candidate until parity and restore are proven: test with synthetic data first, then an isolated staging dataset; document DNS/URL cutover, rollback trigger, and data divergence handling. Do not switch DNS, environment variables, or production routing without approval.

### Free-tier reality and restrictions

Free tiers are useful for development and limited validation, but they do not guarantee free commercial production, availability, backup, or scale. Published plan terms and limits can change; recheck before launch.

- **Vercel:** current Vercel pricing and terms describe Hobby as personal/non-commercial use only. A commercial SaaS should budget for Pro or another commercially permitted host. Vercel currently lists Pro at $20/month plus applicable tax/usage terms; verify the live account pricing before approval. Hobby also has hard usage limits, and current plan documentation lists a lower default function duration than the application's configured maximum. Do not design the SaaS business case around unrestricted free Hobby hosting. [Vercel pricing](https://vercel.com/pricing), [Hobby plan restrictions and limits](https://vercel.com/docs/plans/hobby), [Vercel terms](https://vercel.com/legal/terms).
- **MongoDB Atlas Free:** current Free cluster docs list 0.5 GB storage, 500 connections, 100 operations/second, 10 GB inbound and 10 GB outbound transfer per rolling seven days, one Free cluster per project, and automatic pause after 30 days with no connections. This is suitable for development or small experiments, not a production reliability promise. [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/).
- **Atlas backups:** Free-cluster backup availability is described as a private preview and may not be available for every account; the current option is a billed daily-backup subscription retaining up to four snapshots. If backups are a production requirement, budget for an available supported backup tier or an independently encrypted, restore-tested backup plan. Never call an untested export a backup strategy. [Atlas Free-cluster backups](https://www.mongodb.com/docs/atlas/backup/cloud-backup/free-cluster-backup/), [Atlas backup overview](https://www.mongodb.com/docs/atlas/backup-restore-cluster/).
- **GitHub:** code hosting may have a free plan, but private-repository Actions minutes/storage are finite; current GitHub documentation lists plan-specific included allowances and charges/limits for excess usage. Never put customer credentials in workflow artifacts, logs, repository variables, or client bundles. [GitHub Actions usage](https://docs.github.com/en/actions/concepts/billing-and-usage), [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions).
- **No paid AI:** initial product functionality uses the existing deterministic SEO analyzer. User-provided AI keys are optional, isolated per tenant/environment, and disabled unless deliberately configured.
- **No Redis by default:** use MongoDB leases/records for bounded operations. This choice has throughput and scheduling limits; do not claim durable background queues without a worker/queue service.

Practical early capacity is determined by the smallest limit among Vercel function time/usage, MongoDB storage/throughput/connections, crawl page caps, and provider rate limits—not number of sites alone. Add quotas, usage telemetry, retention controls, and a plan-upgrade message before a resource ceiling is reached. Never hide failed work or silently drop audit history to preserve a free-tier claim.

## 11. Phased implementation roadmap

### Phase A — Architecture decisions and security foundation

- Approve zero-cost pilot boundaries, KEK/KMS option, environment naming/retention policy, per-tenant access model, commercial deployment plan, backup objective, and the inspected custom React site as the first integration target.
- Threat-model OAuth, endpoint validation, secret lifecycle, migration, logging, and rollback.
- Define schemas, indexes, quotas/usage telemetry, safe audit event taxonomy, capability contract, and migration plan. No external connection writes.

### Phase B — Dynamic website profiles

- Add technology dimensions with unknown/verified provenance; preserve existing fields during migration.
- Confirm paginated unlimited-by-product website management, owner-scoped indexes, bounded crawl/audit budgets, and retention/export policy.

### Phase C — Zero-cost pilot, backup, and recovery gate

- Keep current Vercel and Atlas production unchanged. Benchmark the 3–4 website workload against the candidate Netlify Free, Atlas Free, KMS, and R2 allowances using isolated Preview services/data.
- Before any production CMS/API credential is stored, implement and test daily encrypted MongoDB logical backups, restricted backup identity, offsite retention, monitoring, and a full restore into an isolated database. Set the initial pilot recovery objective to **RPO no worse than 24 hours and RTO no worse than one business day**, subject to approval and measured backup/restore time.
- Encrypt archives client-side before upload; keep backup decryption/recovery key separately from R2, MongoDB, GitHub, and the application runtime where practical. Verify archive integrity and restore; record timestamps and restore results. Retain at least seven daily and four weekly recovery points if the R2 quota allows; alert before nearing the free storage allowance. Do not claim backup coverage when a job fails or a restore has not passed.
- Atlas Free does not provide a default production-grade backup guarantee. The optional Free-cluster daily backup is a private-preview/billed option and retains only a small number of snapshots; verify availability and price. The R2 logical-dump plan has no point-in-time recovery, may be inconsistent during concurrent writes, and depends on its scheduler, credentials, storage quota, and separately preserved keys. Escalate to paid Atlas backups or another supported plan if these limitations are unacceptable.
- Test the host migration in parallel with a separate Preview DB; preserve current production deployment until explicit migration approval.

### Phase D — Connection Vault

- Implement environment and credential records, envelope encryption, key versioning, redaction, rotation/disable/revoke, safe test API, and backend-only key configuration for the tested deployment target. Keep keys out of MongoDB, source, client bundles, and logs.
- Add Viewer/Manager/Super Admin access tests, tenant-IDOR tests, encryption-at-rest tests, and key rotation/recovery drills.
- Build masked environment-variable-style dashboard. No content mutation yet.

### Phase E — Generic API framework and first custom React integration

- Build the common connector registry and allowlisted custom REST/GraphQL adapter before any CMS-specific adapter. Keep public crawl, authenticated reads, and writes separated.
- Inspect the actual custom React website's frontend/backend boundary, API contracts, content models, auth, and deployment before configuring anything. Do not infer backend technology from the React frontend. No real connection or website change occurs without separate approval.
- Exercise only actual documented endpoints and granted permissions. Begin read-only; test tenant isolation, SSRF, token encryption, rotation/revocation, timeout, and safe-error behavior.
- Continue using the shared read-only SEO analyzer.

### Phase F — WordPress read connector

- After the generic API contract works with the inspected custom site, implement WordPress.com OAuth and self-hosted WordPress Application Password modes independently. Read only content and statuses allowed by the connected account. Verify revocation/reconnection and safe errors.
- Treat WordPress capabilities and SEO-plugin metadata as provider/site-specific; do not infer unsupported access.

### Phase G — Draft proposals and history

- Add content cache/reference model as needed, proposal previews, remote revision conflict detection, draft creation/update, operation idempotency, before-images, and rollback where supported.
- Require an explicit user action to apply even draft changes; verify result and show history.

### Phase H — Publishing and additional platforms

- Add separately approved schedule/publish/unpublish/delete operations only for provider capabilities that are verified. Add action-specific confirmation, post-write verification, and compensating rollback.
- Implement Shopify, Wix, Webflow, and custom REST/GraphQL connectors individually with official auth/scope maps, rate limits, operation allowlists, and provider tests. Do not claim unsupported capabilities.

### Phase I — Capacity and commercial readiness

- Load-test tenant isolation, connection pool budgets, crawl concurrency, secret rotation, key-provider failure, restore, provider rate limits, and the selected host's function limits.
- Publish free/paid plan limits and costs, alerting and budget guardrails, backup/restore objectives, retention, and incident response.
- Move from Free tiers when commercial restrictions, reliability, storage, backups, or real traffic require it.

## 12. Unresolved decisions requiring approval

1. **Commercial hosting:** confirm the business is commercial SaaS. If yes, Vercel Hobby is not an eligible steady-state plan under current published terms; approve Vercel Pro or select a commercially permitted alternative and budget.
2. **Key management:** choose the zero-extra-service-cost backend environment KEK with offline escrow, or an eligible managed KMS such as Google Cloud KMS Autokey. Confirm access controls, billing/eligibility, rotation cadence, recovery access, and key-loss response. Do not store production credentials until the chosen host's server-only secret controls pass review.
3. **Production backup objective:** approve or replace the proposed pilot target of RPO ≤24 hours and RTO ≤one business day, retention of seven daily plus four weekly restore points, and encrypted R2 logical dumps. Decide whether the Atlas Free limitations are acceptable or whether paid managed backups are required.
4. **Environment policy:** should every website get all three environments automatically, or create Development/Preview/Production only when the owner needs them? Proposal recommends on-demand environments and no implicit secret copying.
5. **Website sharing:** confirm whether website managers own their sites only or whether teams may assign multiple managers/viewers. Proposal keeps current owner checks until a membership model is approved.
6. **First real integration:** identify and authorize inspection of the custom React website and its actual API/backend. No backend technology is assumed. Approve WordPress.com and/or self-hosted WordPress as the subsequent CMS adapter.
7. **Initial capacity/plan quotas:** approve crawl/storage/API budgets and what happens at limits. Proposal recommends visible throttling/upgrade guidance, no silent data loss, and no fixed site-count cap.
8. **Content deletion and retention:** approve soft-delete/trash defaults, retention period for encrypted credential metadata and content snapshots, and when permanent removal is allowed.
9. **Public GitHub repository:** confirm whether the source repository should remain public. Regardless, all secrets and customer configuration must remain outside Git and build artifacts. If GitHub Actions is used for backup, approve restricted trusted-branch workflow access and secret-handling controls.
10. **Zero-cost pilot tradeoffs:** accept that Netlify Free can pause at a hard monthly credit limit, Atlas Free has small quotas and no guaranteed production backup, optional KMS free usage has eligibility/billing conditions, and R2 is a quota-limited logical-backup target without PITR. Confirm if any of these limitations block a pilot.
11. **Migration approval gate:** approve the test criteria only; production cutover remains a separate decision after staging parity, backup restore, and rollback drills pass.

## 13. Approval boundary

This is a design proposal only. No application code, production database, credentials, connected website, deployment, or GitHub state was changed. Implementation, KMS provisioning, environment changes, and real CMS authorization remain pending approval.
