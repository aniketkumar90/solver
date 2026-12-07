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
- `GET /admin/system/atlas-diagnostics` — super-admin-only backend diagnostics for the existing MongoDB Atlas connection, including driver state, SRV and shard DNS, bounded shard TCP checks, authenticated ping, and a temporary read/write probe in the dedicated diagnostics collection. The response contains sanitized statuses and categories only.

## Super admin

- `GET /admin/users?page=1&limit=20&search=&role=&status=`
- `PATCH /admin/users/:id` — `{ role?: "super_admin"|"website_manager"|"viewer", status?: "active"|"inactive" }`; will not deactivate/demote the last active super admin.
- `PATCH /admin/websites/:websiteId/status` — `{ status: "reachable"|"suspended" }`.
- `GET /admin/logs?page=1&limit=30`.

## Errors

Errors use `{ error, details? }`. Validation is 400, authentication 401, authorization 403, missing records 404, and conflicts 409. List endpoints use `{ items, total, page, limit }`.
