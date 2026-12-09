# SOLVER Environment Variable Inventory

Never commit `.env`, `.env.test`, or real secrets to Git. Never place backend secrets in `VITE_*` variables.

## Backend (`server/`)

| Variable | Scope | Required | Secret | Purpose & Provisioning |
|---|---|---|---|---|
| `NODE_ENV` | Local / Test / Vercel | Yes | No | Set `test` locally for Preview verification; Vercel sets `production` in serverless runtime. |
| `PORT` | Local / Test | Local only | No | Local API port (`4000`). Ignored on Vercel serverless. |
| `MONGODB_URI` | Preview / Prod | **Yes** | **Yes** | MongoDB Atlas SRV URI with TLS (`mongodb+srv://.../<db>?retryWrites=true&w=majority`). Use `solver_preview` in Preview and a separate DB/user in Production. |
| `JWT_SECRET` | Preview / Prod | **Yes** | **Yes** | 32+ char random secret for signing JWTs. Use distinct secrets for Preview and Production. |
| `JWT_EXPIRES_IN` | Preview / Prod | Optional | No | JWT TTL (default `7d`). |
| `CLIENT_ORIGIN` | Preview / Prod | **Yes** | No | Comma-separated exact frontend origin(s), e.g. `https://solver-client-preview.vercel.app`. |
| `CRON_SECRET` | Vercel Preview / Prod | **Yes** (on Vercel) | **Yes** | Random 32+ char bearer secret sent by Vercel Cron to `/api/internal/website-setup/worker` and `/api/internal/automation/worker`. |
| `CREDENTIAL_VAULT_KEYRING` | Preview / Prod | Required for Vault | **Yes** | JSON map `{"v1":"<base64-32-byte-key>"}`. Keep an offline escrow copy; losing it makes encrypted credentials unrecoverable. |
| `CREDENTIAL_VAULT_ACTIVE_KEY_VERSION` | Preview / Prod | Required for Vault | No | Active KEK version key in `CREDENTIAL_VAULT_KEYRING` (e.g. `v1`). |
| `GOOGLE_CLIENT_ID` | Preview / Prod | Optional | No | Google Cloud OAuth2 Client ID for Search Console & GA4 sync. |
| `GOOGLE_CLIENT_SECRET` | Preview / Prod | Optional | **Yes** | Google Cloud OAuth2 Client Secret. |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Seed script only | For `seed:admin` | Password: **Yes** | Used once by `npm run seed:admin`; `ADMIN_PASSWORD` must be >= 16 characters. Remove or rotate after seeding. |
| `CONNECTOR_TIMEOUT_MS` | Preview / Prod | Optional | No | Public crawler request timeout (default `7000`). |
| `CONNECTOR_MAX_RESPONSE_BYTES` | Preview / Prod | Optional | No | Max crawler response size (default `524288`). |
| `CONNECTOR_CONCURRENCY` | Preview / Prod | Optional | No | Global crawler concurrency (default `4`). |

## Local Preview Test Guard (`server/.env.test` only)

| Variable | Required | Secret | Purpose |
|---|---|---|---|
| `SOLVER_TEST_DB_TARGET` | Yes | No | Must be exactly `solver_preview`. |
| `SOLVER_TEST_DB_ISOLATION_CONFIRMED` | Yes | No | Must be `true`. |
| `SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW` | Yes | No | Must be `true` (confirming Atlas DB user has no access to Production DBs). |
| `SOLVER_RUN_LIVE_CONNECTOR_CHECKS` | For live script | No | Set to `yes` only when intentionally running `verify-phase2-live.js` against `solver_preview`. |

## Frontend (`client/`)

| Variable | Scope | Required | Secret | Purpose & Provisioning |
|---|---|---|---|---|
| `VITE_API_URL` | Local / Preview / Prod | **Yes** | No | Public backend API base URL including `/api`, e.g. `https://solver-api-preview.vercel.app/api` (or `http://localhost:4000/api` locally). |
