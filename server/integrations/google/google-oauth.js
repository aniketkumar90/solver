import { SafeApiHttpClient } from '../website-connectors/security/safe-api-http.js';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/analytics.readonly'
];

export function getGoogleOAuthConfig(env = process.env) {
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();
  const configured = Boolean(clientId && clientSecret);
  return {
    configured,
    pendingExternalCredentials: !configured,
    clientId,
    clientSecret
  };
}

export function buildGoogleAuthUrl({ state, codeChallenge, redirectUri, scopes = GOOGLE_SCOPES, env = process.env }) {
  const cfg = getGoogleOAuthConfig(env);
  if (!cfg.configured) {
    const err = new Error('Google OAuth client credentials are not configured on the server.');
    err.code = 'GOOGLE_OAUTH_NOT_CONFIGURED';
    throw err;
  }
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.href;
}

export async function exchangeGoogleCode({ code, codeVerifier, redirectUri, httpClient = new SafeApiHttpClient(), env = process.env }) {
  const cfg = getGoogleOAuthConfig(env);
  if (!cfg.configured) {
    const err = new Error('Google OAuth client credentials are not configured on the server.');
    err.code = 'GOOGLE_OAUTH_NOT_CONFIGURED';
    throw err;
  }
  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: codeVerifier
  }).toString();

  const res = await httpClient.request({
    baseUrl: 'https://oauth2.googleapis.com',
    path: '/token',
    allowedPathPrefixes: ['/token'],
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    readOnly: false
  });
  if (res.status < 200 || res.status >= 300 || !res.json?.access_token) {
    const detail = [res.json?.error, res.json?.error_description].filter(Boolean).join(': ');
    const err = new Error(detail ? `Google OAuth token exchange failed (${detail}).` : 'Google OAuth token exchange failed.');
    err.code = 'GOOGLE_OAUTH_EXCHANGE_FAILED';
    throw err;
  }
  return res.json;
}

export async function refreshGoogleToken({ refreshToken, httpClient = new SafeApiHttpClient(), env = process.env }) {
  const cfg = getGoogleOAuthConfig(env);
  if (!cfg.configured) {
    const err = new Error('Google OAuth client credentials are not configured on the server.');
    err.code = 'GOOGLE_OAUTH_NOT_CONFIGURED';
    throw err;
  }
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: 'refresh_token'
  }).toString();

  const res = await httpClient.request({
    baseUrl: 'https://oauth2.googleapis.com',
    path: '/token',
    allowedPathPrefixes: ['/token'],
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    readOnly: false
  });
  if (res.status < 200 || res.status >= 300 || !res.json?.access_token) {
    const err = new Error('Google OAuth token refresh failed.');
    err.code = 'GOOGLE_OAUTH_REFRESH_FAILED';
    throw err;
  }
  return res.json;
}

export async function revokeGoogleToken({ token, httpClient = new SafeApiHttpClient() }) {
  try {
    const res = await httpClient.request({
      baseUrl: 'https://oauth2.googleapis.com',
      path: '/revoke',
      allowedPathPrefixes: ['/revoke'],
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
      readOnly: false
    });
    return { remoteRevoked: res.status >= 200 && res.status < 300 };
  } catch {
    return { remoteRevoked: false };
  }
}
