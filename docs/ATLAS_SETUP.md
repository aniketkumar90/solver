# MongoDB Atlas Setup Guide (Preview & Production Separation)

## 1. Create Dedicated Atlas Project & Preview Cluster
1. In MongoDB Atlas, create a dedicated project named **SOLVER**.
2. Create an isolated Preview cluster (e.g., `solver-preview-cluster`, M0 Free or dedicated tier).
3. Under **Database Access**, create a restricted Preview database user (e.g., `solver_preview_app`) with **Built-in Role / Custom Role**: `readWrite` scoped **strictly** to database `solver_preview`. Never grant `atlasAdmin`, `readWriteAnyDatabase`, or access to Production databases.
4. Under **Network Access**, allow access from Vercel/authorized IP ranges (or temporary local IP for initial migration/E2E verification).
5. Copy the `mongodb+srv://...` connection string and ensure the path specifies `/solver_preview` and TLS is enabled (default for `mongodb+srv://`).

## 2. Configure Local Preview Verification (`server/.env.test`)
1. Copy `server/.env.test.example` to `server/.env.test` (never commit `server/.env.test`).
2. Set:
   - `NODE_ENV=test`
   - `MONGODB_URI=mongodb+srv://<preview_user>:<password>@<cluster>/solver_preview?retryWrites=true&w=majority`
   - `SOLVER_TEST_DB_TARGET=solver_preview`
   - `SOLVER_TEST_DB_ISOLATION_CONFIRMED=true`
   - `SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW=true`
   - `PORT=4000`, `CLIENT_ORIGIN=http://localhost:5173`, `VITE_API_URL=http://localhost:4000/api`, and a 32+ char `JWT_SECRET`.

## 3. Index Readiness & Explicit Migrations
`server/database.js` sets `autoIndex: false`. Before enabling persistent writes on a new database:
1. Run website index dry-run inspection:
   `cd server && node scripts/migrate-website-indexes.js`
2. Apply website indexes (after verifying dry-run output is `safe: true`):
   `cd server && ALLOW_WEBSITE_INDEX_CREATION=true node scripts/migrate-website-indexes.js --apply`
3. Run Credential Vault index dry-run inspection:
   `cd server && node scripts/migrate-credential-indexes.js`
4. Apply Credential Vault indexes:
   `cd server && node scripts/migrate-credential-indexes.js --apply --confirm-target`

## 4. Safe Diagnostics & Live Preview Verification
- Seed initial Preview admin: `cd server && npm run seed:admin`
- Verify read-only Atlas diagnostics as Super Admin via `GET /api/admin/system/atlas-diagnostics` (performs DNS, TCP 27017, authenticated `ping`, and read-only `listCollections`).
- Run guarded live connector verification (only against `solver_preview`): `cd server && node scripts/verify-phase2-live.js`
