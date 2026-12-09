# SOLVER Infrastructure Readiness & Setup Guide

**Repository:** `aniketkumar90/solver`  
**Local Workspace:** `C:\Users\anike\OneDrive\Desktop\solver ai`  
**Status:** Codebase and configuration templates are ready; MongoDB Atlas and Vercel accounts/projects are **not yet provisioned**.

---

## 1. Existing Architecture & Readiness Audit

| Component | Verified Implementation |
|---|---|
| **Frontend** | React 18, Vite 6 (`client/vite.config.js`), React Router v7, Axios (`client/src/api.js` using `VITE_API_URL` or `/api` fallback). Build: `npm run build`, output: `client/dist/`, SPA fallback rewrite in `client/vercel.json`. |
| **Backend** | Express 4 + Mongoose 8 (`server/app.js`, Vercel serverless entry `server/index.js`, local dev `server/dev.js`). Function max duration: `60s` (`server/vercel.json`). |
| **Vercel Project Topology** | **Two separate Vercel projects** (`client/` root and `server/` root). Do not merge into one project or create duplicate projects. |
| **CORS & Routing** | `server/app.js` trims comma-separated `CLIENT_ORIGIN` origins (`credentials: false`). `client/src/api.js` sends `Authorization: Bearer <token>` to `VITE_API_URL`. |
| **Database Connection** | `server/database.js`: module-scoped connection reuse, `autoIndex: false`, `serverSelectionTimeoutMS: 8000`, `connectTimeoutMS: 8000`, `socketTimeoutMS: 12000`, `waitQueueTimeoutMS: 5000`. Throws in `NODE_ENV=production` if `MONGODB_URI` is missing. |
| **Diagnostics** | `GET /api/admin/system/atlas-diagnostics` (`super_admin` only): read-only DNS SRV/shard, TCP 27017, authenticated `ping`, and `listCollections`. Zero database writes. |
| **Cron Workers** | `server/vercel.json` schedules `/api/internal/website-setup/worker` (`0 8 * * *`) and `/api/internal/automation/worker` (`0 9 * * *`). Both require `Authorization: Bearer <CRON_SECRET>` (`timingSafeEqual`). |
| **Preview Safety Guard** | `server/test-environment-safety.js` enforces `NODE_ENV=test`, exact database name `solver_preview`, explicit isolation flags, local targets, and non-Vercel runtime for `verify-phase2-live.js` and `client/e2e/add-website-workflow.mjs`. |

---

## 2. Automated vs. User-Required Actions

### Already Automated in Repository
- Serverless Express entrypoint (`server/index.js`) and SPA rewrite (`client/vercel.json`).
- Read-only Atlas diagnostics (`server/diagnostics/atlas.js`).
- Duplicate-safe explicit index migration scripts (`server/scripts/migrate-website-indexes.js`, `server/scripts/migrate-credential-indexes.js`).
- Strict `solver_preview` guard (`server/test-environment-safety.js`).
- Hobby-compatible daily Cron definitions (`server/vercel.json`).

### User Actions Required Before Live Preview Verification
1. **MongoDB Atlas:** Create dedicated SOLVER project, M0/Preview cluster, `solver_preview` database, and restricted `readWrite` user scoped solely to `solver_preview` (see [ATLAS_SETUP.md](ATLAS_SETUP.md)).
2. **Local Preview Config:** Populate `server/.env.test` (untracked by Git) with the `solver_preview` URI and isolation flags, then run index migrations and `verify-phase2-live.js`.
3. **Vercel Projects:** Create/link two Vercel projects (`solver-client` rooted at `client/`, `solver-api` rooted at `server/`), configure Preview vs. Production environment variables (see [VERCEL_SETUP.md](VERCEL_SETUP.md) and [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md)).
4. **Optional External Credentials:** Provision `CREDENTIAL_VAULT_KEYRING`, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, and an email provider if password-reset emails are needed.
