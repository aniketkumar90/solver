import {tryNormalizeWebsiteUrl} from '../integrations/website-connectors/security/url-normalization.js';

export const websiteIndexes=[
  ['websites',{websiteId:1},{name:'websiteId_1',unique:true}],
  ['websites',{owner:1,url:1},{name:'owner_1_url_1',unique:true}],
  ['websites',{owner:1,normalizedUrl:1},{name:'owner_1_normalizedUrl_1',unique:true,partialFilterExpression:{normalizedUrl:{$type:'string'}}}],
  ['websites',{owner:1,creationKey:1},{name:'owner_1_creationKey_1',unique:true,partialFilterExpression:{creationKey:{$type:'string'}}}],
  ['websiteenvironments',{owner:1,websiteId:1,environmentKey:1},{name:'owner_1_websiteId_1_environmentKey_1',unique:true}],
  ['websiteenvironments',{owner:1,websiteId:1,environmentId:1},{name:'owner_1_websiteId_1_environmentId_1',unique:true}],
  ['websiteenvironments',{owner:1,websiteId:1,url:1},{name:'owner_1_websiteId_1_enabled_url_1',unique:true,partialFilterExpression:{status:'enabled'}}],
  ['websitesetuptasks',{taskId:1},{name:'taskId_1',unique:true}],
  ['websitesetuptasks',{owner:1,idempotencyKey:1},{name:'owner_1_idempotencyKey_1',unique:true}],
  ['websitesetuptasks',{owner:1,websiteId:1},{name:'owner_1_websiteId_1',unique:true}],
  ['websitesetuptasks',{status:1,nextAttemptAt:1,leaseUntil:1},{name:'status_1_nextAttemptAt_1_leaseUntil_1'}],
  ['websitediscoveries',{setupTaskId:1},{name:'setupTaskId_1',unique:true,partialFilterExpression:{setupTaskId:{$type:'string'}}}]
];
const duplicates=(rows,keyOf,idOf)=>{const groups=new Map();for(const row of rows){const key=keyOf(row);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(idOf(row));}return[...groups.values()].filter(ids=>ids.length>1);};
const read=(db,name,filter={},projection={})=>db.collection(name).find(filter,{projection}).toArray();

export async function inspectWebsiteIndexData(db){
  const websites=await read(db,'websites',{}, {_id:1,websiteId:1,owner:1,url:1,creationKey:1});let invalidWebsiteUrls=0;const normalized=[];
  for(const row of websites){const url=tryNormalizeWebsiteUrl(row.url);if(!url){invalidWebsiteUrls++;continue;}normalized.push({...row,normalizedUrl:url});}
  const environments=await read(db,'websiteenvironments',{}, {_id:1,owner:1,websiteId:1,environmentId:1,environmentKey:1,url:1,status:1});
  const tasks=await read(db,'websitesetuptasks',{}, {_id:1,taskId:1,owner:1,websiteId:1,idempotencyKey:1});
  const discoveries=await read(db,'websitediscoveries',{setupTaskId:{$type:'string'}},{_id:1,setupTaskId:1});
  const duplicateGroups={
    exactOwnerUrl:duplicates(websites,x=>`${x.owner}\0${x.url}`,x=>x.websiteId||String(x._id)),
    normalizedOwnerUrl:duplicates(normalized,x=>`${x.owner}\0${x.normalizedUrl}`,x=>x.websiteId||String(x._id)),
    creationKey:duplicates(websites.filter(x=>typeof x.creationKey==='string'),x=>`${x.owner}\0${x.creationKey}`,x=>x.websiteId||String(x._id)),
    environmentKey:duplicates(environments,x=>`${x.owner}\0${x.websiteId}\0${x.environmentKey}`,x=>`${x.websiteId}:${x.environmentKey}`),
    environmentId:duplicates(environments,x=>`${x.owner}\0${x.websiteId}\0${x.environmentId}`,x=>`${x.websiteId}:${x.environmentId}`),
    enabledEnvironmentUrl:duplicates(environments.filter(x=>x.status==='enabled'),x=>`${x.owner}\0${x.websiteId}\0${tryNormalizeWebsiteUrl(x.url)??x.url}`,x=>`${x.websiteId}:${x.environmentKey}`),
    taskId:duplicates(tasks,x=>String(x.taskId),x=>String(x._id)),
    taskIdempotency:duplicates(tasks,x=>`${x.owner}\0${x.idempotencyKey}`,x=>String(x.websiteId)),
    websiteTask:duplicates(tasks,x=>`${x.owner}\0${x.websiteId}`,x=>String(x.websiteId)),
    taskDiscovery:duplicates(discoveries,x=>x.setupTaskId,x=>String(x._id))
  };
  return{safe:invalidWebsiteUrls===0&&!Object.values(duplicateGroups).some(groups=>groups.length),invalidWebsiteUrls,recordCounts:{websites:websites.length,environments:environments.length,setupTasks:tasks.length,taskDiscoveries:discoveries.length},duplicateGroupCounts:Object.fromEntries(Object.entries(duplicateGroups).map(([key,value])=>[key,value.length])),duplicateRecordIds:Object.fromEntries(Object.entries(duplicateGroups).filter(([,value])=>value.length).map(([key,value])=>[key,[...new Set(value.flat())]]))};
}

export async function applyWebsiteIndexes(db,{inspection,approved=false,productionConfirmed=false}={}){
  if(!inspection?.safe)return{status:'blocked',changesApplied:false,reason:'DUPLICATES_OR_INVALID_URLS'};
  if(!approved)return{status:'blocked',changesApplied:false,reason:'EXPLICIT_INDEX_APPROVAL_REQUIRED'};
  if(!productionConfirmed)return{status:'blocked',changesApplied:false,reason:'DATABASE_IDENTITY_CONFIRMATION_REQUIRED'};
  const currentInspection=await inspectWebsiteIndexData(db);
  if(!currentInspection.safe)return{status:'blocked',changesApplied:false,reason:'DUPLICATES_OR_INVALID_URLS'};
  const websites=await read(db,'websites',{}, {_id:1,url:1});
  for(const website of websites){const normalizedUrl=tryNormalizeWebsiteUrl(website.url);if(!normalizedUrl)return{status:'blocked',changesApplied:false,reason:'INVALID_WEBSITE_URL'};await db.collection('websites').updateOne({_id:website._id},{$set:{normalizedUrl}});}
  for(const [collection,keys,options] of websiteIndexes)await db.collection(collection).createIndex(keys,options);
  return{status:'applied',changesApplied:true,indexesCreated:websiteIndexes.map(([,keys,options])=>options.name)};
}
