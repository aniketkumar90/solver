import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import {createApp} from '../app.js';
import {User,Website,WebsiteEnvironment,WebsiteCredential,SystemLog} from '../models/index.js';
import {CredentialVaultError,decryptCredential,encryptCredential,readVaultKeyring,rewrapCredentialKey} from '../integrations/website-connectors/security/credential-vault.js';
import {resolveActiveCredentialSecret,rewrapWebsiteCredentialDataKey} from '../integrations/website-connectors/credential-service.js';
import {applyCredentialIndexes,inspectCredentialIndexData} from '../scripts/credential-index-migration.js';

const scope={owner:'65f000000000000000000001',websiteId:'SITE-A',environmentId:'ENV-A',integrationKey:'custom-rest',keyName:'primary-token'};
const key=()=>randomBytes(32).toString('base64');
const envFor=(version='v1',material=key())=>({CREDENTIAL_VAULT_KEYRING:JSON.stringify({[version]:material}),CREDENTIAL_VAULT_ACTIVE_KEY_VERSION:version});
async function withServer(app,fn){const server=createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{return await fn(`http://127.0.0.1:${server.address().port}`);}finally{await new Promise(resolve=>server.close(resolve));}}

test('credential vault encrypts and decrypts with AES-GCM envelope encryption and scoped AAD',()=>{
  const env=envFor(),value='unit-test-only-credential';
  const encrypted=encryptCredential(value,scope,{env});
  assert.equal(encrypted.algorithm,'A256GCM-ENVELOPE-v1');
  assert.notEqual(encrypted.ciphertext,value);
  assert.notEqual(encrypted.iv,encryptCredential(value,scope,{env}).iv);
  assert.equal(decryptCredential({...scope,...encrypted},scope,{env}),value);
  assert.throws(()=>decryptCredential({...scope,...encrypted},{...scope,websiteId:'SITE-B'},{env}),e=>e instanceof CredentialVaultError&&e.code==='CREDENTIAL_SCOPE_MISMATCH');
});

test('missing, malformed, and wrong encryption keys fail closed without raw crypto errors',()=>{
  assert.throws(()=>readVaultKeyring({}),e=>e.code==='VAULT_KEY_MISSING');
  assert.throws(()=>readVaultKeyring({CREDENTIAL_VAULT_KEYRING:'not-json',CREDENTIAL_VAULT_ACTIVE_KEY_VERSION:'v1'}),e=>e.code==='VAULT_KEY_INVALID');
  const encrypted=encryptCredential('test-only-value',scope,{env:envFor()});
  const wrongKey=envFor('v1');
  assert.throws(()=>decryptCredential({...scope,...encrypted},scope,{env:wrongKey}),e=>e.code==='CREDENTIAL_DECRYPTION_FAILED');
});

test('ciphertext and authentication-tag tampering are detected',()=>{
  const env=envFor(),encrypted=encryptCredential('test-only-value',scope,{env});
  const ciphertext=Buffer.from(encrypted.ciphertext,'base64');ciphertext[0]^=1;
  assert.throws(()=>decryptCredential({...scope,...encrypted,ciphertext:ciphertext.toString('base64')},scope,{env}),e=>e.code==='CREDENTIAL_DECRYPTION_FAILED');
  const tag=Buffer.from(encrypted.authTag,'base64');tag[0]^=1;
  assert.throws(()=>decryptCredential({...scope,...encrypted,authTag:tag.toString('base64')},scope,{env}),e=>e.code==='CREDENTIAL_DECRYPTION_FAILED');
});

test('key rotation rewraps the DEK under the active key without changing secret ciphertext',()=>{
  const oldKey=key(),newKey=key(),oldEnv=envFor('v1',oldKey),newEnv={CREDENTIAL_VAULT_KEYRING:JSON.stringify({v1:oldKey,v2:newKey}),CREDENTIAL_VAULT_ACTIVE_KEY_VERSION:'v2'};
  const encrypted=encryptCredential('rotation-test-only',scope,{env:oldEnv}),oldCiphertext=encrypted.ciphertext,rewrapped=rewrapCredentialKey(encrypted,scope,{env:newEnv});
  assert.notEqual(rewrapped.wrappedDataKey,encrypted.wrappedDataKey);
  assert.equal(rewrapped.keyVersion,'v2');
  assert.equal(encrypted.ciphertext,oldCiphertext);
  assert.equal(decryptCredential({...scope,...encrypted,...rewrapped},scope,{env:newEnv}),'rotation-test-only');
});

