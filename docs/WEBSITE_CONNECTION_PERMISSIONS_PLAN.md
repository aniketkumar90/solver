# SOLVER Website Connection & Permissions Verification Plan

**Status:** Architecture proposal only. No implementation, database write, migration, production change, external website request, deployment, or Git push was performed.

## 1. Purpose and implementation boundary

This module adds an explicit, per-website and per-environment authorization layer for authenticated API operations. Public crawling and SEO analysis remain read-only and separate from authorized CMS/API access. A reachable URL is not an authenticated connection and must never imply granted permissions.

The first functional increment should be **Connection Setup and Read-only Permission Verification**. It should support the existing generic REST/GraphQL contract and the first real custom React website only after its actual backend/API and authorization method have been inspected. React is a frontend technology and does not identify the site's backend. WordPress and other provider adapters follow only when their real capability and permission behavior is verified.

## 2. Existing architecture inspection

### Website and environment records

- `Website` identifies a tenant-owned website by `websiteId`, `owner`, URL, configured and detected technology fields, status, and lifecycle metadata. The owner plus normalized URL uniqueness rules protect website registration.
- `WebsiteEnvironment` stores owner, website ID, environment ID/key, display name, URL, enabled/disabled/removed state, connection status, and verification metadata. Production, Staging, and Development are independent records. Production cannot be disabled through existing CRUD.
- `WebsiteConnector` is a per-website connector summary with provider, read-only flag, status, permission labels, and last verification/error fields.
- `WebsiteConnection` is currently a connection/discovery history record (environment ID, method, state, verified URL, status/error metadata, timestamps/counters). It is **not** a credential vault or full provider configuration.
- `ConnectorToken` stores only a hash for the SOLVER-issued, currently read-only connector proof token. It cannot be reused to store recoverable external API credentials.
- `WebsiteSetting` has generic configuration, but is not an appropriate place for secrets or provider authorization state.

### Add Website wizard

The existing five steps are Details → Environments → Technology → Checks → Review. Website registration is persisted before optional verification/discovery; the resumable setup task records progress. Configured technology and detected technology are separate. Keep the current CRUD and wizard contract stable; connection authorization should be a separate, environment-aware action available after the website exists, rather than turning the current public setup checks into an auth claim.

### Authentication, authorization, and tenant scope

- JWT middleware resolves an active user; roles are `super_admin`, `website_manager`, and `viewer`.
- Existing website reads resolve a website under its owner, except Super Admin access. Mutations require Website Manager or Super Admin. Viewer can read but cannot mutate connectors.
- Every new lookup must scope by `owner` and `websiteId` (and connection/environment ID); Super Admin may cross tenant boundaries only through an explicitly privileged route. Never trust a body-supplied owner or tenant ID.
- Role checks do not replace website ownership/assignment checks. If manager-to-website assignments are introduced later, enforce them in the shared access resolver.

### Connector, routing, and SSRF

- Express routes mount under `/api`; website connector routes already provide website creation, setup-task recovery, environments, verification, discovery, connector summaries, and admin connector inspection. SEO routes are separate.
- `ConnectorManager` currently selects a generic public-web connector. `BaseConnector` exposes public verification, website information, page discovery, sitemap, robots, and page-content methods; it has no authenticated API capability contract yet.
- `SafeHttpClient` permits public HTTP(S) standard ports, rejects embedded URL credentials and private/reserved destinations, resolves and checks DNS results, checks redirects, bounds request time/response bytes/redirect count, and limits request concurrency. This is for public crawling. It must not be treated as sufficient policy for authenticated API destinations without reviewing authorization headers, redirect behavior, DNS rebinding, endpoint allowlists, and secret forwarding.
- Code search found no application-level encryption/KMS vault for external credentials. Connector proof tokens are hashed, not encrypted. Encryption must be designed and tested before accepting any CMS/API secret.

## 3. Proposed architecture

Use a registry of **real adapters** behind a common interface. Keep provider protocol, credential lifecycle, capabilities, and execution policy separate from public crawling.

