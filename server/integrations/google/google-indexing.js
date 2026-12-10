import { Website, WebsiteCredential } from '../../models/index.js';
import { resolveActiveCredentialSecret, updateWebsiteCredential } from '../website-connectors/credential-service.js';
import { SafeApiHttpClient } from '../website-connectors/security/safe-api-http.js';
import { getGoogleOAuthConfig, refreshGoogleToken } from './google-oauth.js';
import { fetchGscProperties } from './google-sync.js';

export async function requestCrawlAfterPublish({
  owner,
  websiteId,
  websiteUrl = '',
  publishedUrl = '',
  httpClient = new SafeApiHttpClient({ timeoutMs: 5000 })
}) {
  const result = { gscSitemap: 'skipped', indexNow: 'skipped' };

  try {
    const site = websiteUrl ? { url: websiteUrl } : await Website.findOne({ owner, websiteId }).select('url').lean();
    const baseOrigin = (() => {
      try { return new URL(site?.url || publishedUrl).origin; } catch { return ''; }
    })();
    const siteHost = (() => {
      try { return new URL(baseOrigin).hostname.replace(/^www\./, ''); } catch { return ''; }
    })();

    // 1. Google Search Console Sitemap Resubmit
    if (baseOrigin) {
      const cred = await WebsiteCredential.findOne({
        owner,
        websiteId,
        integrationKey: { $in: ['google-oauth', 'google-gsc'] },
        keyName: { $in: ['access_token', 'oauth_access_token'] },
        status: 'active'
      }).lean();

      if (!cred) {
        result.gscSitemap = 'not_connected';
      } else {
        const accessSecret = await resolveActiveCredentialSecret({
          owner,
          websiteId,
          environmentId: cred.environmentId,
          integrationKey: cred.integrationKey,
          keyName: cred.keyName
        });
        let token = accessSecret?.value || '';

        const submitSitemap = async (tok) => {
          const props = await fetchGscProperties(tok, httpClient);
          const matched = props.find(p => p.siteUrl.includes(siteHost)) || props[0];
          if (!matched) return { status: 404 };
          const feedUrl = `${baseOrigin}/sitemap.xml`;
          return httpClient.request({
            baseUrl: 'https://www.googleapis.com',
            path: `/webmasters/v3/sites/${encodeURIComponent(matched.siteUrl)}/sitemaps/${encodeURIComponent(feedUrl)}`,
            allowedPathPrefixes: ['/webmasters/v3/sites'],
            method: 'PUT',
            headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
            body: {},
            readOnly: false
          });
        };

        if (token) {
          let res = await submitSitemap(token).catch(e => ({ status: e?.status || 500 }));
          if (res.status === 401) {
            const refreshSecret = await resolveActiveCredentialSecret({
              owner,
              websiteId,
              environmentId: cred.environmentId,
              integrationKey: cred.integrationKey,
              keyName: 'refresh_token'
            });
            const cfg = getGoogleOAuthConfig();
            if (refreshSecret?.value && cfg.configured) {
              const refreshed = await refreshGoogleToken({ refreshToken: refreshSecret.value, httpClient }).catch(() => null);
              if (refreshed?.access_token) {
                token = refreshed.access_token;
                await updateWebsiteCredential({
                  owner,
                  websiteId,
                  environmentId: cred.environmentId,
                  integrationKey: cred.integrationKey,
                  keyName: cred.keyName,
                  secretValue: token
                }).catch(() => {});
                res = await submitSitemap(token).catch(e => ({ status: e?.status || 500 }));
              }
            }
          }
          if (res.status >= 200 && res.status < 300) {
            result.gscSitemap = 'submitted';
          } else if (res.status === 403) {
            result.gscSitemap = 'reconnect_for_write_scope';
          } else {
            result.gscSitemap = `status_${res.status}`;
          }
        }
      }
    }

    // 2. IndexNow Instant URL Ping (Bing / Yandex / Seznam)
    if (publishedUrl && siteHost) {
      const idxKey = String(process.env.INDEXNOW_KEY || websiteId).replace(/[^a-zA-Z0-9-]/g, '');
      const idxRes = await httpClient.request({
        baseUrl: 'https://api.indexnow.org',
        path: '/indexnow',
        allowedPathPrefixes: ['/indexnow'],
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: {
          host: siteHost,
          key: idxKey,
          urlList: [publishedUrl]
        },
        readOnly: false
      }).catch(() => null);
      result.indexNow = idxRes && idxRes.status >= 200 && idxRes.status < 300 ? 'submitted' : 'attempted';
    }
  } catch {
    // Non-blocking crawl notification
  }

  return result;
}
