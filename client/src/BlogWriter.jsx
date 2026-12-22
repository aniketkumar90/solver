import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';

export function CanvaPage() {
  const [websiteId, setWebsiteId] = useState('');
  const [status, setStatus] = useState({ configuredOnServer: false, connected: false, brandTemplateId: '', connectedAt: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const canvaState = params.get('canva');
    const reason = params.get('reason');
    if (canvaState === 'connected') setNotice('Canva account connected successfully.');
    else if (canvaState === 'expired') setError('Canva OAuth session expired. Please try Connect Canva again.');
    else if (canvaState === 'error') setError(`Canva connection failed${reason ? `: ${reason}` : '.'}`);

    api.get('/websites', { params: { limit: 50 } })
      .then(r => {
        const items = r.data?.items || [];
        if (items.length > 0) setWebsiteId(items[0].websiteId);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!websiteId) return;
    api.get(`/websites/${websiteId}/canva/status`)
      .then(r => setStatus(r.data || {}))
      .catch(() => {});
  }, [websiteId]);

  async function connectCanva() {
    if (!websiteId) return;
    setBusy(true); setError('');
    try {
      const r = await api.get(`/websites/${websiteId}/canva/oauth/start`);
      if (r.data?.url) window.location.href = r.data.url;
    } catch (e) {
      setError(e.response?.data?.error || 'Could not start Canva OAuth.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Canva Connect (WebP Featured Images)</h2>
            <p>Connect your Canva account to autofill Brand Templates, export, and convert to .webp automatically.</p>
          </div>
          <div className="panel-actions">
            <span className={`status ${status.connected ? 'connected' : 'pending'}`}>
              {status.connected ? 'Connected' : 'Not Connected'}
            </span>
            {status.connected && (
              <button type="button" className="btn btn-outline" onClick={connectCanva} disabled={busy || !websiteId}>
                + Add another Canva account
              </button>
            )}
            <button type="button" className="btn btn-dark" onClick={connectCanva} disabled={busy || !websiteId}>
              {busy ? 'Connecting…' : (status.connected ? 'Reconnect Canva' : 'Connect Canva')}
            </button>
          </div>
        </div>

        <div
          className="form-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '14px',
            marginTop: '14px',
            marginBottom: '12px',
          }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: 500 }}>
            Canva Account
            <input
              readOnly
              value={status.connected ? `${status.accountName ? `${status.accountName} · ` : ''}Connected${status.connectedAt ? ` (${new Date(status.connectedAt).toLocaleDateString()})` : ''}` : 'Not connected'}
              style={{
                padding: '9px 11px',
                borderRadius: '9px',
                border: '1px solid #d9deea',
                background: '#f8fafc',
                color: '#475569',
                fontSize: '13px',
              }}
            />
          </label>
        </div>

        {!status.configuredOnServer && (
          <p style={{ color: '#64748b', marginTop: '12px' }}>
            Add <code>CANVA_CLIENT_ID</code> and <code>CANVA_CLIENT_SECRET</code> on <code>solver-api</code> to enable live Canva OAuth.
          </p>
        )}
      </section>
    </div>
  );
}