1. **SOLVER Connector API:** a documented SOLVER-owned protocol for a website-side connector installed by the customer. Use scoped/revocable credentials. Do not treat the existing read-only proof token as a general write credential.
2. **Custom REST API:** endpoint and authentication scheme configured per website/environment. Support only explicitly configured HTTPS endpoints and verified operations. Require a reviewed endpoint/host allowlist and per-operation scopes.
3. **Custom GraphQL API:** configured GraphQL endpoint, explicit operation/document allowlist, bounded response size/depth/time, and per-operation read/write capability mapping. Do not allow arbitrary client-provided GraphQL documents to become a proxy.
4. **WordPress API:** a separate adapter using supported OAuth or Application Password authentication where appropriate. Request the minimum scopes/capabilities; capability availability varies by host, user role, plugins, and API configuration. Never collect the site's normal administrator password.
5. **Future adapters:** Shopify, Wix, Webflow, and other CMS/API adapters each declare verified scopes, unsupported operations, rate limits, token lifecycle, and adapter-specific tests. Never infer support from a technology label.

Each adapter should implement a versioned contract such as `describeCapabilities`, `verifyAuthentication`, `readWebsiteInfo`, `readPages`, `readSeoMetadata`, and (only in later approved phases) separately guarded content/media/technical operations. The common SEO engine consumes normalized read data and remains independent of CMS writes.

## 4. Proposed database model changes

Do not put credentials in `Website`, `WebsiteEnvironment`, `WebsiteSetting`, activity details, or `WebsiteConnection` history. Preserve current records and CRUD behavior.

### `WebsiteIntegration` (new)

One provider configuration per website/environment/connection instance:

- `owner`, `websiteId`, `environmentId` (required; references the existing environment owned by the same tenant)
- `integrationId`, `provider` (`solver_connector`, `custom_rest`, `custom_graphql`, `wordpress`, future adapter key), `adapterVersion`
- non-secret config only: verified base/API URL, endpoint IDs/allowlisted paths, auth method label, provider site/account identifier where safe, configuration version
- `status`: `not_configured`, `pending_authorization`, `connected`, `partial`, `failed`, `revoked`, `expired`, `disabled`
- `createdBy`, `updatedBy`, `lastVerifiedAt`, `revokedAt`
- indexes: unique tenant + website + environment + integration ID; lookup by tenant + website + environment + status

### `WebsiteSecret` (new encrypted credential record)

- `owner`, `websiteId`, `environmentId`, `integrationId`, `secretId`
- `secretType`, `keyName` (for example API token, OAuth access token, OAuth refresh token, client secret), `ciphertext`, `wrappedDataKey`, `keyVersion`, `algorithm`, nonce/authentication tag metadata
- non-secret lifecycle metadata: `createdBy`, `updatedBy`, `createdAt`, `rotatedAt`, `expiresAt`, `disabledAt`, `revokedAt`, `lastUsedAt`, provider status
- unique scoped key on tenant + website + environment + integration + key name; indexes for active lifecycle queries
- no API returns ciphertext, wrapped key, plaintext, or provider token. Frontend sees only key name/type, masked marker, timestamps, and safe status.

### `WebsiteCapabilityGrant` (new or a normalized child of integration)

- `owner`, `websiteId`, `environmentId`, `integrationId`, `capability`, `access` (`read`/`write`), `status` (`granted`, `missing`, `failed`, `unverified`, `unsupported`, `revoked`), provider scope/evidence summary (sanitized), `verifiedAt`, adapter version
- unique integration + capability + access; never store secret-bearing request/response material.

### Reuse of `WebsiteConnection`

Keep it as sanitized attempt/history records (or add a backward-compatible `integrationId` reference). Do not silently change its current semantics into a credential store. Persist only check names, safe result categories, duration, and timestamps. Never persist raw headers, request bodies, token values, stack traces, or full URLs containing credentials/query secrets.

All new schemas use explicit tenant and website scoping. Add indexes only through a separately reviewed, explicit migration after duplicate checks; automatic production index creation remains disabled. Migration and rollback are not part of this plan's implementation.

## 5. Permission capability matrix

