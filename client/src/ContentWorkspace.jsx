import {useEffect,useState} from 'react';
import {api} from './api.js';

export default function ContentWorkspace({websiteId,readOnly=false}){
  const [connections,setConnections]=useState([]);
  const [selectedId,setSelectedId]=useState('');
  const [contentType,setContentType]=useState('posts');
  const [items,setItems]=useState([]);
  const [proposals,setProposals]=useState([]);
  const [history,setHistory]=useState([]);
  const [action,setAction]=useState('update_draft');
  const [remoteId,setRemoteId]=useState('');
  const [title,setTitle]=useState('');
  const [content,setContent]=useState('');
  const [editingProposalId,setEditingProposalId]=useState('');
  const [editTitle,setEditTitle]=useState('');
  const [editContent,setEditContent]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  const selected=connections.find(c=>c.integrationId===selectedId)||null;

  async function loadConnections(){
    const r=await api.get(`/websites/${websiteId}/connections`);
    const active=(r.data.items||[]).filter(c=>c.status!=='revoked');
    setConnections(active);
    setSelectedId(cur=>active.some(c=>c.integrationId===cur)?cur:active[0]?.integrationId||'');
  }

  async function loadWorkspace(conn=selected){
    if(!conn)return;
    const base=`/websites/${websiteId}/environments/${conn.environmentId}/connections/${conn.integrationId}`;
    const [propRes,histRes]=await Promise.all([
      api.get(`${base}/proposals`),
      api.get(`${base}/history`)
    ]);
    setProposals(propRes.data.items||[]);
    setHistory(histRes.data.items||[]);
  }

  useEffect(()=>{
    loadConnections().catch(e=>setError(e.response?.data?.error||'Unable to load connections.'));
  },[websiteId]);

  useEffect(()=>{
    if(selected)loadWorkspace(selected).catch(e=>setError(e.response?.data?.error||'Unable to load content workspace.'));
  },[selectedId]);

  async function loadRemoteContent(){
    if(!selected)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const r=await api.get(`${base}/content?contentType=${encodeURIComponent(contentType)}`);
      setItems(r.data.items||[]);
    }catch(e){
      setError(e.response?.data?.error||'Unable to load remote content.');
    }finally{setBusy(false);}
  }

  async function createProposal(e){
    e.preventDefault();
    if(!selected)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const proposedFields={};
      if(title)proposedFields.title=title;
      if(content)proposedFields.content=content;
      await api.post(`${base}/proposals`,{remoteContentType:contentType,remoteId:action==='create_draft'?'':remoteId,action,proposedFields});
      setNotice('Proposal preview created. Review the field diff and approve before applying.');
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'Could not create proposal.');
    }finally{setBusy(false);}
  }

  async function approveProposal(prop){
    if(!selected)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const body=prop.requiresPublicationConfirmation?{confirmAction:prop.action,snapshotHash:prop.snapshotHash}:{};
      await api.post(`${base}/proposals/${prop.proposalId}/approve`,body);
      setNotice('Proposal approved. Click Apply to execute and verify.');
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'Approval failed.');
    }finally{setBusy(false);}
  }

  async function rejectProposal(prop){
    if(!selected)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      await api.post(`${base}/proposals/${prop.proposalId}/reject`,{});
      setNotice('Proposal rejected.');
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'Rejection failed.');
    }finally{setBusy(false);}
  }

  async function saveProposalEdit(e){
    e.preventDefault();
    if(!selected||!editingProposalId)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const proposedFields={};
      if(editTitle)proposedFields.title=editTitle;
      if(editContent)proposedFields.content=editContent;
      await api.patch(`${base}/proposals/${editingProposalId}`,{proposedFields});
      setEditingProposalId('');
      setNotice('Draft proposal updated.');
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'Could not update proposal.');
    }finally{setBusy(false);}
  }

  async function applyProposal(prop){
    if(!selected)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      await api.post(`${base}/proposals/${prop.proposalId}/apply`,{idempotencyKey:`apply:${prop.proposalId}`});
      setNotice('Approved change applied and verified.');
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'Apply failed.');
    }finally{setBusy(false);}
  }

  async function rollbackOperation(op){
    if(!selected)return;
    if(typeof window!=='undefined'&&!window.confirm('Rollback this applied change using its stored before-image?'))return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      await api.post(`${base}/operations/${op.operationId}/rollback`,{});
      setNotice('Rollback completed.');
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'Rollback failed.');
    }finally{setBusy(false);}
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>Content Workspace &amp; History</h2>
          <p>All remote changes require a preview proposal, diff review, and explicit approval before execution. Publishing and deletion require action-bound confirmation.</p>
        </div>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
      {notice&&<div className="alert success" role="status">{notice}</div>}
      {connections.length===0?<p>Configure an authorized connection above to inspect content or create proposals.</p>:(
        <>
          <div className="panel-actions">
            <label>Connection
              <select value={selectedId} onChange={e=>setSelectedId(e.target.value)}>
                {connections.map(c=><option key={c.integrationId} value={c.integrationId}>{c.displayName} ({c.provider})</option>)}
              </select>
            </label>
            <label>Content type
              <select value={contentType} onChange={e=>setContentType(e.target.value)}>
                <option value="posts">Posts</option>
                <option value="pages">Pages</option>
              </select>
            </label>
            <button className="btn btn-outline" disabled={busy||!selected} onClick={loadRemoteContent}>Load authorized content</button>
          </div>
          {items.length>0&&(
            <div className="table-scroll">
              <table>
                <thead><tr><th>ID</th><th>Title</th><th>Status</th><th>Revision</th></tr></thead>
                <tbody>
                  {items.map(it=>(
                    <tr key={it.remoteId}>
                      <td>{it.remoteId}</td>
                      <td>{it.title}</td>
                      <td>{it.status}</td>
                      <td>{it.revision||'—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!readOnly&&selected&&(
            <form onSubmit={createProposal}>
              <h3>Create change proposal</h3>
              <label>Action
                <select value={action} onChange={e=>setAction(e.target.value)}>
                  <option value="create_draft">Create draft</option>
                  <option value="update_draft">Update draft</option>
                  <option value="update_seo_meta">Update SEO metadata</option>
                  <option value="publish">Publish (explicit approval)</option>
                  <option value="unpublish">Unpublish (explicit approval)</option>
                  <option value="delete">Delete / Trash (explicit approval)</option>
                </select>
              </label>
              {action!=='create_draft'&&<label>Remote content ID<input required value={remoteId} onChange={e=>setRemoteId(e.target.value)}/></label>}
              <label>Proposed title<input value={title} onChange={e=>setTitle(e.target.value)}/></label>
              <label>Proposed content<textarea rows="3" value={content} onChange={e=>setContent(e.target.value)}/></label>
              <button className="btn btn-dark" disabled={busy}>{busy?'Creating…':'Create proposal preview'}</button>
            </form>
          )}
          <h3>Proposals</h3>
          {!readOnly&&editingProposalId&&(
            <form onSubmit={saveProposalEdit} className="panel">
              <h4>Edit pending draft</h4>
              <label>Title<input value={editTitle} onChange={e=>setEditTitle(e.target.value)}/></label>
              <label>Content<textarea rows="3" value={editContent} onChange={e=>setEditContent(e.target.value)}/></label>
              <div className="panel-actions">
                <button className="btn btn-dark" disabled={busy}>Save draft edits</button>
                <button type="button" className="btn btn-outline" onClick={()=>setEditingProposalId('')}>Cancel</button>
              </div>
            </form>
          )}
          {proposals.length?(
            <div className="table-scroll">
              <table>
                <thead><tr><th>Proposal</th><th>Action</th><th>Diff (before → after)</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {proposals.map(p=>(
                    <tr key={p.proposalId}>
                      <td>{p.remoteContentType} {p.remoteId||'(new draft)'}</td>
                      <td>{p.action}</td>
                      <td>{(p.diffSummary||[]).map(d=>`${d.field}: ${String(d.before??'—').slice(0,40)} → ${String(d.after??'—').slice(0,40)}`).join(' | ')||'—'}</td>
                      <td>{p.status}</td>
                      <td>
                        {!readOnly&&(
                          <div className="panel-actions">
                            {p.status==='pending_approval'&&<><button className="btn btn-small btn-outline" disabled={busy} onClick={()=>{setEditingProposalId(p.proposalId);setEditTitle(p.proposedFields?.title||'');setEditContent(p.proposedFields?.content||'');}}>Edit</button><button className="btn btn-small btn-outline" disabled={busy} onClick={()=>approveProposal(p)}>Approve</button><button className="btn btn-small btn-outline" disabled={busy} onClick={()=>rejectProposal(p)}>Reject</button></>}
                            {p.status==='approved'&&<><button className="btn btn-small btn-dark" disabled={busy} onClick={()=>applyProposal(p)}>Apply</button><button className="btn btn-small btn-outline" disabled={busy} onClick={()=>rejectProposal(p)}>Reject</button></>}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ):<p>No proposals yet.</p>}
          <h3>Operation History</h3>
          {history.length?(
            <div className="table-scroll">
              <table>
                <thead><tr><th>Operation</th><th>Action</th><th>Remote ID</th><th>Status</th><th>Rollback</th></tr></thead>
                <tbody>
                  {history.map(op=>(
                    <tr key={op.operationId}>
                      <td>{op.operationId}</td>
                      <td>{op.action}</td>
                      <td>{op.remoteId||'—'}</td>
                      <td>{op.status}</td>
                      <td>
                        {!readOnly&&op.status==='succeeded'&&!op.rollbackOfOperationId&&(
                          <button className="btn btn-small btn-outline" disabled={busy} onClick={()=>rollbackOperation(op)}>Rollback</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ):<p>No applied operations yet.</p>}
        </>
      )}
    </section>
  );
}
