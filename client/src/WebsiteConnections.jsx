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
  const [generatedToken,setGeneratedToken]=useState('');
  const [copiedCode,setCopiedCode]=useState(false);

  const CONNECTOR_SNIPPET = `// Express / Node.js SOLVER Connector (mount at app.use('/solver-connector/v1', solverRouter))
import express from 'express';
const router = express.Router();

router.use((req, res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\\s+/i, '');
  if (!process.env.SOLVER_CONNECTOR_TOKEN || token !== process.env.SOLVER_CONNECTOR_TOKEN) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
});

router.get('/identity', (req, res) => res.json({ siteName: 'My Website', siteId: 'site-1', version: '1.0' }));
router.get('/pages', async (req, res) => {
  // Return your blog posts/pages from MongoDB: { items: [{ id, title, slug, status, updatedAt }] }
  res.json({ items: [] });
});
router.get('/pages/:id', async (req, res) => res.json({ item: { id: req.params.id, title: '', slug: '', status: 'published' } }));
router.post('/pages', async (req, res) => res.status(201).json({ item: { id: Date.now().toString(), ...req.body, updatedAt: new Date().toISOString() } }));
router.patch('/pages/:id', async (req, res) => res.json({ item: { id: req.params.id, ...req.body, updatedAt: new Date().toISOString() } }));
router.get('/seo', async (req, res) => res.json({ ok: true, count: 0 }));

export default router;`;

  async function generateAndSaveConnectorToken(){
    if(!environmentId)return;
    setBusy(true);setError('');setNotice('');
    try{
      const bytes=new Uint8Array(24);
      crypto.getRandomValues(bytes);
      const token='slv_'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
      const keyName=(credentialKeyName||'primary').trim()||'primary';
      const existingRes=await api.get(`/websites/${websiteId}/environments/${environmentId}/credentials`).catch(()=>({data:{items:[]}}));
      const existing=(existingRes.data?.items||[]).find(c=>c.integrationKey==='solver_connector'&&c.keyName===keyName&&c.status==='active');
      if(existing){
        await api.post(`/websites/${websiteId}/environments/${environmentId}/credentials/${existing.credentialId}/rotate`,{
          value:token,
          credentialType:'api_token'
        });
      }else{
        await api.post(`/websites/${websiteId}/environments/${environmentId}/credentials`,{
          integrationKey:'solver_connector',
          keyName,
          credentialType:'api_token',
          value:token
        });
      }
      setGeneratedToken(token);
      setNotice(`Token generated and encrypted in Credential Vault under key "${keyName}". Copy it once into your website's SOLVER_CONNECTOR_TOKEN env var.`);
    }catch(e){
      setError(e.response?.data?.error||'Unable to generate and save connector token.');
    }finally{setBusy(false);}
  }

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
          {provider==='solver_connector'&&(
            <div className="panel" style={{gridColumn:'1 / -1',margin:'0.5rem 0',padding:'1rem',background:'#fffaf7',border:'1px solid #f4d8c8'}}>
              <div className="panel-heading" style={{marginBottom:'0.5rem'}}>
                <div>
                  <strong style={{fontSize:'0.9rem'}}>Custom Website Connector Setup (Node / Express / Next.js)</strong>
                  <p style={{margin:'0.2rem 0 0',fontSize:'0.82rem'}}>Generate a connector token (auto-saved to Credential Vault) and add these routes to your website backend.</p>
                </div>
                <div className="panel-actions">
                  <button type="button" className="btn btn-small btn-dark" disabled={busy||!environmentId} onClick={generateAndSaveConnectorToken}>
                    Generate &amp; Save Token
                  </button>
                  <button type="button" className="btn btn-small btn-outline" onClick={()=>{navigator.clipboard?.writeText(CONNECTOR_SNIPPET);setCopiedCode(true);setTimeout(()=>setCopiedCode(false),2000);}}>
                    {copiedCode?'Copied Code!':'Copy Express Code'}
                  </button>
                </div>
              </div>
              {generatedToken&&(
                <div style={{marginBottom:'0.6rem',padding:'0.55rem 0.75rem',background:'#fff',border:'1px dashed #f04f16',borderRadius:'8px',fontSize:'0.82rem',display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',flexWrap:'wrap'}}>
                  <div>
                    <strong>SOLVER_CONNECTOR_TOKEN</strong> (copy now — stored encrypted in Vault):{' '}
                    <code style={{userSelect:'all',wordBreak:'break-all'}}>{generatedToken}</code>
                  </div>
                  <button type="button" className="btn btn-small btn-outline" onClick={e=>{const b=e.currentTarget;navigator.clipboard?.writeText(generatedToken);b.textContent='Copied!';setTimeout(()=>{b.textContent='Copy token';},1800);}}>Copy token</button>
                </div>
              )}
              <pre style={{margin:0,padding:'0.65rem',background:'#1b1d24',color:'#f4f6fb',borderRadius:'8px',fontSize:'0.74rem',overflowX:'auto',maxHeight:'200px'}}>{CONNECTOR_SNIPPET}</pre>
            </div>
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