test('credential schema excludes ciphertext from default selection and requires encrypted fields for active records',async()=>{
  for(const field of ['ciphertext','iv','authTag','wrappedDataKey','wrappedDataKeyIv','wrappedDataKeyAuthTag'])assert.equal(WebsiteCredential.schema.path(field).options.select,false);
  assert.equal(WebsiteCredential.schema.path('value'),undefined);
  const indexes=WebsiteCredential.schema.indexes();assert.ok(indexes.some(([keys,options])=>keys.keyName===1&&options.unique&&Array.isArray(options.partialFilterExpression?.status?.$in)&&options.partialFilterExpression.status.$in.includes('active')&&options.partialFilterExpression.status.$in.includes('disabled')));
  const base={owner:new mongoose.Types.ObjectId(),websiteId:'SITE',environmentId:'ENV',credentialId:'cred-1',integrationKey:'custom-rest',keyName:'token',credentialType:'api_token',algorithm:'A256GCM-ENVELOPE-v1',keyVersion:'v1',createdBy:new mongoose.Types.ObjectId(),updatedBy:new mongoose.Types.ObjectId()};
  await assert.rejects(new WebsiteCredential(base).validate());
  await assert.doesNotReject(new WebsiteCredential({...base,status:'revoked'}).validate());
});

