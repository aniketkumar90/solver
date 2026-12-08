import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectWebsiteIndexData,applyWebsiteIndexes} from '../scripts/website-index-migration.js';

function fakeDb(data){let writes=0;return{data,get writes(){return writes;},collection(name){return{find(filter={}){const rows=data[name]||[];return{toArray:async()=>rows.filter(row=>!filter.setupTaskId||typeof row.setupTaskId==='string')};},updateOne:async(filter,update)=>{writes++;const row=(data[name]||[]).find(item=>String(item._id)===String(filter._id));if(row)Object.assign(row,update.$set);},createIndex:async()=>{writes++;}};}};}

test('migration check identifies normalized owner URL duplicates without writing',async()=>{
  const db=fakeDb({websites:[{_id:'1',websiteId:'A',owner:'owner-1',url:'https://example.test'},{_id:'2',websiteId:'B',owner:'owner-1',url:'https://example.test/'}]});
  const inspection=await inspectWebsiteIndexData(db);assert.equal(inspection.safe,false);assert.equal(inspection.duplicateGroupCounts.normalizedOwnerUrl,1);assert.equal(db.writes,0);
  const result=await applyWebsiteIndexes(db,{inspection,approved:true,productionConfirmed:true});assert.equal(result.status,'blocked');assert.equal(db.writes,0);
});

test('migration blocks duplicate enabled environment URLs within a website without writing',async()=>{
  const db=fakeDb({websiteenvironments:[{_id:'env-1',owner:'owner-1',websiteId:'A',environmentId:'P',environmentKey:'production',url:'https://example.test',status:'enabled'},{_id:'env-2',owner:'owner-1',websiteId:'A',environmentId:'S',environmentKey:'staging',url:'https://example.test/',status:'enabled'}]});
  const inspection=await inspectWebsiteIndexData(db);assert.equal(inspection.safe,false);assert.equal(inspection.duplicateGroupCounts.enabledEnvironmentUrl,1);assert.equal(db.writes,0);
  const result=await applyWebsiteIndexes(db,{inspection,approved:true,productionConfirmed:true});assert.equal(result.status,'blocked');assert.equal(result.reason,'DUPLICATES_OR_INVALID_URLS');assert.equal(db.writes,0);
});

test('migration does not write without explicit approval or database confirmation',async()=>{
  const db=fakeDb({websites:[{_id:'1',websiteId:'A',owner:'owner-1',url:'https://example.test/'}]});const inspection=await inspectWebsiteIndexData(db);
  assert.equal((await applyWebsiteIndexes(db,{inspection,approved:false,productionConfirmed:true})).reason,'EXPLICIT_INDEX_APPROVAL_REQUIRED');
  assert.equal((await applyWebsiteIndexes(db,{inspection,approved:true,productionConfirmed:false})).reason,'DATABASE_IDENTITY_CONFIRMATION_REQUIRED');assert.equal(db.writes,0);
});

test('migration repeats duplicate preflight immediately before writes',async()=>{
  const db=fakeDb({websites:[{_id:'1',websiteId:'A',owner:'owner-1',url:'https://example.test/'}]});const inspection=await inspectWebsiteIndexData(db);
  db.data.websites.push({_id:'2',websiteId:'B',owner:'owner-1',url:'https://example.test'});
  const result=await applyWebsiteIndexes(db,{inspection,approved:true,productionConfirmed:true});assert.equal(result.status,'blocked');assert.equal(result.changesApplied,false);assert.equal(db.writes,0);
});

test('explicit safe migration creates only declared indexes',async()=>{
  const db=fakeDb({websites:[{_id:'1',websiteId:'A',owner:'owner-1',url:'https://example.test/'}]});const inspection=await inspectWebsiteIndexData(db);
  const result=await applyWebsiteIndexes(db,{inspection,approved:true,productionConfirmed:true});assert.equal(result.status,'applied');assert.equal(db.writes,result.indexesCreated.length+1);assert.equal(db.data.websites[0].normalizedUrl,'https://example.test/');assert.equal(db.data.websites[0].owner,'owner-1');
});
