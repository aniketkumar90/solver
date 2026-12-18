import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';

function useReadOnly() {
  try { return JSON.parse(localStorage.getItem('solver_user'))?.role === 'viewer'; } catch { return false; }
}

function useWebsites() {
  const [websites, setWebsites] = useState([]);
  const [websiteId, setWebsiteId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    setLoading(true);
    api.get('/websites?limit=100')
      .then(r => {
        const items = r.data.items || [];
        setWebsites(items);
        setWebsiteId(cur => items.some(w => w.websiteId === cur) ? cur : items[0]?.websiteId || '');
      })
      .catch(e => setError(e.response?.data?.error || 'Unable to load websites.'))
      .finally(() => setLoading(false));
  }, []);
  return { websites, websiteId, setWebsiteId, loading, error };
}

function TrendChart({ items, dateKey = 'date', primaryKey, secondaryKey, primaryLabel, secondaryLabel, primaryColor = '#1a73e8', secondaryColor = '#7b1fa2' }) {
  const byDate = new Map();
  for (const row of items || []) {
    const key = row?.[dateKey] ? new Date(row[dateKey]).toISOString().slice(0, 10) : null;
    if (!key) continue;
    const prev = byDate.get(key) || { date: key, a: 0, b: 0 };
    prev.a += Number(row[primaryKey] || 0);
    prev.b += Number(row[secondaryKey] || 0);
    byDate.set(key, prev);
  }
  const points = [...byDate.values()].sort((x, y) => x.date.localeCompare(y.date)).slice(-30);
  if (!points.length) {
    return <div className="gsc-chart-empty">No time-series points recorded yet for the selected date range.</div>;
  }

  const w = 640, h = 160, padX = 12, padY = 14;
  const maxA = Math.max(1, ...points.map(p => p.a));
  const maxB = Math.max(1, ...points.map(p => p.b));
  const coords = (vals, maxVal) => vals.map((v, i) => {
    const x = points.length === 1 ? w / 2 : padX + (i / (points.length - 1)) * (w - padX * 2);
    const y = h - padY - (v / maxVal) * (h - padY * 2);
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  const ptsA = coords(points.map(p => p.a), maxA);
  const ptsB = coords(points.map(p => p.b), maxB);
  const linePath = pts => pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
  const areaPath = pts => `${linePath(pts)} L${pts[pts.length - 1][0]},${h} L${pts[0][0]},${h} Z`;
  const gradId = `grad-${primaryKey}-${secondaryKey}`;

  return (
    <div className="gsc-chart-box">
      <div className="gsc-chart-head">
        <span>Performance Trend · {points[0].date} – {points[points.length - 1].date}</span>
        <div className="gsc-chart-legend">
          <span><i style={{ background: primaryColor }} />{primaryLabel}</span>
          <span><i style={{ background: secondaryColor }} />{secondaryLabel}</span>
        </div>
      </div>
      <svg className="gsc-chart-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-label={`${primaryLabel} and ${secondaryLabel} trend chart`}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primaryColor} stopOpacity="0.18" />
            <stop offset="100%" stopColor={primaryColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <path d={areaPath(ptsA)} fill={`url(#${gradId})`} />
        <path d={linePath(ptsB)} fill="none" stroke={secondaryColor} strokeWidth="2" strokeOpacity="0.7" strokeLinecap="round" strokeLinejoin="round" />
        <path d={linePath(ptsA)} fill="none" stroke={primaryColor} strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function SitePicker({ websites, websiteId, setWebsiteId }) {
  if (!websites.length) return <p>No websites registered yet. <Link to="/app/add-website">Add a website</Link>.</p>;
  return (
    <label>Website
      <select value={websiteId} onChange={e => setWebsiteId(e.target.value)}>
        {websites.map(w => <option key={w.websiteId} value={w.websiteId}>{w.name}</option>)}
      </select>
    </label>
  );
}

export function AnalyticsPage() {
  const readOnly = useReadOnly();
  const { websites, websiteId, setWebsiteId, loading, error: siteErr } = useWebsites();
  const [overview, setOverview] = useState(null);
  const [googleStatus, setGoogleStatus] = useState(null);
  const [ga4Props, setGa4Props] = useState([]);
  const [propertyId, setPropertyId] = useState('');
  const [startDate, setStartDate] = useState(() => new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [days, setDays] = useState(30);
  const [importJson, setImportJson] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load(id = websiteId) {
    if (!id) return;
    const [ov, gs] = await Promise.all([
      api.get(`/websites/${id}/analytics/overview`),
      api.get(`/websites/${id}/google/status`)
    ]);
    setOverview(ov.data); setGoogleStatus(gs.data);
  }
  useEffect(() => { load().catch(e => setError(e.response?.data?.error || 'Unable to load analytics.')); }, [websiteId]);

  async function loadGa4Properties() {
    setBusy(true); setError('');
    try {
      const r = await api.get(`/websites/${websiteId}/google/ga4/properties`);
      const list = r.data.properties || [];
      setGa4Props(list);
      if (list[0]) setPropertyId(list[0].propertyId);
      else setNotice('No GA4 properties found for this Google account. Paste your numeric Property ID manually.');
    }
    catch (e) { setError(e.response?.data?.error || 'Could not fetch GA4 properties.'); } finally { setBusy(false); }
  }

  async function syncGa4(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try { const r = await api.post(`/websites/${websiteId}/google/ga4/sync`, { propertyId, startDate, endDate }); setNotice(`Synced ${r.data.syncedRows} GA4 rows.`); await load(); }
    catch (e) { setError(e.response?.data?.error || 'GA4 sync failed.'); } finally { setBusy(false); }
  }

  async function importGa4Rows(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const parsed = JSON.parse(importJson);
      const items = Array.isArray(parsed) ? parsed : parsed.items;
      const r = await api.post(`/websites/${websiteId}/analytics/ga4/import`, { items });
      setImportJson(''); setNotice(`Imported ${r.data.imported} GA4 rows.`); await load();
    } catch (e) { setError(e.response?.data?.error || e.message || 'Invalid GA4 JSON import.'); } finally { setBusy(false); }
  }

  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const ga4Items = (overview?.ga4?.items || []).filter(x => !x.date || new Date(x.date).getTime() >= cutoff);
  const totals = ga4Items.reduce((acc, x) => ({ sessions: acc.sessions + (x.sessions || 0), users: acc.users + (x.users || 0), pageViews: acc.pageViews + (x.pageViews || 0) }), { sessions: 0, users: 0, pageViews: 0 });

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Analytics</h1><p>GA4 traffic metrics, landing pages, and historical trends. Metrics show setup-required until synced or imported.</p></div></div>
      {(siteErr || error) && <div className="alert error">{siteErr || error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      <div className="gsc-toolbar-card">
        <div className="gsc-toolbar-top">
          <div className="gsc-toolbar-site">
            {loading ? <p>Loading websites…</p> : <SitePicker websites={websites} websiteId={websiteId} setWebsiteId={setWebsiteId} />}
            <label>Date range
              <select value={days} onChange={e => setDays(Number(e.target.value))}>
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
              </select>
            </label>
          </div>
          {googleStatus && (
            <div className="gsc-toolbar-status">
              <span className={`status ${googleStatus.connected ? 'connected' : 'pending'}`}>
                {googleStatus.connected ? 'Google Connected' : googleStatus.pendingExternalCredentials ? 'Pending OAuth Config' : 'Not Connected'}
              </span>
              {!readOnly && googleStatus?.connected && (
                <button type="button" className="btn btn-small btn-outline" disabled={busy} onClick={loadGa4Properties}>Load GA4 properties</button>
              )}
            </div>
          )}
        </div>
        {ga4Props.length > 0 && (
          <div className="gsc-prop-chips">
            {ga4Props.map(p => (
              <button key={p.propertyId} type="button" className={`btn btn-small ${propertyId === p.propertyId ? 'btn-dark' : 'btn-outline'}`} onClick={() => setPropertyId(p.propertyId)}>
                {p.displayName} ({p.propertyId})
              </button>
            ))}
          </div>
        )}
        {!readOnly && googleStatus?.connected && (
          <form className="gsc-sync-bar" onSubmit={syncGa4}>
            <label>GA4 Property ID<input required value={propertyId} onChange={e => setPropertyId(e.target.value)} placeholder="123456789" /></label>
            <label>Start date<input type="date" required value={startDate} onChange={e => setStartDate(e.target.value)} /></label>
            <label>End date<input type="date" required value={endDate} onChange={e => setEndDate(e.target.value)} /></label>
            <button className="btn btn-dark" disabled={busy}>Sync GA4 Report</button>
          </form>
        )}
      </div>
      <div className="stats-grid">
        <div className="panel"><h3>Sessions</h3><strong>{overview?.ga4?.configured ? totals.sessions.toLocaleString() : '0'}</strong><small>{overview?.ga4?.configured ? 'Recorded GA4 sessions' : 'Setup required'}</small></div>
        <div className="panel"><h3>Users</h3><strong>{overview?.ga4?.configured ? totals.users.toLocaleString() : '0'}</strong><small>{overview?.ga4?.configured ? 'Recorded GA4 users' : 'Setup required'}</small></div>
        <div className="panel"><h3>Page Views</h3><strong>{overview?.ga4?.configured ? totals.pageViews.toLocaleString() : '0'}</strong><small>{overview?.ga4?.configured ? 'Recorded GA4 page views' : 'Setup required'}</small></div>
        <div className="panel"><h3>Views / Session</h3><strong>{overview?.ga4?.configured && totals.sessions ? (totals.pageViews / totals.sessions).toFixed(2) : '0.00'}</strong><small>{overview?.ga4?.configured ? 'Engagement depth' : 'Setup required'}</small></div>
      </div>
      <TrendChart items={ga4Items} primaryKey="sessions" secondaryKey="pageViews" primaryLabel="Sessions" secondaryLabel="Page Views" primaryColor="#ff6b1a" secondaryColor="#2563eb" />
      {ga4Items.length > 0 ? (
        <div className="table-scroll"><table><thead><tr><th>Date</th><th>Landing Page</th><th>Channel</th><th>Sessions</th><th>Users</th><th>Views</th></tr></thead><tbody>{ga4Items.map((r, i) => <tr key={r._id || i}><td>{r.date ? new Date(r.date).toLocaleDateString() : 'N/A'}</td><td>{r.landingPage || '/'}</td><td>{r.channel || 'Direct'}</td><td>{r.sessions ?? 0}</td><td>{r.users ?? 0}</td><td>{r.pageViews ?? 0}</td></tr>)}</tbody></table></div>
      ) : <p>No GA4 traffic rows recorded for this website and date range.</p>}
      {!readOnly && websiteId && (
        <form onSubmit={importGa4Rows}>
          <h3>Import GA4 JSON export</h3>
          <label>JSON array (date, property, sessions, users, pageViews)<textarea rows="3" value={importJson} onChange={e => setImportJson(e.target.value)} placeholder='[{"date":"2026-12-08","property":"ga4-1","sessions":100,"users":80,"pageViews":150}]' /></label>
          <button className="btn btn-outline" disabled={busy || !importJson.trim()}>Import GA4 metrics</button>
        </form>
      )}
    </section>
  );
}

const GSC_SERIES = [
  { key: 'clicks', label: 'Total clicks', color: '#1a73e8' },
  { key: 'impressions', label: 'Total impressions', color: '#7b1fa2' },
  { key: 'ctr', label: 'Average CTR', color: '#00897b' },
  { key: 'position', label: 'Average position', color: '#e65100' }
];

function GscPerformanceChart({ items, activeMetrics }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const byDate = new Map();
  for (const row of items || []) {
    const key = row?.date ? new Date(row.date).toISOString().slice(0, 10) : null;
    if (!key) continue;
    const prev = byDate.get(key) || { date: key, clicks: 0, impressions: 0, posSum: 0, count: 0 };
    prev.clicks += Number(row.clicks || 0);
    prev.impressions += Number(row.impressions || 0);
    prev.posSum += Number(row.position || 0);
    prev.count += 1;
    byDate.set(key, prev);
  }
  const points = [...byDate.values()]
    .sort((x, y) => x.date.localeCompare(y.date))
    .slice(-90)
    .map(p => ({
      date: p.date,
      clicks: p.clicks,
      impressions: p.impressions,
      ctr: p.impressions ? (p.clicks / p.impressions) * 100 : 0,
      position: p.count ? p.posSum / p.count : 0
    }));

  if (!points.length) {
    return <div className="gsc-chart-empty">No Search Console time-series data synced yet for the selected date range.</div>;
  }

  const enabled = GSC_SERIES.filter(s => activeMetrics[s.key]);
  if (!enabled.length) {
    return <div className="gsc-chart-empty">Select at least one metric card above (Clicks, Impressions, CTR, or Position) to view its trend line.</div>;
  }

  const w = 680, h = 180, padX = 10, padY = 14;
  const maxByKey = key => Math.max(1, ...points.map(p => p[key]));
  const lineFor = key => {
    const maxVal = maxByKey(key);
    return points.map((p, i) => {
      const x = points.length === 1 ? w / 2 : padX + (i / (points.length - 1)) * (w - padX * 2);
      const ratio = key === 'position' ? (1 - Math.min(p[key], maxVal) / maxVal) : (p[key] / maxVal);
      const y = h - padY - ratio * (h - padY * 2);
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });
  };
  const pathFrom = pts => pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
  const firstPts = lineFor(enabled[0].key);
  const firstArea = `${pathFrom(firstPts)} L${firstPts[firstPts.length - 1][0]},${h} L${firstPts[0][0]},${h} Z`;

  const fmtCompact = n => n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K` : String(Math.round(n));
  const leftMax = activeMetrics.clicks ? maxByKey('clicks') : maxByKey(enabled[0].key);
  const rightMax = activeMetrics.impressions ? maxByKey('impressions') : null;
  const axisTickCount = Math.min(6, points.length);
  const axisTicks = Array.from({ length: axisTickCount }, (_, i) => {
    const idx = axisTickCount === 1 ? 0 : Math.round((i / (axisTickCount - 1)) * (points.length - 1));
    return points[idx].date;
  });

  const handleMove = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    setHoverIdx(Math.round(rel * (points.length - 1)));
  };
  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const hoverX = hoverIdx !== null ? (points.length === 1 ? w / 2 : padX + (hoverIdx / (points.length - 1)) * (w - padX * 2)) : null;

  return (
    <div className="gsc-chart-box">
      <div className="gsc-chart-head">
        <span>Performance · {points[0].date} – {points[points.length - 1].date}</span>
        <div className="gsc-chart-legend">
          {enabled.map(s => (
            <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>
          ))}
        </div>
      </div>
      <div className="gsc-chart-grid">
        <div className="gsc-yaxis">
          <span>{fmtCompact(leftMax)}</span>
          <span>{fmtCompact(leftMax / 2)}</span>
          <span>0</span>
        </div>
        <div className="gsc-chart-stage" onMouseMove={handleMove} onMouseLeave={() => setHoverIdx(null)}>
          <svg className="gsc-chart-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-label="Google Search Console performance chart">
            <defs>
              <linearGradient id="gsc-area-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={enabled[0].color} stopOpacity="0.14" />
                <stop offset="100%" stopColor={enabled[0].color} stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={firstArea} fill="url(#gsc-area-grad)" />
            {enabled.map(s => (
              <path key={s.key} d={pathFrom(lineFor(s.key))} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            ))}
            {hoverX !== null && (
              <line x1={hoverX} y1={0} x2={hoverX} y2={h} stroke="#94a3b8" strokeWidth="1.2" />
            )}
            {hoverIdx !== null && enabled.map(s => {
              const pt = lineFor(s.key)[hoverIdx];
              return pt ? <circle key={s.key} cx={pt[0]} cy={pt[1]} r="4" fill={s.color} stroke="#fff" strokeWidth="1.5" /> : null;
            })}
          </svg>
          {hovered && (
            <div className="gsc-tooltip" style={{ left: hoverIdx > points.length / 2 ? '12px' : 'auto', right: hoverIdx > points.length / 2 ? 'auto' : '12px' }}>
              <b>{hovered.date}</b>
              <span>Clicks: <b>{hovered.clicks.toLocaleString()}</b></span>
              <span>Impressions: <b>{hovered.impressions.toLocaleString()}</b></span>
              <span>CTR: <b>{hovered.ctr.toFixed(1)}%</b></span>
              <span>Position: <b>{hovered.position.toFixed(1)}</b></span>
            </div>
          )}
        </div>
        {rightMax !== null && (
          <div className="gsc-yaxis right">
            <span>{fmtCompact(rightMax)}</span>
            <span>{fmtCompact(rightMax / 2)}</span>
            <span>0</span>
          </div>
        )}
      </div>
      <div className="gsc-chart-axis">
        {axisTicks.map((d, i) => <span key={`${d}-${i}`}>{d}</span>)}
      </div>
    </div>
  );
}

export function SearchConsolePage() {
  const readOnly = useReadOnly();
  const { websites, websiteId, setWebsiteId, loading, error: siteErr } = useWebsites();
  const [gStatus, setGStatus] = useState(null);
  const [overview, setOverview] = useState(null);
  const [properties, setProperties] = useState([]);
  const [propertyUrl, setPropertyUrl] = useState('');
  const [startDate, setStartDate] = useState(() => new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [importJson, setImportJson] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeMetrics, setActiveMetrics] = useState({ clicks: true, impressions: true, ctr: false, position: false });
  const [gscTab, setGscTab] = useState('queries');
  const [gscPage, setGscPage] = useState(1);
  const handledOAuthRef = useRef('');

  async function load(id = websiteId) {
    if (!id) return;
    const [st, ov] = await Promise.all([api.get(`/websites/${id}/google/status`), api.get(`/websites/${id}/analytics/overview`)]);
    setGStatus(st.data); setOverview(ov.data);
  }
  useEffect(() => { load().catch(e => setError(e.response?.data?.error || 'Unable to load Search Console state.')); }, [websiteId]);

  useEffect(() => {
    if (!websiteId || readOnly || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code'), state = params.get('state');
    if (!code || !state || handledOAuthRef.current === state) return;
    handledOAuthRef.current = state;
    window.history.replaceState({}, '', window.location.pathname);
    setBusy(true);
    api.post(`/websites/${websiteId}/google/oauth/exchange`, { code, state })
      .then(() => {
        setError('');
        setNotice('Google OAuth connected and tokens encrypted in Credential Vault.');
        return load(websiteId);
      })
      .catch(e => setError(e.response?.data?.error || 'Google OAuth token exchange failed.'))
      .finally(() => setBusy(false));
  }, [websiteId, readOnly]);

  async function startOAuth() {
    setBusy(true); setError(''); setNotice('');
    try {
      const redirectUri = `${window.location.origin}${window.location.pathname}`;
      const r = await api.post(`/websites/${websiteId}/google/oauth/start`, { redirectUri });
      if (r.data.authorizationUrl) window.location.href = r.data.authorizationUrl;
    } catch (e) { setError(e.response?.data?.error || 'Google OAuth start failed.'); } finally { setBusy(false); }
  }

  async function loadProperties() {
    setBusy(true); setError('');
    try { const r = await api.get(`/websites/${websiteId}/google/gsc/properties`); setProperties(r.data.properties || []); if (r.data.properties?.[0]) setPropertyUrl(r.data.properties[0].siteUrl); }
    catch (e) { setError(e.response?.data?.error || 'Could not fetch Search Console properties.'); } finally { setBusy(false); }
  }

  async function syncGsc(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try { const r = await api.post(`/websites/${websiteId}/google/gsc/sync`, { propertyUrl, startDate, endDate }); setNotice(`Synced ${r.data.syncedRows} GSC rows.`); await load(); }
    catch (e) { setError(e.response?.data?.error || 'GSC sync failed.'); } finally { setBusy(false); }
  }

  async function revokeOAuth() {
    setBusy(true); setError(''); setNotice('');
    try { await api.post(`/websites/${websiteId}/google/oauth/revoke`, {}); setNotice('Google OAuth disconnected and local tokens revoked.'); await load(); }
    catch (e) { setError(e.response?.data?.error || 'Revoke failed.'); } finally { setBusy(false); }
  }

  async function importGscRows(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const parsed = JSON.parse(importJson);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const r = await api.post(`/websites/${websiteId}/analytics/gsc/import`, { items });
      setImportJson('');
      setNotice(`Imported ${r.data.imported} Search Console rows.`);
      await load();
    } catch (err) { setError(err.response?.data?.error || 'Invalid JSON or GSC import failed.'); } finally { setBusy(false); }
  }

  const rawGscItems = overview?.gsc?.items || [];
  const syncedProperties = [...new Set(rawGscItems.map(x => x.property).filter(Boolean))];
  const activeProperty = propertyUrl.trim() && syncedProperties.includes(propertyUrl.trim())
    ? propertyUrl.trim()
    : (syncedProperties[0] || '');
  const gscItems = rawGscItems.filter(x => {
    if (activeProperty && x.property && x.property !== activeProperty) return false;
    if (!x.date) return true;
    const iso = new Date(x.date).toISOString().slice(0, 10);
    if (startDate && iso < startDate) return false;
    if (endDate && iso > endDate) return false;
    return true;
  });
  const setQuickRange = days => {
    const end = new Date();
    const start = new Date(end.getTime() - days * 86400_000);
    const s = start.toISOString().slice(0, 10);
    const e = end.toISOString().slice(0, 10);
    setStartDate(s);
    setEndDate(e);
    setGscPage(1);
    if (!readOnly && gStatus?.connected && propertyUrl.trim() && !busy) {
      setBusy(true); setError(''); setNotice('');
      api.post(`/websites/${websiteId}/google/gsc/sync`, { propertyUrl: propertyUrl.trim(), startDate: s, endDate: e })
        .then(r => { setNotice(`Synced ${r.data.syncedRows} GSC rows.`); return load(); })
        .catch(err => setError(err.response?.data?.error || 'GSC sync failed.'))
        .finally(() => setBusy(false));
    }
  };
  const activeRangeDays = (() => {
    if (!startDate || !endDate) return null;
    const diff = Math.round((new Date(endDate).getTime() - new Date(startDate).getTime()) / 86400_000);
    return [1, 7, 28, 90].includes(diff) ? diff : null;
  })();
  const gscDailyRows = gscItems.filter(x => x.query === '__DAILY_TOTAL__');
  const gscDetailRows = gscItems.filter(x => x.query !== '__DAILY_TOTAL__');
  const summaryRows = gscDailyRows.length ? gscDailyRows : gscDetailRows;

  const gscTotals = summaryRows.reduce((acc, x) => {
    const imp = Number(x.impressions || 0);
    return {
      clicks: acc.clicks + Number(x.clicks || 0),
      impressions: acc.impressions + imp,
      weightedPos: acc.weightedPos + Number(x.position || 0) * Math.max(1, imp),
      weightTotal: acc.weightTotal + Math.max(1, imp)
    };
  }, { clicks: 0, impressions: 0, weightedPos: 0, weightTotal: 0 });
  const avgCtr = gscTotals.impressions ? ((gscTotals.clicks / gscTotals.impressions) * 100).toFixed(1) : '0.0';
  const avgPos = summaryRows.length && gscTotals.weightTotal ? (gscTotals.weightedPos / gscTotals.weightTotal).toFixed(1) : '0.0';

  const aggregateBy = keyFn => {
    const map = new Map();
    for (const r of gscDetailRows) {
      const k = keyFn(r);
      const prev = map.get(k) || { label: k, clicks: 0, impressions: 0, posSum: 0, count: 0 };
      prev.clicks += Number(r.clicks || 0);
      prev.impressions += Number(r.impressions || 0);
      prev.posSum += Number(r.position || 0);
      prev.count += 1;
      map.set(k, prev);
    }
    return [...map.values()]
      .map(x => ({
        ...x,
        ctr: x.impressions ? x.clicks / x.impressions : 0,
        position: x.count ? x.posSum / x.count : 0
      }))
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  };

  const tabRows = gscTab === 'queries'
    ? aggregateBy(r => r.query || 'All queries')
    : gscTab === 'pages'
      ? aggregateBy(r => r.page || r.property || '/')
      : gscDetailRows;
  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(tabRows.length / pageSize));
  const safePage = Math.min(gscPage, totalPages);
  const pagedRows = tabRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleMetric = key => setActiveMetrics(prev => ({ ...prev, [key]: !prev[key] }));

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Search Console</h1><p>Google Search Console OAuth connection, properties, queries, pages, clicks, impressions, CTR, and position.</p></div></div>
      {(siteErr || error) && <div className="alert error">{siteErr || error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      <div className="gsc-toolbar-card">
        <div className="gsc-toolbar-top">
          <div className="gsc-toolbar-site">
            {loading ? <p>Loading…</p> : <SitePicker websites={websites} websiteId={websiteId} setWebsiteId={id => { setGscPage(1); setWebsiteId(id); }} />}
            {!readOnly && gStatus?.connected && (
              <form className="gsc-sync-inline" onSubmit={syncGsc}>
                <label>Property URL<input required value={propertyUrl} onChange={e => { setGscPage(1); setPropertyUrl(e.target.value); }} placeholder="https://example.com/" /></label>
                <button className="btn btn-dark" disabled={busy}>Sync Search Analytics</button>
              </form>
            )}
          </div>
          {gStatus && (
            <div className="gsc-toolbar-status">
              <span className={`status ${gStatus.connected ? 'connected' : 'pending'}`}>
                {gStatus.connected ? 'Connected' : gStatus.pendingExternalCredentials ? 'Pending OAuth Credentials' : 'Not Connected'}
              </span>
              {!readOnly && !gStatus.connected && <button className="btn btn-small btn-dark" disabled={busy || !websiteId} onClick={startOAuth}>Connect Google Search Console</button>}
              {gStatus.connected && <><button className="btn btn-small btn-outline" disabled={busy} onClick={loadProperties}>Load properties</button>{!readOnly && <button className="btn btn-small btn-outline" disabled={busy} onClick={revokeOAuth}>Disconnect</button>}</>}
            </div>
          )}
        </div>
        {(() => {
          const curSite = websites.find(w => w.websiteId === websiteId);
          const host = (() => { try { return new URL(curSite?.url || '').hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } })();
          const matched = host ? properties.filter(p => String(p.siteUrl || '').toLowerCase().includes(host)) : properties;
          const visibleProps = matched.length ? matched : properties;
          return visibleProps.length > 0 && (
            <div className="gsc-prop-chips">
              {visibleProps.map(p => (
                <button key={p.siteUrl} type="button" className={`btn btn-small ${propertyUrl === p.siteUrl ? 'btn-dark' : 'btn-outline'}`} onClick={() => { setGscPage(1); setPropertyUrl(p.siteUrl); }}>
                  {p.siteUrl}
                </button>
              ))}
            </div>
          );
        })()}
        <div className="gsc-date-filter-row">
          <div className="gsc-range-pills">
            {[[1, 'Today / 24h'], [7, '7 days'], [28, '28 days'], [90, '3 months']].map(([d, label]) => (
              <button key={d} type="button" disabled={busy} className={`btn btn-small ${activeRangeDays === d ? 'btn-dark' : 'btn-outline'}`} onClick={() => setQuickRange(d)}>{label}</button>
            ))}
          </div>
          <div className="gsc-date-inputs">
            <label>Start date<input type="date" value={startDate} onChange={e => { setGscPage(1); setStartDate(e.target.value); }} /></label>
            <label>End date<input type="date" value={endDate} onChange={e => { setGscPage(1); setEndDate(e.target.value); }} /></label>
          </div>
        </div>
      </div>
      <div className="stats-grid">
        <button type="button" aria-pressed={activeMetrics.clicks} onClick={() => toggleMetric('clicks')} className={`panel gsc-kpi-card clicks ${activeMetrics.clicks ? 'active' : ''}`}>
          <h3>{activeMetrics.clicks ? '☑' : '☐'} Total clicks</h3>
          <strong>{gscItems.length ? gscTotals.clicks.toLocaleString() : '0'}</strong>
          <small>{gscItems.length ? 'Click to toggle on chart' : 'Sync to load clicks'}</small>
        </button>
        <button type="button" aria-pressed={activeMetrics.impressions} onClick={() => toggleMetric('impressions')} className={`panel gsc-kpi-card impressions ${activeMetrics.impressions ? 'active' : ''}`}>
          <h3>{activeMetrics.impressions ? '☑' : '☐'} Total impressions</h3>
          <strong>{gscItems.length ? gscTotals.impressions.toLocaleString() : '0'}</strong>
          <small>{gscItems.length ? 'Click to toggle on chart' : 'Sync to load impressions'}</small>
        </button>
        <button type="button" aria-pressed={activeMetrics.ctr} onClick={() => toggleMetric('ctr')} className={`panel gsc-kpi-card ctr ${activeMetrics.ctr ? 'active' : ''}`}>
          <h3>{activeMetrics.ctr ? '☑' : '☐'} Average CTR</h3>
          <strong>{`${avgCtr}%`}</strong>
          <small>Clicks / Impressions</small>
        </button>
        <button type="button" aria-pressed={activeMetrics.position} onClick={() => toggleMetric('position')} className={`panel gsc-kpi-card position ${activeMetrics.position ? 'active' : ''}`}>
          <h3>{activeMetrics.position ? '☑' : '☐'} Average position</h3>
          <strong>{avgPos}</strong>
          <small>Mean search ranking</small>
        </button>
      </div>
      <GscPerformanceChart items={summaryRows} activeMetrics={activeMetrics} />
      <div className="gsc-tabs" role="tablist">
        {[['queries', 'Queries'], ['pages', 'Pages'], ['daily', 'Daily rows']].map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={gscTab === key} className={`gsc-tab ${gscTab === key ? 'active' : ''}`} onClick={() => { setGscTab(key); setGscPage(1); }}>{label}</button>
        ))}
      </div>
      {pagedRows.length > 0 ? (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {gscTab === 'daily' && <th>Date</th>}
                  <th>{gscTab === 'pages' ? 'Top pages' : 'Top queries'}</th>
                  {gscTab === 'daily' && <th>Page</th>}
                  <th>Clicks</th>
                  <th>Impressions</th>
                  <th>CTR</th>
                  <th>Position</th>
                </tr>
              </thead>
              <tbody>
                {pagedRows.map((r, i) => (
                  <tr key={r._id || r.label || i}>
                    {gscTab === 'daily' && <td>{r.date ? new Date(r.date).toLocaleDateString() : 'N/A'}</td>}
                    <td>{gscTab === 'daily' ? (r.query || 'All queries') : r.label}</td>
                    {gscTab === 'daily' && <td>{r.page || r.property || '/'}</td>}
                    <td>{Number(r.clicks ?? 0).toLocaleString()}</td>
                    <td>{Number(r.impressions ?? 0).toLocaleString()}</td>
                    <td>{((r.ctr || 0) * 100).toFixed(2)}%</td>
                    <td>{Number(r.position || 0).toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="website-pagination">
            <small>Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, tabRows.length)} of {tabRows.length}</small>
            <div>
              <button type="button" className="btn btn-small btn-outline" disabled={safePage <= 1} onClick={() => setGscPage(p => Math.max(1, p - 1))}>Previous</button>
              <span>Page {safePage} of {totalPages}</span>
              <button type="button" className="btn btn-small btn-outline" disabled={safePage >= totalPages} onClick={() => setGscPage(p => Math.min(totalPages, p + 1))}>Next</button>
            </div>
          </div>
        </>
      ) : <p>No Search Console rows synced yet.</p>}
      {!readOnly && websiteId && (
        <form onSubmit={importGscRows}>
          <h3>Import Search Console JSON export</h3>
          <label>JSON array (date, property, query, page, clicks, impressions, ctr, position)<textarea rows="3" value={importJson} onChange={e => setImportJson(e.target.value)} placeholder='[{"date":"2026-12-08","property":"https://example.com/","query":"seo audit","page":"/","clicks":24,"impressions":320,"ctr":0.075,"position":4.2}]' /></label>
          <button className="btn btn-outline" disabled={busy || !importJson.trim()}>Import GSC metrics</button>
        </form>
      )}
    </section>
  );
}

export function KeywordsPage() {
  const readOnly = useReadOnly();
  const { websites, websiteId, setWebsiteId, loading, error: siteErr } = useWebsites();
  const [items, setItems] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [keyword, setKeyword] = useState('');
  const [group, setGroup] = useState('general');
  const [intent, setIntent] = useState('informational');
  const [targetUrl, setTargetUrl] = useState('');
  const [editingId, setEditingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load(id = websiteId) {
    if (!id) return;
    const [listRes, anRes] = await Promise.all([api.get(`/websites/${id}/keywords`), api.get(`/websites/${id}/keywords/analysis`)]);
    setItems(listRes.data.items || []); setAnalysis(anRes.data);
  }
  useEffect(() => { load().catch(e => setError(e.response?.data?.error || 'Unable to load keywords.')); }, [websiteId]);

  async function saveKeyword(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (editingId) await api.patch(`/websites/${websiteId}/keywords/${editingId}`, { keyword, group, intent, targetUrl: targetUrl || undefined });
      else await api.post(`/websites/${websiteId}/keywords`, { keyword, group, intent, targetUrl: targetUrl || undefined });
      setEditingId(''); setKeyword(''); setTargetUrl(''); await load();
    } catch (e) { setError(e.response?.data?.error || 'Could not save keyword.'); } finally { setBusy(false); }
  }

  function startEdit(k) { setEditingId(k._id); setKeyword(k.keyword); setGroup(k.group || 'general'); setIntent(k.intent || 'informational'); setTargetUrl(k.targetUrl || k.landingPage || ''); }

  async function deleteKeyword(id) {
    setBusy(true); setError('');
    try { await api.delete(`/websites/${websiteId}/keywords/${id}`); await load(); }
    catch (e) { setError(e.response?.data?.error || 'Could not delete keyword.'); } finally { setBusy(false); }
  }

  async function autoDiscover() {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await api.post(`/websites/${websiteId}/keywords/auto-discover`, {});
      setNotice(`Extracted ${r.data.added} keywords from ${r.data.totalPages} discovered pages (${r.data.skipped} skipped as already mapped).`);
      await load();
    } catch (e) { setError(e.response?.data?.error || 'Could not auto-extract keywords.'); } finally { setBusy(false); }
  }

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Keywords</h1><p>Keyword tracking, search intent, URL mapping, cannibalization, and content gap analysis.</p></div></div>
      {(siteErr || error) && <div className="alert error">{siteErr || error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      {loading ? <p>Loading…</p> : <SitePicker websites={websites} websiteId={websiteId} setWebsiteId={setWebsiteId} />}
      {!readOnly && websiteId && (
        <form onSubmit={saveKeyword}>
          <label>Keyword<input required value={keyword} onChange={e => setKeyword(e.target.value)} /></label>
          <label>Group<input value={group} onChange={e => setGroup(e.target.value)} /></label>
          <label>Intent<select value={intent} onChange={e => setIntent(e.target.value)}>{['informational', 'commercial', 'transactional', 'navigational'].map(x => <option key={x}>{x}</option>)}</select></label>
          <label>Target URL<input value={targetUrl} onChange={e => setTargetUrl(e.target.value)} placeholder="https://example.com/page" /></label>
          <div className="panel-actions">
            <button className="btn btn-dark" disabled={busy}>{editingId ? 'Update keyword' : 'Add keyword'}</button>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={autoDiscover}>Auto-extract from discovered pages</button>
            {editingId && <button type="button" className="btn btn-outline" onClick={() => { setEditingId(''); setKeyword(''); setTargetUrl(''); }}>Cancel</button>}
          </div>
        </form>
      )}
      {analysis && (
        <div className="stats-grid">
          <div className="panel"><h3>Cannibalization alerts</h3><strong>{analysis.cannibalization.length}</strong><small>Keywords mapped to multiple URLs</small></div>
          <div className="panel"><h3>Content gaps</h3><strong>{analysis.contentGaps.length}</strong><small>Discovered pages without mapped keywords</small></div>
        </div>
      )}
      {items.length > 0 ? (
        <div className="table-scroll"><table><thead><tr><th>Keyword</th><th>Group</th><th>Intent</th><th>Target URL</th><th>Position</th><th>Actions</th></tr></thead><tbody>{items.map(k => <tr key={k._id}><td>{k.keyword}</td><td>{k.group || 'general'}</td><td>{k.intent || 'informational'}</td><td>{k.targetUrl || k.landingPage || 'Unassigned'}</td><td>{k.position ?? 'Unranked'}</td><td>{!readOnly && <div className="panel-actions"><button className="btn btn-small btn-outline" disabled={busy} onClick={() => startEdit(k)}>Edit</button><button className="btn btn-small btn-outline" disabled={busy} onClick={() => deleteKeyword(k._id)}>Delete</button></div>}</td></tr>)}</tbody></table></div>
      ) : <p>No keywords tracked for this website yet.</p>}
    </section>
  );
}

export function AutomationPage() {
  const readOnly = useReadOnly();
  const { websites, websiteId, setWebsiteId, loading, error: siteErr } = useWebsites();
  const [jobs, setJobs] = useState([]);
  const [executions, setExecutions] = useState([]);
  const [name, setName] = useState('');
  const [taskType, setTaskType] = useState('seo_proposals');
  const [frequency, setFrequency] = useState('daily');
  const [timezone, setTimezone] = useState('UTC');
  const [permitted, setPermitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load(id = websiteId) {
    if (!id) return;
    const [j, ex] = await Promise.all([api.get(`/websites/${id}/automation-jobs`), api.get(`/websites/${id}/automation-executions`)]);
    setJobs(j.data.items || []); setExecutions(ex.data.items || []);
  }
  useEffect(() => { load().catch(e => setError(e.response?.data?.error || 'Unable to load automation jobs.')); }, [websiteId]);

  async function createJob(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try { await api.post(`/websites/${websiteId}/automation-jobs`, { name, taskType, frequency, timezone, permitted }); setName(''); setPermitted(false); setNotice('Automation schedule saved.'); await load(); }
    catch (e) { setError(e.response?.data?.error || 'Failed to save job.'); } finally { setBusy(false); }
  }

  async function jobAction(job, action) {
    setBusy(true); setError(''); setNotice('');
    try {
      if (action === 'delete') await api.delete(`/websites/${websiteId}/automation-jobs/${job._id}`);
      else if (action === 'pause' || action === 'resume') await api.patch(`/websites/${websiteId}/automation-jobs/${job._id}`, { status: action === 'pause' ? 'paused' : 'scheduled' });
      else await api.post(`/websites/${websiteId}/automation-jobs/${job._id}/${action}`, {});
      setNotice(`Job ${action} completed.`); await load();
    } catch (e) { setError(e.response?.data?.error || `Job ${action} failed.`); } finally { setBusy(false); }
  }

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Automation</h1><p>Recurring schedule configuration, job leasing, pause/resume, retries, and execution history.</p></div></div>
      {(siteErr || error) && <div className="alert error">{siteErr || error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      {loading ? <p>Loading…</p> : <SitePicker websites={websites} websiteId={websiteId} setWebsiteId={setWebsiteId} />}
      {!readOnly && websiteId && (
        <form onSubmit={createJob}>
          <label>Job name<input required value={name} onChange={e => setName(e.target.value)} /></label>
          <label>Task type<select value={taskType} onChange={e => setTaskType(e.target.value)}><option value="seo_proposals">SEO Proposals</option><option value="seo_audit">SEO Audit Readiness</option><option value="backup_check">Backup Verification</option><option value="analytics_sync">Analytics Sync Check</option></select></label>
          <label>Frequency<select value={frequency} onChange={e => setFrequency(e.target.value)}><option value="daily">Daily</option><option value="hourly">Hourly</option><option value="weekly">Weekly</option><option value="manual">Manual only</option></select></label>
          <label>Timezone<input value={timezone} onChange={e => setTimezone(e.target.value)} /></label>
          <label><input type="checkbox" checked={permitted} onChange={e => setPermitted(e.target.checked)} /> Explicitly permit execution</label>
          <button className="btn btn-dark" disabled={busy}>Create automation schedule</button>
        </form>
      )}
      {jobs.length > 0 && (
        <div className="table-scroll"><table><thead><tr><th>Name</th><th>Task</th><th>Frequency</th><th>Status</th><th>Next Run</th><th>Actions</th></tr></thead><tbody>{jobs.map(j => <tr key={j._id}><td>{j.name}</td><td>{j.taskType}</td><td>{j.frequency} ({j.timezone})</td><td>{j.status}</td><td>{j.nextExecution ? new Date(j.nextExecution).toLocaleString() : 'Manual'}</td><td>{!readOnly && <div className="panel-actions"><button className="btn btn-small btn-dark" disabled={busy || !j.permitted || j.status === 'paused' || j.status === 'disabled'} onClick={() => jobAction(j, 'run')}>Run</button>{j.status === 'paused' ? <button className="btn btn-small btn-outline" disabled={busy} onClick={() => jobAction(j, 'resume')}>Resume</button> : <button className="btn btn-small btn-outline" disabled={busy || j.status === 'disabled'} onClick={() => jobAction(j, 'pause')}>Pause</button>}{j.status === 'failed' && <button className="btn btn-small btn-outline" disabled={busy} onClick={() => jobAction(j, 'retry')}>Retry</button>}<button className="btn btn-small btn-outline" disabled={busy} onClick={() => jobAction(j, 'delete')}>Delete</button></div>}</td></tr>)}</tbody></table></div>
      )}
      <h3>Execution History</h3>
      {executions.length > 0 ? <div className="table-scroll"><table><thead><tr><th>Execution</th><th>Task</th><th>Status</th><th>Summary</th><th>Time</th></tr></thead><tbody>{executions.map(ex => <tr key={ex.executionId}><td>{ex.executionId}</td><td>{ex.taskType}</td><td>{ex.status}</td><td>{ex.summary}</td><td>{ex.completedAt ? new Date(ex.completedAt).toLocaleString() : 'Running'}</td></tr>)}</tbody></table></div> : <p>No executions recorded yet.</p>}
    </section>
  );
}

export function HistoryPage() {
  const { websites, websiteId, setWebsiteId, loading, error: siteErr } = useWebsites();
  const [items, setItems] = useState([]);
  const [type, setType] = useState('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!websiteId) return;
    api.get(`/websites/${websiteId}/history?type=${encodeURIComponent(type)}&page=${page}&limit=20`)
      .then(r => { setItems(r.data.items || []); setTotal(r.data.total || 0); })
      .catch(e => setError(e.response?.data?.error || 'Unable to load history.'));
  }, [websiteId, type, page]);

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>History</h1><p>Unified website activity, content changes, SEO audits, credential events, and automation executions.</p></div></div>
      {(siteErr || error) && <div className="alert error">{siteErr || error}</div>}
      {loading ? <p>Loading…</p> : <SitePicker websites={websites} websiteId={websiteId} setWebsiteId={setWebsiteId} />}
      <label>Category<select value={type} onChange={e => { setPage(1); setType(e.target.value); }}>{['all', 'content', 'seo', 'automation', 'connector', 'security'].map(x => <option key={x} value={x}>{x}</option>)}</select></label>
      {items.length > 0 ? (
        <>
          <div className="table-scroll"><table><thead><tr><th>Category</th><th>Action</th><th>Summary</th><th>Time</th></tr></thead><tbody>{items.map((it, i) => <tr key={it.id || i}><td>{it.category}</td><td>{it.action}</td><td>{it.summary}</td><td>{it.timestamp ? new Date(it.timestamp).toLocaleString() : 'N/A'}</td></tr>)}</tbody></table></div>
          <div className="panel-actions"><button className="btn btn-small btn-outline" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button><span>Page {page} ({total} total)</span><button className="btn btn-small btn-outline" disabled={page * 20 >= total} onClick={() => setPage(p => p + 1)}>Next</button></div>
        </>
      ) : <p>No history records found.</p>}
    </section>
  );
}

export function BackupsPage() {
  const readOnly = useReadOnly();
  const { websites, websiteId, setWebsiteId, loading, error: siteErr } = useWebsites();
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load(id = websiteId) {
    if (!id) return;
    const r = await api.get(`/websites/${id}/backups`);
    setItems(r.data.items || []);
  }
  useEffect(() => { load().catch(e => setError(e.response?.data?.error || 'Unable to load backups.')); }, [websiteId]);

  async function verifyBackup(id) {
    setBusy(true); setError(''); setNotice('');
    try { const r = await api.post(`/websites/${websiteId}/backups/${id}/verify`, {}); setNotice(r.data.verified ? 'Backup checksum verified.' : 'Backup integrity check failed.'); await load(); }
    catch (e) { setError(e.response?.data?.error || 'Verification failed.'); } finally { setBusy(false); }
  }

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Backups</h1><p>Content before-image snapshots, SHA-256 integrity verification, and recovery status. Unverified backups are never marked restorable.</p></div></div>
      {(siteErr || error) && <div className="alert error">{siteErr || error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      {loading ? <p>Loading…</p> : <SitePicker websites={websites} websiteId={websiteId} setWebsiteId={setWebsiteId} />}
      {items.length > 0 ? (
        <div className="table-scroll"><table><thead><tr><th>Reference</th><th>Type</th><th>Status</th><th>Verified</th><th>Action</th></tr></thead><tbody>{items.map(b => <tr key={b._id}><td>{b.reference}</td><td>{b.backupType || 'content_snapshot'}</td><td>{b.status}</td><td>{b.verifiedAt ? new Date(b.verifiedAt).toLocaleString() : 'Not verified'}</td><td>{!readOnly && <button className="btn btn-small btn-outline" disabled={busy} onClick={() => verifyBackup(b._id)}>Verify integrity</button>}</td></tr>)}</tbody></table></div>
      ) : <p>No backup snapshots recorded for this website yet.</p>}
    </section>
  );
}

export function DatesSchedulePage() {
  const readOnly = useReadOnly();
  const { websites, websiteId, setWebsiteId, loading, error: siteErr } = useWebsites();
  const [items, setItems] = useState([]);
  const [title, setTitle] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [category, setCategory] = useState('seo_review');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load(id = websiteId) {
    if (!id) return;
    const r = await api.get(`/websites/${id}/schedule`);
    setItems(r.data.items || []);
  }
  useEffect(() => { load().catch(e => setError(e.response?.data?.error || 'Unable to load schedule.')); }, [websiteId]);

  async function addItem(e) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.post(`/websites/${websiteId}/schedule`, { title, scheduledAt, category }); setTitle(''); await load(); }
    catch (e) { setError(e.response?.data?.error || 'Failed to add scheduled item.'); } finally { setBusy(false); }
  }

  async function updateStatus(id, status) {
    setBusy(true);
    try { await api.patch(`/websites/${websiteId}/schedule/${id}`, { status }); await load(); }
    catch (e) { setError(e.response?.data?.error || 'Failed to update schedule.'); } finally { setBusy(false); }
  }

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Dates &amp; Scheduling</h1><p>Scheduled content reviews, automation dates, and calendar timeline.</p></div></div>
      {(siteErr || error) && <div className="alert error">{siteErr || error}</div>}
      {loading ? <p>Loading…</p> : <SitePicker websites={websites} websiteId={websiteId} setWebsiteId={setWebsiteId} />}
      {!readOnly && websiteId && (
        <form onSubmit={addItem}>
          <label>Title<input required value={title} onChange={e => setTitle(e.target.value)} /></label>
          <label>Scheduled date/time<input required type="datetime-local" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} /></label>
          <label>Category<select value={category} onChange={e => setCategory(e.target.value)}><option value="seo_review">SEO Review</option><option value="content_publish">Content Publish</option><option value="automation_run">Automation Run</option><option value="general">General</option></select></label>
          <button className="btn btn-dark" disabled={busy}>Schedule event</button>
        </form>
      )}
      {items.length > 0 ? (
        <div className="table-scroll"><table><thead><tr><th>Title</th><th>Category</th><th>Scheduled</th><th>Status</th><th>Actions</th></tr></thead><tbody>{items.map(it => <tr key={it._id}><td>{it.title}</td><td>{it.category}</td><td>{it.scheduledAt ? new Date(it.scheduledAt).toLocaleString() : 'Unscheduled'}</td><td>{it.status}</td><td>{!readOnly && <div className="panel-actions"><button className="btn btn-small btn-outline" disabled={busy} onClick={() => updateStatus(it._id, 'completed')}>Complete</button><button className="btn btn-small btn-outline" disabled={busy} onClick={() => updateStatus(it._id, 'cancelled')}>Cancel</button></div>}</td></tr>)}</tbody></table></div>
      ) : <p>No scheduled dates yet.</p>}
    </section>
  );
}

export function SettingsPage() {
  const { websites, websiteId, setWebsiteId, loading, error } = useWebsites();
  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Settings</h1><p>Website, environment, integration, Credential Vault, automation, and security configuration.</p></div></div>
      {error && <div className="alert error">{error}</div>}
      {loading ? <p>Loading…</p> : <SitePicker websites={websites} websiteId={websiteId} setWebsiteId={setWebsiteId} />}
      {websiteId && (
        <div className="panel-actions">
          <Link className="btn btn-dark" to={`/app/websites/${websiteId}`}>Open Website Environments, Vault &amp; Connections</Link>
          <Link className="btn btn-outline" to="/app/automation">Automation Schedules</Link>
          <Link className="btn btn-outline" to="/app/profile">Account Security &amp; Password</Link>
        </div>
      )}
    </section>
  );
}

export function ProfilePage() {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [name, setName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    Promise.all([api.get('/auth/me'), api.get('/auth/sessions')])
      .then(([me, sess]) => { setUser(me.data.user); setName(me.data.user?.name || ''); setSession(sess.data); })
      .catch(e => setError(e.response?.data?.error || 'Unable to load profile.'));
  }, []);

  async function saveName(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try { const r = await api.patch('/auth/profile', { name }); setUser(r.data.user); setNotice('Profile updated.'); }
    catch (e) { setError(e.response?.data?.error || 'Update failed.'); } finally { setBusy(false); }
  }

  async function changePassword(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try { await api.post('/auth/change-password', { currentPassword, newPassword }); setCurrentPassword(''); setNewPassword(''); setNotice('Password updated.'); }
    catch (e) { setError(e.response?.data?.error || 'Password change failed.'); } finally { setBusy(false); }
  }

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Profile &amp; Security</h1><p>Account identity, password management, and active session details.</p></div></div>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      {user && <p><b>Email:</b> {user.email} · <b>Role:</b> {user.role}</p>}
      {session && <p><b>Session mode:</b> {session.sessionType} (server-side revocation list: {session.revocationListSupported ? 'enabled' : 'not configured'})</p>}
      <form onSubmit={saveName}>
        <label>Display name<input required value={name} onChange={e => setName(e.target.value)} /></label>
        <button className="btn btn-dark" disabled={busy}>Save profile</button>
      </form>
      <form onSubmit={changePassword}>
        <h3>Change password</h3>
        <label>Current password<input required type="password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} /></label>
        <label>New password (min 10 chars)<input required type="password" minLength="10" value={newPassword} onChange={e => setNewPassword(e.target.value)} /></label>
        <button className="btn btn-outline" disabled={busy}>Update password</button>
      </form>
    </section>
  );
}
