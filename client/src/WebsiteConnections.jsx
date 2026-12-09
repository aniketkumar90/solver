import {useEffect,useState} from 'react';
import {api} from './api.js';

export function capabilityBadgeText(status){
  const labels={
    granted:'Granted',
    missing:'Missing scope',
    failed:'Failed',
    unverified:'Unverified',
    unsupported:'Unsupported',
    revoked:'Revoked'
  };
  return labels[status]||'Unverified';
}

export default function WebsiteConnections({websiteId,readOnly=false}){
  const [environments,setEnvironments]=useState([]);
  const [environmentId,setEnvironmentId]=useState('');
  const [providers,setProviders]=useState([]);
  const [connections,setConnections]=useState([]);
  const [provider,setProvider]=useState('custom_rest');
  const [displayName,setDisplayName]=useState('');
  const [baseUrl,setBaseUrl]=useState('');
  const [authMethod,setAuthMethod]=useState('bearer_token');
  const [credentialKeyName,setCredentialKeyName]=useState('primary');
  const [identityPath,setIdentityPath]=useState('/api/identity');
  const [pagesPath,setPagesPath]=useState('/api/pages');
  const [seoPath,setSeoPath]=useState('');
  const [graphqlEndpoint,setGraphqlEndpoint]=useState('/graphql');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  async function loadBase(){
    const [envRes,provRes]=await Promise.all([
      api.get(`/websites/${websiteId}/environments`),
      api.get('/connections/providers')
    ]);
    const active=(envRes.data.items||[]).filter(x=>x.status!=='removed');
    setEnvironments(active);
    setEnvironmentId(cur=>active.some(x=>x.environmentId===cur)?cur:active[0]?.environmentId||'');
    setProviders(provRes.data.providers||[]);
  }

  async function loadConnections(envId=environmentId){
    const query=envId?`?environmentId=${encodeURIComponent(envId)}`:'';
    const r=await api.get(`/websites/${websiteId}/connections${query}`);
    setConnections(r.data.items||[]);
  }

  useEffect(()=>{
    loadBase().catch(e=>setError(e.response?.data?.error||'Unable to load connection providers.'));
  },[websiteId]);

  useEffect(()=>{
    if(environmentId)loadConnections(environmentId).catch(e=>setError(e.response?.data?.error||'Unable to load connections.'));
  },[websiteId,environmentId]);

  async function createConnection(e){
    e.preventDefault();
    setBusy(true);setError('');setNotice('');
    try{
      const config=provider==='custom_graphql'
        ?{graphqlEndpoint,graphqlOperations:{identity:'query SolverIdentity { __typename }'}}
        :provider==='custom_rest'
        ?{endpoints:{identity:identityPath,pages:pagesPath,seo:seoPath}}
        :{};
      await api.post(`/websites/${websiteId}/environments/${environmentId}/connections`,{
        provider,
        displayName:displayName||undefined,
        baseUrl,
        authMethod,
        credentialKeyName,
        config
      });
      setDisplayName('');
      setBaseUrl('');
      setNotice('Connection configured. Run "Verify read access" after saving credentials in Credential Vault.');
      await loadConnections();
    }catch(e){
      setError(e.response?.data?.error||'Could not save connection configuration.');
    }finally{setBusy(false);}
  }

  async function verifyConnection(item){
    setBusy(true);setError('');setNotice('');
    try{
      const r=await api.post(`/websites/${websiteId}/environments/${item.environmentId}/connections/${item.integrationId}/verify`,{});
      setNotice(`Read-only verification finished: ${r.data.connection.status} (${r.data.elapsedMs} ms).`);
      await loadConnections();
    }catch(e){
      setError(e.response?.data?.error||'Verification failed.');
    }finally{setBusy(false);}
  }

  async function disconnectConnection(item){
    if(typeof window!=='undefined'&&!window.confirm('Disconnect this provider integration? Website data and external content are not deleted.'))return;
    setBusy(true);setError('');setNotice('');
    try{
      const r=await api.post(`/websites/${websiteId}/environments/${item.environmentId}/connections/${item.integrationId}/disconnect`,{});
      setNotice(r.data.note||'Connection disconnected.');
      await loadConnections();
    }catch(e){
      setError(e.response?.data?.error||'Disconnect failed.');
    }finally{setBusy(false);}
  }

  async function deleteConnection(item){
    if(typeof window!=='undefined'&&!window.confirm('Remove this connection configuration?'))return;
    setBusy(true);setError('');setNotice('');
    try{
      await api.delete(`/websites/${websiteId}/environments/${item.environmentId}/connections/${item.integrationId}`);
      setNotice('Connection removed.');
      await loadConnections();
    }catch(e){
      setError(e.response?.data?.error||'Remove failed.');
    }finally{setBusy(false);}
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>Connections &amp; Permissions</h2>
          <p>Authorized CMS/API connections are scoped per environment and separate from public crawling. URL reachability never grants write permissions.</p>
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
        <form onSubmit={createConnection}>
          <label>Provider adapter
            <select value={provider} onChange={e=>setProvider(e.target.value)}>
              {(providers.length?providers:[{provider:'custom_rest'},{provider:'custom_graphql'},{provider:'solver_connector'}]).map(p=>(
                <option key={p.provider} value={p.provider}>{p.provider}</option>
              ))}
            </select>
          </label>
          <label>Display name<input maxLength="100" placeholder="Optional label" value={displayName} onChange={e=>setDisplayName(e.target.value)}/></label>
          <label>API Base URL (HTTPS)<input required type="url" placeholder="https://api.example.com" value={baseUrl} onChange={e=>setBaseUrl(e.target.value)}/></label>
          <label>Authentication method
            <select value={authMethod} onChange={e=>setAuthMethod(e.target.value)}>
              <option value="bearer_token">Bearer token</option>
              <option value="api_key_header">API key header</option>
              <option value="basic_auth">Basic auth / App password</option>
              <option value="oauth2">OAuth 2.0</option>
              <option value="none">None (public API)</option>
            </select>
          </label>
          {authMethod!=='none'&&(
            <label>Vault credential key name<input required maxLength="64" value={credentialKeyName} onChange={e=>setCredentialKeyName(e.target.value)}/></label>
          )}
          {provider==='custom_rest'&&(
            <>
              <label>Identity endpoint path<input required value={identityPath} onChange={e=>setIdentityPath(e.target.value)}/></label>
              <label>Pages endpoint path<input value={pagesPath} onChange={e=>setPagesPath(e.target.value)}/></label>
              <label>SEO metadata path<input value={seoPath} onChange={e=>setSeoPath(e.target.value)}/></label>
            </>
          )}
          {provider==='custom_graphql'&&(
            <label>GraphQL endpoint path<input required value={graphqlEndpoint} onChange={e=>setGraphqlEndpoint(e.target.value)}/></label>
          )}
          <button className="btn btn-dark" disabled={busy||!environmentId}>{busy?'Saving…':'Add provider connection'}</button>
        </form>
      )}
      {connections.length?(
        <div className="table-scroll">
          {connections.map(item=>(
            <div key={item.integrationId} className="panel" style={{marginTop:'1rem'}}>
              <div className="panel-heading">
                <div>
                  <h3>{item.displayName} ({item.provider})</h3>
                  <p>{item.baseUrl} · Status: <b>{item.status}</b>{item.lastErrorCategory?` (${item.lastErrorCategory})`:''}</p>
                </div>
                {!readOnly&&(
                  <div className="panel-actions">
                    <button className="btn btn-small btn-dark" disabled={busy||item.status==='revoked'} onClick={()=>verifyConnection(item)}>Verify read access</button>
                    <button className="btn btn-small btn-outline" disabled={busy||item.status==='revoked'} onClick={()=>disconnectConnection(item)}>Disconnect</button>
                    <button className="btn btn-small btn-outline" disabled={busy} onClick={()=>deleteConnection(item)}>Remove</button>
                  </div>
                )}
              </div>
              {item.capabilities?.length>0&&(
                <table>
                  <thead>
                    <tr><th>Capability</th><th>Access</th><th>Status</th><th>Evidence</th></tr>
                  </thead>
                  <tbody>
                    {item.capabilities.map(cap=>(
                      <tr key={`${cap.capability}:${cap.access}`}>
                        <td>{cap.capability}</td>
                        <td>{cap.access}</td>
                        <td>{capabilityBadgeText(cap.status)}</td>
                        <td>{cap.evidenceSummary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </div>
      ):<p>No authorized provider connections configured for this environment.</p>}
    </section>
  );
}