Each capability is verified independently. The adapter declares `supported`, then a least-privilege read-only probe determines `granted`, `missing`, `failed`, or `unverified`. A read grant never implies a write grant. Unsupported operations are shown as unsupported, not as a failed authorization or a grant.

| Capability | Access | Default verification | Notes |
|---|---|---|---|
| Website identity/settings read | Read | Authenticated provider identity/site lookup | No endpoint reachability-only success |
| Pages/content read | Read | Bounded list/read request | Respect private/draft visibility returned by provider |
| SEO metadata read | Read | Read the documented SEO fields/API | Plugin/provider dependent |
| SEO metadata update | Write | **No write probe**; scope/role evidence only until explicit approved action exists | Later write phase |
| Posts/pages read | Read | Bounded API list with status fields | Scope and visibility vary |
| Draft read/manage | Read or Write, separately | Read draft list for read; write is not probed | Create/update drafts only in later phase |
| Create/update/delete posts/pages | Write | **No write probe** | Delete is distinct and disabled by default |
| Publish/unpublish/schedule | Write | **No write probe** | Requires explicit per-action approval later |
| Media read/manage | Read/Write | Read-only listing for read; no upload/delete probe | Upload, replacement, and deletion are distinct |
| Sitemap/robots access | Public Read | Existing safe public GET checks | Does not prove API authorization |
| Technical SEO read | Read | Adapter-specific documented diagnostics | Only report fields actually returned |
| Technical SEO mutation | Write | **No write probe** | Explicit preview, approval, audit, and rollback required later |

Connection summary is `connected` only when authentication and required baseline read capabilities were verified; otherwise show `partial`, `pending`, or `failed` with each capability's exact safe state. Do not collapse a mixed result to “all permissions granted.”

## 6. API plan

All endpoints are under `/api`, require JWT authentication, resolve the website through the shared owner/role access helper, and validate strict schemas. Proposed paths (not implemented):

- `GET /websites/:websiteId/connections` — list connection summaries for environments; never return secrets.
- `POST /websites/:websiteId/environments/:environmentId/connections` — create non-secret adapter configuration and begin setup; Website Manager/Super Admin only.
- `GET /websites/:websiteId/environments/:environmentId/connections/:integrationId` — redacted configuration and capability matrix; Viewer may read safe status only.
- `PATCH /websites/:websiteId/environments/:environmentId/connections/:integrationId` — update non-secret configuration; require reconfirmation/reverification when endpoint/auth changes.
- `POST /websites/:websiteId/environments/:environmentId/connections/:integrationId/credentials` — accept a new secret once over TLS, encrypt server-side, return only metadata/mask; never echo input.
- `POST .../:integrationId/oauth/start` and provider callback — OAuth only where provider supports it; strict state, PKCE where supported, exact callback URI validation, one-time state, tenant/integration binding.
- `POST .../:integrationId/verify` — bounded authentication and independent read-only capability checks; no write test.
- `GET .../:integrationId/capabilities` — latest individually scoped results and checked time.
- `POST .../:integrationId/credentials/:secretId/rotate` — accept replacement, atomically switch active version after safe validation; preserve rollback window without returning old plaintext.
- `POST .../:integrationId/revoke` — revoke provider grant where supported, disable local use, redact/retire local ciphertext according to retention policy, audit outcome.
- `DELETE .../:integrationId` — explicit disconnect; require owner/Manager authorization and confirmation. Disconnection must not delete the website or external content.

Later content APIs must be separate by operation. Draft creation/update can be proposal-only; publish, schedule, unpublish, and delete require an explicit action preview, user confirmation tied to a short-lived approval token, idempotency, audit record, and supported rollback/restore path. No such write API is in the first increment.

