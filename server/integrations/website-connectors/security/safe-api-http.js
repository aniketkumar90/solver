import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { isPublicIp, SafeHttpError } from './safe-http.js';

const SECRET_QUERY_PARAMS = new Set([
  'token', 'access_token', 'refresh_token', 'api_key', 'apikey',
  'secret', 'client_secret', 'password', 'passwd', 'auth', 'key', 'code'
]);

const SENSITIVE_HEADER_NAMES = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-auth-token']);

export function redactHeaders(headers = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(headers)) {
    safe[k] = SENSITIVE_HEADER_NAMES.has(k.toLowerCase()) ? '[REDACTED]' : v;
  }
  return safe;
}

export function validateApiBaseUrl(input, { allowInsecureHttp = false } = {}) {
  let url;
  try {
    url = new URL(String(input || '').trim());
  } catch {
    throw new SafeHttpError('INVALID_URL', 'A valid API base URL is required.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const allowedProtocols = allowInsecureHttp ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(url.protocol) || url.username || url.password) {
    throw new SafeHttpError('ENDPOINT_BLOCKED', allowInsecureHttp ? 'Only HTTP(S) URLs without embedded credentials are allowed.' : 'API connections require HTTPS without embedded credentials.');
  }
  for (const param of url.searchParams.keys()) {
    if (SECRET_QUERY_PARAMS.has(param.toLowerCase())) {
      throw new SafeHttpError('ENDPOINT_BLOCKED', 'Credentials must not be passed in URL query parameters.');
    }
  }
  if (!allowInsecureHttp && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || (net.isIP(host) && !isPublicIp(host)))) {
    throw new SafeHttpError('ENDPOINT_BLOCKED', 'Local and private network destinations are blocked.');
  }
  if (url.port && !['443', ...(allowInsecureHttp ? ['80'] : [])].includes(url.port) && !allowInsecureHttp) {
    throw new SafeHttpError('ENDPOINT_BLOCKED', 'Only standard HTTPS port 443 is permitted.');
  }
  url.hash = '';
  return url;
}

export function resolveAllowlistedEndpoint(baseUrl, pathOrEndpoint, allowedPathPrefixes = [], { allowInsecureHttp = false } = {}) {
  const base = validateApiBaseUrl(baseUrl, { allowInsecureHttp });
  const raw = String(pathOrEndpoint || '').trim();
  if (!raw) return base;
  let target;
  try {
    target = new URL(raw, base);
  } catch {
    throw new SafeHttpError('ENDPOINT_BLOCKED', 'Invalid API endpoint path.');
  }
  if (target.origin !== base.origin) {
    throw new SafeHttpError('ENDPOINT_BLOCKED', 'Endpoint origin must match the configured integration base URL.');
  }
  for (const param of target.searchParams.keys()) {
    if (SECRET_QUERY_PARAMS.has(param.toLowerCase())) {
      throw new SafeHttpError('ENDPOINT_BLOCKED', 'Credentials must not be passed in URL query parameters.');
    }
  }
  if (Array.isArray(allowedPathPrefixes) && allowedPathPrefixes.length > 0) {
    const normalizedPath = target.pathname;
    const allowed = allowedPathPrefixes.some(prefix => {
      const p = String(prefix || '').trim();
      return p && (normalizedPath === p || normalizedPath.startsWith(p.endsWith('/') ? p : `${p}/`) || (p === '/' && normalizedPath.startsWith('/')));
    });
    if (!allowed) {
      throw new SafeHttpError('ENDPOINT_BLOCKED', 'Endpoint path is not in the integration allowlist.');
    }
  }
  target.hash = '';
  return target;
}

export function categorizeProviderError(errorOrStatus) {
  if (typeof errorOrStatus === 'number') {
    if (errorOrStatus === 401) return 'AUTHENTICATION_FAILED';
    if (errorOrStatus === 403) return 'SCOPE_MISSING';
    if (errorOrStatus === 404 || errorOrStatus === 405) return 'UNSUPPORTED';
    if (errorOrStatus === 429) return 'RATE_LIMITED';
    if (errorOrStatus >= 500) return 'PROVIDER_UNAVAILABLE';
    if (errorOrStatus >= 400) return 'ENDPOINT_BLOCKED';
    return null;
  }
  const code = errorOrStatus?.code || '';
  if (code === 'TIMEOUT' || code === 'DNS_TIMEOUT' || code === 'CHECK_TIMEOUT') return 'TIMEOUT';
  if (code === 'DNS_FAILED') return 'DNS_FAILED';
  if (code === 'ENDPOINT_BLOCKED' || code === 'PRIVATE_ADDRESS' || code === 'PORT_BLOCKED' || code === 'INVALID_URL' || code === 'REDIRECT_BLOCKED') return 'ENDPOINT_BLOCKED';
  return 'PROVIDER_UNAVAILABLE';
}