test('credential API is authenticated, tenant scoped, secret safe, and supports update, revoke, and delete',async t=>{
  const previous={JWT_SECRET:process.env.JWT_SECRET,CREDENTIAL_VAULT_KEYRING:process.env.CREDENTIAL_VAULT_KEYRING,CREDENTIAL_VAULT_ACTIVE_KEY_VERSION:process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION};
  const previousMethods={user:User.findById,website:Website.findOne,environment:WebsiteEnvironment.findOne,create:WebsiteCredential.create,find:WebsiteCredential.find,findOne:WebsiteCredential.findOne,findOneAndUpdate:WebsiteCredential.findOneAndUpdate,deleteOne:WebsiteCredential.deleteOne,log:SystemLog.create};
  t.after(()=>{
    for(const [name,value] of Object.entries(previous)){if(value===undefined)delete process.env[name];else process.env[name]=value;}
    User.findById=previousMethods.user;Website.findOne=previousMethods.website;WebsiteEnvironment.findOne=previousMethods.environment;
    WebsiteCredential.create=previousMethods.create;WebsiteCredential.find=previousMethods.find;WebsiteCredential.findOne=previousMethods.findOne;WebsiteCredential.findOneAndUpdate=previousMethods.findOneAndUpdate;WebsiteCredential.deleteOne=previousMethods.deleteOne;SystemLog.create=previousMethods.log;
  });
  process.env.JWT_SECRET='credential-vault-route-test-secret';Object.assign(process.env,envFor());
  const ownerId=new mongoose.Types.ObjectId(),otherId=new mongoose.Types.ObjectId(),viewerId=new mongoose.Types.ObjectId(),adminId=new mongoose.Types.ObjectId();
  const users=new Map([[String(ownerId),{_id:ownerId,name:'Manager',email:'manager@example.test',role:'website_manager',status:'active'}],[String(otherId),{_id:otherId,name:'Other',email:'other@example.test',role:'website_manager',status:'active'}],[String(viewerId),{_id:viewerId,name:'Viewer',email:'viewer@example.test',role:'viewer',status:'active'}],[String(adminId),{_id:adminId,name:'Admin',email:'admin@example.test',role:'super_admin',status:'active'}]]);
  User.findById=id=>({select:async()=>users.get(String(id))||null});
  const website={owner:ownerId,websiteId:'SITE-A',archivedAt:null,removedAt:null};
  Website.findOne=filter=>Promise.resolve(String(filter.websiteId)==='SITE-A'&&(!filter.owner||String(filter.owner)===String(ownerId))?website:null);
  WebsiteEnvironment.findOne=filter=>({lean:async()=>String(filter.owner)===String(ownerId)&&filter.websiteId==='SITE-A'&&filter.environmentId==='ENV-A'?{owner:ownerId,websiteId:'SITE-A',environmentId:'ENV-A',environmentKey:'production',status:'enabled'}:null});
  const rows=[];let auditRows=[];
  const matchesFilter=(row,filter)=>Object.entries(filter).every(([key,value])=>value&&typeof value==='object'&&Array.isArray(value.$in)?value.$in.includes(row[key]):String(row[key])===String(value));
  WebsiteCredential.create=async value=>{const record={...value,createdAt:new Date(),updatedAt:new Date()};rows.push(record);return record;};
  WebsiteCredential.find=filter=>({select(){return this;},sort(){return this;},lean:async()=>rows.filter(row=>matchesFilter(row,filter)).map(row=>({...row}))});
  WebsiteCredential.findOne=filter=>({lean:async()=>rows.find(row=>matchesFilter(row,filter))||null});
  WebsiteCredential.findOneAndUpdate=async(filter,update)=>{const row=rows.find(item=>matchesFilter(item,filter));if(!row)return null;Object.assign(row,update.$set||{});for(const field of Object.keys(update.$unset||{}))delete row[field];return row;};
  WebsiteCredential.deleteOne=async filter=>{const index=rows.findIndex(row=>matchesFilter(row,filter));if(index<0)return{deletedCount:0};rows.splice(index,1);return{deletedCount:1};};
  SystemLog.create=async event=>{auditRows.push(event);return event;};
  const tokenFor=user=>jwt.sign({sub:String(user._id)},process.env.JWT_SECRET,{expiresIn:'2m'});
  const owner=users.get(String(ownerId)),other=users.get(String(otherId)),viewer=users.get(String(viewerId));
  const app=createApp({databaseConnector:async()=>({readyState:1})});
  await withServer(app,async base=>{
    const route=`${base}/api/websites/SITE-A/environments/ENV-A/credentials`;
    const missingAuth=await fetch(route,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(missingAuth.status,401);
    const viewerWrite=await fetch(route,{method:'POST',headers:{authorization:`Bearer ${tokenFor(viewer)}`,'content-type':'application/json'},body:JSON.stringify({integrationKey:'custom-rest',keyName:'token',credentialType:'api_token',value:'unit-test-secret'})});assert.equal(viewerWrite.status,403);
    const otherTenant=await fetch(route,{method:'POST',headers:{authorization:`Bearer ${tokenFor(other)}`,'content-type':'application/json'},body:JSON.stringify({integrationKey:'custom-rest',keyName:'token',credentialType:'api_token',value:'unit-test-secret'})});assert.equal(otherTenant.status,404);
    const configuredKeyring=process.env.CREDENTIAL_VAULT_KEYRING,configuredVersion=process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION;
    delete process.env.CREDENTIAL_VAULT_KEYRING;delete process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION;
    const failClosed=await fetch(route,{method:'POST',headers:{authorization:`Bearer ${tokenFor(owner)}`,'content-type':'application/json'},body:JSON.stringify({integrationKey:'custom-rest',keyName:'missing-key-test',credentialType:'api_token',value:'unit-test-secret'})});
    assert.equal(failClosed.status,503);assert.deepEqual(await failClosed.json(),{error:'Credential vault is not available.',code:'CREDENTIAL_VAULT_UNAVAILABLE'});assert.equal(rows.length,0);
    process.env.CREDENTIAL_VAULT_KEYRING=configuredKeyring;process.env.CREDENTIAL_VAULT_ACTIVE_KEY_VERSION=configuredVersion;
    const value='vault-route-test-secret-value';
    const created=await fetch(route,{method:'POST',headers:{authorization:`Bearer ${tokenFor(owner)}`,'content-type':'application/json'},body:JSON.stringify({integrationKey:'Custom-REST',keyName:'primary-token',credentialType:'api_token',value})});
    assert.equal(created.status,201);const createdBody=await created.json();assert.equal(createdBody.credential.masked,true);assert.equal(JSON.stringify(createdBody).includes(value),false);assert.equal(JSON.stringify(createdBody).includes('ciphertext'),false);
    const actualScope={...scope,owner:String(ownerId)};
    const stored=rows[0];assert.equal(Object.hasOwn(stored,'value'),false);assert.notEqual(stored.ciphertext,value);assert.equal(decryptCredential(stored,actualScope,{env:process.env}),value);
    const credentialId=createdBody.credential.credentialId;
    const listed=await fetch(route,{headers:{authorization:`Bearer ${tokenFor(owner)}`}});assert.equal(listed.status,200);const listBody=await listed.json();assert.equal(listBody.items.length,1);assert.equal(JSON.stringify(listBody).includes(value),false);assert.equal(JSON.stringify(listBody).includes('wrappedDataKey'),false);
    const viewerRead=await fetch(route,{headers:{authorization:`Bearer ${tokenFor(viewer)}`}});assert.equal(viewerRead.status,404);
    const updateValue='replacement-test-only-secret';
    const updated=await fetch(`${route}/${credentialId}`,{method:'PATCH',headers:{authorization:`Bearer ${tokenFor(owner)}`,'content-type':'application/json'},body:JSON.stringify({value:updateValue})});assert.equal(updated.status,200);assert.equal((await updated.json()).credential.credentialId,credentialId);assert.equal(decryptCredential(rows[0],actualScope,{env:process.env}),updateValue);
    const disabled=await fetch(`${route}/${credentialId}/disable`,{method:'POST',headers:{authorization:`Bearer ${tokenFor(owner)}`}});assert.equal(disabled.status,200);assert.equal((await disabled.json()).credential.status,'disabled');
    const enabled=await fetch(`${route}/${credentialId}/enable`,{method:'POST',headers:{authorization:`Bearer ${tokenFor(owner)}`}});assert.equal(enabled.status,200);assert.equal((await enabled.json()).credential.status,'active');
    const revoked=await fetch(`${route}/${credentialId}/revoke`,{method:'POST',headers:{authorization:`Bearer ${tokenFor(owner)}`}});assert.equal(revoked.status,200);assert.equal((await revoked.json()).credential.status,'revoked');assert.equal(Object.hasOwn(rows[0],'ciphertext'),false);assert.equal(Object.hasOwn(rows[0],'wrappedDataKey'),false);
    const deleted=await fetch(`${route}/${credentialId}`,{method:'DELETE',headers:{authorization:`Bearer ${tokenFor(owner)}`}});assert.equal(deleted.status,200);assert.equal(rows.length,0);assert.ok(auditRows.some(item=>item.action==='credential_vault.created'));assert.ok(auditRows.some(item=>item.action==='credential_vault.disabled'));assert.ok(auditRows.some(item=>item.action==='credential_vault.enabled'));assert.ok(auditRows.some(item=>item.action==='credential_vault.revoked'));assert.equal(JSON.stringify(auditRows).includes(value),false);
  });
});

test('internal secret resolver only decrypts active scoped credentials and rewrapWebsiteCredentialDataKey rotates KEK',async()=>{
  const oldKey=key(),newKey=key(),oldEnv=envFor('v1',oldKey),newEnv={CREDENTIAL_VAULT_KEYRING:JSON.stringify({v1:oldKey,v2:newKey}),CREDENTIAL_VAULT_ACTIVE_KEY_VERSION:'v2'};
  const encrypted=encryptCredential('service-secret-value',scope,{env:oldEnv});
  const stored={...scope,...encrypted,credentialType:'api_token',status:'active'};
  const matches=(row,filter)=>Object.entries(filter).every(([k,v])=>v&&typeof v==='object'&&Array.isArray(v.$in)?v.$in.includes(row[k]):String(stored[k])===String(v));
  const fakeModel={
    findOne:filter=>({select:()=>({lean:async()=>matches(stored,filter)?{...stored}:null})}),
    findOneAndUpdate:async(filter,update)=>{if(!matches(stored,filter))return null;Object.assign(stored,update.$set);return{...stored};}
  };
  const resolved=await resolveActiveCredentialSecret({...scope,env:oldEnv,model:fakeModel});
  assert.equal(resolved.value,'service-secret-value');
  stored.status='disabled';
  assert.equal(await resolveActiveCredentialSecret({...scope,env:oldEnv,model:fakeModel}),null);
  stored.status='active';
  const rewrapped=await rewrapWebsiteCredentialDataKey({...scope,credentialId:stored.credentialId,actor:'65f000000000000000000002',env:newEnv,model:fakeModel});
  assert.equal(rewrapped.credentialId,stored.credentialId);
  assert.equal(stored.keyVersion,'v2');
  const resolvedAfter=await resolveActiveCredentialSecret({...scope,env:newEnv,model:fakeModel});
  assert.equal(resolvedAfter.value,'service-secret-value');
});

test('credential index migration blocks duplicates and requires explicit approval',async()=>{
  const docs=[
    {_id:'1',credentialId:'c1',owner:'o1',websiteId:'w1',environmentId:'e1',integrationKey:'custom-rest',keyName:'token',status:'active'},
    {_id:'2',credentialId:'c2',owner:'o1',websiteId:'w1',environmentId:'e1',integrationKey:'custom-rest',keyName:'token',status:'active'}
  ];
  const created=[];
  const fakeDb={collection:()=>({find:()=>({toArray:async()=>docs}),createIndex:async(keys,options)=>created.push({keys,options})})};
  const dupInspection=await inspectCredentialIndexData(fakeDb);
  assert.equal(dupInspection.safe,false);
  assert.equal(dupInspection.duplicateGroupCounts.scopedActiveKey,1);
  assert.equal((await applyCredentialIndexes(fakeDb,{inspection:dupInspection,approved:true,databaseConfirmed:true})).status,'blocked');
  docs.pop();
  const safeInspection=await inspectCredentialIndexData(fakeDb);
  assert.equal(safeInspection.safe,true);
  assert.equal((await applyCredentialIndexes(fakeDb,{inspection:safeInspection,approved:false,databaseConfirmed:true})).reason,'EXPLICIT_INDEX_APPROVAL_REQUIRED');
  const applied=await applyCredentialIndexes(fakeDb,{inspection:safeInspection,approved:true,databaseConfirmed:true});
  assert.equal(applied.status,'applied');
  assert.equal(created.length,3);
});
