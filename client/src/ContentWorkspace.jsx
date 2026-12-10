import {Fragment,useEffect,useRef,useState} from 'react';
import {api} from './api.js';

export default function ContentWorkspace({websiteId,readOnly=false}){
  const [connections,setConnections]=useState([]);
  const [selectedId,setSelectedId]=useState('');
  const [contentType,setContentType]=useState('posts');
  const [items,setItems]=useState([]);
  const [searchQuery,setSearchQuery]=useState('');
  const [statusFilter,setStatusFilter]=useState('all');
  const [categoryFilter,setCategoryFilter]=useState('');
  const [page,setPage]=useState(1);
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
  const [aiReport,setAiReport]=useState(null);
  const [editorPost,setEditorPost]=useState(null);
  const [originalEditorPost,setOriginalEditorPost]=useState(null);
  const [afterEditorPost,setAfterEditorPost]=useState(null);
  const [previewVersion,setPreviewVersion]=useState('before');
  const [editorMode,setEditorMode]=useState('visual');
  const [findText,setFindText]=useState('');
  const [replaceText,setReplaceText]=useState('');
  const [findMatchCase,setFindMatchCase]=useState(false);
  const [seoChecklistOpen,setSeoChecklistOpen]=useState(false);
  const [expandedProposalId,setExpandedProposalId]=useState('');
  const editorRef=useRef(null);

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
    if(selected){
      loadWorkspace(selected).catch(e=>setError(e.response?.data?.error||'Unable to load content workspace.'));
      if(selected.status==='connected'||selected.status==='partial'){
        loadRemoteContent(selected).catch(()=>{});
      }
    }
  },[selectedId]);

  async function loadRemoteContent(conn=selected){
    const target=(conn&&conn.integrationId)?conn:selected;
    if(!target)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${target.environmentId}/connections/${target.integrationId}`;
      const r=await api.get(`${base}/content?contentType=${encodeURIComponent(contentType)}`);
      setItems(r.data.items||[]);
      setPage(1);
    }catch(e){
      setError(e.response?.data?.error||'Unable to load remote content.');
    }finally{setBusy(false);}
  }

  useEffect(()=>{
    if(editorRef.current&&editorMode==='visual'&&editorPost&&document.activeElement!==editorRef.current){
      if(editorRef.current.innerHTML!==(editorPost.content||'')){
        editorRef.current.innerHTML=editorPost.content||'';
      }
    }
  },[editorPost?.remoteId,editorPost?.content,editorMode,previewVersion]);

  function execWysiwyg(cmd,val=null){
    if(typeof document==='undefined'||!editorRef.current)return;
    editorRef.current.focus();
    document.execCommand(cmd,false,val);
    setEditorPost(p=>p?{...p,content:editorRef.current.innerHTML}:p);
  }

  function autoGenerateSlug(titleText){
    return String(titleText||'').toLowerCase().replace(/[^a-z0-9\s-]/g,'').trim().replace(/\s+/g,'-').replace(/-+/g,'-');
  }

  function computeEditorSeo(post){
    if(!post)return{score:0,words:0,readMin:1,density:'0.00',grade:'Grade D',level:'Poor',checks:[]};
    const t=String(post.title||'').trim();
    const mt=String(post.metaTitle||t).trim();
    const md=String(post.metaDescription||post.excerpt||'').trim();
    const kw=String(post.focusKeyword||'').trim().toLowerCase();
    const slug=String(post.slug||'').trim().toLowerCase();
    const html=String(post.content||'');
    const plain=html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<script[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#038;|&amp;/g,' ').replace(/\s+/g,' ').trim();
    const words=plain?plain.split(/\s+/).filter(Boolean).length:0;
    const readMin=Math.max(1,Math.ceil(words/200));
    const kwTokens=kw?kw.split(/\s+/).filter(w=>w.length>2):[];
    let kwCount=0;
    if(kw&&plain){try{kwCount=(plain.toLowerCase().match(new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'))||[]).length;}catch{kwCount=0;}}
    const density=words>0?((kwCount*(kwTokens.length||1)/words)*100).toFixed(2):'0.00';
    const dNum=Number(density);
    let score=0;
    const checks=[];
    const addCheck=(label,pts,maxPts,ok)=>{score+=pts;checks.push([label,ok]);};
    // 1. Focus Keyword Defined (10)
    addCheck('Focus Keyword Defined',kw.length>=3?10:0,10,kw.length>=3);
    // 2. Focus Keyword in Title (15)
    const tl=mt.toLowerCase();
    const kwInTitle=Boolean(kw&&tl.includes(kw));
    const kwTokInTitle=Boolean(kw&&kwTokens.length>1&&kwTokens.every(w=>tl.includes(w)));
    addCheck('Focus Keyword in Title',kwInTitle?15:(kwTokInTitle?10:0),15,kwInTitle);
    // 3. Keyword in Meta Description (10)
    const dl=md.toLowerCase();
    const kwInDesc=Boolean(kw&&dl.includes(kw));
    const kwTokInDesc=Boolean(kw&&kwTokens.length>1&&kwTokens.every(w=>dl.includes(w)));
    addCheck('Keyword in Meta Description',kwInDesc?10:(kwTokInDesc?6:0),10,kwInDesc);
    // 4. Keyword in URL Slug (10)
    const cKw=kw.replace(/[^a-z0-9]/g,'');
    const cSlug=slug.replace(/[^a-z0-9]/g,'');
    const kwInSlug=Boolean(kw&&slug&&(cSlug.includes(cKw)||(kwTokens.length>0&&kwTokens.every(w=>slug.includes(w.replace(/[^a-z0-9]/g,''))))));
    addCheck('Keyword in URL Slug',kwInSlug?10:(slug?4:0),10,kwInSlug);
    // 5. Keyword in Introduction (10)
    const intro=plain.slice(0,800).toLowerCase();
    const kwInIntro=Boolean(kw&&intro.includes(kw));
    const kwTokInIntro=Boolean(kw&&kwTokens.length>1&&kwTokens.every(w=>intro.includes(w)));
    addCheck('Keyword in Introduction',kwInIntro?10:(kwTokInIntro?6:0),10,kwInIntro);
    // 6. Keyword Density & Frequency (10)
    const kwDensOk=kwCount>=3&&dNum<=3.5;
    addCheck('Keyword Density & Frequency',kwDensOk?10:(kwCount>=1?6:0),10,kwDensOk);
    // 7. SEO Title Length (10) - Ideal 40-70
    const tLenOk=mt.length>=40&&mt.length<=70;
    addCheck('SEO Title Length (40–70)',tLenOk?10:(mt.length>=25&&mt.length<=85?5:0),10,tLenOk);
    // 8. Meta Description Length (10) - Ideal 120-165
    const dLenOk=md.length>=120&&md.length<=165;
    addCheck('Meta Description Length (120–165)',dLenOk?10:(md.length>=80&&md.length<=220?6:(md.length>0?2:0)),10,dLenOk);
    // 9. Content Depth & Word Count (10)
    const wcOk=words>=600;
    addCheck('Content Depth (600–1000+ words)',words>=1000?10:(words>=600?8:(words>=300?4:0)),10,wcOk);
    // 10. Heading Hierarchy H2 & H3 (5)
    const hasH2=/<h2[^>]*>/i.test(html);
    const hasH3=/<h3[^>]*>/i.test(html);
    addCheck('Heading Hierarchy (H2 & H3)',hasH2&&hasH3?5:(hasH2||hasH3?3:0),5,hasH2&&hasH3);
    // 11. Featured Image & Alt Text (5)
    const hasImg=Boolean(post.featuredImageUrl);
    const alt=String(post.imageAlt||'').trim().toLowerCase();
    const hasAlt=alt.length>=3;
    const imgPts=hasImg&&kw&&hasAlt&&alt.includes(kw)?5:(hasImg&&hasAlt?4:(hasImg||hasAlt?2:0));
    addCheck('Featured Image & Alt Text',imgPts,5,hasImg&&hasAlt);

    const finalScore=Math.max(0,Math.min(100,Math.round(score)));
    const grade=finalScore>=80?'Grade A+':finalScore>=65?'Grade A':finalScore>=45?'Grade B':'Grade D';
    const level=finalScore>=80?'Excellent':finalScore>=65?'Good':finalScore>=45?'Moderate':'Poor';
    return{score:finalScore,words,readMin,density,grade,level,checks};
  }

  async function openPostEditor(item){
    if(!selected)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const r=await api.get(`${base}/content/${encodeURIComponent(item.remoteId)}?contentType=${encodeURIComponent(contentType)}`);
      const d=r.data?.item||{};
      const f=d.fields||d;
      const toDateInput=v=>{
        if(!v)return new Date().toISOString().slice(0,10);
        const dt=new Date(v);
        return Number.isNaN(dt.getTime())?new Date().toISOString().slice(0,10):dt.toISOString().slice(0,10);
      };
      const loaded={
        remoteId:item.remoteId,
        title:f.title||item.title||'',
        slug:f.slug||item.slug||'',
        metaTitle:f.metaTitle||f.title||item.title||'',
        metaDescription:f.metaDescription||f.excerpt||'',
        focusKeyword:f.focusKeyword||item.focusKeyword||'',
        excerpt:f.excerpt||'',
        category:f.category||item.category||'University',
        authorName:f.authorName||f.author||'DL Education Team',
        featuredImageUrl:f.featuredImageUrl||f.coverImage?.url||f.coverImage||'',
        imageAlt:f.imageAlt||f.coverImageAlt||'',
        tags:Array.isArray(f.tags)?f.tags.join(', '):(f.tags||''),
        content:f.content||'',
        status:String(f.status||item.status||'draft').toLowerCase()==='published'?'Published':'Draft',
        publishDate:toDateInput(f.publishDate),
        updatedDate:toDateInput(f.updatedDate||f.updatedAt)
      };
      setEditorPost(loaded);
      setOriginalEditorPost(loaded);
      setAfterEditorPost(null);
      setPreviewVersion('before');
      setEditorMode('visual');
    }catch(e){
      setError(e.response?.data?.error||'Unable to load full post content.');
    }finally{setBusy(false);}
  }

  function applyFindReplace(){
    if(!editorPost||!findText)return;
    const esc=findText.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const rx=new RegExp(esc,findMatchCase?'g':'gi');
    setEditorPost(p=>({
      ...p,
      title:p.title.replace(rx,replaceText),
      metaTitle:p.metaTitle.replace(rx,replaceText),
      metaDescription:p.metaDescription.replace(rx,replaceText),
      content:p.content.replace(rx,replaceText)
    }));
    if(editorRef.current&&editorMode==='visual'){
      editorRef.current.innerHTML=editorRef.current.innerHTML.replace(rx,replaceText);
    }
    setNotice(`Replaced "${findText}" across title, meta, and content.`);
  }

  async function saveEditorProposal(publishNow=false){
    if(!selected||!editorPost)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const targetAction=publishNow?'publish':(editorPost.status==='Published'?'update_seo_meta':'update_draft');
      const proposedFields={
        title:editorPost.title,
        slug:editorPost.slug,
        metaTitle:editorPost.metaTitle,
        metaDescription:editorPost.metaDescription,
        focusKeyword:editorPost.focusKeyword,
        excerpt:editorPost.excerpt,
        category:editorPost.category,
        authorName:editorPost.authorName,
        featuredImageUrl:editorPost.featuredImageUrl,
        imageAlt:editorPost.imageAlt,
        tags:String(editorPost.tags||'').split(',').map(s=>s.trim()).filter(Boolean),
        content:editorPost.content,
        status:publishNow?'Published':editorPost.status,
        publishDate:new Date(editorPost.publishDate).toISOString(),
        refreshPublishDate:publishNow
      };
      await api.post(`${base}/proposals`,{
        remoteContentType:contentType,
        remoteId:editorPost.remoteId,
        action:targetAction,
        proposedFields
      });
      setNotice(`Proposal created for "${editorPost.title}". Review diff & click Approve → Apply below.`);
      setEditorPost(null);
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'Could not save editor proposal.');
    }finally{setBusy(false);}
  }

  async function aiOptimizePost(item){
    if(!selected)return;
    setBusy(true);setError('');setNotice('');setAiReport(null);
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const r=await api.post(`${base}/content/${encodeURIComponent(item.remoteId)}/ai-optimize`,{
        contentType,
        publish:String(item.status).toLowerCase()==='draft'
      });
      setAiReport(r.data);
      const pf=r.data?.proposal?.proposedFields;
      if(editorPost&&pf){
        const updated={
          ...editorPost,
          title:pf.title||editorPost.title,
          metaTitle:pf.metaTitle||editorPost.metaTitle,
          metaDescription:pf.metaDescription||editorPost.metaDescription,
          focusKeyword:pf.focusKeyword||editorPost.focusKeyword,
          content:pf.content||editorPost.content,
          publishDate:new Date().toISOString().slice(0,10),
          updatedDate:new Date().toISOString().slice(0,10),
          status:pf.status||editorPost.status
        };
        setAfterEditorPost(updated);
        setEditorPost(updated);
        setPreviewVersion('after');
      }
      setNotice(`Audit & optimization complete for "${item.title}" (Score ${r.data.audit?.score ?? '—'}/100). Review proposal below and click Approve → Apply.`);
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'AI audit & optimization failed.');
    }finally{setBusy(false);}
  }

  async function quickActionProposal(item, nextAction){
    if(!selected)return;
    if(nextAction==='edit'){
      await openPostEditor(item);
      return;
    }
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const proposedFields=nextAction==='publish'?{status:'Published'}:{};
      await api.post(`${base}/proposals`,{remoteContentType:contentType,remoteId:item.remoteId,action:nextAction,proposedFields});
      setNotice(`Proposal (${nextAction}) created for "${item.title}". Approve & Apply below.`);
      await loadWorkspace(selected);
    }catch(e){
      setError(e.response?.data?.error||'Could not create quick proposal.');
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

  async function approveProposal(prop, applyNow=false){
    if(!selected)return;
    setBusy(true);setError('');setNotice('');
    try{
      const base=`/websites/${websiteId}/environments/${selected.environmentId}/connections/${selected.integrationId}`;
      const body=prop.requiresPublicationConfirmation?{confirmAction:prop.action,snapshotHash:prop.snapshotHash}:{};
      await api.post(`${base}/proposals/${prop.proposalId}/approve`,body);
      if(applyNow){
        await api.post(`${base}/proposals/${prop.proposalId}/apply`,{idempotencyKey:`apply:${prop.proposalId}`});
        setNotice(`Approved & applied to website (${prop.action==='publish'?'Published live':'Updated'}).`);
        try{
          if(items.length>0)await loadContent(selected);
        }catch{/* non-blocking refresh */}
      }else{
        setNotice('Proposal approved. Click Apply to execute and verify.');
      }
      try{
        await loadWorkspace(selected);
      }catch{/* non-blocking refresh */}
    }catch(e){
      setError(e.response?.data?.error||(applyNow?'Approve & Apply failed.':'Approval failed.'));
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
      if(items.length>0)await loadContent(selected);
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
      {aiReport&&(
        <div className="panel" style={{margin:'12px 18px',padding:'14px 16px',background:'#f8fafc'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:'8px'}}>
            <b>SEO Audit &amp; AI Optimization Report · Score: {aiReport.audit?.score ?? '—'}/100 ({aiReport.audit?.wordCount || 0} words)</b>
            <span className="cat-pill">Engine: {aiReport.aiProvider}</span>
          </div>
          {aiReport.aiWarning&&<p style={{margin:'6px 0 0',fontSize:'12px',color:'#b45309'}}>{aiReport.aiWarning}</p>}
          {aiReport.summary&&<p style={{margin:'6px 0 0',fontSize:'12.5px',color:'#334155'}}>{aiReport.summary}</p>}
          {aiReport.audit?.issues?.length>0&&(
            <ul style={{margin:'8px 0 0',paddingLeft:'18px',fontSize:'12px',color:'#475569'}}>
              {aiReport.audit.issues.map((iss,i)=><li key={i}>{iss}</li>)}
            </ul>
          )}
        </div>
      )}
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
          {editorPost&&(()=>{
            const seo=computeEditorSeo(editorPost);
            const todayStr=new Date().toISOString().slice(0,10);
            return (
              <div className="post-editor-shell">
                <div className="post-editor-topbar">
                  <div>
                    <h3>Edit Blog: {editorPost.title}</h3>
                    <small>/{editorPost.slug}</small>
                  </div>
                  <div className="panel-actions">
                    {(()=>{
                      const hasChanges=Boolean(afterEditorPost||(originalEditorPost&&(editorPost.content!==originalEditorPost.content||editorPost.title!==originalEditorPost.title)));
                      if(!hasChanges)return null;
                      const showingAfter=previewVersion==='after'||(!afterEditorPost&&hasChanges);
                      return (
                        <button type="button" className={`btn btn-small ${showingAfter?'btn-outline':'btn-primary'}`} onClick={()=>{if(showingAfter){setAfterEditorPost(editorPost);setEditorPost(originalEditorPost);setPreviewVersion('before');}else if(afterEditorPost){setEditorPost(afterEditorPost);setPreviewVersion('after');}}}>
                          {showingAfter?'Before':'After'}
                        </button>
                      );
                    })()}
                    <button type="button" className="btn btn-small btn-dark" disabled={busy} onClick={()=>aiOptimizePost({remoteId:editorPost.remoteId,title:editorPost.title,status:editorPost.status})}>Audit &amp; AI Fix</button>
                    <button type="button" className="btn btn-small btn-outline" onClick={()=>setEditorPost(null)}>← Back to Posts</button>
                  </div>
                </div>
                <div className="post-editor-seo-bar">
                  <div className="post-editor-score">
                    <strong>{seo.score}<span>/100</span></strong>
                    <div>
                      <div style={{display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap'}}>
                        <b>SEO Level: {seo.level}</b>
                        <span className="status connected">{seo.grade}</span>
                      </div>
                      <small>{seo.words} words ({seo.readMin} min read) · Density {seo.density}% · {seo.checks.filter(c=>c[1]).length}/{seo.checks.length} checks passed</small>
                    </div>
                  </div>
                  <button type="button" className="btn btn-small btn-outline" onClick={()=>setSeoChecklistOpen(o=>!o)}>
                    {seoChecklistOpen?'Hide SEO Checklist ▲':`Inspect SEO Checklist (${seo.checks.filter(c=>c[1]).length}/${seo.checks.length}) ▼`}
                  </button>
                  <div className="post-seo-progress"><span style={{width:`${seo.score}%`}}/></div>
                  {seoChecklistOpen&&(
                    <div className="post-editor-checks">
                      {seo.checks.map(([label,ok])=>(
                        <span key={label} className={`status ${ok?'connected':'pending'}`}>{ok?'✓':'!'} {label}</span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="post-editor-grid">
                  <div className="post-editor-main">
                    <div className="post-permalink-row">
                      <span>Permalink: <code>https://dleducationconnect.in/blog/{editorPost.slug}</code></span>
                      <button type="button" className="link-btn" onClick={()=>setEditorPost({...editorPost,slug:autoGenerateSlug(editorPost.title)})}>⚡ Auto generate url</button>
                    </div>
                    <label>Blog Title ({editorPost.title.length} chars)<input value={editorPost.title} onChange={e=>setEditorPost({...editorPost,title:e.target.value})}/></label>
                    <div className="post-find-replace">
                      <input placeholder="Find (e.g. 15 November 2026)" value={findText} onChange={e=>setFindText(e.target.value)}/>
                      <input placeholder="Replace with (e.g. 25 December 2026)" value={replaceText} onChange={e=>setReplaceText(e.target.value)}/>
                      <label className="check-row" style={{fontSize:'12px',whiteSpace:'nowrap'}}><input type="checkbox" checked={findMatchCase} onChange={e=>setFindMatchCase(e.target.checked)}/> Match case</label>
                      <button type="button" className="btn btn-small btn-outline" onClick={applyFindReplace}>Replace All</button>
                    </div>
                    <div className="post-editor-content-head">
                      <b>Blog Content <span className="cat-pill">{editorMode==='visual'?'Visual WYSIWYG Mode':editorMode==='html'?'HTML Code Mode':'Before & After Comparison'}</span></b>
                      <div className="panel-actions">
                        <button type="button" className={`btn btn-small ${editorMode==='visual'?'btn-dark':'btn-outline'}`} onClick={()=>setEditorMode('visual')}>Visual WYSIWYG</button>
                        <button type="button" className={`btn btn-small ${editorMode==='html'?'btn-dark':'btn-outline'}`} onClick={()=>setEditorMode('html')}>&lt;/&gt; HTML Code</button>
                        <button type="button" className={`btn btn-small ${editorMode==='compare'?'btn-dark':'btn-outline'}`} onClick={()=>setEditorMode('compare')}>Before &amp; After</button>
                      </div>
                    </div>
                    {editorMode==='visual'&&(
                      <div className="wysiwyg-toolbar">
                        <select defaultValue="p" onChange={e=>{execWysiwyg('formatBlock',e.target.value);e.target.value='p';}} aria-label="Text format">
                          <option value="p">Normal Text</option>
                          <option value="h2">Heading 2 (H2)</option>
                          <option value="h3">Heading 3 (H3)</option>
                          <option value="h4">Heading 4 (H4)</option>
                          <option value="blockquote">Quote</option>
                        </select>
                        <button type="button" onClick={()=>execWysiwyg('bold')} title="Bold"><b>B</b></button>
                        <button type="button" onClick={()=>execWysiwyg('italic')} title="Italic"><i>I</i></button>
                        <button type="button" onClick={()=>execWysiwyg('underline')} title="Underline"><u>U</u></button>
                        <button type="button" onClick={()=>execWysiwyg('strikeThrough')} title="Strikethrough"><s>S</s></button>
                        <button type="button" onClick={()=>execWysiwyg('insertUnorderedList')} title="Bullet list">• List</button>
                        <button type="button" onClick={()=>execWysiwyg('insertOrderedList')} title="Numbered list">1. List</button>
                        <button type="button" onClick={()=>execWysiwyg('justifyLeft')} title="Align left">Left</button>
                        <button type="button" onClick={()=>execWysiwyg('justifyCenter')} title="Align center">Center</button>
                        <button type="button" onClick={()=>execWysiwyg('justifyRight')} title="Align right">Right</button>
                        <button type="button" onClick={()=>execWysiwyg('justifyFull')} title="Justify text">Justify</button>
                        <button type="button" onClick={()=>{const u=window.prompt('Enter link URL (https://...)');if(u)execWysiwyg('createLink',u);}} title="Insert link">Link</button>
                        <button type="button" onClick={()=>{const u=window.prompt('Enter image URL (https://...)');if(u)execWysiwyg('insertImage',u);}} title="Insert image">Img</button>
                        <button type="button" onClick={()=>execWysiwyg('insertHorizontalRule')} title="Divider">—</button>
                        <button type="button" onClick={()=>execWysiwyg('removeFormat')} title="Clear format">Clear</button>
                      </div>
                    )}
                    {editorMode==='visual'?(
                      <div
                        ref={editorRef}
                        contentEditable={!readOnly}
                        suppressContentEditableWarning
                        className="post-visual-preview wysiwyg-editable"
                        onInput={e=>setEditorPost(p=>p?{...p,content:e.currentTarget.innerHTML}:p)}
                      />
                    ):editorMode==='html'?(
                      <textarea className="post-html-textarea" rows="18" value={editorPost.content} onChange={e=>setEditorPost({...editorPost,content:e.target.value})}/>
                    ):(
                      <div className="before-after-wrap">
                        <div className="before-after-meta">
                          <div className="before-after-col">
                            <span className="status pending">Before (Original)</span>
                            <p><b>Title:</b> {originalEditorPost?.title||'—'}</p>
                            <p><b>Meta Title:</b> {originalEditorPost?.metaTitle||'—'}</p>
                            <p><b>Meta Description:</b> {originalEditorPost?.metaDescription||'—'}</p>
                            <p><b>Focus Keyword:</b> {originalEditorPost?.focusKeyword||'—'}</p>
                          </div>
                          <div className="before-after-col">
                            <span className="status connected">After (Current / AI)</span>
                            <p><b>Title:</b> {editorPost.title||'—'}</p>
                            <p><b>Meta Title:</b> {editorPost.metaTitle||'—'}</p>
                            <p><b>Meta Description:</b> {editorPost.metaDescription||'—'}</p>
                            <p><b>Focus Keyword:</b> {editorPost.focusKeyword||'—'}</p>
                          </div>
                        </div>
                        <div className="before-after-content-grid">
                          <div>
                            <div className="before-after-label">Before Content</div>
                            <div className="post-visual-preview" dangerouslySetInnerHTML={{__html:originalEditorPost?.content||''}} />
                          </div>
                          <div>
                            <div className="before-after-label after">After Content</div>
                            <div className="post-visual-preview" dangerouslySetInnerHTML={{__html:editorPost.content||''}} />
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="post-editor-meta-row">
                      <label>Short Excerpt ({(editorPost.excerpt||'').length}/1000)<textarea rows="2" value={editorPost.excerpt||''} onChange={e=>setEditorPost({...editorPost,excerpt:e.target.value})}/></label>
                      <label>Tags (comma-separated)<textarea rows="2" placeholder="VMOU, Distance Education, Admission 2026" value={editorPost.tags||''} onChange={e=>setEditorPost({...editorPost,tags:e.target.value})}/></label>
                    </div>
                  </div>
                  <aside className="post-editor-side">
                    <h4>Publishing Settings</h4>
                    <label>Author name<input value={editorPost.authorName||''} onChange={e=>setEditorPost({...editorPost,authorName:e.target.value})}/></label>
                    <label>
                      <span>Published date <button type="button" className="link-btn" onClick={()=>setEditorPost({...editorPost,publishDate:todayStr})}>Today</button></span>
                      <input type="date" value={editorPost.publishDate} onChange={e=>setEditorPost({...editorPost,publishDate:e.target.value})}/>
                    </label>
                    <label>
                      <span>Last updated date <button type="button" className="link-btn" onClick={()=>setEditorPost({...editorPost,updatedDate:todayStr})}>Set Today</button></span>
                      <input type="date" value={editorPost.updatedDate} onChange={e=>setEditorPost({...editorPost,updatedDate:e.target.value})}/>
                    </label>
                    <label>Post status
                      <select value={editorPost.status} onChange={e=>setEditorPost({...editorPost,status:e.target.value})}>
                        <option value="Draft">Draft</option>
                        <option value="Published">Published</option>
                      </select>
                    </label>
                    <label>Category<input value={editorPost.category} onChange={e=>setEditorPost({...editorPost,category:e.target.value})}/></label>
                    <div className="post-img-card">
                      <h4>Featured img &amp; Img alt text</h4>
                      <label>Image Web URL<input type="url" placeholder="https://..." value={editorPost.featuredImageUrl||''} onChange={e=>setEditorPost({...editorPost,featuredImageUrl:e.target.value})}/></label>
                      <label>Upload Image File<input type="file" accept="image/*" onChange={e=>{const file=e.target.files?.[0];if(!file)return;const r=new FileReader();r.onload=()=>setEditorPost(p=>p?{...p,featuredImageUrl:String(r.result||'')}:p);r.readAsDataURL(file);}}/></label>
                      {editorPost.featuredImageUrl?(
                        <img className="post-featured-thumb" src={editorPost.featuredImageUrl} alt={editorPost.imageAlt||'Featured preview'}/>
                      ):(
                        <div className="post-featured-empty">No image selected</div>
                      )}
                      <label>
                        <span>Img alt text {editorPost.focusKeyword&&<button type="button" className="link-btn" onClick={()=>setEditorPost({...editorPost,imageAlt:editorPost.focusKeyword})}>⚡ Use Focus Keyword</button>}</span>
                        <input placeholder="e.g. VMOU Distance Education 2026" value={editorPost.imageAlt||''} onChange={e=>setEditorPost({...editorPost,imageAlt:e.target.value})}/>
                      </label>
                    </div>
                    {!readOnly&&(
                      <div className="post-editor-save-actions">
                        <button type="button" className="btn btn-outline" disabled={busy} onClick={()=>saveEditorProposal(false)}>Save Edit Proposal</button>
                        <button type="button" className="btn btn-dark" disabled={busy} onClick={()=>saveEditorProposal(true)}>Create Publish Proposal</button>
                      </div>
                    )}
                  </aside>
                </div>
                <div className="post-seo-bottom-card">
                  <div className="post-seo-bottom-head">
                    <div>
                      <h4>🎯 SEO &amp; Metadata Settings</h4>
                      <small>Optimize search engine rankings, Google SERP snippet, and keywords</small>
                    </div>
                    <span className="status connected">{seo.score}/100 · {seo.grade}</span>
                  </div>
                  <div className="post-seo-bottom-body">
                    <div className="post-serp-preview">
                      <div className="post-serp-top">
                        <small className="post-serp-badge">Google Search Preview</small>
                        <span>https://dleducationconnect.in › blog › {editorPost.slug||'your-post-url'}</span>
                      </div>
                      <b>{editorPost.metaTitle||editorPost.title||'Your SEO Meta Title Will Appear Here'}</b>
                      <p>{editorPost.metaDescription||editorPost.excerpt||'Your meta description will appear here in Google search results.'}</p>
                    </div>
                    <div className="post-editor-meta-row">
                      <label>
                        <span>Focus Keyword <small className="post-field-tip">(Primary keyword to rank for)</small></span>
                        <input value={editorPost.focusKeyword} placeholder="e.g. VMOU Distance Education" onChange={e=>setEditorPost({...editorPost,focusKeyword:e.target.value})}/>
                      </label>
                      <label>
                        <span>Slug / URL <button type="button" className="link-btn" onClick={()=>setEditorPost({...editorPost,slug:autoGenerateSlug(editorPost.title)})}>⚡ Auto Generate</button></span>
                        <div className="post-slug-wrap">
                          <span className="post-slug-prefix">/blog/</span>
                          <input value={editorPost.slug} onChange={e=>setEditorPost({...editorPost,slug:e.target.value})}/>
                        </div>
                      </label>
                    </div>
                    <label>
                      <span>Meta Title <small style={{color:editorPost.metaTitle.length>65?'#dc2626':editorPost.metaTitle.length>=40?'#16a34a':'#64748b'}}>{editorPost.metaTitle.length} / 70 characters {editorPost.metaTitle.length>=40&&editorPost.metaTitle.length<=65?'✅ Good':''}</small></span>
                      <input value={editorPost.metaTitle} onChange={e=>setEditorPost({...editorPost,metaTitle:e.target.value})}/>
                    </label>
                    <label>
                      <span>Meta Description <small style={{color:editorPost.metaDescription.length>165?'#dc2626':editorPost.metaDescription.length>=100?'#16a34a':'#64748b'}}>{editorPost.metaDescription.length} / 200 characters {editorPost.metaDescription.length>=120&&editorPost.metaDescription.length<=160?'✅ Ideal':''}</small></span>
                      <textarea rows="2" value={editorPost.metaDescription} onChange={e=>setEditorPost({...editorPost,metaDescription:e.target.value})}/>
                    </label>
                  </div>
                </div>
              </div>
            );
          })()}
          {!editorPost&&items.length>0&&(()=>{
            const publishedCount=items.filter(x=>String(x.status).toLowerCase()==='published').length;
            const draftCount=items.filter(x=>String(x.status).toLowerCase()==='draft').length;
            const categories=[...new Set(items.map(x=>x.category).filter(Boolean))];
            const q=searchQuery.trim().toLowerCase();
            const filtered=items.filter(it=>{
              if(statusFilter!=='all'&&String(it.status).toLowerCase()!==statusFilter)return false;
              if(categoryFilter&&it.category!==categoryFilter)return false;
              if(!q)return true;
              return `${it.title} ${it.slug} ${it.focusKeyword} ${it.category}`.toLowerCase().includes(q);
            });
            const pageSize=20;
            const totalPages=Math.max(1,Math.ceil(filtered.length/pageSize));
            const curPage=Math.min(page,totalPages);
            const pageItems=filtered.slice((curPage-1)*pageSize,curPage*pageSize);
            return (
              <div className="content-posts-wrap">
                <div className="content-posts-toolbar">
                  <input className="content-search-input" placeholder="Search articles by title, keyword, slug, category..." value={searchQuery} onChange={e=>{setSearchQuery(e.target.value);setPage(1);}} />
                  <select value={categoryFilter} onChange={e=>{setCategoryFilter(e.target.value);setPage(1);}}>
                    <option value="">All Categories ({categories.length})</option>
                    {categories.map(cat=><option key={cat} value={cat}>{cat}</option>)}
                  </select>
                  <div className="content-status-pills">
                    <button type="button" className={`btn btn-small ${statusFilter==='all'?'btn-dark':'btn-outline'}`} onClick={()=>{setStatusFilter('all');setPage(1);}}>All ({items.length})</button>
                    <button type="button" className={`btn btn-small ${statusFilter==='published'?'btn-dark':'btn-outline'}`} onClick={()=>{setStatusFilter('published');setPage(1);}}>Published ({publishedCount})</button>
                    <button type="button" className={`btn btn-small ${statusFilter==='draft'?'btn-dark':'btn-outline'}`} onClick={()=>{setStatusFilter('draft');setPage(1);}}>Draft ({draftCount})</button>
                  </div>
                </div>
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>Title &amp; SEO Details</th><th>Category</th><th>Status</th><th>Views</th><th>Date</th><th>Actions</th></tr></thead>
                    <tbody>
                      {pageItems.map(it=>(
                        <tr key={it.remoteId}>
                          <td>
                            <b>{it.title||it.remoteId}</b>
                            <div className="content-post-tags">
                              {it.focusKeyword&&<span className="kw-pill">{it.focusKeyword}</span>}
                              {it.slug&&<span className="slug-pill">/{it.slug}</span>}
                            </div>
                          </td>
                          <td>{it.category?<span className="cat-pill">{it.category}</span>:'—'}</td>
                          <td><span className={`status ${String(it.status).toLowerCase()==='published'?'connected':'pending'}`}>{it.status}</span></td>
                          <td>{Number(it.views||0)}</td>
                          <td><small className="cell-sub">{it.publishDate?`Pub: ${new Date(it.publishDate).toLocaleDateString()}`:(it.revision?new Date(it.revision).toLocaleDateString():'—')}</small></td>
                          <td>
                            {!readOnly&&(
                              <div className="panel-actions">
                                <button type="button" className="btn btn-small btn-dark" disabled={busy} onClick={()=>aiOptimizePost(it)}>Audit &amp; AI Fix</button>
                                {String(it.status).toLowerCase()==='draft'&&(
                                  <button type="button" className="btn btn-small btn-outline" disabled={busy} onClick={()=>quickActionProposal(it,'publish')}>Publish</button>
                                )}
                                <button type="button" className="btn btn-small btn-outline" disabled={busy} onClick={()=>quickActionProposal(it,'edit')}>Edit</button>
                                <button type="button" className="btn btn-small btn-outline" disabled={busy} onClick={()=>quickActionProposal(it,'delete')}>Delete</button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {totalPages>1&&(
                  <div className="website-pagination">
                    <small>Showing {(curPage-1)*pageSize+1}–{Math.min(curPage*pageSize,filtered.length)} of {filtered.length}</small>
                    <div>
                      <button type="button" className="btn btn-small btn-outline" disabled={curPage<=1} onClick={()=>setPage(p=>Math.max(1,p-1))}>Prev</button>
                      <span>Page {curPage} of {totalPages}</span>
                      <button type="button" className="btn btn-small btn-outline" disabled={curPage>=totalPages} onClick={()=>setPage(p=>Math.min(totalPages,p+1))}>Next</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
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
                <thead><tr><th>Post / Proposal</th><th>Changed At</th><th>Details</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {proposals.map(p=>(
                    <Fragment key={p.proposalId}>
                      <tr>
                        <td>
                          <b>{p.proposedFields?.title||p.beforeSnapshot?.title||p.remoteId||'(new draft)'}</b>
                          <small className="cell-sub">{p.action} · {p.remoteId||'new'}</small>
                        </td>
                        <td><small>{p.createdAt?new Date(p.createdAt).toLocaleString():'—'}</small></td>
                        <td>
                          <button type="button" className="btn btn-small btn-outline" onClick={()=>setExpandedProposalId(cur=>cur===p.proposalId?'':p.proposalId)}>
                            {expandedProposalId===p.proposalId?'Hide details':`View details (${(p.diffSummary||[]).length})`}
                          </button>
                        </td>
                        <td><span className={`status ${p.status==='applied'?'connected':p.status==='rejected'?'failed':'pending'}`}>{p.status}</span></td>
                        <td>
                          {!readOnly&&(
                            <div className="panel-actions">
                              {p.status==='pending_approval'&&<><button className="btn btn-small btn-primary" disabled={busy} onClick={()=>approveProposal(p,true)}>{p.action==='publish'?'Approve & Publish':'Approve & Apply'}</button><button className="btn btn-small btn-outline" disabled={busy} onClick={()=>{setEditingProposalId(p.proposalId);setEditTitle(p.proposedFields?.title||'');setEditContent(p.proposedFields?.content||'');}}>Edit</button><button className="btn btn-small btn-outline" disabled={busy} onClick={()=>approveProposal(p,false)}>Approve Only</button><button className="btn btn-small btn-outline" disabled={busy} onClick={()=>rejectProposal(p)}>Reject</button></>}
                              {p.status==='approved'&&<><button className="btn btn-small btn-dark" disabled={busy} onClick={()=>applyProposal(p)}>Apply</button><button className="btn btn-small btn-outline" disabled={busy} onClick={()=>rejectProposal(p)}>Reject</button></>}
                            </div>
                          )}
                        </td>
                      </tr>
                      {expandedProposalId===p.proposalId&&(
                        <tr key={`${p.proposalId}-diff`} style={{background:'#f8fafc'}}>
                          <td colSpan="5" style={{padding:'12px 16px'}}>
                            {(p.diffSummary||[]).length?(
                              <div style={{display:'grid',gap:'8px'}}>
                                {(p.diffSummary||[]).map((d,idx)=>(
                                  <div key={idx} style={{padding:'8px 10px',background:'#fff',border:'1px solid #e2e8f0',borderRadius:'8px',fontSize:'12px'}}>
                                    <b>{d.field}</b>
                                    <div style={{marginTop:'4px',color:'#64748b'}}><b>Before:</b> {String(d.before??'—').slice(0,220)}</div>
                                    <div style={{marginTop:'2px',color:'#0f172a'}}><b>After:</b> {String(d.after??'—').slice(0,220)}</div>
                                  </div>
                                ))}
                              </div>
                            ):<small>No field changes recorded.</small>}
                          </td>
                        </tr>
                      )}
                    </Fragment>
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
