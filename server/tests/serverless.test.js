import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import mongoose from 'mongoose';
import {createMongoConnectionManager} from '../database.js';
import {createApp} from '../app.js';
import serverlessApp from '../index.js';

async function withServer(app,fn){const server=createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{return await fn(`http://127.0.0.1:${server.address().port}`)}finally{await new Promise(resolve=>server.close(resolve));}}

test('Vercel serverless entry exports an Express request handler without opening a DB connection or listener',()=>{assert.equal(typeof serverlessApp,'function');assert.equal(typeof serverlessApp.handle,'function');assert.equal(mongoose.connection.readyState,0);});

test('reusable app preserves API health route and authenticates protected routes',async()=>{
  let connects=0;const app=createApp({databaseConnector:async()=>{connects++;return{readyState:1}}});
  await withServer(app,async base=>{const health=await fetch(`${base}/api/health`);assert.equal(health.status,200);assert.deepEqual(await health.json(),{status:'ok',database:'disconnected'});const protectedResponse=await fetch(`${base}/api/auth/me`);assert.equal(protectedResponse.status,401);assert.deepEqual(await protectedResponse.json(),{error:'Authentication required'});});
  assert.equal(connects,2);
});

test('Mongo connection manager shares concurrent connection work and reuses the connected Mongoose connection',async()=>{
  let connectCalls=0;const connection={readyState:0};const fakeMongoose={connection,async connect(uri,options){connectCalls++;assert.equal(uri,'mongodb://test.invalid/solver');assert.equal(options.serverSelectionTimeoutMS,8000);connection.readyState=2;await new Promise(resolve=>setTimeout(resolve,15));connection.readyState=1;return this;}};const connect=createMongoConnectionManager({mongooseInstance:fakeMongoose,getUri:()=> 'mongodb://test.invalid/solver'});
  const [first,second]=await Promise.all([connect(),connect()]);assert.equal(first,connection);assert.equal(second,connection);assert.equal(connectCalls,1);assert.equal(await connect(),connection);assert.equal(connectCalls,1);
});

test('Mongo connection manager retries after a failed connection attempt',async()=>{
  let connectCalls=0;const connection={readyState:0};const fakeMongoose={connection,async connect(){connectCalls++;if(connectCalls===1)throw new Error('connection failed');connection.readyState=1;return this;}};const connect=createMongoConnectionManager({mongooseInstance:fakeMongoose,getUri:()=> 'mongodb://test.invalid/solver'});await assert.rejects(connect());assert.equal(await connect(),connection);assert.equal(connectCalls,2);
});
