import { createHash, randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { SafeApiHttpClient } from '../website-connectors/security/safe-api-http.js';

export function isCanvaConfigured(env = process.env) {
  return Boolean(String(env.CANVA_CLIENT_ID || '').trim() && String(env.CANVA_CLIENT_SECRET || '').trim());
}

export function buildCanvaPkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function buildCanvaAuthorizeUrl({ clientId, redirectUri, state, codeChallenge }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'design:content:read design:content:write design:meta:read brandtemplate:meta:read brandtemplate:content:read profile:read',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256'
  });
  return `https://www.canva.com/api/oauth/authorize?${params.toString()}`;
}

export async function exchangeCanvaCode({ code, codeVerifier, redirectUri, env = process.env, httpClient = new SafeApiHttpClient({ timeoutMs: 20000 }) }) {
  const clientId = String(env.CANVA_CLIENT_ID || '').trim();
  const clientSecret = String(env.CANVA_CLIENT_SECRET || '').trim();
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri
  }).toString();

  const res = await httpClient.request({
    baseUrl: 'https://api.canva.com',
    path: '/rest/v1/oauth/token',
    allowedPathPrefixes: ['/rest/v1/oauth/token'],
    method: 'POST',
    headers: {
      authorization: `Basic ${basicAuth}`,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body,
    readOnly: false
  });
  if (res.status < 200 || res.status >= 300 || !res.json?.access_token) {
    throw new Error(res.json?.error_description || res.json?.error || `Canva token exchange failed (HTTP ${res.status})`);
  }
  return res.json;
}

export async function convertImageBufferToWebp(buffer) {
  const webpBuffer = await sharp(buffer)
    .webp({ quality: 84 })
    .toBuffer();
  return {
    buffer: webpBuffer,
    mimeType: 'image/webp',
    sizeBytes: webpBuffer.length,
    base64DataUrl: `data:image/webp;base64,${webpBuffer.toString('base64')}`
  };
}

export async function generateCanvaFeaturedWebp({
  accessToken,
  brandTemplateId = '',
  designId = '',
  title = '',
  subtitle = '',
  httpClient = new SafeApiHttpClient({ timeoutMs: 25000 })
}) {
  const headers = {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json'
  };

  let targetDesignId = String(designId || '').trim();

  if (brandTemplateId) {
    const autofillRes = await httpClient.request({
      baseUrl: 'https://api.canva.com',
      path: '/rest/v1/autofills',
      allowedPathPrefixes: ['/rest/v1/autofills'],
      method: 'POST',
      headers,
      body: {
        brand_template_id: brandTemplateId,
        title: String(title || 'Blog Featured Image').slice(0, 120),
        data: {
          title: { type: 'text', text: String(title || '').slice(0, 120) },
          ...(subtitle ? { subtitle: { type: 'text', text: String(subtitle).slice(0, 120) } } : {})
        }
      },
      readOnly: false
    });
    if (autofillRes.status < 200 || autofillRes.status >= 300) {
      throw new Error(autofillRes.json?.message || `Canva autofill failed (HTTP ${autofillRes.status})`);
    }
    let job = autofillRes.json?.job;
    for (let i = 0; i < 8 && job?.status === 'in_progress'; i++) {
      await new Promise(r => setTimeout(r, 1200));
      const poll = await httpClient.request({
        baseUrl: 'https://api.canva.com',
        path: `/rest/v1/autofills/${encodeURIComponent(job.id)}`,
        allowedPathPrefixes: ['/rest/v1/autofills'],
        method: 'GET',
        headers,
        readOnly: true
      });
      job = poll.json?.job;
    }
    if (job?.status !== 'success' || !job?.result?.design?.id) {
      throw new Error(job?.error?.message || 'Canva autofill job did not complete.');
    }
    targetDesignId = job.result.design.id;
  }

  if (!targetDesignId) {
    throw new Error('Provide a Canva Brand Template ID or Design ID.');
  }

  const exportRes = await httpClient.request({
    baseUrl: 'https://api.canva.com',
    path: '/rest/v1/exports',
    allowedPathPrefixes: ['/rest/v1/exports'],
    method: 'POST',
    headers,
    body: {
      design_id: targetDesignId,
      format: { type: 'png' }
    },
    readOnly: false
  });
  if (exportRes.status < 200 || exportRes.status >= 300) {
    throw new Error(exportRes.json?.message || `Canva export failed (HTTP ${exportRes.status})`);
  }

  let exportJob = exportRes.json?.job;
  for (let i = 0; i < 10 && exportJob?.status === 'in_progress'; i++) {
    await new Promise(r => setTimeout(r, 1200));
    const poll = await httpClient.request({
      baseUrl: 'https://api.canva.com',
      path: `/rest/v1/exports/${encodeURIComponent(exportJob.id)}`,
      allowedPathPrefixes: ['/rest/v1/exports'],
      method: 'GET',
      headers,
      readOnly: true
    });
    exportJob = poll.json?.job;
  }

  const downloadUrl = exportJob?.urls?.[0];
  if (exportJob?.status !== 'success' || !downloadUrl) {
    throw new Error(exportJob?.error?.message || 'Canva export did not produce a download URL.');
  }

  const imgRes = await fetch(downloadUrl);
  if (!imgRes.ok) throw new Error(`Failed to download Canva export (HTTP ${imgRes.status})`);
  const arrBuf = await imgRes.arrayBuffer();
  const webp = await convertImageBufferToWebp(Buffer.from(arrBuf));
  return {
    designId: targetDesignId,
    ...webp
  };
}

export async function getCanvaUserProfile({ accessToken, httpClient = new SafeApiHttpClient({ timeoutMs: 10000 }) }) {
  const res = await httpClient.request({
    baseUrl: 'https://api.canva.com',
    path: '/rest/v1/users/me/profile',
    allowedPathPrefixes: ['/rest/v1/users/me/profile'],
    method: 'GET',
    headers: {
      authorization: `Bearer ${accessToken}`
    }
  });
  return res.data?.profile || res.data || null;
}