export class SafeApiHttpClient {
  constructor({ resolver = dns.lookup, requestImpl, timeoutMs = 8000, maxBytes = 1024 * 1024, allowInsecureHttp = false } = {}) {
    this.resolver = resolver;
    this.requestImpl = requestImpl;
    this.timeoutMs = Math.min(20000, Math.max(500, Number(timeoutMs) || 8000));
    this.maxBytes = Math.min(2 * 1024 * 1024, Math.max(1024, Number(maxBytes) || 1024 * 1024));
    this.allowInsecureHttp = Boolean(allowInsecureHttp && process.env.NODE_ENV !== 'production');
  }

  async resolveAddress(hostname, signal) {
    if (net.isIP(hostname)) {
      if (!this.allowInsecureHttp && !isPublicIp(hostname)) {
        throw new SafeHttpError('ENDPOINT_BLOCKED', 'Private and reserved IP addresses are blocked.');
      }
      return { address: hostname, family: net.isIP(hostname) };
    }
    let timer;
    try {
      const addresses = await Promise.race([
        this.resolver(hostname, { all: true, verbatim: true }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new SafeHttpError('DNS_TIMEOUT', 'API hostname lookup timed out.')), this.timeoutMs);
        })
      ]);
      if (!addresses?.length || (!this.allowInsecureHttp && addresses.some(a => !isPublicIp(a.address)))) {
        throw new SafeHttpError('ENDPOINT_BLOCKED', 'API hostname resolves to a private or reserved address.');
      }
      return addresses[0];
    } catch (error) {
      if (error instanceof SafeHttpError) throw error;
      throw new SafeHttpError('DNS_FAILED', 'API hostname could not be resolved.');
    } finally {
      clearTimeout(timer);
      if (signal?.aborted) throw new SafeHttpError('CHECK_TIMEOUT', 'API request was cancelled.');
    }
  }

  async request({ baseUrl, path = '', allowedPathPrefixes = [], method = 'GET', headers = {}, body = null, readOnly = true, signal } = {}) {
    const normalizedMethod = String(method || 'GET').toUpperCase();
    if (readOnly && normalizedMethod !== 'GET' && normalizedMethod !== 'HEAD') {
      throw new SafeHttpError('ENDPOINT_BLOCKED', 'Read-only verification cannot execute mutating HTTP methods.');
    }
    const target = resolveAllowlistedEndpoint(baseUrl, path, allowedPathPrefixes, { allowInsecureHttp: this.allowInsecureHttp });
    const hostname = target.hostname.replace(/^\[|\]$/g, '');
    const address = await this.resolveAddress(hostname, signal);

    if (this.requestImpl) {
      const res = await this.requestImpl(target, address, { method: normalizedMethod, headers, body, timeoutMs: this.timeoutMs, maxBytes: this.maxBytes, signal });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        throw new SafeHttpError('REDIRECT_BLOCKED', 'Authenticated API requests do not follow redirects.');
      }
      return { ...res, url: target.href };
    }

    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new SafeHttpError('CHECK_TIMEOUT', 'API request was cancelled.'));
      const mod = target.protocol === 'https:' ? https : http;
      const lookup = (hn, opts, cb) => {
        if (typeof opts === 'function') { cb = opts; opts = {}; }
        if (opts?.all) cb(null, [{ address: address.address, family: address.family }]);
        else cb(null, address.address, address.family);
      };
      const reqHeaders = {
        'user-agent': 'SOLVER-Authorized-Connector/1.0',
        'accept': 'application/json, text/plain;q=0.8',
        'accept-encoding': 'identity',
        ...headers
      };
      const payload = body === null || body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
      if (payload !== null && !Object.keys(reqHeaders).some(k => k.toLowerCase() === 'content-type')) {
        reqHeaders['content-type'] = 'application/json';
      }
      const req = mod.request(target, {
        method: normalizedMethod,
        headers: reqHeaders,
        lookup,
        servername: net.isIP(hostname) ? undefined : hostname
      }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
          res.resume();
          return reject(new SafeHttpError('REDIRECT_BLOCKED', 'Authenticated API requests do not follow redirects.'));
        }
        const chunks = [];
        let size = 0;
        const length = Number(res.headers['content-length'] || 0);
        if (length > this.maxBytes) {
          req.destroy(new SafeHttpError('RESPONSE_TOO_LARGE', 'API response exceeded the size limit.'));
          return;
        }
        res.on('data', chunk => {
          size += chunk.length;
          if (size > this.maxBytes) {
            req.destroy(new SafeHttpError('RESPONSE_TOO_LARGE', 'API response exceeded the size limit.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          cleanup();
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
          resolve({ status: res.statusCode || 0, headers: res.headers, body: text, json, url: target.href });
        });
      });
      const onAbort = () => req.destroy(new SafeHttpError('CHECK_TIMEOUT', 'API request was cancelled.'));
      const cleanup = () => signal?.removeEventListener('abort', onAbort);
      signal?.addEventListener('abort', onAbort, { once: true });
      req.setTimeout(this.timeoutMs, () => req.destroy(new SafeHttpError('TIMEOUT', 'API request timed out.')));
      req.on('error', error => {
        cleanup();
        reject(error instanceof SafeHttpError ? error : new SafeHttpError('PROVIDER_UNAVAILABLE', 'Provider API request failed.'));
      });
      if (payload !== null) req.write(payload);
      req.end();
    });
  }
}
