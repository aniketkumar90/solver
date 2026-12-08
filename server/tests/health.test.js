import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../app.js';
import {User} from '../models/index.js';

async function serve(t,app){const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));return`http://127.0.0.1:${server.address().port}`;}

test('safe API health endpoint reports service and database connection state',async t=>{
  const base=await serve(t,createApp({databaseConnector:async()=>({readyState:1})}));
  for(const path of ['/api','/api/health']){const response=await fetch(base+path);assert.equal(response.status,200);assert.deepEqual(await response.json(),{status:'ok',service:'available',database:'connected'});}
});

test('API health returns sanitized 503 when the configured database connection fails',async t=>{
  const previous=console.error,logged=[];console.error=(...args)=>logged.push(args);t.after(()=>{console.error=previous;});
  const failure=Object.assign(new Error('private connection details must not escape'),{name:'MongooseServerSelectionError',code:'SERVER_SELECTION_FAILED'}),base=await serve(t,createApp({databaseConnector:async()=>{throw failure;}}));
  const response=await fetch(base+'/api/health');assert.equal(response.status,503);const body=await response.json();assert.deepEqual(body,{status:'degraded',service:'available',database:'unavailable',category:'MONGODB_UNAVAILABLE'});assert.equal(JSON.stringify(body).includes('private connection details'),false);assert.equal(JSON.stringify(logged).includes('private connection details'),false);assert.equal(JSON.stringify(logged).includes('SERVER_SELECTION_FAILED'),false);assert.equal(JSON.stringify(logged).includes('MONGODB_UNAVAILABLE'),true);
});

test('health reports a disconnected state when the connection manager returns before ready',async t=>{
  const base=await serve(t,createApp({databaseConnector:async()=>({readyState:2})})),response=await fetch(base+'/api/health');assert.equal(response.status,503);assert.deepEqual(await response.json(),{status:'degraded',service:'available',database:'disconnected',category:'DATABASE_DISCONNECTED'});
});

test('CORS accepts exact trimmed Preview and Production origins and rejects unrelated origins',async t=>{
  const previous=process.env.CLIENT_ORIGIN;process.env.CLIENT_ORIGIN='https://preview.example.test, https://production.example.test';
  const base=await serve(t,createApp({databaseConnector:async()=>({readyState:1})}));t.after(()=>{if(previous===undefined)delete process.env.CLIENT_ORIGIN;else process.env.CLIENT_ORIGIN=previous;});
  for(const origin of ['https://preview.example.test','https://production.example.test']){const response=await fetch(base+'/api/health',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'GET'}});assert.equal(response.status,204);assert.equal(response.headers.get('access-control-allow-origin'),origin);}
  const rejected=await fetch(base+'/api/health',{method:'OPTIONS',headers:{Origin:'https://untrusted.example.test','Access-Control-Request-Method':'GET'}});assert.equal(rejected.headers.get('access-control-allow-origin'),null);
});

test('login API route is reachable and returns a safe authentication response when the DB is available',async t=>{
  const prior=User.findOne;User.findOne=()=>({select:async()=>null});const base=await serve(t,createApp({databaseConnector:async()=>({readyState:1})}));t.after(()=>{User.findOne=prior;});
  const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'missing@example.test',password:'test-password-only'})});assert.equal(response.status,401);assert.deepEqual(await response.json(),{error:'Email or password is incorrect'});
});
