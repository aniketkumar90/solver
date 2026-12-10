import { Ga4Metric, GscMetric, KeywordHistory } from '../../models/index.js';
import { SafeApiHttpClient } from '../website-connectors/security/safe-api-http.js';

export async function fetchGscProperties({ accessToken, httpClient = new SafeApiHttpClient() }) {
  const res = await httpClient.request({
    baseUrl: 'https://www.googleapis.com',
    path: '/webmasters/v3/sites',
    allowedPathPrefixes: ['/webmasters/v3/'],
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
    readOnly: true
  });
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`Search Console sites request failed (HTTP ${res.status})`);
    err.code = res.status === 401 ? 'AUTHENTICATION_FAILED' : res.status === 403 ? 'SCOPE_MISSING' : 'PROVIDER_UNAVAILABLE';
    throw err;
  }
  return (res.json?.siteEntry || []).map(s => ({
    siteUrl: s.siteUrl,
    permissionLevel: s.permissionLevel || 'unknown'
  }));
}

export async function syncGscSearchAnalytics({ owner, websiteId, propertyUrl, startDate, endDate, accessToken, httpClient = new SafeApiHttpClient() }) {
  const encodedSite = encodeURIComponent(propertyUrl);
  const queryGsc = async (dimensions, rowLimit) => {
    const res = await httpClient.request({
      baseUrl: 'https://www.googleapis.com',
      path: `/webmasters/v3/sites/${encodedSite}/searchAnalytics/query`,
      allowedPathPrefixes: ['/webmasters/v3/'],
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { startDate, endDate, dimensions, rowLimit, dataState: 'all' },
      readOnly: false
    });
    if (res.status < 200 || res.status >= 300) {
      const err = new Error(`Search Console analytics sync failed (HTTP ${res.status})`);
      err.code = res.status === 401 ? 'AUTHENTICATION_FAILED' : res.status === 403 ? 'SCOPE_MISSING' : 'PROVIDER_UNAVAILABLE';
      throw err;
    }
    return Array.isArray(res.json?.rows) ? res.json.rows : [];
  };

  const [detailRows, dailyRows] = await Promise.all([
    queryGsc(['date', 'query', 'page'], 2500),
    queryGsc(['date'], 500).catch(() => [])
  ]);

  const gscDocs = [];
  const kwDocs = [];
  for (const row of dailyRows) {
    const [dateStr = endDate] = row.keys || [];
    gscDocs.push({
      owner,
      websiteId,
      date: new Date(dateStr),
      property: propertyUrl,
      query: '__DAILY_TOTAL__',
      page: '',
      clicks: Number(row.clicks || 0),
      impressions: Number(row.impressions || 0),
      ctr: Number(row.ctr || 0),
      position: Number(row.position || 0)
    });
  }
  for (const row of detailRows) {
    const [dateStr = endDate, query = '', page = ''] = row.keys || [];
    const date = new Date(dateStr);
    gscDocs.push({
      owner,
      websiteId,
      date,
      property: propertyUrl,
      query,
      page,
      clicks: Number(row.clicks || 0),
      impressions: Number(row.impressions || 0),
      ctr: Number(row.ctr || 0),
      position: Number(row.position || 0)
    });
    if (query) {
      kwDocs.push({
        owner,
        websiteId,
        keyword: query,
        date,
        position: Number(row.position || 0),
        impressions: Number(row.impressions || 0),
        clicks: Number(row.clicks || 0),
        ctr: Number(row.ctr || 0),
        landingPage: page || undefined
      });
    }
  }
  if (gscDocs.length) {
    if (typeof GscMetric.bulkWrite === 'function') {
      await GscMetric.bulkWrite(
        gscDocs.map(doc => ({
          updateOne: {
            filter: { owner: doc.owner, websiteId: doc.websiteId, property: doc.property, date: doc.date, query: doc.query, page: doc.page },
            update: { $set: doc },
            upsert: true
          }
        })),
        { ordered: false }
      );
    } else {
      await GscMetric.insertMany(gscDocs);
    }
  }
  if (kwDocs.length) {
    await KeywordHistory.insertMany(kwDocs, { ordered: false }).catch(err => {
      if (err?.name !== 'MongoBulkWriteError' && err?.code !== 11000) throw err;
    });
  }
  return { syncedRows: gscDocs.length, syncedKeywords: kwDocs.length };
}

export async function fetchGa4Properties({ accessToken, httpClient = new SafeApiHttpClient() }) {
  const res = await httpClient.request({
    baseUrl: 'https://analyticsadmin.googleapis.com',
    path: '/v1beta/accountSummaries',
    allowedPathPrefixes: ['/v1beta/'],
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
    readOnly: true
  });
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`GA4 account summaries failed (HTTP ${res.status})`);
    err.code = res.status === 401 ? 'AUTHENTICATION_FAILED' : res.status === 403 ? 'SCOPE_MISSING' : 'PROVIDER_UNAVAILABLE';
    throw err;
  }
  const properties = [];
  for (const acc of res.json?.accountSummaries || []) {
    for (const prop of acc.propertySummaries || []) {
      properties.push({
        propertyId: String(prop.property || '').replace(/^properties\//, ''),
        displayName: prop.displayName || prop.property
      });
    }
  }
  return properties;
}

export async function syncGa4OrganicReport({ owner, websiteId, propertyId, startDate, endDate, accessToken, httpClient = new SafeApiHttpClient() }) {
  const cleanId = String(propertyId).replace(/^properties\//, '');
  const res = await httpClient.request({
    baseUrl: 'https://analyticsdata.googleapis.com',
    path: `/v1beta/properties/${encodeURIComponent(cleanId)}:runReport`,
    allowedPathPrefixes: ['/v1beta/'],
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: {
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: 'date' }, { name: 'landingPage' }, { name: 'sessionDefaultChannelGroup' }],
      metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'screenPageViews' }],
      limit: 100
    },
    readOnly: false
  });
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`GA4 report sync failed (HTTP ${res.status})`);
    err.code = res.status === 401 ? 'AUTHENTICATION_FAILED' : res.status === 403 ? 'SCOPE_MISSING' : 'PROVIDER_UNAVAILABLE';
    throw err;
  }

  const rows = Array.isArray(res.json?.rows) ? res.json.rows : [];
  const docs = rows.map(row => {
    const rawDate = row.dimensionValues?.[0]?.value || endDate.replace(/-/g, '');
    const isoDate = rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : endDate;
    return {
      owner,
      websiteId,
      date: new Date(isoDate),
      property: cleanId,
      landingPage: row.dimensionValues?.[1]?.value || '/',
      channel: row.dimensionValues?.[2]?.value || 'Unknown',
      sessions: Number(row.metricValues?.[0]?.value || 0),
      users: Number(row.metricValues?.[1]?.value || 0),
      pageViews: Number(row.metricValues?.[2]?.value || 0)
    };
  });
  if (docs.length) {
    if (typeof Ga4Metric.bulkWrite === 'function') {
      await Ga4Metric.bulkWrite(
        docs.map(doc => ({
          updateOne: {
            filter: { owner: doc.owner, websiteId: doc.websiteId, property: doc.property, date: doc.date, landingPage: doc.landingPage, channel: doc.channel },
            update: { $set: doc },
            upsert: true
          }
        })),
        { ordered: false }
      );
    } else {
      await Ga4Metric.insertMany(docs);
    }
  }
  return { syncedRows: docs.length };
}
