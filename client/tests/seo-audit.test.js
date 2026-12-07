import test from 'node:test';
import assert from 'node:assert/strict';
import {processAuditBatches,AUDIT_BATCH_CONFLICT} from '../src/seoAudit.js';

test('audit continuation retries a temporary batch conflict without issuing overlapping requests',async()=>{
  let requests=0,active=0,maxActive=0,now=0,sleeps=[];
  const api={async post(_path,_body,config){assert.equal(config.timeout,65000);requests++;active++;maxActive=Math.max(maxActive,active);try{if(requests===1){const error=new Error('busy');error.response={status:409,data:{error:AUDIT_BATCH_CONFLICT,retryAfterMs:9000}};throw error;}return{data:{done:true}};}finally{active--;}}};
  await processAuditBatches({api,websiteId:'SITE-1',auditId:'audit-1',maxWaitMs:80000,now:()=>now,sleep:async ms=>{sleeps.push(ms);now+=ms;}});
  assert.equal(requests,2);assert.equal(maxActive,1);assert.deepEqual(sleeps,[5000]);
});

test('audit continuation stops retrying after its bounded conflict wait',async()=>{
  let now=0,requests=0;
  const api={async post(){requests++;const error=new Error('busy');error.response={status:409,data:{error:AUDIT_BATCH_CONFLICT,retryAfterMs:5000}};throw error;}};
  await assert.rejects(processAuditBatches({api,websiteId:'SITE-1',auditId:'audit-1',maxWaitMs:6000,now:()=>now,sleep:async ms=>{now+=ms;}}),error=>error.response?.status===409);
  assert.equal(requests,3);
});

test('audit continuation does not retry unrelated conflicts',async()=>{
  let requests=0;
  const api={async post(){requests++;const error=new Error('snapshot conflict');error.response={status:409,data:{error:'SEO audit snapshot is incomplete; this audit could not continue.'}};throw error;}};
  await assert.rejects(processAuditBatches({api,websiteId:'SITE-1',auditId:'audit-1'}),/snapshot conflict/);
  assert.equal(requests,1);
});
