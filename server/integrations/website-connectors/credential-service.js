import {randomUUID} from 'node:crypto';
import {WebsiteCredential} from '../../models/index.js';
import {CredentialVaultError,decryptCredential,encryptCredential,rewrapCredentialKey} from './security/credential-vault.js';

const storedFields=['credentialId','owner','websiteId','environmentId','integrationKey','keyName','credentialType','algorithm','ciphertext','iv','authTag','wrappedDataKey','wrappedDataKeyIv','wrappedDataKeyAuthTag','keyVersion','status','createdBy','updatedBy','createdAt','updatedAt','disabledAt','revokedAt','lastRotatedAt'];
export function credentialScope({owner,websiteId,environmentId,integrationKey,keyName}){return{owner:String(owner),websiteId:String(websiteId),environmentId:String(environmentId),integrationKey:String(integrationKey).toLowerCase(),keyName:String(keyName).trim()};}
export function publicCredential(record){if(!record)return null;const item=typeof record.toObject==='function'?record.toObject():record;return{credentialId:item.credentialId,environmentId:item.environmentId,integrationKey:item.integrationKey,keyName:item.keyName,credentialType:item.credentialType,status:item.status,masked:true,createdAt:item.createdAt,updatedAt:item.updatedAt,disabledAt:item.disabledAt||null,revokedAt:item.revokedAt||null,lastRotatedAt:item.lastRotatedAt||null};}
function encryptedFields(value,scope,env,credentialId){const encoded=encryptCredential(value,scope,{env,...(credentialId?{credentialId}:{})});const {credentialId:encodedId,...fields}=encoded;return{credentialId:encodedId,...fields};}

export async function createWebsiteCredential({owner,websiteId,environmentId,integrationKey,keyName,credentialType,value,actor,env=process.env,model=WebsiteCredential}){
  const scope=credentialScope({owner,websiteId,environmentId,integrationKey,keyName}),encrypted=encryptedFields(value,scope,env);
  const record=await model.create({...scope,...encrypted,credentialType,status:'active',createdBy:actor,updatedBy:actor});
  return publicCredential(record);
}

export async function listWebsiteCredentials({owner,websiteId,environmentId,integrationKey,model=WebsiteCredential}){
  const filter={owner,websiteId,environmentId};
  if(integrationKey)filter.integrationKey=String(integrationKey).toLowerCase();
  const records=await model.find(filter).select(storedFields.filter(field=>!['ciphertext','iv','authTag','wrappedDataKey','wrappedDataKeyIv','wrappedDataKeyAuthTag'].includes(field)).join(' ')).sort({createdAt:-1}).lean();
  return records.map(publicCredential);
}

export async function updateWebsiteCredential({owner,websiteId,environmentId,credentialId,value,credentialType,actor,env=process.env,model=WebsiteCredential}){
  const current=await model.findOne({owner,websiteId,environmentId,credentialId,status:{$in:['active','disabled']}}).lean();
  if(!current)return null;
  const scope=credentialScope(current),encrypted=encryptedFields(value,scope,env,current.credentialId);
  const record=await model.findOneAndUpdate({owner,websiteId,environmentId,credentialId,status:{$in:['active','disabled']}},{$set:{...encrypted,credentialType:credentialType||current.credentialType,updatedBy:actor,lastRotatedAt:new Date()}},{new:true,runValidators:true});
  return publicCredential(record);
}

export async function disableWebsiteCredential({owner,websiteId,environmentId,credentialId,actor,model=WebsiteCredential}){
  const record=await model.findOneAndUpdate({owner,websiteId,environmentId,credentialId,status:'active'},{$set:{status:'disabled',disabledAt:new Date(),updatedBy:actor}},{new:true,runValidators:true});
  return publicCredential(record);
}

export async function enableWebsiteCredential({owner,websiteId,environmentId,credentialId,actor,model=WebsiteCredential}){
  const record=await model.findOneAndUpdate({owner,websiteId,environmentId,credentialId,status:'disabled'},{$set:{status:'active',updatedBy:actor},$unset:{disabledAt:1}},{new:true,runValidators:true});
  return publicCredential(record);
}

export async function revokeWebsiteCredential({owner,websiteId,environmentId,credentialId,actor,model=WebsiteCredential}){
  const record=await model.findOneAndUpdate({owner,websiteId,environmentId,credentialId,status:{$in:['active','disabled']}},{$set:{status:'revoked',revokedAt:new Date(),updatedBy:actor},$unset:{ciphertext:1,iv:1,authTag:1,wrappedDataKey:1,wrappedDataKeyIv:1,wrappedDataKeyAuthTag:1}},{new:true,runValidators:true});
  return publicCredential(record);
}

export async function rewrapWebsiteCredentialDataKey({owner,websiteId,environmentId,credentialId,actor,env=process.env,model=WebsiteCredential}){
  const query=model.findOne({owner,websiteId,environmentId,credentialId,status:{$in:['active','disabled']}});
  const current=await query.select('+ciphertext +iv +authTag +wrappedDataKey +wrappedDataKeyIv +wrappedDataKeyAuthTag').lean();
  if(!current)return null;
  const scope=credentialScope(current),wrapped=rewrapCredentialKey(current,scope,{env});
  const record=await model.findOneAndUpdate({owner,websiteId,environmentId,credentialId,status:{$in:['active','disabled']},keyVersion:current.keyVersion},{$set:{...wrapped,updatedBy:actor}},{new:true});
  return publicCredential(record);
}

// Internal backend-only secret resolver for authorized connectors. Never expose via API.
export async function resolveActiveCredentialSecret({owner,websiteId,environmentId,integrationKey,keyName,env=process.env,model=WebsiteCredential}){
  const expectedScope=credentialScope({owner,websiteId,environmentId,integrationKey,keyName});
  const query=model.findOne({owner,websiteId,environmentId,integrationKey:expectedScope.integrationKey,keyName:expectedScope.keyName,status:'active'});
  const current=await query.select('+ciphertext +iv +authTag +wrappedDataKey +wrappedDataKeyIv +wrappedDataKeyAuthTag').lean();
  if(!current)return null;
  if(current.status!=='active')throw new CredentialVaultError('CREDENTIAL_NOT_ACTIVE','Credential is not active.');
  const value=decryptCredential(current,expectedScope,{env});
  return{credentialId:current.credentialId,integrationKey:current.integrationKey,keyName:current.keyName,credentialType:current.credentialType,keyVersion:current.keyVersion,value};
}

export async function deleteWebsiteCredential({owner,websiteId,environmentId,credentialId,model=WebsiteCredential}){
  const filter={owner,websiteId,environmentId,credentialId},record=await model.findOne(filter).lean();
  if(!record)return null;
  await model.deleteOne(filter);
  return publicCredential(record);
}

export function newCredentialId(){return randomUUID();}