export default function BlogWriter({ websiteId, readOnly = false }) {
  const [canvaStatus, setCanvaStatus] = useState({ configuredOnServer: false, connected: false, brandTemplateId: '' });
  const [canvaAccount, setCanvaAccount] = useState('default');
  const [writerMode, setWriterMode] = useState('single');
  const [bulkTopics, setBulkTopics] = useState('');
  const [bulkProgress, setBulkProgress] = useState('');
  const [topic, setTopic] = useState('');
  const [category, setCategory] = useState('University');
  const [focusKeyword, setFocusKeyword] = useState('');
  const [afterGenerate, setAfterGenerate] = useState('preview');
  const [generateCanvaImage, setGenerateCanvaImage] = useState(true);
  const [brandTemplateId, setBrandTemplateId] = useState('');
  const [designId, setDesignId] = useState('');
  const [draft, setDraft] = useState(null);
  const [featuredImageWebp, setFeaturedImageWebp] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warning, setWarning] = useState('');

  useEffect(() => {
    api.get(`/websites/${websiteId}/canva/status`)
      .then(r => {
        setCanvaStatus(r.data || {});
        if (r.data?.brandTemplateId) setBrandTemplateId(r.data.brandTemplateId);
        if (!r.data?.connected) setGenerateCanvaImage(false);
      })
      .catch(() => {});
  }, [websiteId]);

  async function handleGenerate(e) {
    e.preventDefault();
    if (readOnly) return;
    if (writerMode === 'bulk') {
      const lines = bulkTopics.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      if (!lines.length) return;
      setBusy('generate'); setError(''); setNotice(''); setWarning('');
      let okCount = 0;
      for (let i = 0; i < lines.length; i++) {
        setBulkProgress(`Generating ${i + 1}/${lines.length}: ${lines[i]}…`);
        try {
          const r = await api.post(`/websites/${websiteId}/blog-writer/generate`, {
            topic: lines[i],
            category,
            generateCanvaImage: generateCanvaImage && canvaStatus.connected && canvaAccount !== 'none',
            brandTemplateId: brandTemplateId.trim() || undefined,
            designId: designId.trim() || undefined
          });
          const gen = r.data?.draft;
          const img = r.data?.featuredImageWebp || '';
          if (gen && (afterGenerate === 'draft' || afterGenerate === 'publish')) {
            await api.post(`/websites/${websiteId}/blog-writer/publish`, {
              ...gen,
              featuredImageWebp: img || undefined,
              status: afterGenerate === 'publish' ? 'publish' : 'draft'
            });
          }
          okCount += 1;
        } catch (err) {
          setError(err.response?.data?.error || `Failed on "${lines[i]}".`);
        }
      }
      setBulkProgress('');
      setNotice(`Bulk generation finished: ${okCount}/${lines.length} blogs processed.`);
      setBusy('');
      return;
    }
    if (!topic.trim()) return;
    setBusy('generate'); setError(''); setNotice(''); setWarning('');
    try {
      const r = await api.post(`/websites/${websiteId}/blog-writer/generate`, {
        topic: topic.trim(),
        category,
        focusKeyword: focusKeyword.trim() || undefined,
        generateCanvaImage: generateCanvaImage && canvaAccount !== 'none',
        brandTemplateId: brandTemplateId.trim() || undefined,
        designId: designId.trim() || undefined
      });
      setDraft(r.data.draft);
      setFeaturedImageWebp(r.data.featuredImageWebp || '');
      if (r.data.canvaWarning) setWarning(r.data.canvaWarning);
      if (afterGenerate === 'draft' || afterGenerate === 'publish') {
        const publishLive = afterGenerate === 'publish';
        const pubRes = await api.post(`/websites/${websiteId}/blog-writer/publish`, {
          ...r.data.draft,
          featuredImage: r.data.featuredImageWebp || undefined,
          publish: publishLive
        });
        setNotice(`Blog generated & ${pubRes.data.status === 'Published' ? 'published live' : 'saved as Draft'} on your website (ID: ${pubRes.data.remoteId || 'created'}).`);
      } else {
        setNotice('New blog generated! Review below and Save as Draft or Publish Live.');
      }
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to generate blog.');
    } finally {
      setBusy('');
    }
  }

  async function handlePublish(publishLive) {
    if (readOnly || !draft) return;
    setBusy(publishLive ? 'publish' : 'draft'); setError(''); setNotice('');
    try {
      const r = await api.post(`/websites/${websiteId}/blog-writer/publish`, {
        ...draft,
        featuredImage: featuredImageWebp || undefined,
        publish: publishLive
      });
      setNotice(`Blog ${r.data.status === 'Published' ? 'published live' : 'saved as Draft'} on your website (ID: ${r.data.remoteId || 'created'}).`);
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to send blog to website.');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="stack">
      {error && <div className="alert error">{error}</div>}
      {warning && <div className="alert error">{warning}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>AI New Blog Writer</h2>
            <p>Generate a complete SEO blog following this website&apos;s AI Rules + Canva WebP featured image.</p>
          </div>
          {!canvaStatus.connected && (
            <Link className="btn btn-outline" to="/app/canva">Connect Canva →</Link>
          )}
        </div>

        <div className="panel-actions" style={{ marginBottom: '12px' }}>
          <button
            type="button"
            className={`btn btn-small ${writerMode === 'single' ? 'btn-dark' : 'btn-outline'}`}
            onClick={() => setWriterMode('single')}
          >
            Single Blog (Manual)
          </button>
          <button
            type="button"
            className={`btn btn-small ${writerMode === 'bulk' ? 'btn-dark' : 'btn-outline'}`}
            onClick={() => setWriterMode('bulk')}
          >
            Bulk Generate (Multiple)
          </button>
          {bulkProgress && <span style={{ fontSize: '13px', color: '#ea580c', fontWeight: 500 }}>{bulkProgress}</span>}
        </div>

        <form onSubmit={handleGenerate} className="stack">
          <div className="form-grid">
            {writerMode === 'single' ? (
              <label>
                Blog Topic / Title Idea
                <input
                  required
                  disabled={readOnly}
                  value={topic}
                  onChange={e => setTopic(e.target.value)}
                  placeholder="e.g. IGNOU MBA Distance Education Admission 2027"
                />
              </label>
            ) : (
              <label style={{ gridColumn: '1 / -1' }}>
                Bulk Topics (One topic per line)
                <textarea
                  required
                  rows={5}
                  disabled={readOnly}
                  value={bulkTopics}
                  onChange={e => setBulkTopics(e.target.value)}
                  placeholder={'IGNOU MBA Distance Education Admission 2027\nAmity University Online BBA 2027\nNMIMS Distance MBA Fees 2027'}
                />
              </label>
            )}
            <label>
              Category
              <select disabled={readOnly} value={category} onChange={e => setCategory(e.target.value)}>
                <option value="University">University</option>
                <option value="Courses">Courses</option>
                <option value="General">General</option>
              </select>
            </label>
            <label>
              Focus Keyword (Optional)
              <input
                disabled={readOnly}
                value={focusKeyword}
                onChange={e => setFocusKeyword(e.target.value)}
                placeholder="e.g. IGNOU MBA Distance Education"
              />
            </label>
            <label>
              Canva Account
              <select disabled={readOnly} value={canvaAccount} onChange={e => setCanvaAccount(e.target.value)}>
                {canvaStatus.connected ? (
                  <option value="default">Connected Canva Account</option>
                ) : (
                  <option value="default">Not connected (connect in Canva tab)</option>
                )}
                <option value="none">No Canva Image</option>
              </select>
            </label>
            {canvaStatus.connected && (
              <>
                <label>
                  Canva Brand Template ID
                  <input
                    disabled={readOnly}
                    value={brandTemplateId}
                    onChange={e => setBrandTemplateId(e.target.value)}
                    placeholder="e.g. EAG..."
                  />
                </label>
                <label>
                  Or Canva Design ID
                  <input
                    disabled={readOnly}
                    value={designId}
                    onChange={e => setDesignId(e.target.value)}
                    placeholder="Optional if Template ID is set"
                  />
                </label>
              </>
            )}
            <label>
              After Generate
              <select disabled={readOnly} value={afterGenerate} onChange={e => setAfterGenerate(e.target.value)}>
                <option value="preview">Preview First (Manual)</option>
                <option value="draft">Auto Save as Draft</option>
                <option value="publish">Auto Publish Live</option>
              </select>
            </label>
            {canvaStatus.connected && (
              <label style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={generateCanvaImage}
                  onChange={e => setGenerateCanvaImage(e.target.checked)}
                />
                <span>Generate Canva image &amp; convert to .webp</span>
              </label>
            )}
          </div>

          {!readOnly && (
            <div className="panel-actions">
              <button type="submit" className="btn btn-dark" disabled={busy === 'generate'}>
                {busy === 'generate' ? 'Generating Blog & WebP…' : 'Generate New Blog'}
              </button>
            </div>
          )}
        </form>
      </section>

      {draft && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Generated Blog Preview</h2>
              <p>Slug: <code>/{draft.slug}</code> · Focus Keyword: <b>{draft.focusKeyword}</b></p>
            </div>
            {!readOnly && (
              <div className="panel-actions">
                <button type="button" className="btn btn-outline" disabled={!!busy} onClick={() => handlePublish(false)}>
                  {busy === 'draft' ? 'Saving…' : 'Save as Draft'}
                </button>
                <button type="button" className="btn btn-dark" disabled={!!busy} onClick={() => handlePublish(true)}>
                  {busy === 'publish' ? 'Publishing…' : 'Publish Live'}
                </button>
              </div>
            )}
          </div>

          {featuredImageWebp && (
            <div style={{ marginBottom: '14px' }}>
              <p><b>Canva Featured Image (.webp):</b></p>
              <img src={featuredImageWebp} alt={draft.title} style={{ maxWidth: '420px', borderRadius: '10px', border: '1px solid #e2e8f0' }} />
            </div>
          )}

          <h3>{draft.title}</h3>
          <p style={{ color: '#475569', fontSize: '13px' }}>
            <b>Meta Title:</b> {draft.metaTitle} | <b>Meta Description:</b> {draft.metaDescription}
          </p>
          <div className="content-preview" dangerouslySetInnerHTML={{ __html: draft.content }} />
        </section>
      )}
    </div>
  );
}
