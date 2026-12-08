import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {Website,WebsiteEnvironment,WebsiteSetupTask,WebsiteSetting,WebsiteConnector,User,ConnectorActivity,SystemLog} from '../models/index.js';
import {websiteAccessFilter,canWriteConnector} from '../integrations/website-connectors/security/access.js';
import {createApp} from '../app.js';
import {SafeHttpClient,SafeHttpError} from '../integrations/website-connectors/security/safe-http.js';

test('website environment and URL indexes enforce website-level uniqueness',()=>{
  const environmentIndexes=WebsiteEnvironment.schema.indexes();
  assert.ok(environmentIndexes.some(([keys,options])=>keys.owner===1&&keys.websiteId===1&&keys.environmentKey===1&&options.unique));
  assert.ok(Website.schema.indexes().some(([keys,options])=>keys.owner===1&&keys.url===1&&options.unique));
  assert.ok(Website.schema.indexes().some(([keys,options])=>keys.owner===1&&keys.normalizedUrl===1&&options.unique));
});

test('duplicate website URLs are rejected and environment lifecycle remains owner scoped',async t=>{
  const original={secret:process.env.JWT_SECRET,user:User.findById,websiteFind:Website.findOne,websiteExists:Website.exists,envFind:WebsiteEnvironment.findOne,envExists:WebsiteEnvironment.exists,envCreate:WebsiteEnvironment.create,activity:ConnectorActivity.create,log:SystemLog.create};process.env.JWT_SECRET='website-lifecycle-test-secret';
  const ownerId='manager-lifecycle',website={_id:'website-doc',owner:ownerId,websiteId:'SITE-LIFECYCLE',url:'https://example.test/',connectionStatus:'connected',save:async()=>website};let created=null,websiteQuery=null;
  User.findById=id=>({select:async()=>String(id)===ownerId?{_id:ownerId,name:'Manager',email:'manager@example.test',role:'website_manager',status:'active'}:null});
  Website.findOne=query=>{websiteQuery=query;return query.creationKey?{select:async()=>query.owner===ownerId?website:null}:Promise.resolve(query.owner===ownerId?website:null);};Website.exists=async()=>true;
  WebsiteEnvironment.findOne=async query=>query.owner===ownerId?created:null;WebsiteEnvironment.exists=async()=>false;
  WebsiteEnvironment.create=async value=>{created={...value,save:async function(){return this;}};return created;};ConnectorActivity.create=async()=>({});SystemLog.create=async()=>({});
  const app=createApp({databaseConnector:async()=>{}}),server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));const base=`http://127.0.0.1:${server.address().port}/api`,token=jwt.sign({sub:ownerId},process.env.JWT_SECRET),headers={authorization:`Bearer ${token}`,'content-type':'application/json'};
  t.after(()=>{server.close();User.findById=original.user;Website.findOne=original.websiteFind;Website.exists=original.websiteExists;WebsiteEnvironment.findOne=original.envFind;WebsiteEnvironment.exists=original.envExists;WebsiteEnvironment.create=original.envCreate;ConnectorActivity.create=original.activity;SystemLog.create=original.log;if(original.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=original.secret;});
  const duplicate=await fetch(`${base}/websites`,{method:'POST',headers,body:JSON.stringify({name:'Duplicate',url:'https://example.test/',idempotencyKey:'5a7c4510-0317-49bd-ac4f-c2580816b0df'})});assert.equal(duplicate.status,409);
  const createdResponse=await fetch(`${base}/websites/SITE-LIFECYCLE/environments`,{method:'POST',headers,body:JSON.stringify({environmentKey:'staging',url:'https://staging.example.test'})});assert.equal(createdResponse.status,201);assert.equal(created.owner,ownerId);assert.equal(created.websiteId,website.websiteId);assert.ok(created.environmentId);assert.equal(websiteQuery.owner,ownerId);
  const updatedResponse=await fetch(`${base}/websites/SITE-LIFECYCLE/environments/${created.environmentId}`,{method:'PATCH',headers,body:JSON.stringify({url:'https://preview.example.test',enabled:false})});assert.equal(updatedResponse.status,200);assert.equal(created.url,'https://preview.example.test/');assert.equal(created.status,'disabled');
  created.status='enabled';const removedResponse=await fetch(`${base}/websites/SITE-LIFECYCLE/environments/${created.environmentId}`,{method:'DELETE',headers});assert.equal(removedResponse.status,200);assert.equal(created.status,'removed');assert.equal((await removedResponse.json()).recordsRetained,true);
});

