import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {clearSetupDraft,clearSetupResume,createLatestRequestGuard,environmentDisplayStatus,readSetupDraft,readSetupResume,saveSetupDraft,saveSetupResume,setupDraftStorageKey,setupResumeStorageKey} from '../src/website-module.js';

const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('website management UI exposes environment CRUD, verification status, and safe confirmation flows',async()=>{
  const app=await read('../src/App.jsx');
  for(const contract of [
    'function WebsiteEnvironmentManager',
    'Save and verify',
    'Last checked:',
    'Remove environment confirmation',
    'confirmation}}',
    'Production',
    'function WebsiteProfileControls',
    'Edit website details',
    'Archive website',
    'Remove from SOLVER',
    'Website domain removal confirmation',
    'Pending setup jobs to cancel',
    'inactive={Boolean(w.archivedAt||w.removedAt)}',
    'disabled={!!busy||!!w.archivedAt||!!w.removedAt}'
  ])assert.ok(app.includes(contract),`missing UI contract: ${contract}`);
  assert.ok(app.includes('api.get(`/websites/${resume.websiteId}/connection`)'));
  assert.ok(app.includes('api.get(`/websites/${resume.websiteId}/setup-task`)'));
  assert.ok(app.includes('saveSetupResume(sessionStorage,resumeKey,r.data.website.websiteId)'));
  assert.ok(!app.includes('verification has been refreshed.'));
});

test('website list provides lifecycle filters, pagination, loading and recoverable error states',async()=>{
  const list=await read('../src/WebsiteList.jsx');
  for(const contract of [
    "state==='active'",
    "state==='archived'",
    'admin&&<option value="removed">Removed</option>',
    'aria-label="Website lifecycle filter"',
    'Loading websites',
    'Unable to load websites.',
    'Previous',
    'Next',
    'Restore'
  ])assert.ok(list.includes(contract),`missing list contract: ${contract}`);
  assert.ok(list.includes('requestGuard.current.isCurrent(requestId)'));
  assert.ok(list.includes("e.code!=='ERR_CANCELED'"));
  assert.ok(list.includes('onClick={()=>setReload(value=>value+1)}>Retry</button>'));
});

test('setup drafts and saved-task pointers survive a storage round trip without saving credentials',()=>{
  const values=new Map(),storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  const resumeKey=setupResumeStorageKey('user-1'),draftKey=setupDraftStorageKey('user-1');
  assert.equal(saveSetupResume(storage,resumeKey,'SITE-123'),true);
  assert.deepEqual(readSetupResume(storage,resumeKey),{websiteId:'SITE-123',step:5});
  const draft={requestKey:'stable-idempotency-key',step:3,saveLocked:false,form:{name:'Example',url:'https://example.test',description:'Public site',stagingEnabled:false,technologyProfile:{frontend:'React'}}};
  assert.equal(saveSetupDraft(storage,draftKey,draft),true);
  assert.deepEqual(readSetupDraft(storage,draftKey),draft);
  assert.equal(JSON.stringify([...values.values()]).includes('password'),false);
  clearSetupDraft(storage,draftKey);clearSetupResume(storage,resumeKey);
  assert.equal(readSetupDraft(storage,draftKey),null);assert.equal(readSetupResume(storage,resumeKey),null);
});

test('corrupt or unavailable setup storage is ignored safely',()=>{
  const storage={getItem:()=>'{bad json',setItem(){throw new Error('storage denied')},removeItem(){throw new Error('storage denied')}};
  assert.equal(readSetupResume(storage,'key'),null);assert.equal(readSetupDraft(storage,'key'),null);
  assert.equal(saveSetupResume(storage,'key','SITE-1'),false);assert.equal(saveSetupDraft(storage,'key',{requestKey:'k',form:{},step:1}),false);
  assert.doesNotThrow(()=>clearSetupResume(storage,'key'));assert.doesNotThrow(()=>clearSetupDraft(storage,'key'));
});

test('environment status never calls a disabled environment verified',()=>{
  assert.equal(environmentDisplayStatus({status:'disabled',connectionStatus:'connected',lastVerifiedAt:new Date()}),'disabled');
  assert.equal(environmentDisplayStatus({status:'enabled',connectionStatus:'connected',lastVerifiedAt:new Date()}),'verified');
  assert.equal(environmentDisplayStatus({status:'enabled',connectionStatus:'pending'}),'pending');
  assert.equal(environmentDisplayStatus({status:'enabled',connectionStatus:'failed'}),'failed');
});

test('latest request guard rejects stale responses after a search change or unmount',()=>{
  const guard=createLatestRequestGuard(),oldRequest=guard.begin(),newRequest=guard.begin();
  assert.equal(guard.isCurrent(oldRequest),false);assert.equal(guard.isCurrent(newRequest),true);
  guard.invalidate();assert.equal(guard.isCurrent(newRequest),false);
});
