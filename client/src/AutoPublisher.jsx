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
  const [plan, setPlan] = useState(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [resettingId, setResettingId] = useState('');
  const [historyFilter, setHistoryFilter] = useState('all');

  const timeValue = `${String(scheduleHour).padStart(2, '0')}:${String(scheduleMinute).padStart(2, '0')}`;
  function onTimeChange(val) {
    const [hh, mm] = String(val || '09:00').split(':');
    setScheduleHour(Math.max(0, Math.min(23, Number(hh) || 0)));
    setScheduleMinute(Math.max(0, Math.min(59, Number(mm) || 0)));
  }

  async function loadPlan(updateLimitOverride, draftLimitOverride) {
    setPlanLoading(true);
    try {
      const u = updateLimitOverride ?? dailyUpdateLimit;
      const d = draftLimitOverride ?? dailyDraftPublishLimit;
      const pr = await api.get(`/websites/${websiteId}/auto-publish/plan`, {
        params: { dailyUpdateLimit: u, dailyDraftPublishLimit: d }
      });
      setPlan(pr.data);
    } catch {
      // keep existing plan if connector is temporarily unreachable
    } finally {
      setPlanLoading(false);
    }
  }

  async function load() {
    try {
      const r = await api.get(`/websites/${websiteId}/automation-jobs`);
      const found = (r.data.items || []).find(j => j.taskType === 'auto_publish') || null;
      setJob(found);
      if (found) {
        const uLim = found.config?.dailyUpdateLimit ?? 10;
        const dLim = found.config?.dailyDraftPublishLimit ?? 5;
        setDailyUpdateLimit(uLim);
        setDailyDraftPublishLimit(dLim);
        setGapMinutes(found.config?.gapMinutes ?? 0);
        setScheduleHour(found.scheduleHour ?? 9);
        setScheduleMinute(found.scheduleMinute ?? 0);
        setTimezone(found.timezone || 'Asia/Kolkata');
        setEnabled(found.status === 'scheduled' && found.permitted !== false);
        if (found.lastResult) setRunResult(found.lastResult);
        loadPlan(uLim, dLim);
      } else {
        loadPlan();
      }
    } catch (e) {
      setError(e.response?.data?.error || 'Could not load Auto-Publisher settings.');
    }
  }

  async function resetQueuedPost(remoteId) {
    if (readOnly) return;
    setResettingId(remoteId);
    setError('');
    try {
      const r = await api.post(`/websites/${websiteId}/auto-publish/plan/reset`, {
        remoteId,
        dailyUpdateLimit: Math.max(0, Math.min(25, Number(dailyUpdateLimit) || 0)),
        dailyDraftPublishLimit: Math.max(0, Math.min(25, Number(dailyDraftPublishLimit) || 0))
      });
      setPlan(r.data);
      setNotice('Post skipped and replaced with the next eligible post.');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to reset post in queue.');
    } finally {
      setResettingId('');
    }
  }

  async function clearSkippedPosts() {
    if (readOnly) return;
    setPlanLoading(true);
    setError('');
    try {
      const r = await api.post(`/websites/${websiteId}/auto-publish/plan/reset`, {
        clearAll: true,
        dailyUpdateLimit: Math.max(0, Math.min(25, Number(dailyUpdateLimit) || 0)),
        dailyDraftPublishLimit: Math.max(0, Math.min(25, Number(dailyDraftPublishLimit) || 0))
      });
      setPlan(r.data);
      setNotice('Skipped posts list cleared and queue refreshed.');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to refresh queue.');
    } finally {
      setPlanLoading(false);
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
          const exec = r.data.execution;
          if (exec?.status === 'failed') {
            setError(exec.error || exec.summary || 'Scheduled Auto-Publisher run failed.');
          } else {
            setNotice(exec?.summary || 'Scheduled Auto-Publisher batch completed.');
          }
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
            <p>Set daily quotas once — SOLVER automatically selects outdated published posts &amp; drafts, fetches Google Search keywords &amp; FAQs, optimizes with SOLVER AI, updates today&apos;s date, and publishes live.</p>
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
            <h2>Pre-Selected Posts Queue</h2>
            <p>
              Posts already selected for your next scheduled run (posts updated in the last {plan?.cooldownDays || 4} days are automatically skipped).
            </p>
          </div>
          <div className="panel-actions">
            {job?.config?.excludedRemoteIds?.length > 0 && !readOnly && (
              <button type="button" className="btn btn-sm" onClick={clearSkippedPosts} disabled={planLoading}>
                Restore Skipped ({job.config.excludedRemoteIds.length})
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => loadPlan()} disabled={planLoading}>
              {planLoading ? 'Refreshing…' : 'Refresh Queue'}
            </button>
          </div>
        </div>
        {plan?.selectedQueue?.length > 0 ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Post Title</th>
                  <th>Planned Action</th>
                  <th>Last Updated</th>
                  {!readOnly && <th>Replace</th>}
                </tr>
              </thead>
              <tbody>
                {plan.selectedQueue.map((item, idx) => (
                  <tr key={`${item.remoteId}-${idx}`}>
                    <td>{idx + 1}</td>
                    <td>
                      <b>{item.title || item.remoteId}</b>
                      {item.slug && <small className="cell-sub">/{String(item.slug).replace(/^\/+/, '')}</small>}
                    </td>
                    <td>
                      <span className="cat-pill">
                        {item.kind === 'draft_publish' ? 'Draft → Publish' : 'Published Refresh'}
                      </span>
                    </td>
                    <td>{item.lastUpdatedAt ? new Date(item.lastUpdatedAt).toLocaleDateString() : 'Never'}</td>
                    {!readOnly && (
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={resettingId === item.remoteId || running}
                          onClick={() => resetQueuedPost(item.remoteId)}
                        >
                          {resettingId === item.remoteId ? 'Resetting…' : 'Reset'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p style={{ color: '#64748b', margin: 0 }}>
            {planLoading
              ? 'Loading eligible posts…'
              : (plan?.error || `No eligible posts right now (all published posts were updated within the last ${plan?.cooldownDays || 4} days and no drafts are pending).`)}
          </p>
        )}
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
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Post Publish History ({plan?.cooldownDays || 4}-Day Cooldown)</h2>
            <p>
              Track which posts are already published/updated (protected for {plan?.cooldownDays || 4} days) and which posts are pending next.
            </p>
          </div>
          <div className="panel-actions">
            <select value={historyFilter} onChange={e => setHistoryFilter(e.target.value)}>
              <option value="all">All ({plan?.history?.length || 0})</option>
              <option value="cooldown">Published / Updated ({plan?.summary?.publishedInCooldown || 0})</option>
              <option value="pending">Pending / Eligible ({(plan?.summary?.eligiblePublished || 0) + (plan?.summary?.eligibleDrafts || 0)})</option>
            </select>
          </div>
        </div>
        {plan?.history?.length > 0 ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Post Title</th>
                  <th>Post Status</th>
                  <th>Last Published / Updated</th>
                  <th>Auto-Publisher State</th>
                </tr>
              </thead>
              <tbody>
                {plan.history
                  .filter(h => {
                    if (historyFilter === 'cooldown') return h.inCooldown;
                    if (historyFilter === 'pending') return !h.inCooldown;
                    return true;
                  })
                  .slice(0, 50)
                  .map(h => (
                    <tr key={h.remoteId}>
                      <td>
                        <b>{h.title || h.remoteId}</b>
                        {h.slug && <small className="cell-sub">/{String(h.slug).replace(/^\/+/, '')}</small>}
                      </td>
                      <td><span className="cat-pill">{h.status}</span></td>
                      <td>{h.lastWorkedAt ? new Date(h.lastWorkedAt).toLocaleString() : 'Not yet'}</td>
                      <td>
                        <span className={`status ${h.inCooldown ? 'connected' : 'pending'}`}>
                          {h.inCooldown
                            ? `Cooldown until ${new Date(h.cooldownEndsAt).toLocaleDateString()}`
                            : (h.status === 'draft' ? 'Pending Draft' : 'Eligible Now')}
                        </span>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p style={{ color: '#64748b', margin: 0 }}>No post history loaded yet.</p>
        )}
      </section>
    </div>
  );
}
