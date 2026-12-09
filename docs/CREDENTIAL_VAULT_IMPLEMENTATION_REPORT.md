# Credential Vault Foundation — Implementation Report

**Status: PARTIAL — encrypted backend APIs and an environment-scoped Vault UI exist; isolated MongoDB persistence and provider verification remain pending.**

## Scope completed

Implemented the encrypted Credential Vault foundation and a basic website-details UI from `WEBSITE_CONNECTION_PERMISSIONS_PLAN.md`. External CMS/API adapters, permission verification, and content operations remain pending. Existing `WebsiteConnection` history and hashed `ConnectorToken` behavior remain separate and unchanged.

### Storage and encryption

- Added `WebsiteCredential`, scoped by `owner`, `websiteId`, `environmentId`, `integrationKey`, and `keyName`. It stores encrypted payload fields only; no plaintext `value` field exists. Ciphertext, nonce, tag, and wrapped data-key fields are excluded from default Mongoose selection.
- Uses AES-256-GCM envelope encryption: a fresh random 256-bit data key per credential, separate random 96-bit IVs for secret encryption and data-key wrapping, and 128-bit authentication tags. Key material is never written to MongoDB.
- Authenticated data binds the credential to owner, website, environment, integration key, and key name. Moving a ciphertext to another scope fails authentication.
- Uses a versioned server-side key ring: `CREDENTIAL_VAULT_KEYRING` (JSON map of key version to canonical base64-encoded 32-byte key) and `CREDENTIAL_VAULT_ACTIVE_KEY_VERSION`. Missing, malformed, or unavailable active keys fail closed. Do not configure these in a client project, source file, or database.
- `rewrapCredentialKey` and `rewrapWebsiteCredentialDataKey` support KEK rotation: retain old key versions while rewrapping stored DEKs under the new active key. Updating/rotating a credential instead encrypts its replacement with a fresh DEK and IV. Old key versions must remain available until every active record has been rewrapped and verified.
- Decryption is an internal backend service requiring the exact expected tenant/website/environment/integration/key-name scope. No API endpoint returns plaintext or ciphertext.
- Revocation marks the record revoked and unsets ciphertext, IVs, tags, and wrapped key. Explicit deletion removes only the caller-authorized scoped record. Neither operation touches website data or external sites.

## API added

All routes are under `/api`, authenticate with existing JWT middleware, resolve website ownership and the environment on the server, and use strict request validation. Website Managers can mutate credentials only for websites they own; Viewers are read-only; Super Admin uses the existing elevated cross-tenant behavior. No request-supplied owner ID is trusted.

- `GET /api/websites/:websiteId/environments/:environmentId/credentials` — safe metadata list, including revoked records; no secret fields.
- `POST /api/websites/:websiteId/environments/:environmentId/credentials` — encrypt and save a credential; secret is accepted once in the HTTPS request and the response contains metadata only.
- `PATCH /api/websites/:websiteId/environments/:environmentId/credentials/:credentialId` — replace credential material, optionally update its type, and issue fresh encryption material.
- `POST /api/websites/:websiteId/environments/:environmentId/credentials/:credentialId/rotate` — rotate credential material using the same safe replacement flow.
- `POST /api/websites/:websiteId/environments/:environmentId/credentials/:credentialId/revoke` — revoke and erase encrypted payload fields.
- `DELETE /api/websites/:websiteId/environments/:environmentId/credentials/:credentialId` — delete only the scoped credential record.

Every response is built from an explicit metadata allowlist and indicates `masked: true`. Request values are not echoed. Audit events include only credential ID, type/name, environment, integration key, actor, and lifecycle action. Errors sent to clients do not include key material, ciphertext, raw crypto errors, or stacks. Database persistence is scoped to the resolved website owner and environment.

## Files implemented

- `server/models/index.js`
- `server/integrations/website-connectors/security/credential-vault.js`
- `server/integrations/website-connectors/credential-service.js`
- `server/routes/website-credentials.js`
- `server/app.js`
- `server/.env.example` (placeholder variable names only; no real key configured)
- `server/tests/credential-vault.test.js`
- `docs/CREDENTIAL_VAULT_IMPLEMENTATION_REPORT.md`

## Security tests and results

Ran the complete backend suite with `npm test` in `server/`.

- **PASS:** all 100 backend tests passed, 0 failed.
- Added tests cover AES-GCM round-trip, unique IVs, associated-data scope binding, missing/malformed/wrong keys, tampered ciphertext/tag, KEK rewrapping, Mongoose secret-field exclusion, authenticated API access, Viewer write denial, cross-tenant isolation, secret-safe responses and audit events, fail-closed API behavior, update/rotation, revoke payload removal, and scoped delete.
- API tests use mocked in-memory model methods and test-only keys. They prove route and serialization behavior, **not** actual MongoDB persistence.
- Existing backend connector, SSRF, authentication, tenant, Add Website, SEO, and migration regression tests also passed in the same suite.
- Backend suite passed 104 tests (0 failed); frontend suite passed 9 tests (0 failed); Vite production build passed after UI integration.

## Database and environment status

- No MongoDB connection was attempted. A non-connecting `.env.test` preflight failed closed because required Preview test configuration is absent or invalid. The current config contents were never printed.
- No database records, collections, or indexes were created or changed; no migration was run. `autoIndex` remains disabled by the existing database connection manager.
- Model index declarations are present, including a unique active credential name per tenant/site/environment/integration. Before enabling persistent writes, create a separately reviewed explicit migration with duplicate preflight and rollback instructions. Do not assume Mongoose model declarations mean indexes exist.
- No production `.env`, Preview `.env.test`, Vercel environment variables, production database, or connected website was accessed or modified. The real key-ring variables are not configured by this implementation; credential create/update will safely return `503 CREDENTIAL_VAULT_UNAVAILABLE` until a valid server-side key ring is deliberately provisioned.

## Limitations and pending verification

1. **Real MongoDB persistence is unverified.** Repeat isolated Preview-only CRUD, ciphertext-at-rest inspection, role/tenant checks, revoke, delete, and restart persistence after Atlas connectivity and dedicated Preview DB identity/permissions are verified. Do not use Production or the existing `solver` database.
2. **Key management operations need an operational runbook.** Define secure key generation/import, backup/escrow, rotation cadence, rewrap batching, rollback, and key-loss response before storing real credentials. Key loss makes credentials unrecoverable.
3. **Indexes are not installed.** Prepare and approve a duplicate-safe explicit credential index migration before production use; this report does not authorize running it.
4. **UI is not browser-E2E verified.** Website details now provide environment-scoped secret entry, metadata list, rotate, revoke and delete actions. Submitted secrets are not persisted in browser storage, are cleared after successful save, and saved credentials are labeled unverified. E2E verification requires a dedicated Preview database and was not run.
5. **No connector consumes decrypted values yet.** The internal decryption primitive is available for a future authorized adapter, but no external API call or permission verification is implemented in this phase.
6. **No Vercel or production verification was performed.** This change has not been deployed or pushed.

## Readiness

The UI and code foundation are **ready for isolated Preview database verification after the test configuration and restricted database access are explicitly prepared**. It is **not production-ready for storing real website credentials** until isolated persistence, indexes, secure key provisioning/recovery, and operational rotation tests pass. No provider permission verification or external adapter is implemented.

