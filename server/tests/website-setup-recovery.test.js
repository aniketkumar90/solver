import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {User,Website,WebsiteSetupTask} from '../models/index.js';
import {createApp} from '../app.js';

async function withServer(app,fn){const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));try{return await fn(`http://127.0.0.1:${server.address().port}`);}finally{await new Promise(resolve=>server.close(resolve));}}

test('saved setup task can be reloaded through owner-scoped API without creating another website',async t=>{
  const prior={secret:process.env.JWT_SECRET,user:User.findById,website:Website.findOne,task:WebsiteSetupTask.findOne};
  const ownerId='resume-owner',websiteId='SITE-RESUME',taskId='SETUP-RESUME';let taskQuery,websiteQuery;
  process.env.JWT_SECRET='setup-resume-test-secret';
  User.findById=id=>({select:async()=>String(id)===ownerId?{_id:ownerId,name:'Manager',email:'manager@example.test',role:'website_manager',status:'active'}:null});
  Website.findOne=async query=>{websiteQuery=query;return query.owner===ownerId&&query.websiteId===websiteId?{_id:'doc-1',owner:ownerId,websiteId,name:'Resume site',url:'https://resume.example.test',connectionStatus:'pending'}:null;};
  WebsiteSetupTask.findOne=query=>{taskQuery=query;return{sort(){return this;},lean:async()=>query.owner===ownerId&&query.websiteId===websiteId?{taskId,owner:ownerId,websiteId,status:'processing',phase:'discovery',retryCount:0,leaseUntil:new Date(Date.now()-1000),progress:{pagesDiscovered:5,totalPages:10}}:null};};
  t.after(()=>{User.findById=prior.user;Website.findOne=prior.website;WebsiteSetupTask.findOne=prior.task;if(prior.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=prior.secret;});
  const app=createApp({databaseConnector:async()=>{}}),token=jwt.sign({sub:ownerId},process.env.JWT_SECRET);
  await withServer(app,async base=>{
    const response=await fetch(`${base}/api/websites/${websiteId}/setup-task`,{headers:{authorization:`Bearer ${token}`}});
    assert.equal(response.status,200);const body=await response.json();
    assert.equal(body.task.websiteId,websiteId);assert.equal(body.task.taskId,taskId);assert.equal(body.task.status,'processing');assert.equal(body.task.canContinue,true);
    assert.equal(websiteQuery.owner,ownerId);assert.deepEqual(taskQuery,{owner:ownerId,websiteId});
    const other=await fetch(`${base}/api/websites/SITE-OTHER/setup-task`,{headers:{authorization:`Bearer ${token}`}});
    assert.equal(other.status,404);
  });
});
