# REST API reference

Base URL: `http://localhost:4000/api`. Protected endpoints require `Authorization: Bearer <JWT>`.

## Authentication

- `POST /auth/register` — `{ name, email, password }`; password is 10–128 characters. Role is always `website_manager`.
- `POST /auth/login` — `{ email, password }`; returns `{ token, user }`.
- `GET /auth/me` — returns the current account.
- `POST /auth/logout` — acknowledges client logout. The browser discards its JWT.
- `POST /auth/forgot-password` — `{ email }`; privacy-preserving setup response. Mail/reset delivery is not configured in Phase 1.

## Websites and dashboard

- `GET /dashboard` — aggregates real records in the caller's tenant, or platform scope for super admins.
- `GET /websites?page=1&limit=20&search=term` — paginated list.
- `POST /websites` — `{ name, url, description? }`; URL must be HTTP(S). Performs a 5-second HEAD reachability check, creates a unique `SITE-<id>` ID and a default isolated environment.
- `GET /websites/:websiteId` — owner-scoped detail, settings and recent audit records.
- `POST /websites` — now performs a DNS-safe read-only connection check and bounded initial discovery; returns the website and actual connection status.
- `GET /websites/:websiteId/connection` — owner-scoped connector, verification, discovery, pages and activity data.
- `POST /websites/:websiteId/verify` — repeat public read-only verification and technology detection.
- `POST /websites/:websiteId/discover` — body `{ maxPages?: 1..40 }`; read-only discovery with robots and sitemap handling.
- `POST /websites/:websiteId/connector-token` — issue a one-time HTTPS domain-proof token; response includes installation instructions.
- `POST /websites/:websiteId/verify-authorization` — verify that the active token is published at `/.well-known/solver-verification.txt`.
- `DELETE /websites/:websiteId/connector-token` — revoke the active authorization token.
- `GET /admin/connectors?page=&limit=&status=` — super-admin connector health and status counts.
- `GET /admin/connectors/:websiteId` — super-admin website connector environment, discovery and connection activity.
- `GET /admin/system/atlas-diagnostics` — super-admin-only read-only backend diagnostics for the existing MongoDB Atlas connection (driver state, SRV and shard DNS, bounded shard TCP checks, authenticated ping, and read-only `listCollections`). The response contains sanitized statuses and categories only.
- `GET /admin/system/jobs`, `PATCH /admin/system/jobs/:jobId`, `POST /admin/system/jobs/:jobId/retry` — super-admin-only platform automation job management and execution history.
- `GET /admin/system/settings` — super-admin-only read-only platform configuration, security, Vault, and Cron readiness status (no secret values).

## Credential Vault

- `GET /websites/:websiteId/environments/:environmentId/credentials` — masked credential metadata only.
- `POST /websites/:websiteId/environments/:environmentId/credentials` — encrypt and store a secret using AES-256-GCM envelope encryption.
- `PATCH /websites/:websiteId/environments/:environmentId/credentials/:credentialId` & `POST .../rotate` — replace/rotate secret material.
- `POST /websites/:websiteId/environments/:environmentId/credentials/:credentialId/disable` & `.../enable` — temporarily disable or re-enable an active credential without erasing ciphertext.
- `POST /websites/:websiteId/environments/:environmentId/credentials/:credentialId/revoke` — mark revoked and erase encrypted fields.
- `DELETE /websites/:websiteId/environments/:environmentId/credentials/:credentialId` — delete scoped credential metadata.

## Provider Connections & Permissions

- `GET /connections/providers` — list registered provider adapters (`solver_connector`, `custom_rest`, `custom_graphql`, `wordpress`, `shopify`, `wix`, `webflow`).
- `GET /websites/:websiteId/connections` — list environment-scoped `WebsiteIntegration` records and `WebsiteCapabilityGrant` matrices.
- `POST /websites/:websiteId/environments/:environmentId/connections` — create non-secret integration configuration.
- `PATCH /websites/:websiteId/environments/:environmentId/connections/:integrationId` — update integration configuration.
- `POST /websites/:websiteId/environments/:environmentId/connections/:integrationId/verify` — run SSRF-safe read-only capability probes using Vault credentials.
- `GET /websites/:websiteId/environments/:environmentId/connections/:integrationId/capabilities` — read latest per-capability grant statuses.
- `POST /websites/:websiteId/environments/:environmentId/connections/:integrationId/disconnect` & `DELETE .../:integrationId` — disconnect/remove integration without deleting website data.
- `POST .../:integrationId/oauth/start` & `GET /connections/oauth/:provider/callback` — one-time PKCE/state OAuth flow.

## Content Proposals, History & Rollback

- `GET .../connections/:integrationId/content` & `GET .../content/:remoteId` — read authorized remote content.
- `GET .../connections/:integrationId/proposals` & `GET .../proposals/:proposalId` — list and inspect proposals.
- `POST .../connections/:integrationId/proposals` & `POST .../proposals/from-seo` — create a preview/diff proposal (`beforeSnapshot`, `remoteRevision`, `snapshotHash`) with zero external writes.
- `POST .../proposals/:proposalId/approve` — explicit approval (publication-sensitive actions require `confirmAction` and `snapshotHash`).
- `POST .../proposals/:proposalId/apply` — checks approval, remote revision conflict, and `idempotencyKey`, applies change, verifies result, and records `Backup`, `ContentVersion`, `UpdateHistory`, and `ContentOperation`.
- `GET .../connections/:integrationId/history` & `POST .../operations/:operationId/rollback` — operation history and compensating rollback where supported.

## Analytics, Quotas, Automation & Monitoring

- `GET /websites/:websiteId/analytics/overview` — real persisted `GscMetric`, `Ga4Metric`, and `KeywordHistory` summaries (`setup_required` when empty).
- `POST /websites/:websiteId/analytics/gsc/import`, `.../ga4/import`, `.../keywords/import` — import bounded real analytics/keyword rows.
- `GET /websites/:websiteId/quotas` — infrastructure-aware usage counts vs limits.
- `GET /websites/:websiteId/automation-jobs`, `POST .../automation-jobs`, `PATCH .../automation-jobs/:jobId`, `POST .../automation-jobs/:jobId/run` — explicitly permitted automation job management and execution.
- `GET /notifications` & `PATCH /notifications/:id/read` — owner-scoped monitoring notifications.

## Super admin

- `GET /admin/users?page=1&limit=20&search=&role=&status=`
- `PATCH /admin/users/:id` — `{ role?: "super_admin"|"website_manager"|"viewer", status?: "active"|"inactive" }`; will not deactivate/demote the last active super admin.
- `PATCH /admin/websites/:websiteId/status` — `{ status: "reachable"|"suspended" }`.
- `GET /admin/logs?page=1&limit=30`.

## Errors

Errors use `{ error, details? }`. Validation is 400, authentication 401, authorization 403, missing records 404, and conflicts 409. List endpoints use `{ items, total, page, limit }`.
