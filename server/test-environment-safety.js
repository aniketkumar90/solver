const PREVIEW_DATABASE = 'solver_preview';

function safeFailure(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export function testDatabaseName(uri) {
  if (typeof uri !== 'string' || !uri.trim()) return null;
  try {
    const parsed = new URL(uri);
    if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) return null;
    const queryDatabase = parsed.searchParams.get('dbName');
    if (queryDatabase && queryDatabase !== PREVIEW_DATABASE) return null;
    const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    return databaseName || null;
  } catch {
    return null;
  }
}

export function assertSafeTestEnvironment(env = process.env) {
  if ((typeof env.VERCEL === 'string' && env.VERCEL.length > 0) || env.NODE_ENV === 'production') {
    throw safeFailure('TEST_RUNTIME_NOT_LOCAL');
  }
  if (env.NODE_ENV !== 'test') throw safeFailure('TEST_RUNTIME_REQUIRED');
  if (testDatabaseName(env.MONGODB_URI) !== PREVIEW_DATABASE) {
    throw safeFailure('ISOLATED_PREVIEW_DATABASE_REQUIRED');
  }
  if (env.SOLVER_TEST_DB_TARGET !== PREVIEW_DATABASE ||
      env.SOLVER_TEST_DB_ISOLATION_CONFIRMED !== 'true' ||
      env.SOLVER_TEST_DB_USER_RESTRICTED_TO_PREVIEW !== 'true') {
    throw safeFailure('ATLAS_PREVIEW_ISOLATION_CONFIRMATION_REQUIRED');
  }
  if (env.PORT !== '4000' || env.CLIENT_ORIGIN !== 'http://localhost:5173' ||
      env.VITE_API_URL !== 'http://localhost:4000/api') {
    throw safeFailure('LOCAL_FRONTEND_API_CONFIGURATION_REQUIRED');
  }
  if (typeof env.JWT_SECRET !== 'string' || env.JWT_SECRET.length < 32) {
    throw safeFailure('LOCAL_TEST_JWT_SECRET_REQUIRED');
  }
  return { database: PREVIEW_DATABASE };
}
