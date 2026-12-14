import { useEffect, useState } from 'react';
import { api } from './api';

export default function BlogWriter({ websiteId, readOnly = false }) {
  const [canvaStatus, setCanvaStatus] = useState({ configuredOnServer: false, connected: false, brandTemplateId: '' });
  const [topic, setTopic] = useState('');
  const [category, setCategory] = useState('University');
  const [focusKeyword, setFocusKeyword] = useState('');
  const [generateCanvaImage, setGenerateCanvaImage] = useState(true);
  const [brandTemplateId, setBrandTemplateId] = useState('');
  const [designId, setDesignId] = useState('');
  const [draft, setDraft] = useState(null);
  const [featuredImageWebp, setFeaturedImageWebp] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warning, setWarning] = useState('');

  async function loadCanva() {
    try {
      const r = await api.get(`/websites/${websiteId}/canva/status`);
      setCanvaStatus(r.data || {});
      if (r.data?.brandTemplateId) setBrandTemplateId(r.data.brandTemplateId);
    } catch {
      // ignore
    }
  }

  useEffect(() => { loadCanva(); }, [websiteId]);

  async function connectCanva() {
    if (readOnly) return;
    setBusy('canva'); setError('');
    try {
      const r = await api.get(`/websites/${websiteId}/canva/oauth/start`);
      if (r.data?.url) window.location.href = r.data.url;
    } catch (e) {
      setError(e.response?.data?.error || 'Could not start Canva OAuth.');
    } finally {
      setBusy('');
    }
  }

  async function handleGenerate(e) {
    e.preventDefault();
    if (readOnly || !topic.trim()) return;
    setBusy('generate'); setError(''); setNotice(''); setWarning('');
    try {
      const r = await api.post(`/websites/${websiteId}/blog-writer/generate`, {
        topic: topic.trim(),
        category,
        focusKeyword: focusKeyword.trim() || undefined,
        generateCanvaImage,
        brandTemplateId: brandTemplateId.trim() || undefined,
        designId: designId.trim() || undefined
      });
      setDraft(r.data.draft);
      setFeaturedImageWebp(r.data.featuredImageWebp || '');
      if (r.data.canvaWarning) setWarning(r.data.canvaWarning);
      setNotice('New blog generated! Review below and Save as Draft or Publish Live.');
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
            <h2>Canva Connect (WebP Featured Image)</h2>
            <p>Connect your Canva account to autofill a Brand Template, export, and automatically convert to .webp.</p>
          </div>
          <div className="panel-actions">
            <span className={`status ${canvaStatus.connected ? 'connected' : 'pending'}`}>
              {canvaStatus.connected ? 'Canva Connected' : 'Not Connected'}
            </span>
            {!readOnly && (
              <button type="button" className="btn btn-dark" onClick={connectCanva} disabled={busy === 'canva'}>
                {busy === 'canva' ? 'Connecting…' : (canvaStatus.connected ? 'Reconnect Canva' : 'Connect Canva')}
              </button>
            )}
          </div>
        </div>
        {!canvaStatus.configuredOnServer && (
          <p style={{ color: '#64748b', margin: 0 }}>
            Add <code>CANVA_CLIENT_ID</code> and <code>CANVA_CLIENT_SECRET</code> on <code>solver-api</code> to enable live Canva OAuth.
          </p>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>AI New Blog Writer</h2>
            <p>Generate a complete SEO blog following this website&apos;s AI Rules + Canva WebP featured image.</p>
          </div>
        </div>

        <form onSubmit={handleGenerate} className="stack">
          <div className="form-grid">
            <label>
              Blog Topic / Title Idea
              <input
                required
                disabled={readOnly}
                value={topic}
                onChange={e => setTopic(e.target.value)}
                placeholder="e.g. IGNOU MBA Distance Education Admission 2026"
              />
            </label>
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
            <label style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
              <input
                type="checkbox"
                disabled={readOnly}
                checked={generateCanvaImage}
                onChange={e => setGenerateCanvaImage(e.target.checked)}
              />
              <span>Generate Canva image &amp; convert to .webp</span>
            </label>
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
