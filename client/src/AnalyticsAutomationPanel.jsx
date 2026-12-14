import {useEffect,useState} from 'react';
import {api} from './api.js';

export default function AnalyticsAutomationPanel({websiteId,readOnly=false}){
  const [overview,setOverview]=useState(null);
  const [quotas,setQuotas]=useState(null);
  const [jobs,setJobs]=useState([]);
  const [notifications,setNotifications]=useState([]);
  const [jobName,setJobName]=useState('');
  const [permitted,setPermitted]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  async function loadAll(){
    const [ov,qt,jb,nt]=await Promise.all([
      api.get(`/websites/${websiteId}/analytics/overview`),
      api.get(`/websites/${websiteId}/quotas`),
      api.get(`/websites/${websiteId}/automation-jobs`),
      api.get('/notifications')
    ]);
    setOverview(ov.data);
    setQuotas(qt.data.usage);
    setJobs(jb.data.items||[]);
    setNotifications(nt.data.items||[]);
  }

  useEffect(()=>{
    loadAll().catch(e=>setError(e.response?.data?.error||'Unable to load analytics and automation data.'));
  },[websiteId]);

  async function createJob(e){
    e.preventDefault();
    setBusy(true);setError('');setNotice('');
    try{
      await api.post(`/websites/${websiteId}/automation-jobs`,{name:jobName,permitted});
      setJobName('');
      setPermitted(false);
      setNotice('Automation job saved.');
      await loadAll();
    }catch(e){
      setError(e.response?.data?.error||'Could not create automation job.');
    }finally{setBusy(false);}
  }

  async function runJob(job){
    setBusy(true);setError('');setNotice('');
    try{
      await api.post(`/websites/${websiteId}/automation-jobs/${job._id}/run`,{});
      setNotice(`Automation job "${job.name}" executed.`);
      await loadAll();
    }catch(e){
      setError(e.response?.data?.error||'Could not run automation job.');
    }finally{setBusy(false);}
  }

  async function togglePermit(job){
    setBusy(true);setError('');setNotice('');
    try{
      await api.patch(`/websites/${websiteId}/automation-jobs/${job._id}`,{permitted:!job.permitted,status:!job.permitted?'scheduled':'disabled'});
      await loadAll();
    }catch(e){
      setError(e.response?.data?.error||'Could not update job.');
    }finally{setBusy(false);}
  }

  async function markRead(id){
    try{
      await api.patch(`/notifications/${id}/read`,{});
      await loadAll();
    }catch(e){
      setError(e.response?.data?.error||'Could not mark notification as read.');
    }
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>Analytics, Quotas &amp; Automation</h2>
          <p>Search Console, GA4, keyword history, infrastructure quotas, and explicitly permitted automation jobs. Metrics show setup-required until real data is imported.</p>
        </div>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
      {notice&&<div className="alert success" role="status">{notice}</div>}
      {overview&&(
        <div className="stats-grid">
          <div className="panel"><h3>Search Console (GSC)</h3><p>{overview.gsc.configured?`${overview.gsc.items.length} metric rows`:'Setup required — no GSC data imported'}</p></div>
          <div className="panel"><h3>Google Analytics (GA4)</h3><p>{overview.ga4.configured?`${overview.ga4.items.length} metric rows`:'Setup required — no GA4 data imported'}</p></div>
          <div className="panel"><h3>Keyword History</h3><p>{overview.keywords.configured?`${overview.keywords.items.length} keyword rows`:'Setup required — no keyword data imported'}</p></div>
        </div>
      )}
      {quotas&&(
        <div className="table-scroll">
          <h3>Infrastructure Quotas</h3>
          <table>
            <thead><tr><th>Resource</th><th>Used</th><th>Limit</th></tr></thead>
            <tbody>
              {Object.entries(quotas).map(([key,val])=>(
                <tr key={key}><td>{key}</td><td>{val.used}</td><td>{val.limit}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!readOnly&&(
        <form onSubmit={createJob}>
          <h3>Automation Jobs</h3>
          <label>Job name<input required minLength="2" maxLength="120" value={jobName} onChange={e=>setJobName(e.target.value)}/></label>
          <label><input type="checkbox" checked={permitted} onChange={e=>setPermitted(e.target.checked)}/> Explicitly permit execution</label>
          <button className="btn btn-dark" disabled={busy}>{busy?'Saving…':'Create automation job'}</button>
        </form>
      )}
      {jobs.length>0&&(
        <div className="table-scroll">
          <table>
            <thead><tr><th>Job</th><th>Status</th><th>Permitted</th><th>Actions</th></tr></thead>
            <tbody>
              {jobs.map(j=>(
                <tr key={j._id}>
                  <td>{j.name}</td>
                  <td>{j.status}</td>
                  <td>{j.permitted?'Yes':'No'}</td>
                  <td>
                    {!readOnly&&(
                      <div className="panel-actions">
                        <button className="btn btn-small btn-outline" disabled={busy} onClick={()=>togglePermit(j)}>{j.permitted?'Disable':'Enable'}</button>
                        <button className="btn btn-small btn-dark" disabled={busy||!j.permitted||j.status==='disabled'} onClick={()=>runJob(j)}>Run now</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {notifications.length>0&&(
        <div className="table-scroll" style={{marginTop:'18px'}}>
          <h3 style={{margin:'0 0 10px'}}>Monitoring Notifications</h3>
          <table>
            <thead>
              <tr>
                <th>Status</th>
                <th>Message</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {notifications.map(n=>(
                <tr key={n._id}>
                  <td>
                    <span className={`status ${n.read?'connected':'pending'}`}>
                      {n.read?'Read':'Unread'}
                    </span>
                  </td>
                  <td>{n.message}</td>
                  <td>
                    {!n.read&&(
                      <button className="btn btn-small btn-outline" onClick={()=>markRead(n._id)}>
                        Acknowledge
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