Use generic safe client errors and stable failure categories (`AUTHENTICATION_FAILED`, `SCOPE_MISSING`, `ENDPOINT_BLOCKED`, `DNS_FAILED`, `TIMEOUT`, `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `UNSUPPORTED`). Server logs may include bounded request IDs and adapter/check names, but no credentials, authorization headers, raw bodies, private IPs, or raw stack traces in client responses.

## 7. UI flow

Add a **Connections & Permissions** section to each website's details page, with an environment selector (Production/Staging/Development) clearly showing which environment is being edited. Do not conflate a website's configured/detected technology with the selected connector.

1. Select a provider/connection method and show only verified supported auth methods.
2. Explain required permissions, missing scopes, and read/write distinction before authorization.
3. Configure allowed endpoint/base URL and required non-secret fields; validate safe HTTPS/host policy.
4. Enter a credential once or complete the provider OAuth flow. After save, show a masked placeholder and metadata only; no “reveal” action.
5. Run **Verify read access**; show check start/end, elapsed time, provider identity (safe), and a row per capability with status and explanation.
6. Display repair/reconnect/revoke actions according to role. Viewer can see redacted connection status only. Website Manager manages assigned site connections; Super Admin follows platform policy and audited elevated access.
7. Show connection history and permission changes without storing sensitive payloads.

Every action has loading, empty, validation, success, failure, timeout, and unauthorized states. Mobile layout uses stacked capability rows and accessible labels. A capability is never represented by color alone.

## 8. Security rules and threat model

- **Secret theft at rest:** envelope encryption with a random data-encryption key per credential (or per integration), authenticated encryption (for example AES-256-GCM), and a KEK held only in server-side environment configuration or a managed KMS. MongoDB stores ciphertext and wrapped DEK only. Include key version and associated data binding tenant, website, environment, integration, and secret ID. Rotate KEKs by rewrapping DEKs; support credential rotation/revocation separately. No keys in DB, Git, client bundle, logs, or reports.
- **Secret leakage:** API serializers explicitly allowlist safe fields. Redact authorization headers, cookies, query secrets, request bodies, and provider errors. Never return plaintext after initial submission. No secrets in analytics, audit metadata, URLs, browser storage, or error messages.
- **Cross-tenant access / IDOR:** every database read/write includes owner + website + environment + integration scope; verify environment belongs to the same website and owner. Role checks occur before secret decryption. Viewer cannot submit credentials, rotate, verify with secret use, or revoke.
- **SSRF / confused deputy:** use a separate authenticated API transport, not the public crawler as-is. Require HTTPS except explicitly approved local development in non-production; standard ports by default; reject embedded credentials, private/reserved IPs, and unsafe DNS; pin/revalidate resolved public addresses; revalidate every redirect or disable redirects; never forward authorization headers across origin changes; allowlist exact host and endpoint paths after website-owner authorization. Bound DNS/connect/request/total time, concurrency, bytes, pagination, and rate.
- **OAuth CSRF/replay/account mix-up:** cryptographically random one-time state, tenant+website+environment+integration binding, expiration, PKCE when supported, exact callback allowlist, issuer/audience validation, one-time code exchange, and callback replay tests.
- **Over-privileged grants:** least privilege per provider; keep read and write scopes separate; request write scopes only when that feature is approved and needed. Display missing/unsupported scopes honestly.
- **Unsafe writes:** no writes in the first implementation. Later writes require preview/diff, explicit action approval, idempotency, audit history, and tested restoration support. Never silently publish or overwrite.
- **Abuse / exhaustion:** rate limits per user, tenant, integration, and provider; bounded retries with backoff; request cancellation and circuit breaker; no unbounded batch or GraphQL depth.
- **Revocation and operator access:** owner-facing disconnect/revoke, safe provider revocation where supported, server-side credential disable, audited Super Admin access, retention policy, and incident/key-loss recovery runbook.

## 9. Testing strategy

- Model validation and uniqueness; environment/integration cross-tenant reference rejection; no secret fields in serializers.
- Crypto tests: authenticated encryption, tamper rejection, associated-data scope binding, missing/wrong key behavior, key version migration/rewrap, rotation and revocation.
- API authorization matrix: unauthenticated, Viewer, Manager owner, Manager other tenant, Super Admin; include website, environment, and integration IDOR attempts.
- Capability tests: each capability independently granted/missing/failed/unverified/unsupported; partial connection results; read grant never elevates to write.
- Read-only guarantee: assert verification uses only configured safe read operations and sends zero mutation requests; ensure no write test can be invoked by UI/API.
- SSRF tests: loopback, private/reserved IPv4/IPv6, DNS returning mixed public/private addresses, rebinding, redirects to private or different origin, auth-header forwarding, disallowed port/protocol, timeout, oversized response, GraphQL query limits.
- OAuth tests: state binding, expiry, replay, wrong callback, PKCE, provider error redaction.
- Secret hygiene tests: capture server logs and API responses and assert no plaintext, URI, token, authorization header, IP address, or stack trace is present.
- UI tests: connection setup, environment switching, masked saved credential, per-capability states, Viewer read-only controls, errors/retry/revoke, refresh persistence.
- Integration tests only against a dedicated isolated test database and controlled adapter fixture/service. Do not use Production or mutate connected external sites. Live provider verification requires an explicitly authorized isolated test account and must be reported separately from unit/mock tests.

## 10. Small implementation phases

### Phase 0 — contract and security gate

Approve provider/capability vocabulary, endpoint allowlist behavior, encryption/KMS choice, key recovery/rotation, retention, backup/restore, and audit policy. Inspect the first custom React website's real backend/API and obtain permission to test only its read-only endpoints. No credentials accepted yet.

### Phase 1 — vault foundation

Add scoped integration/secret/capability models and explicit migrations; implement envelope encryption, safe serialization, role/tenant authorization, secret lifecycle, redaction, and audit events. Test backup and key recovery before storing production credentials.

### Phase 2 — Connection Setup + Read-only Permission Verification (**recommended first user-facing module**)

Implement the common adapter contract, generic REST/GraphQL configuration with operation allowlists, environment-specific connection UI, safe credential/OAuth ingestion, authentication check, and independent read-only capability verification. Start with the inspected custom React site's actual API. No content mutation endpoints or write probes.

### Phase 3 — WordPress read adapter

Implement supported WordPress authorization modes and verified read capabilities. Clearly handle host, role, plugin, and API differences. Keep WordPress-specific behavior behind its adapter.

### Phase 4 — draft content management

After read access is proven, implement content discovery and draft proposals/create/update with preview, snapshots/change history, idempotency, and recovery. Confirm site-owner approval before any write operation.

### Phase 5 — explicit publishing and media operations

Add publish/schedule/unpublish/media/technical write capabilities individually, only where provider supports them. Require explicit approval for every consequential operation, audit trail, and tested rollback/recovery. Deletion remains separately gated.

### Phase 6 — additional adapters and operations

Add Shopify, Wix, Webflow, and other adapters one at a time with official auth/scope verification, provider-specific limits, test fixtures, and explicit unsupported-capability reporting.

## 11. Acceptance criteria for Phase 2 of this plan

- Existing Add Website CRUD, environments, setup-task recovery, SEO crawling, and tenant isolation pass regression tests unchanged.
- Connection configuration is scoped to one website and environment and all credentials are encrypted before persistence.
- Frontend receives no secret material and saved secrets cannot be revealed.
- Authenticated identity and each supported read capability show independent evidence and status.
- Missing, failed, unsupported, and unverified permissions remain explicit; URL reachability alone never means connected.
- No write request is made during setup or verification.
- Viewer cannot change or exercise a connection; a manager cannot access another tenant's website; all tested routes enforce server-side scope.
- SSRF, timeout, revocation, OAuth-state (where applicable), and secret-redaction tests pass.

## 12. Approval checklist

- [ ] Approve the first inspected custom React website and explicitly authorize read-only API inspection/testing.
- [ ] Approve the first connection method (custom REST, custom GraphQL, or SOLVER Connector API) after backend discovery.
- [ ] Select server-side encryption key management and document escrow, rotation, and recovery.
- [ ] Approve secret retention, audit-event retention, and disconnect/revocation semantics.
- [ ] Confirm backup/restore and key recovery are tested before any production credential is stored.
- [ ] Approve the first-phase API capability allowlist and Viewer/Manager/Super Admin policy.
- [ ] Approve separate later milestones before any draft write, publishing, scheduling, unpublishing, media mutation, or deletion is implemented.

**Current decision:** Proceed first with Connection Setup and Read-only Permission Verification after the approval gates above. No implementation has been started by this document.
