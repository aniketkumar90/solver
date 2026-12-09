import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {api} from './api.js';

export function AdminJobsPage(){
  const [items,setItems]=useState([]);
  const [executions,setExecutions]=useState([]);
  const [total,setTotal]=useState(0);
  const [page,setPage]=useState(1);
  const [status,setStatus]=useState('');
  const [websiteId,setWebsiteId]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  async function load(){
    setError('');
    const p=new URLSearchParams({page:String(page),limit:'20'});
    if(status)p.set('status',status);
    if(websiteId.trim())p.set('websiteId',websiteId.trim());
    const r=await api.get(`/admin/system/jobs?${p}`);
    setItems(r.data.items||[]);
    setExecutions(r.data.executions||[]);
    setTotal(r.data.total||0);
  }

  useEffect(()=>{
    load().catch(e=>setError(e.response?.data?.error||'Unable to load background jobs.'));
  },[page,status,websiteId]);

  async function updateJob(jobId,nextStatus){
    setBusy(true);setError('');setNotice('');
    try{
      await api.patch(`/admin/system/jobs/${jobId}`,{status:nextStatus});
      setNotice(`Job updated to ${nextStatus}.`);
      await load();
    }catch(e){setError(e.response?.data?.error||'Job update failed.');}finally{setBusy(false);}
  }

  async function retryJob(jobId){
    setBusy(true);setError('');setNotice('');
    try{
      await api.post(`/admin/system/jobs/${jobId}/retry`,{});
      setNotice('Job retry executed.');
      await load();
    }catch(e){setError(e.response?.data?.error||'Job retry failed.');}finally{setBusy(false);}
  }

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Background Jobs</h1><p>Platform-wide automation jobs, schedules, failures, and execution history.</p></div></div>
      {error&&<div className="alert error">{error}</div>}
      {notice&&<div className="alert success">{notice}</div>}
      <div className="panel-actions">
        <label>Status
          <select value={status} onChange={e=>{setPage(1);setStatus(e.target.value);}}>
            <option value="">All statuses</option>
            {['scheduled','running','paused','completed','failed','disabled'].map(s=><option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label>Website ID<input value={websiteId} onChange={e=>{setPage(1);setWebsiteId(e.target.value);}} placeholder="SITE-..."/></label>
      </div>
      {items.length>0?(
        <>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Job</th><th>Website</th><th>Schedule</th><th>Status</th><th>Last Run</th><th>Next Run</th><th>Failure</th><th>Actions</th></tr></thead>
              <tbody>
                {items.map(j=>(
                  <tr key={j._id}>
                    <td><b>{j.name}</b><small className="cell-sub">{j.taskType}</small></td>
                    <td>{j.websiteId}</td>
                    <td>{j.frequency} ({j.timezone})</td>
                    <td>{j.status}</td>
                    <td>{j.lastExecution?new Date(j.lastExecution).toLocaleString():'Never'}</td>
                    <td>{j.nextExecution?new Date(j.nextExecution).toLocaleString():'Manual'}</td>
                    <td>{j.lastError||'None'}</td>
                    <td>
                      <div className="panel-actions">
                        {j.status==='paused'
                          ?<button className="btn btn-small btn-outline" disabled={busy} onClick={()=>updateJob(j._id,'scheduled')}>Resume</button>
                          :<button className="btn btn-small btn-outline" disabled={busy||j.status==='disabled'} onClick={()=>updateJob(j._id,'paused')}>Pause</button>}
                        {j.permitted&&<button className="btn btn-small btn-dark" disabled={busy} onClick={()=>retryJob(j._id)}>Retry</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="panel-actions">
            <button className="btn btn-small btn-outline" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</button>
            <span>Page {page} ({total} total)</span>
            <button className="btn btn-small btn-outline" disabled={page*20>=total} onClick={()=>setPage(p=>p+1)}>Next</button>
          </div>
        </>
      ):<p>No automation jobs found.</p>}
      <h3>Recent Execution History</h3>
      {executions.length>0?(
        <div className="table-scroll">
          <table>
            <thead><tr><th>Execution</th><th>Website</th><th>Task</th><th>Status</th><th>Summary</th><th>Completed</th></tr></thead>
            <tbody>
              {executions.map(ex=>(
                <tr key={ex.executionId}>
                  <td>{ex.executionId}</td>
                  <td>{ex.websiteId}</td>
                  <td>{ex.taskType}</td>
                  <td>{ex.status}</td>
                  <td>{ex.summary}</td>
                  <td>{ex.completedAt?new Date(ex.completedAt).toLocaleString():'Running'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ):<p>No executions recorded yet.</p>}
    </section>
  );
}

export function AdminSettingsPage(){
  const [data,setData]=useState(null);
  const [error,setError]=useState('');

  useEffect(()=>{
    api.get('/admin/system/settings')
      .then(r=>setData(r.data))
      .catch(e=>setError(e.response?.data?.error||'Unable to load platform settings.'));
  },[]);

  return (
    <section className="panel">
      <div className="panel-heading"><div><h1>Platform Settings</h1><p>Read-only operational status for security, Credential Vault, integrations, and Cron scheduling. No secret values are ever displayed or modified here.</p></div></div>
      {error&&<div className="alert error">{error}</div>}
      {data&&(
        <div className="stats-grid">
          <div className="panel">
            <h3>Security &amp; Vault</h3>
            <p><b>JWT secret:</b> {data.security.jwtConfigured?'Configured':'Missing'}</p>
            <p><b>Credential Vault keyring:</b> {data.security.vaultConfigured?`Configured (${data.security.activeKeyVersion})`:'Not configured'}</p>
            <p><b>Cron secret:</b> {data.security.cronSecretConfigured?'Configured':'Missing'}</p>
            <p><b>Mail delivery:</b> {data.security.mailDeliveryConfigured?'Configured':'Not configured'}</p>
          </div>
          <div className="panel">
            <h3>Integrations</h3>
            <p><b>Google OAuth2:</b> {data.integrations.googleOAuthConfigured?'Configured':'Pending external credentials'}</p>
            <p><b>CORS origins allowlisted:</b> {data.platform.corsOriginCount}</p>
            <p><b>API rate limit:</b> {data.platform.apiRateLimitMax} / {data.platform.rateLimitWindowMinutes}m</p>
          </div>
          <div className="panel">
            <h3>Automation &amp; Cron</h3>
            <p><b>Setup Cron:</b> {data.automation.setupCronSchedule}</p>
            <p><b>Automation Cron:</b> {data.automation.automationCronSchedule}</p>
            <p><b>Vercel Hobby compatible:</b> {data.automation.hobbyCompatible?'Yes (daily)':'No'}</p>
            <p><b>Max jobs per tick:</b> {data.automation.maxJobsPerCronTick}</p>
          </div>
        </div>
      )}
      <div className="panel-actions">
        <Link className="btn btn-dark" to="/admin/system-health">Open System Health Diagnostics</Link>
        <Link className="btn btn-outline" to="/admin/jobs">Manage Background Jobs</Link>
      </div>
    </section>
  );
}
