import { useEffect, useState } from 'react';
import { api } from './api';

export default function WebsiteAiRules({ websiteId, readOnly = false }) {
  const [rules, setRules] = useState({
    mode: 'auto',
    niche: '',
    tone: 'human_counselor',
    introMaxWords: 95,
    noLinksInIntro: true,
    internalLinksInBodyOnly: true,
    linkMode: 'both',
    fallbackLinksHeading: '',
    latestUpdatesStyle: 'short_2_sentences',
    faqEnrichment: true,
    customInstructions: '',
    learnedProfile: null,
    learnedAt: null
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [learning, setLearning] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const r = await api.get(`/websites/${websiteId}/ai-rules`);
      if (r.data?.rules) setRules(prev => ({ ...prev, ...r.data.rules }));
    } catch (e) {
      setError(e.response?.data?.error || 'Could not load AI Rules for this website.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [websiteId]);

  async function handleSave(e) {
    e.preventDefault();
    if (readOnly) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        mode: rules.mode,
        niche: String(rules.niche || '').trim(),
        tone: rules.tone,
        introMaxWords: Math.max(55, Math.min(140, Number(rules.introMaxWords) || 95)),
        noLinksInIntro: Boolean(rules.noLinksInIntro),
        internalLinksInBodyOnly: Boolean(rules.internalLinksInBodyOnly),
        linkMode: rules.linkMode || 'both',
        fallbackLinksHeading: String(rules.fallbackLinksHeading || '').trim(),
        latestUpdatesStyle: rules.latestUpdatesStyle,
        faqEnrichment: Boolean(rules.faqEnrichment),
        customInstructions: String(rules.customInstructions || '').trim()
      };
      const r = await api.put(`/websites/${websiteId}/ai-rules`, payload);
      if (r.data?.rules) setRules(prev => ({ ...prev, ...r.data.rules }));
      setNotice('Website AI Rules saved. Auto-Publisher and Content Workspace will now follow these rules for this website.');
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to save AI Rules.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAutoLearn() {
    if (readOnly) return;
    setLearning(true);
    setError('');
    setNotice('');
    try {
      const r = await api.post(`/websites/${websiteId}/ai-rules/learn`, {});
      if (r.data?.rules) setRules(prev => ({ ...prev, ...r.data.rules }));
      setNotice('Analyzed published posts on this website and updated niche, intro length, and layout profile.');
    } catch (e) {
      setError(e.response?.data?.error || 'Could not auto-learn from website posts.');
    } finally {
      setLearning(false);
    }
  }

  return (
    <div className="stack">
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Website AI Content &amp; SEO Rules</h2>
            <p>
              Configure isolated writing rules for this website so Auto-Publisher and AI Fix match its exact niche, tone, and layout.
            </p>
          </div>
          {!readOnly && (
            <button type="button" className="btn btn-dark" onClick={handleAutoLearn} disabled={learning || loading}>
              {learning ? 'Analyzing Posts…' : 'Auto-Learn from Website'}
            </button>
          )}
        </div>

        {rules.learnedProfile && (
          <div className="connection-summary" style={{ marginBottom: '14px' }}>
            <p>
              <b>Auto-Learned Profile</b> ({rules.learnedProfile.sampleCount || 0} published posts scanned
              {rules.learnedAt ? ` · ${new Date(rules.learnedAt).toLocaleString()}` : ''}):
            </p>
            <p>
              <b>Detected Niche:</b> {rules.learnedProfile.detectedNiche || 'General'} ·{' '}
              <b>Avg Intro:</b> ~{rules.learnedProfile.avgIntroWords || 95} words ·{' '}
              <b>Latest Updates Section:</b> {rules.learnedProfile.hasLatestUpdates ? 'Yes' : 'No'} ·{' '}
              <b>FAQs Section:</b> {rules.learnedProfile.hasFaqs ? 'Yes' : 'No'}
            </p>
            {rules.learnedProfile.commonHeadings?.length > 0 && (
              <p>
                <b>Common Headings:</b> {rules.learnedProfile.commonHeadings.join(' · ')}
              </p>
            )}
          </div>
        )}

        {loading ? (
          <p style={{ color: '#64748b' }}>Loading website AI rules…</p>
        ) : (
          <form onSubmit={handleSave} className="stack">
            <div className="form-grid">
              <label>
                Rule Mode
                <select disabled={readOnly} value={rules.mode} onChange={e => setRules({ ...rules, mode: e.target.value })}>
                  <option value="auto">Auto-Detect from Website &amp; Post</option>
                  <option value="education">Education / University &amp; Courses</option>
                  <option value="custom">Custom Niche / General Blog</option>
                </select>
              </label>

              <label>
                Website Niche / Topic
                <input
                  disabled={readOnly}
                  value={rules.niche}
                  onChange={e => setRules({ ...rules, niche: e.target.value })}
                  placeholder="e.g. Distance Education, Tech SaaS, Health"
                />
              </label>

              <label>
                Writing Tone
                <select
                  disabled={readOnly}
                  value={['human_counselor', 'professional', 'friendly', 'editorial'].includes(rules.tone) ? rules.tone : '__custom__'}
                  onChange={e => setRules({ ...rules, tone: e.target.value === '__custom__' ? '' : e.target.value })}
                >
                  <option value="human_counselor">Human Expert (Simple &amp; Natural)</option>
                  <option value="professional">Professional &amp; Authoritative</option>
                  <option value="friendly">Friendly &amp; Helpful</option>
                  <option value="editorial">Concise Editorial</option>
                  <option value="__custom__">Custom (Write your own)</option>
                </select>
                {!['human_counselor', 'professional', 'friendly', 'editorial'].includes(rules.tone) && (
                  <input
                    disabled={readOnly}
                    value={rules.tone}
                    onChange={e => setRules({ ...rules, tone: e.target.value })}
                    placeholder="e.g. SaaS B2B Advisor, Tech Reviewer, Medical Expert"
                    style={{ marginTop: '6px' }}
                  />
                )}
              </label>

              <label>
                Intro Max Words (6–7 lines ≈ 95)
                <input
                  type="number"
                  min={55}
                  max={140}
                  disabled={readOnly}
                  value={rules.introMaxWords}
                  onChange={e => setRules({ ...rules, introMaxWords: e.target.value })}
                />
              </label>

              <label>
                Linking Preference (Internal / External)
                <select
                  disabled={readOnly}
                  value={rules.linkMode || 'both'}
                  onChange={e => setRules({ ...rules, linkMode: e.target.value })}
                >
                  <option value="both">Both Internal &amp; External Links</option>
                  <option value="internal_only">Internal Links Only</option>
                  <option value="external_only">External Links Only</option>
                  <option value="none">No Links</option>
                </select>
              </label>

              <label>
                Updates Block Style
                <select
                  disabled={readOnly}
                  value={rules.latestUpdatesStyle}
                  onChange={e => setRules({ ...rules, latestUpdatesStyle: e.target.value })}
                >
                  <option value="short_2_sentences">Short 2-Sentence Latest Updates</option>
                  <option value="key_takeaways">Short Key Update / Highlights</option>
                  <option value="none">Do Not Add Updates Block</option>
                </select>
              </label>

              <label>
                Fallback Internal Links Heading
                <input
                  disabled={readOnly}
                  value={rules.fallbackLinksHeading}
                  onChange={e => setRules({ ...rules, fallbackLinksHeading: e.target.value })}
                  placeholder="e.g. Students can check some other courses"
                />
              </label>
            </div>

            <div className="form-grid" style={{ marginTop: '6px' }}>
              <label style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={Boolean(rules.noLinksInIntro)}
                  onChange={e => setRules({ ...rules, noLinksInIntro: e.target.checked })}
                />
                <span>Keep Intro 100% link-free (no &lt;a&gt; tags in intro)</span>
              </label>

              <label style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={Boolean(rules.internalLinksInBodyOnly)}
                  onChange={e => setRules({ ...rules, internalLinksInBodyOnly: e.target.checked })}
                />
                <span>Place internal links in main body only (never in FAQs)</span>
              </label>

              <label style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={Boolean(rules.faqEnrichment)}
                  onChange={e => setRules({ ...rules, faqEnrichment: e.target.checked })}
                />
                <span>Add 1–2 Google Search / GSC FAQs at bottom</span>
              </label>
            </div>

            <label>
              Custom Rules &amp; Instructions for This Website
              <textarea
                rows={4}
                disabled={readOnly}
                value={rules.customInstructions}
                onChange={e => setRules({ ...rules, customInstructions: e.target.value })}
                placeholder="Write any website-specific rules here (e.g. required sections, banned words, target audience, formatting rules)..."
              />
            </label>

            {!readOnly && (
              <div className="panel-actions">
                <button type="submit" className="btn btn-dark" disabled={saving}>
                  {saving ? 'Saving…' : 'Save AI Rules'}
                </button>
              </div>
            )}
          </form>
        )}
      </section>
    </div>
  );
}
