import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadVerifiedTestConfig } from './e2e/test-config.js';

const clientDirectory = path.dirname(fileURLToPath(import.meta.url));
const viteCli = path.join(clientDirectory, 'node_modules', 'vite', 'bin', 'vite.js');
let config;
try {
  config = loadVerifiedTestConfig();
} catch (error) {
  console.error(`Test frontend startup blocked: ${error.message}`);
  process.exit(1);
}

const childEnv = {};
for (const key of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
  if (process.env[key]) childEnv[key] = process.env[key];
}
childEnv.NODE_ENV = 'development';
childEnv.VITE_API_URL = config.apiUrl;

const vite = spawn(process.execPath, [viteCli, '--host', 'localhost'], {
  cwd: clientDirectory,
  env: childEnv,
  stdio: 'inherit'
});
vite.once('exit', code => process.exitCode = code ?? 1);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => vite.kill(signal));
