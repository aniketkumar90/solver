import test from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeTestEnvironment, testDatabaseName } from '../test-environment-safety.js';

const base = {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb+srv://example.invalid/solver_preview',
  JWT_SECRET: 'x'.repeat(40),
  PORT: '4000',
  CLIENT_ORIGIN: 'http://localhost:5173',
  VITE_API_URL: 'http://localhost:4000/api',
  SOLVER_TEST_DB_TARGET: 'solver_preview',
  SOLVER_TEST_DB_ISOLATION_CONFIRMED: 'true',
  SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW: 'true'
};

test('test database guard accepts only explicitly confirmed solver_preview configuration', () => {
  assert.deepEqual(assertSafeTestEnvironment(base), { database: 'solver_preview' });
});

test('test database guard rejects the existing solver database without exposing its URI', () => {
  let error;
  try {
    assertSafeTestEnvironment({ ...base, MONGODB_URI: 'mongodb+srv://example.invalid/solver' });
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof Error);
  assert.equal(error.code, 'ISOLATED_PREVIEW_DATABASE_REQUIRED');
  assert.equal(error.message.includes('example.invalid'), false);
  assert.equal(error.message.includes('example.invalid'), false);
});

test('test database guard rejects production and unconfirmed Atlas permissions', () => {
  assert.throws(() => assertSafeTestEnvironment({ ...base, NODE_ENV: 'production' }), { code: 'TEST_RUNTIME_NOT_LOCAL' });
  assert.throws(() => assertSafeTestEnvironment({ ...base, VERCEL: '1' }), { code: 'TEST_RUNTIME_NOT_LOCAL' });
  assert.throws(() => assertSafeTestEnvironment({ ...base, SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW: 'false' }), { code: 'ATLAS_PREVIEW_ISOLATION_CONFIRMATION_REQUIRED' });
});

test('Preview guard rejects wrong and production database names without exposing URI',()=>{
  for(const name of ['solver','production','solver_preview_extra'])assert.throws(()=>assertSafeTestEnvironment({...base,MONGODB_URI:`mongodb://user:secret@localhost/${name}`}),{code:'ISOLATED_PREVIEW_DATABASE_REQUIRED'});
  assert.throws(()=>assertSafeTestEnvironment({...base,MONGODB_URI:'mongodb://localhost/solver_preview?dbName=production'}),{code:'ISOLATED_PREVIEW_DATABASE_REQUIRED'});
});

test('Preview guard rejects each missing confirmation and any enabled Vercel runtime',()=>{
  for(const key of ['SOLVER_TEST_DB_TARGET','SOLVER_TEST_DB_ISOLATION_CONFIRMED','SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW']){const env={...base};delete env[key];assert.throws(()=>assertSafeTestEnvironment(env));}
  assert.throws(()=>assertSafeTestEnvironment({...base,VERCEL:'1'}),{code:'TEST_RUNTIME_NOT_LOCAL'});
  assert.throws(()=>assertSafeTestEnvironment({...base,VERCEL:'true'}),{code:'TEST_RUNTIME_NOT_LOCAL'});
});

test('test database guard rejects a missing URI or missing isolation confirmation', () => {
  assert.throws(() => assertSafeTestEnvironment({ ...base, MONGODB_URI: '' }), { code: 'ISOLATED_PREVIEW_DATABASE_REQUIRED' });
  assert.throws(() => assertSafeTestEnvironment({ ...base, SOLVER_TEST_DB_ISOLATION_CONFIRMED: 'false' }), { code: 'ATLAS_PREVIEW_ISOLATION_CONFIRMATION_REQUIRED' });
});

test('test database guard rejects non-local frontend and API targets', () => {
  assert.throws(() => assertSafeTestEnvironment({ ...base, VITE_API_URL: 'https://solver-hbc7.vercel.app/api' }), { code: 'LOCAL_FRONTEND_API_CONFIGURATION_REQUIRED' });
  assert.throws(() => assertSafeTestEnvironment({ ...base, CLIENT_ORIGIN: 'https://solver-pearl.vercel.app' }), { code: 'LOCAL_FRONTEND_API_CONFIGURATION_REQUIRED' });
});

test('test database name parser rejects malformed or unscoped URIs', () => {
  assert.equal(testDatabaseName('not-a-uri'), null);
  assert.equal(testDatabaseName('mongodb://localhost:27017/'), null);
  assert.equal(testDatabaseName('mongodb://localhost:27017/solver'), 'solver');
});
