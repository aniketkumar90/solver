import { useEffect, useState } from 'react';
import { api } from './api';

export default function AutoPublisher({ websiteId, readOnly = false }) {
  const [job, setJob] = useState(null);
  const [dailyUpdateLimit, setDailyUpdateLimit] = useState(10);
  const [dailyDraftPublishLimit, setDailyDraftPublishLimit] = useState(5);
  const [gapMinutes, setGapMinutes] = useState(15);
  const [scheduleHour, setScheduleHour] = useState(9);
  const [scheduleMinute, setScheduleMinute] = useState(0);
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [runResult, setRunResult] = useState(null);

  const timeValue = `${String(scheduleHour).padStart(2, '0')}:${String(scheduleMinute).padStart(2, '0')}`;
  function onTimeChange(val) {
    const [hh, mm] = String(val || '09:00').split(':');
    setScheduleHour(Math.max(0, Math.min(23, Number(hh) || 0)));
    setScheduleMinute(Math.max(0, Math.min(59, Number(mm) || 0)));
  }

  async function load() {
    try {
      const r = await api.get(`/websites/${websiteId}/automation-jobs`);
      const found = (r.data.items || []).find(j => j.taskType === 'auto_publish') || null;
      setJob(found);
      if (found) {
        setDailyUpdateLimit(found.config?.dailyUpdateLimit ?? 10);
        setDailyDraftPublishLimit(found.config?.dailyDraftPublishLimit ?? 5);
        setGapMinutes(found.config?.gapMinutes ?? 0);
        setScheduleHour(found.scheduleHour ?? 9);
        setScheduleMinute(found.scheduleMinute ?? 0);
        setTimezone(found.timezone || 'Asia/Kolkata');
        setEnabled(found.status === 'scheduled' && found.permitted !== false);
        if (found.lastResult) setRunResult(found.lastResult);
      }
    } catch (e) {
      setError(e.response?.data?.error || 'Could not load Auto-Publisher settings.');
    }
  }

  useEffect(() => { load(); }, [websiteId]);

  useEffect(() => {
    if (readOnly || running || busy) return;
    if (!job || job.status !== 'scheduled' || job.permitted === false || !job.nextExecution) return;
    const targetMs = new Date(job.nextExecution).getTime();
    if (!Number.isFinite(targetMs)) return;

    const triggerDue = async () => {
      try {
        setRunning(true);
        const r = await api.post(`/websites/${websiteId}/auto-publish/run-due`);
        if (r.data?.executed) {
          const summary = r.data.execution?.summary || 'Scheduled Auto-Publisher batch completed.';
          setNotice(summary);
          await load();
        }
      } catch (err) {
        setError(err.response?.data?.error || 'Scheduled Auto-Publisher run failed.');
      } finally {
        setRunning(false);
      }
    };

    const delay = targetMs - Date.now();
    if (delay <= 0) {
      triggerDue();
      return;
    }
    if (delay <= 24 * 60 * 60 * 1000) {
      const timer = setTimeout(triggerDue, Math.min(delay + 1000, 2_147_483_000));
      return () => clearTimeout(timer);
    }
  }, [websiteId, job?._id, job?.status, job?.permitted, job?.nextExecution, readOnly]);

  async function saveSchedule(e) {
    e.preventDefault();
    if (readOnly) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const payload = {
        taskType: 'auto_publish',
        frequency: 'daily',
        timezone,
        scheduleHour: Number(scheduleHour) || 0,
        scheduleMinute: Number(scheduleMinute) || 0,
        permitted: Boolean(enabled),
        config: {
          dailyUpdateLimit: Math.max(0, Math.min(25, Number(dailyUpdateLimit) || 0)),
          dailyDraftPublishLimit: Math.max(0, Math.min(25, Number(dailyDraftPublishLimit) || 0)),
          gapMinutes: Math.max(0, Math.min(240, Number(gapMinutes) || 0)),
          autoApply: true
        },
        details: `Daily auto-publish: ${dailyDraftPublishLimit} drafts + ${dailyUpdateLimit} published refreshes`
      };
      if (job?._id) {
        await api.patch(`/websites/${websiteId}/automation-jobs/${job._id}`, {
          ...payload,
          status: enabled ? 'scheduled' : 'paused'
        });
        setNotice('Daily Auto-Publisher schedule updated.');
      } else {
        await api.post(`/websites/${websiteId}/automation-jobs`, {
          name: 'Daily AI Auto-Publisher',
          ...payload
        });
        setNotice('Daily Auto-Publisher schedule created.');
      }
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save Auto-Publisher schedule.');
    } finally {
      setBusy(false);
    }
  }

  async function runNow() {
    if (readOnly) return;
    setRunning(true); setError(''); setNotice('');
    try {
      const r = await api.post(`/websites/${websiteId}/auto-publish/run`, {
        dailyUpdateLimit: Math.max(0, Math.min(25, Number(dailyUpdateLimit) || 0)),
        dailyDraftPublishLimit: Math.max(0, Math.min(25, Number(dailyDraftPublishLimit) || 0)),
        gapMinutes: Math.max(0, Math.min(240, Number(gapMinutes) || 0)),
        autoApply: true
      });
      setRunResult(r.data);
      if (r.data.ok === false) {
        setError(r.data.summary || 'Auto-Publisher could not run.');
      } else {
        setNotice(r.data.summary || 'Auto-Publisher batch completed.');
      }
      await load();
    } catch (err) {
      setError(err.response?.data?.error || 'Auto-Publisher run failed.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="stack">
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Daily AI Auto-Publisher</h2>
            <p>Set daily quotas once — SOLVER automatically selects outdated published posts &amp; drafts, fetches Google Search keywords &amp; FAQs, optimizes with Groq AI, updates today&apos;s date, and publishes live.</p>
          </div>
          {!readOnly && (
            <div className="panel-actions">
              <button type="button" className="btn btn-dark" disabled={running || busy} onClick={runNow}>
                {running ? 'Running Auto-Publish…' : 'Run Today’s Batch Now'}
              </button>
            </div>
          )}
        </div>

        <form className="form" onSubmit={saveSchedule}>
          <div className="post-editor-meta-row">
            <label>
              Daily Published Posts to Refresh (Update)
              <input
                type="number"
                min="0"
                max="25"
                disabled={readOnly}
                value={dailyUpdateLimit}
                onChange={e => setDailyUpdateLimit(e.target.value)}
              />
            </label>
            <label>
              Daily Drafts to Publish
              <input
                type="number"
                min="0"
                max="25"
                disabled={readOnly}
                value={dailyDraftPublishLimit}
                onChange={e => setDailyDraftPublishLimit(e.target.value)}
              />
            </label>
          </div>

          <div className="post-editor-meta-row">
            <label>
              Daily Start Time
              <input
                type="time"
                disabled={readOnly}
                value={timeValue}
                onChange={e => onTimeChange(e.target.value)}
              />
            </label>
            <label>
              Gap Between Each Post (Publish Interval)
              <select disabled={readOnly} value={String(gapMinutes)} onChange={e => setGapMinutes(Number(e.target.value))}>
                <option value="0">No gap (publish batch at once)</option>
                <option value="0.25">15 seconds between posts</option>
                <option value="0.5">30 seconds between posts</option>
                <option value="5">5 minutes between posts</option>
                <option value="15">15 minutes between posts</option>
                <option value="30">30 minutes between posts</option>
                <option value="60">1 hour between posts</option>
                <option value="120">2 hours between posts</option>
              </select>
            </label>
          </div>

          <div className="post-editor-meta-row">
            <label>
              Timezone
              <input
                disabled={readOnly}
                value={timezone}
                onChange={e => setTimezone(e.target.value)}
              />
            </label>
            <label>
              Automation Status
              <select disabled={readOnly} value={enabled ? 'active' : 'paused'} onChange={e => setEnabled(e.target.value === 'active')}>
                <option value="active">Active (Auto-run daily)</option>
                <option value="paused">Paused</option>
              </select>
            </label>
          </div>

          {!readOnly && (
            <div className="panel-actions" style={{ marginTop: '10px' }}>
              <button type="submit" className="btn btn-dark" disabled={busy || running}>
                {busy ? 'Saving…' : job ? 'Update Daily Schedule' : 'Save Daily Auto-Publish'}
              </button>
              {job?.nextExecution && (
                <small style={{ color: '#64748b' }}>
                  Next scheduled run: {new Date(job.nextExecution).toLocaleString()}
                </small>
              )}
            </div>
          )}
        </form>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Latest Auto-Publish Run</h2>
            <p>{runResult?.summary || 'No auto-publish run recorded yet. Click "Run Today’s Batch Now" or enable the daily schedule.'}</p>
          </div>
          {job?.lastExecution && <span className="cat-pill">Last run: {new Date(job.lastExecution).toLocaleString()}</span>}
        </div>
        {runResult?.items?.length > 0 && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Post Title</th>
                  <th>Action</th>
                  <th>AI Engine</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {runResult.items.map((it, idx) => (
                  <tr key={`${it.remoteId}-${idx}`}>
                    <td>
                      <b>{it.title || it.remoteId}</b>
                      {it.slug && <small className="cell-sub">/{it.slug}</small>}
                    </td>
                    <td>{it.kind === 'draft_publish' ? 'Draft Published Live' : 'Published Post Refreshed'}</td>
                    <td>
                      <span className="cat-pill">{it.aiProvider || '—'}</span>
                      {it.aiWarning && <small className="cell-sub">{it.aiWarning}</small>}
                    </td>
                    <td>
                      <span className={`status ${it.status === 'applied' ? 'connected' : 'failed'}`}>
                        {it.status}
                      </span>
                      {it.error && <small className="cell-sub" style={{ color: '#dc2626' }}>{it.error}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