test('website access remains tenant scoped and Viewer cannot mutate connections',()=>{
  const manager={_id:'manager-a',role:'website_manager'},viewer={_id:'viewer-b',role:'viewer'},admin={_id:'admin',role:'super_admin'};
  assert.deepEqual(websiteAccessFilter(manager,'SITE-A'),{websiteId:'SITE-A',owner:'manager-a'});
  assert.deepEqual(websiteAccessFilter(viewer,'SITE-A'),{websiteId:'SITE-A',owner:'viewer-b'});
  assert.deepEqual(websiteAccessFilter(admin,'SITE-A'),{websiteId:'SITE-A'});
  assert.equal(canWriteConnector(viewer),false);assert.equal(canWriteConnector(manager),true);
});

test('read-only verification keeps Production result when an optional environment fails',async t=>{
  const secret=process.env.JWT_SECRET,priorFind=User.findById,priorGet=SafeHttpClient.prototype.get;process.env.JWT_SECRET='website-preview-test-secret';
  User.findById=id=>({select:async()=>String(id)==='manager-preview'?{_id:'manager-preview',name:'Manager',email:'manager@example.test',role:'website_manager',status:'active'}:null});
  SafeHttpClient.prototype.get=async input=>{const url=new URL(input);if(url.hostname==='staging.example.test')throw new SafeHttpError('DNS_FAILED','private error details');if(url.pathname==='/robots.txt')return{url:url.href,status:200,headers:{'content-type':'text/plain'},body:''};if(url.pathname==='/sitemap.xml')return{url:url.href,status:404,headers:{'content-type':'application/xml'},body:''};return{url:url.href,status:200,headers:{'content-type':'text/html'},body:'<html><head><title>Example</title></head><body><h1>Home</h1></body></html>'};};
  const app=createApp({databaseConnector:async()=>{}}),server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));t.after(()=>{server.close();User.findById=priorFind;SafeHttpClient.prototype.get=priorGet;if(secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=secret;});
  const token=jwt.sign({sub:'manager-preview'},process.env.JWT_SECRET),response=await fetch(`http://127.0.0.1:${server.address().port}/api/websites/verify`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({url:'https://www.example.test',environments:[{environmentKey:'staging',url:'https://staging.example.test'}]})});
  assert.equal(response.status,200);const result=await response.json();assert.equal(result.readOnly,true);assert.equal(result.environments[0].status,'connected');assert.equal(result.environments[1].status,'failed');assert.equal(JSON.stringify(result).includes('private error details'),false);
});

test('Add Website APIs require authentication and manager/admin role without external calls',async t=>{
  const priorSecret=process.env.JWT_SECRET;process.env.JWT_SECRET='website-test-secret';
  const priorFind=User.findById;const users={'viewer-1':{_id:'viewer-1',name:'Viewer',email:'viewer@example.test',role:'viewer',status:'active'},'manager-1':{_id:'manager-1',name:'Manager',email:'manager@example.test',role:'website_manager',status:'active'}};
  User.findById=id=>({select:async()=>{return users[String(id)]||null;}});
  const app=createApp({databaseConnector:async()=>{}}),server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.close();User.findById=priorFind;if(priorSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=priorSecret;});
  const base=`http://127.0.0.1:${server.address().port}/api`;
  const unauth=await fetch(`${base}/websites/verify`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:'https://example.test'})});assert.equal(unauth.status,401);
  const viewerToken=jwt.sign({sub:'viewer-1'},process.env.JWT_SECRET),viewerResponse=await fetch(`${base}/websites/verify`,{method:'POST',headers:{authorization:`Bearer ${viewerToken}`,'content-type':'application/json'},body:JSON.stringify({url:'https://example.test'})});assert.equal(viewerResponse.status,403);
  const managerToken=jwt.sign({sub:'manager-1'},process.env.JWT_SECRET),unsafe=await fetch(`${base}/websites/verify`,{method:'POST',headers:{authorization:`Bearer ${managerToken}`,'content-type':'application/json'},body:JSON.stringify({url:'http://127.0.0.1'})});assert.equal(unsafe.status,400);const payload=await unsafe.json();assert.equal(payload.code,'PRIVATE_ADDRESS');assert.equal(payload.readOnly,undefined);
});

