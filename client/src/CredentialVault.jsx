import {useEffect,useState} from 'react';
import {api} from './api.js';

export function credentialStatusLabel(status){
  if(status==='active')return'Stored · unverified';
  if(status==='disabled')return'Disabled';
  if(status==='revoked')return'Revoked';
  return status||'Unknown';
}

export default function CredentialVault({websiteId,readOnly=false}){
  const [environments,setEnvironments]=useState([]);
  const [environmentId,setEnvironmentId]=useState('');
  const [items,setItems]=useState([]);
  const [integrationKey,setIntegrationKey]=useState('custom-rest');
  const [keyName,setKeyName]=useState('primary');
  const [credentialType,setCredentialType]=useState('api_token');
  const [value,setValue]=useState('');
  const [rotatingId,setRotatingId]=useState('');
  const [rotateValue,setRotateValue]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  async function loadEnvironments(){
    const r=await api.get(`/websites/${websiteId}/environments`);
    const active=(r.data.items||[]).filter(x=>x.status!=='removed');
    setEnvironments(active);
    setEnvironmentId(current=>active.some(x=>x.environmentId===current)?current:active[0]?.environmentId||'');
  }

  async function loadCredentials(id=environmentId){
    if(!id)return setItems([]);
    const r=await api.get(`/websites/${websiteId}/environments/${id}/credentials`);
    setItems(r.data.items||[]);
  }

  useEffect(()=>{
    loadEnvironments().catch(e=>setError(e.response?.data?.error||'Unable to load environments.'));
  },[websiteId]);

  useEffect(()=>{
    if(environmentId)loadCredentials(environmentId).catch(e=>setError(e.response?.data?.error||'Unable to load saved credential metadata.'));
  },[websiteId,environmentId]);

  async function submit(e){
    e.preventDefault();
    setBusy(true);setError('');setNotice('');
    try{
      await api.post(`/websites/${websiteId}/environments/${environmentId}/credentials`,{integrationKey,keyName,credentialType,value});
      setValue('');
      setNotice('Encrypted credential saved. It is stored only and has not been verified with a provider.');
      await loadCredentials();
    }catch(e){
      setError(e.response?.data?.error||'Credential could not be saved.');
    }finally{setBusy(false);}
  }

  async function submitRotate(e){
    e.preventDefault();
    if(!rotatingId||!rotateValue)return;
    setBusy(true);setError('');setNotice('');
    try{
      await api.post(`/websites/${websiteId}/environments/${environmentId}/credentials/${rotatingId}/rotate`,{value:rotateValue});
      setRotatingId('');
      setRotateValue('');
      setNotice('Credential rotated. Stored secret remains unverified until tested with a provider.');
      await loadCredentials();
    }catch(e){
      setError(e.response?.data?.error||'Credential rotate failed.');
    }finally{setBusy(false);}
  }

  async function lifecycle(item,action){
    const prompt=action==='delete'
      ?'Permanently delete this saved credential metadata?'
      :`${action==='revoke'?'Revoke':action==='disable'?'Disable':'Re-enable'} this credential?`;
    if(typeof window!=='undefined'&&!window.confirm(prompt))return;
    setBusy(true);setError('');setNotice('');
    try{
      if(action==='delete'){
        await api.delete(`/websites/${websiteId}/environments/${environmentId}/credentials/${item.credentialId}`);
      }else{
        await api.post(`/websites/${websiteId}/environments/${environmentId}/credentials/${item.credentialId}/${action}`,{});
      }
      setNotice(`Credential ${action} completed.`);
      await loadCredentials();
    }catch(e){
      setError(e.response?.data?.error||e.message||`Credential ${action} failed.`);
    }finally{setBusy(false);}
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>Credential Vault</h2>
          <p>Secrets are encrypted server-side and never revealed again. Saved credentials remain unverified until a provider adapter is connected.</p>
        </div>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
      {notice&&<div className="alert success" role="status">{notice}</div>}
      <label>Environment
        <select value={environmentId} onChange={e=>setEnvironmentId(e.target.value)}>
          {environments.map(x=><option key={x.environmentId} value={x.environmentId}>{x.name} · {x.environmentKey}</option>)}
        </select>
      </label>
      {!readOnly&&environmentId&&(
        <form onSubmit={submit}>
          <label>Integration key<input required maxLength="64" value={integrationKey} onChange={e=>setIntegrationKey(e.target.value)}/></label>
          <label>Credential name<input required maxLength="64" value={keyName} onChange={e=>setKeyName(e.target.value)}/></label>
          <label>Credential type
            <select value={credentialType} onChange={e=>setCredentialType(e.target.value)}>
              {['api_token','api_key','oauth_access_token','oauth_refresh_token','client_secret','other'].map(x=><option key={x}>{x}</option>)}
            </select>
          </label>
          <label>Secret<input required type="password" autoComplete="new-password" value={value} onChange={e=>setValue(e.target.value)} maxLength="8192"/></label>
          <button className="btn btn-dark" disabled={busy||!environmentId}>{busy?'Saving…':'Save encrypted credential'}</button>
        </form>
      )}
      {!readOnly&&rotatingId&&(
        <form onSubmit={submitRotate} className="panel">
          <h3>Rotate credential secret</h3>
          <label>Replacement secret
            <input required type="password" autoComplete="new-password" value={rotateValue} onChange={e=>setRotateValue(e.target.value)} maxLength="8192"/>
          </label>
          <div className="panel-actions">
            <button className="btn btn-dark" disabled={busy||!rotateValue}>{busy?'Rotating…':'Save replacement'}</button>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={()=>{setRotatingId('');setRotateValue('');}}>Cancel</button>
          </div>
        </form>
      )}
      {items.length?(
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Integration / name</th><th>Type</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {items.map(x=>(
                <tr key={x.credentialId}>
                  <td>{x.integrationKey} / {x.keyName}<small className="cell-sub">Masked · stored only</small></td>
                  <td>{x.credentialType}</td>
                  <td>{credentialStatusLabel(x.status)}</td>
                  <td>
                    {!readOnly&&(
                      <div className="panel-actions">
                        <button className="btn btn-small btn-outline" disabled={busy||x.status==='revoked'} onClick={()=>{setRotatingId(x.credentialId);setRotateValue('');}}>Rotate</button>
                        {x.status==='active'&&<button className="btn btn-small btn-outline" disabled={busy} onClick={()=>lifecycle(x,'disable')}>Disable</button>}
                        {x.status==='disabled'&&<button className="btn btn-small btn-outline" disabled={busy} onClick={()=>lifecycle(x,'enable')}>Enable</button>}
                        <button className="btn btn-small btn-outline" disabled={busy||x.status==='revoked'} onClick={()=>lifecycle(x,'revoke')}>Revoke</button>
                        <button className="btn btn-small btn-outline" disabled={busy} onClick={()=>lifecycle(x,'delete')}>Delete</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ):<p>No credentials saved for this environment.</p>}
    </section>
  );
}
