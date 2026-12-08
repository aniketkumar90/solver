import test from 'node:test';
import assert from 'node:assert/strict';
import {claimSetupTask,releaseSetupTask,withCheckTimeout,publicSetupTask,SETUP_EXECUTION_DEADLINE_MS,SETUP_LEASE_MS,SETUP_DISCOVERY_BATCH_SIZE} from '../integrations/website-connectors/setup-tasks.js';

test('setup task lease and execution limits remain below the Vercel function ceiling',()=>{
  assert.ok(SETUP_EXECUTION_DEADLINE_MS<60_000);assert.ok(SETUP_LEASE_MS>SETUP_EXECUTION_DEADLINE_MS);assert.equal(SETUP_DISCOVERY_BATCH_SIZE,5);
});

test('atomic task claim allows only one concurrent processor',async()=>{
  let locked=false,calls=0;
  const Model={findOneAndUpdate:async(filter,update,options)=>{calls++;assert.equal(filter.retryCount.$lt,5);assert.equal(options.new,true);if(locked)return null;locked=true;return{taskId:'task-a',status:'processing',leaseId:update.$set.leaseId};}};
  const claims=await Promise.all([claimSetupTask(Model,{taskId:'task-a'}),claimSetupTask(Model,{taskId:'task-a'})]);
  assert.equal(calls,2);assert.equal(claims.filter(Boolean).length,1);
});

test('expired processing lease is eligible for recovery',async()=>{
  let filterSeen;
  const Model={findOneAndUpdate:async filter=>{filterSeen=filter;return{taskId:'expired'};}};
  assert.ok(await claimSetupTask(Model,{taskId:'expired',now:new Date('2026-01-01T00:00:00Z')}));
  assert.ok(filterSeen.$or.some(item=>item.status==='processing'&&item.leaseUntil.$lte));
});

test('processing setup tasks with legacy missing leases are recoverable',async()=>{
  let filterSeen;
  const Model={findOneAndUpdate:async filter=>{filterSeen=filter;return{taskId:'legacy-expired'};}};
  assert.ok(await claimSetupTask(Model,{taskId:'legacy-expired'}));
  assert.ok(filterSeen.$or.some(item=>item.status==='processing'&&item.leaseUntil?.$exists===false));
  assert.ok(filterSeen.$or.some(item=>item.status==='processing'&&item.leaseUntil===null));
});

test('public setup state enables only due pending tasks or expired processing leases',()=>{
  const now=Date.now();
  assert.equal(publicSetupTask({status:'pending',retryCount:0}).canContinue,true);
  assert.equal(publicSetupTask({status:'pending',retryCount:0,nextAttemptAt:new Date(now+60_000)}).canContinue,false);
  assert.equal(publicSetupTask({status:'processing',retryCount:0,leaseUntil:new Date(now+60_000)}).canContinue,false);
  assert.equal(publicSetupTask({status:'processing',retryCount:0,leaseUntil:new Date(now-1000)}).canContinue,true);
  assert.equal(publicSetupTask({status:'processing',retryCount:0}).canContinue,true);
  for(const status of ['completed','partially_completed','failed','cancelled'])assert.equal(publicSetupTask({status,retryCount:0}).canContinue,false);
  assert.equal(publicSetupTask({status:'pending',retryCount:5}).canContinue,false);
});

test('lease release is conditional on current lease id and unsets expiry',async()=>{
  let filter,update;
  await releaseSetupTask({updateOne:async(f,u)=>{filter=f;update=u;}},{taskId:'task-b',leaseId:'lease-current',status:'pending'});
  assert.deepEqual(filter,{taskId:'task-b',leaseId:'lease-current',status:'processing'});assert.deepEqual(update.$unset,{leaseId:1,leaseUntil:1});
});

test('individual check timeout aborts the operation',async()=>{
  let aborted=false;await assert.rejects(withCheckTimeout(signal=>new Promise(()=>signal.addEventListener('abort',()=>{aborted=true;})),{timeoutMs:15}),{code:'CHECK_TIMEOUT'});assert.equal(aborted,true);
});
