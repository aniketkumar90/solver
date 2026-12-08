import React,{useEffect,useRef,useState}from'react';
import{Link,useLocation}from'react-router-dom';
import{Plus,Search}from'lucide-react';
import{api}from'./api';
import{createLatestRequestGuard}from'./website-module';

function PageTitle({admin,title,body,action}){return <div className="page-title"><div><span className="eyebrow">{admin?'PLATFORM WEBSITES':'PROPERTY MANAGEMENT'}</span><h1>{title}</h1><p>{body}</p></div>{action}</div>}
function Empty({title,body,action}){return <div className="empty-state"><h3>{title}</h3><p>{body}</p>{action}</div>}

export default function WebsiteList({admin=false}){
 const location=useLocation(),requestGuard=useRef(createLatestRequestGuard());
 const[data,setData]=useState([]),[query,setQuery]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[page,setPage]=useState(1),[total,setTotal]=useState(0),[loading,setLoading]=useState(true),[busy,setBusy]=useState(''),[reload,setReload]=useState(0);
 const[state,setState]=useState(()=>{const value=new URLSearchParams(location.search).get('state');return ['active','archived','removed'].includes(value)?value:'active'});
 const limit=20;
 let user={};try{user=JSON.parse(localStorage.getItem('solver_user')||'{}')||{};}catch{}
 const canRestore=['website_manager','super_admin'].includes(user.role),canRestoreRemoved=user.role==='super_admin';
 useEffect(()=>{const value=new URLSearchParams(location.search).get('state');if(['active','archived','removed'].includes(value)&&value!==state){setPage(1);setState(value);}},[location.search]);
 useEffect(()=>{
   const controller=new AbortController(),requestId=requestGuard.current.begin();let active=true;
   setLoading(true);setError('');
   const timer=setTimeout(async()=>{
     try{
       const response=await api.get('/websites',{params:{search:query.trim(),page,limit,state},signal:controller.signal});
       if(!active||!requestGuard.current.isCurrent(requestId))return;
       const nextTotal=Number(response.data.total)||0,maxPage=Math.max(1,Math.ceil(nextTotal/limit));
       if(page>maxPage){setPage(maxPage);return;}
       setData(response.data.items||[]);setTotal(nextTotal);
     }catch(e){
       if(active&&requestGuard.current.isCurrent(requestId)&&e.code!=='ERR_CANCELED'&&e.name!=='CanceledError')setError(e.response?.data?.error||'Unable to load websites.');
     }finally{
       if(active&&requestGuard.current.isCurrent(requestId))setLoading(false);
     }
   },query.trim()?250:0);
   return()=>{active=false;clearTimeout(timer);controller.abort();if(requestGuard.current.isCurrent(requestId))requestGuard.current.invalidate();};
 },[query,page,state,reload]);
 async function restore(website){setBusy(website.websiteId);setError('');setNotice('');try{await api.post(`/websites/${website.websiteId}/restore`,{});setNotice(`${website.name} was restored.`);setReload(value=>value+1);}catch(e){setError(e.response?.data?.error||'Unable to restore website.');}finally{setBusy('');}}
 async function changeStatus(website){setBusy(website.websiteId);setError('');setNotice('');try{await api.patch(`/admin/websites/${website.websiteId}/status`,{status:website.connectionStatus==='suspended'?'pending':'suspended'});setNotice(website.connectionStatus==='suspended'?'Website reactivated; verification is pending.':'Website suspended.');setReload(value=>value+1);}catch(e){setError(e.response?.data?.error||'Status update failed.');}finally{setBusy('');}}
 const title=state==='active'?(admin?'All websites':'My websites'):state==='archived'?'Archived websites':'Removed websites';
 return <><PageTitle admin={admin} title={title} body={admin?'Review websites and retained history.':'Manage websites and view archived records.'} action={state==='active'&&!admin&&<Link className="btn btn-dark" to="/app/add-website"><Plus size={16}/> Add website</Link>}/><div className="searchbar"><Search size={17}/><input type="search" aria-label="Search websites by name or URL" value={query} onChange={e=>{setPage(1);setQuery(e.target.value)}} placeholder="Search websites by name or URL"/></div><label className="filter-label">Show<select aria-label="Website lifecycle filter" value={state} onChange={e=>{setPage(1);setState(e.target.value)}}><option value="active">Active</option><option value="archived">Archived</option>{admin&&<option value="removed">Removed</option>}</select></label>{notice&&<div className="alert success" role="status">{notice}</div>}{error&&<div className="alert error" role="alert">{error}<button className="btn btn-small btn-outline" onClick={()=>setReload(value=>value+1)}>Retry</button></div>}<section className="panel" aria-busy={loading}>{loading?<div className="loading" role="status">Loading websites…</div>:!error&&data.length?<><div className="table-scroll"><table><thead><tr><th>Website</th><th>Owner</th><th>Website ID</th><th>Technology</th><th>Status</th><th>Last verification</th><th>Action</th></tr></thead><tbody>{data.map(website=><tr key={website.websiteId}><td><Link className="website-link" to={admin?`/admin/environments/${website.websiteId}`:`/app/websites/${website.websiteId}`}><b>{website.name}</b></Link><small className="cell-sub">{website.url}</small></td><td>{website.owner?.name||'—'}</td><td>{website.websiteId}</td><td>{website.detectedTechnology||website.technology||'Unknown'}</td><td><span className={'status '+website.connectionStatus}>{website.removedAt?'removed':website.archivedAt?'archived':website.connectionStatus}</span></td><td>{website.lastVerifiedAt?new Date(website.lastVerifiedAt).toLocaleString():'Never'}</td><td>{state==='active'&&admin?<button className="btn btn-small btn-outline" disabled={busy===website.websiteId} onClick={()=>changeStatus(website)}>{busy===website.websiteId?'Saving…':website.connectionStatus==='suspended'?'Reactivate':'Suspend'}</button>:canRestore&&state==='archived'||canRestoreRemoved&&state==='removed'?<button className="btn btn-small btn-outline" disabled={busy===website.websiteId} onClick={()=>restore(website)}>{busy===website.websiteId?'Restoring…':'Restore'}</button>:null}</td></tr>)}</tbody></table></div><div className="website-pagination"><small>Showing {(page-1)*limit+1}–{Math.min(page*limit,total)} of {total}</small><div><button className="btn btn-small btn-outline" disabled={page<=1} onClick={()=>setPage(value=>value-1)}>Previous</button><span>Page {page} of {Math.max(1,Math.ceil(total/limit))}</span><button className="btn btn-small btn-outline" disabled={page*limit>=total} onClick={()=>setPage(value=>value+1)}>Next</button></div></div></>:!error?<Empty title="No websites found" body={query?'Try another search term or clear your search.':state==='active'?'Register a website to create its dedicated environment.':'No websites match this lifecycle filter.'} action={query?<button className="btn btn-outline" onClick={()=>{setQuery('');setPage(1);}}>Clear search</button>:state==='active'&&!admin?<Link className="btn btn-dark" to="/app/add-website"><Plus size={16}/> Add a website</Link>:null}/>:null}</section></>;
}
