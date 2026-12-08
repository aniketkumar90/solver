import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { assertSafeTestEnvironment } from '../../server/test-environment-safety.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDirectory = path.resolve(here, '../../server');
const testEnvPath = path.join(serverDirectory, '.env.test');
const requireFromServer = createRequire(path.join(serverDirectory, 'package.json'));
const dotenv = requireFromServer('dotenv');
const testKeys = [
  'NODE_ENV', 'MONGODB_URI', 'JWT_SECRET', 'PORT', 'CLIENT_ORIGIN', 'VITE_API_URL',
  'E2E_BASE_URL', 'E2E_MANAGER_EMAIL', 'E2E_MANAGER_PASSWORD',
  'E2E_SUPER_ADMIN_EMAIL', 'E2E_SUPER_ADMIN_PASSWORD',
  'SOLVER_TEST_DB_TARGET', 'SOLVER_TEST_DB_ISOLATION_CONFIRMED',
  'SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW'
];

export function loadVerifiedTestConfig({ requireAccounts = false } = {}) {
  if (process.env.VERCEL === '1' || process.env.NODE_ENV === 'production') {
    throw new Error('Test environment blocked outside a local non-Production runtime.');
  }
  if (!fs.existsSync(testEnvPath)) throw new Error('Test environment blocked: server/.env.test is missing.');
  const values = dotenv.parse(fs.readFileSync(testEnvPath));
  for (const key of testKeys) {
    delete process.env[key];
    if (Object.hasOwn(values, key)) process.env[key] = values[key];
  }
  assertSafeTestEnvironment(process.env);
  if (process.env.E2E_BASE_URL !== 'http://localhost:5173') {
    throw new Error('Test frontend must use http://localhost:5173 from server/.env.test.');
  }
  if (requireAccounts) {
    for (const key of ['E2E_MANAGER_EMAIL', 'E2E_MANAGER_PASSWORD', 'E2E_SUPER_ADMIN_EMAIL', 'E2E_SUPER_ADMIN_PASSWORD']) {
      if (!process.env[key]) throw new Error(`Browser tests require ${key} in server/.env.test.`);
    }
  }
  return {
    baseUrl: process.env.E2E_BASE_URL,
    apiUrl: process.env.VITE_API_URL,
    port: process.env.PORT,
    managerEmail: process.env.E2E_MANAGER_EMAIL,
    managerPassword: process.env.E2E_MANAGER_PASSWORD,
    superAdminEmail: process.env.E2E_SUPER_ADMIN_EMAIL,
    superAdminPassword: process.env.E2E_SUPER_ADMIN_PASSWORD
  };
}
