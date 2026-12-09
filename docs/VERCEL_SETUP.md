# Vercel Deployment Setup Guide

SOLVER uses **two independent Vercel projects** from `aniketkumar90/solver` (do not combine or duplicate projects):

1. **Backend API Project (`solver-api`)**
   - **Root Directory:** `server`
   - **Framework Preset:** Other
   - **Install Command:** `npm install`
   - **Build Command:** *(none / leave empty)*
   - **Entrypoint / Config:** `server/index.js` + `server/vercel.json` (`maxDuration: 60` seconds).
   - **Health Check:** `GET /api/health` -> returns `200 { status: "ok", database: "connected" }` (or `503` if DB is unavailable).
   - **Cron Jobs (`server/vercel.json`):**
     - `/api/internal/website-setup/worker` at `0 8 * * *` (daily)
     - `/api/internal/automation/worker` at `0 9 * * *` (daily)
     - Both require `Authorization: Bearer <CRON_SECRET>`.
     - *Note:* Vercel Hobby allows daily Cron jobs only. Hourly automation schedules require Vercel Pro or an external authenticated scheduler.

2. **Frontend SPA Project (`solver-client`)**
   - **Root Directory:** `client`
   - **Framework Preset:** Vite
   - **Install Command:** `npm install`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - **Rewrites:** `client/vercel.json` rewrites `/(.*)` to `/index.html`.

## Preview vs. Production Environment Separation
- **Preview Environment (configure first):**
  - `solver-api` Preview env: `MONGODB_URI` pointing **only** to `solver_preview`, Preview-only `JWT_SECRET`, `CRON_SECRET`, `CREDENTIAL_VAULT_KEYRING`, and `CLIENT_ORIGIN` set to the Preview frontend URL.
  - `solver-client` Preview env: `VITE_API_URL` set to `https://<preview-api-domain>/api`.
- **Production Environment (separate approval required):**
  - Must use a separate Production Atlas database/user, distinct `JWT_SECRET`, `CRON_SECRET`, `CREDENTIAL_VAULT_KEYRING` (with offline escrow), and exact Production `CLIENT_ORIGIN`.
  - Note that Vercel Hobby terms restrict commercial SaaS use; budget for Vercel Pro before commercial Production launch.

## Pre-Deploy Verification Sequence
1. Deploy Preview `solver-api` and verify `GET /api/health` returns `200`.
2. Deploy Preview `solver-client` with `VITE_API_URL` pointing to Preview `solver-api`.
3. Log in as Super Admin and run `/admin/system-health` (`GET /api/admin/system/atlas-diagnostics`) to verify Atlas DNS, TCP, ping, and `listCollections`.
4. Verify Cron protection (`401` without `CRON_SECRET`, `200` with `CRON_SECRET`).
5. Only after Preview passes all checks, request explicit approval for Production deployment.