test('website creation saves a resumable task without calling any external website',async t=>{
  const prior={secret:process.env.JWT_SECRET,user:User.findById,find:Website.findOne,websites:Website.find,exists:Website.exists,create:Website.create,setting:WebsiteSetting.updateOne,connector:WebsiteConnector.updateOne,environment:WebsiteEnvironment.updateOne,environmentFind:WebsiteEnvironment.find,taskUpdate:WebsiteSetupTask.updateOne,taskFind:WebsiteSetupTask.findOne,activity:ConnectorActivity.create,log:SystemLog.create,http:SafeHttpClient.prototype.get};process.env.JWT_SECRET='website-task-create-secret';let externalCalls=0;
  User.findById=id=>({select:async()=>({_id:String(id),name:'Manager',email:'manager@example.test',role:'website_manager',status:'active'})});
  Website.findOne=query=>query.creationKey?{select:async()=>null}:Promise.resolve(null);
  Website.find=()=>({select(){return this;},lean:async()=>[]});Website.exists=async()=>false;
  Website.create=async value=>({...value,_id:'website-doc',createdAt:new Date(),toObject(){return{...value,_id:this._id,createdAt:this.createdAt};}});
  WebsiteSetting.updateOne=async()=>({});WebsiteConnector.updateOne=async()=>({});WebsiteEnvironment.updateOne=async()=>({});WebsiteEnvironment.find=()=>({sort(){return this;},lean:async()=>[]});WebsiteSetupTask.updateOne=async()=>({});WebsiteSetupTask.findOne=()=>({lean:async()=>({taskId:'SETUP-A',websiteId:'SITE-A',status:'pending',phase:'verification',progress:{environmentsTotal:1,environmentsChecked:0,pagesDiscovered:0}})});ConnectorActivity.create=async()=>({});SystemLog.create=async()=>({});SafeHttpClient.prototype.get=async()=>{externalCalls++;throw new Error('unexpected external request');};
  const app=createApp({databaseConnector:async()=>{}}),server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));t.after(()=>{server.close();if(prior.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=prior.secret;User.findById=prior.user;Website.findOne=prior.find;Website.find=prior.websites;Website.exists=prior.exists;Website.create=prior.create;WebsiteSetting.updateOne=prior.setting;WebsiteConnector.updateOne=prior.connector;WebsiteEnvironment.updateOne=prior.environment;WebsiteEnvironment.find=prior.environmentFind;WebsiteSetupTask.updateOne=prior.taskUpdate;WebsiteSetupTask.findOne=prior.taskFind;ConnectorActivity.create=prior.activity;SystemLog.create=prior.log;SafeHttpClient.prototype.get=prior.http;});
  const token=jwt.sign({sub:'manager-create'},process.env.JWT_SECRET),response=await fetch(`http://127.0.0.1:${server.address().port}/api/websites`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({name:'Queued site',url:'https://queued.example.test',idempotencyKey:'a2e35e25-ec17-4e9b-87c8-407f04f25f2c',maxPages:12})});
  assert.equal(response.status,201);const body=await response.json();assert.equal(body.setupTask.status,'pending');assert.equal(body.connectionStatus,'pending');assert.equal(externalCalls,0);assert.equal(JSON.stringify(body).includes('creationFingerprint'),false);assert.equal(JSON.stringify(body).includes('idempotencyKey'),false);
});

test('scheduled setup worker accepts Vercel Cron GET but requires its server-side secret',async t=>{
  const previous=process.env.CRON_SECRET;delete process.env.CRON_SECRET;const app=createApp({databaseConnector:async()=>{}}),server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.close();if(previous===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=previous;});
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/internal/website-setup/worker`);assert.equal(response.status,401);assert.deepEqual(await response.json(),{error:'Unauthorized'});
});
