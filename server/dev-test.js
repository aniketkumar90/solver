import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { assertSafeTestEnvironment } from './test-environment-safety.js';

const PREVIEW_DATABASE_LABEL = 'solver_preview';
const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
const testEnvPath = path.join(serverDirectory, '.env.test');

if (process.env.VERCEL === '1' || process.env.NODE_ENV === 'production') {
  console.error('Test API startup blocked: this runner is local-test only. No database connection was opened.');
  process.exit(1);
}

if (!fs.existsSync(testEnvPath)) {
  console.error('Test API startup blocked: create server/.env.test from server/.env.test.example and configure verified isolated Preview settings.');
  process.exit(1);
}

const testConfig = dotenv.parse(fs.readFileSync(testEnvPath));
for (const key of [
  'MONGODB_URI', 'JWT_SECRET', 'PORT', 'CLIENT_ORIGIN',
  'VITE_API_URL',
  'SOLVER_TEST_DB_TARGET', 'SOLVER_TEST_DB_ISOLATION_CONFIRMED',
  'SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW'
]) {
  if (Object.hasOwn(testConfig, key)) process.env[key] = testConfig[key];
  else delete process.env[key];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = testEnvPath;

try {
  assertSafeTestEnvironment(process.env);
} catch (error) {
  console.error(`Test API startup blocked: ${error.code || 'TEST_CONFIGURATION_INVALID'}. No database connection was opened.`);
  process.exit(1);
}

try {
  const { connectToDatabase } = await import('./database.js');
  await connectToDatabase();
  const { default: app } = await import('./app.js');
  const port = Number(process.env.PORT) || 4000;
  const server = app.listen(port, '127.0.0.1', () => {
    console.log(`SOLVER isolated test API listening at http://127.0.0.1:${port}; database=${PREVIEW_DATABASE_LABEL}`);
  });
  const shutdown = async () => {
    server.close(async () => {
      const mongoose = (await import('mongoose')).default;
      await mongoose.disconnect();
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch {
  console.error('Test API startup failed during database initialization. Connection details were suppressed.');
  process.exit(1);
}
