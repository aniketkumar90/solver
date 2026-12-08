import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import {User} from '../models/index.js';
import {createMongoConnectionManager} from '../database.js';
import {createApp} from '../app.js';
import serverlessApp from '../index.js';

async function withServer(app,fn){const server=createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{return await fn(`http://127.0.0.1:${server.address().port}`)}finally{await new Promise(resolve=>server.close(resolve));}}

test('Vercel serverless entry exports an Express request handler without opening a DB connection or listener',()=>{assert.equal(typeof serverlessApp,'function');assert.equal(typeof serverlessApp.handle,'function');assert.equal(mongoose.connection.readyState,0);});

test('reusable app preserves API health route and authenticates protected routes',async()=>{
  let connects=0;const app=createApp({databaseConnector:async()=>{connects++;return{readyState:1}}});
  await withServer(app,async base=>{const health=await fetch(`${base}/api/health`);assert.equal(health.status,200);assert.deepEqual(await health.json(),{status:'ok',service:'available',database:'connected'});const protectedResponse=await fetch(`${base}/api/auth/me`);assert.equal(protectedResponse.status,401);assert.deepEqual(await protectedResponse.json(),{error:'Authentication required'});});
  assert.equal(connects,2);
});

test('website creation returns sanitized 4xx errors for loopback and private SSRF targets',async t=>{
  const previousSecret=process.env.JWT_SECRET;
  const previousFindById=User.findById;
  const testSecret='phase2-route-regression-secret';
  const userId=new mongoose.Types.ObjectId();
  process.env.JWT_SECRET=testSecret;
  User.findById=()=>({select:async()=>({_id:userId,name:'Test Manager',email:'manager@example.test',role:'website_manager',status:'active'})});
  t.after(()=>{User.findById=previousFindById;if(previousSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=previousSecret;});
  const token=jwt.sign({sub:String(userId),role:'website_manager'},testSecret,{expiresIn:'1m'});
  const app=createApp({databaseConnector:async()=>({readyState:1})});
  const targets=['http://localhost/','http://127.0.0.1/','http://10.1.2.3/','http://169.254.169.254/latest/meta-data/','http://[::1]/'];
  await withServer(app,async base=>{
    for(const url of targets){
      const response=await fetch(`${base}/api/websites`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({name:'SSRF regression',url})});
      const data=await response.json();
      assert.equal(response.status,400,url);
      assert.deepEqual(data,{error:'Local and private network destinations are blocked.',code:'PRIVATE_ADDRESS'});
      assert.equal(JSON.stringify(data).includes(url),false);
      assert.equal(Object.hasOwn(data,'stack'),false);
    }
  });
});

test('Mongo connection manager shares concurrent connection work and reuses the connected Mongoose connection',async()=>{
  let connectCalls=0;const connection={readyState:0};const fakeMongoose={connection,async connect(uri,options){connectCalls++;assert.equal(uri,'mongodb://test.invalid/solver');assert.equal(options.serverSelectionTimeoutMS,8000);assert.equal(options.autoIndex,false);connection.readyState=2;await new Promise(resolve=>setTimeout(resolve,15));connection.readyState=1;return this;}};const connect=createMongoConnectionManager({mongooseInstance:fakeMongoose,getUri:()=> 'mongodb://test.invalid/solver',options:{autoIndex:true}});
  const [first,second]=await Promise.all([connect(),connect()]);assert.equal(first,connection);assert.equal(second,connection);assert.equal(connectCalls,1);assert.equal(await connect(),connection);assert.equal(connectCalls,1);
});

test('Mongo connection manager retries after a failed connection attempt',async()=>{
  let connectCalls=0;const connection={readyState:0};const fakeMongoose={connection,async connect(){connectCalls++;if(connectCalls===1)throw new Error('connection failed');connection.readyState=1;return this;}};const connect=createMongoConnectionManager({mongooseInstance:fakeMongoose,getUri:()=> 'mongodb://test.invalid/solver',options:{autoIndex:true}});await assert.rejects(connect());assert.equal(await connect(),connection);assert.equal(connectCalls,2);
});

test('Vercel trusts exactly one platform proxy hop while local development keeps proxy headers untrusted',()=>{
  const oldVercel=process.env.VERCEL;
  try{process.env.VERCEL='1';assert.equal(createApp({databaseConnector:async()=>({readyState:1})}).get('trust proxy'),1);process.env.VERCEL='0';assert.equal(createApp({databaseConnector:async()=>({readyState:1})}).get('trust proxy'),false);}
  finally{if(oldVercel===undefined)delete process.env.VERCEL;else process.env.VERCEL=oldVercel;}
});

test('Vercel rate limiting accepts the platform forwarded client header without proxy warnings',async t=>{
  const oldVercel=process.env.VERCEL,oldError=console.error;process.env.VERCEL='1';const errors=[];console.error=(...args)=>errors.push(args.join(' '));const app=createApp({databaseConnector:async()=>({readyState:1})});
  t.after(()=>{console.error=oldError;if(oldVercel===undefined)delete process.env.VERCEL;else process.env.VERCEL=oldVercel;});
  await withServer(app,async base=>{const response=await fetch(`${base}/api/health`,{headers:{'x-forwarded-for':'203.0.113.10'}});assert.equal(response.status,200);});
  assert.equal(errors.some(message=>message.includes('X-Forwarded-For')),false);
});
