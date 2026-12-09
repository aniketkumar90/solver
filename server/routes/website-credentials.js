import {Router} from 'express';
import {z} from 'zod';
import {Website,WebsiteEnvironment,SystemLog} from '../models/index.js';
import {authenticate,allowRoles} from '../middleware/auth.js';
import {websiteAccessFilter} from '../integrations/website-connectors/security/access.js';
import {CredentialVaultError} from '../integrations/website-connectors/security/credential-vault.js';
import {createWebsiteCredential,deleteWebsiteCredential,disableWebsiteCredential,enableWebsiteCredential,listWebsiteCredentials,publicCredential,revokeWebsiteCredential,updateWebsiteCredential} from '../integrations/website-connectors/credential-service.js';

const router=Router();
const writeRoles=allowRoles('website_manager','super_admin');
const credentialType=z.enum(['api_token','api_key','oauth_access_token','oauth_refresh_token','client_secret','other']);
const keySchema=z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
const scopeSchema=z.object({integrationKey:keySchema.transform(value=>value.toLowerCase()), keyName:keySchema, credentialType, value:z.string().min(1).max(8192)}).strict();
const updateSchema=z.object({value:z.string().min(1).max(8192),credentialType:credentialType.optional()}).strict();

async function resolveEnvironment(req,res){
  const website=await Website.findOne({...websiteAccessFilter(req.user,req.params.websiteId),archivedAt:{$exists:false},removedAt:{$exists:false}});
  if(!website){res.status(404).json({error:'Website not found.'});return null;}
  const environment=await WebsiteEnvironment.findOne({owner:website.owner,websiteId:website.websiteId,environmentId:req.params.environmentId,status:{$ne:'removed'}}).lean();
  if(!environment){res.status(404).json({error:'Environment not found.'});return null;}
  return{website,environment};
}
function credentialFilter(req,website,environment){return{owner:website.owner,websiteId:website.websiteId,environmentId:environment.environmentId,credentialId:req.params.credentialId};}
async function audit(actor,website,environment,action,credential){
  await SystemLog.create({actor,action:`credential_vault.${action}`,targetType:'WebsiteCredential',targetId:credential.credentialId,details:{websiteId:website.websiteId,environmentId:environment.environmentId,integrationKey:credential.integrationKey,keyName:credential.keyName,credentialType:credential.credentialType,status:credential.status}});
}
function vaultFailure(error,res){
  if(error instanceof CredentialVaultError){
    const invalid=error.code==='CREDENTIAL_VALUE_INVALID';
    return res.status(invalid?400:503).json({error:invalid?'Credential value is invalid.':'Credential vault is not available.',code:invalid?'INVALID_CREDENTIAL':'CREDENTIAL_VAULT_UNAVAILABLE'});
  }
  if(error?.code===11000)return res.status(409).json({error:'An active credential with this name already exists for this integration and environment.'});
  throw error;
}

router.get('/websites/:websiteId/environments/:environmentId/credentials',authenticate,async(req,res,next)=>{
  try{const scope=await resolveEnvironment(req,res);if(!scope)return;const items=await listWebsiteCredentials({owner:scope.website.owner,websiteId:scope.website.websiteId,environmentId:scope.environment.environmentId});res.json({items});}catch(error){try{vaultFailure(error,res);}catch(e){next(e);}}
});
router.post('/websites/:websiteId/environments/:environmentId/credentials',authenticate,writeRoles,async(req,res,next)=>{
  try{const scope=await resolveEnvironment(req,res);if(!scope)return;const input=scopeSchema.parse(req.body);const credential=await createWebsiteCredential({owner:scope.website.owner,websiteId:scope.website.websiteId,environmentId:scope.environment.environmentId,...input,actor:req.user._id});await audit(req.user._id,scope.website,scope.environment,'created',credential);res.status(201).json({credential});}catch(error){try{vaultFailure(error,res);}catch(e){next(e);}}
});
router.patch('/websites/:websiteId/environments/:environmentId/credentials/:credentialId',authenticate,writeRoles,async(req,res,next)=>{
  try{const scope=await resolveEnvironment(req,res);if(!scope)return;const input=updateSchema.parse(req.body);const credential=await updateWebsiteCredential({...credentialFilter(req,scope.website,scope.environment),...input,actor:req.user._id});if(!credential)return res.status(404).json({error:'Active credential not found.'});await audit(req.user._id,scope.website,scope.environment,'updated',credential);res.json({credential});}catch(error){try{vaultFailure(error,res);}catch(e){next(e);}}
});
router.post('/websites/:websiteId/environments/:environmentId/credentials/:credentialId/rotate',authenticate,writeRoles,async(req,res,next)=>{
  try{const scope=await resolveEnvironment(req,res);if(!scope)return;const input=updateSchema.parse(req.body);const credential=await updateWebsiteCredential({...credentialFilter(req,scope.website,scope.environment),...input,actor:req.user._id});if(!credential)return res.status(404).json({error:'Active credential not found.'});await audit(req.user._id,scope.website,scope.environment,'rotated',credential);res.json({credential});}catch(error){try{vaultFailure(error,res);}catch(e){next(e);}}
});
router.post('/websites/:websiteId/environments/:environmentId/credentials/:credentialId/disable',authenticate,writeRoles,async(req,res,next)=>{
  try{const scope=await resolveEnvironment(req,res);if(!scope)return;const credential=await disableWebsiteCredential({...credentialFilter(req,scope.website,scope.environment),actor:req.user._id});if(!credential)return res.status(404).json({error:'Active credential not found.'});await audit(req.user._id,scope.website,scope.environment,'disabled',credential);res.json({credential});}catch(error){try{vaultFailure(error,res);}catch(e){next(e);}}
});
router.post('/websites/:websiteId/environments/:environmentId/credentials/:credentialId/enable',authenticate,writeRoles,async(req,res,next)=>{
  try{const scope=await resolveEnvironment(req,res);if(!scope)return;const credential=await enableWebsiteCredential({...credentialFilter(req,scope.website,scope.environment),actor:req.user._id});if(!credential)return res.status(404).json({error:'Disabled credential not found.'});await audit(req.user._id,scope.website,scope.environment,'enabled',credential);res.json({credential});}catch(error){try{vaultFailure(error,res);}catch(e){next(e);}}
});
router.post('/websites/:websiteId/environments/:environmentId/credentials/:credentialId/revoke',authenticate,writeRoles,async(req,res,next)=>{
  try{const scope=await resolveEnvironment(req,res);if(!scope)return;const credential=await revokeWebsiteCredential({...credentialFilter(req,scope.website,scope.environment),actor:req.user._id});if(!credential)return res.status(404).json({error:'Active or disabled credential not found.'});await audit(req.user._id,scope.website,scope.environment,'revoked',credential);res.json({credential});}catch(error){try{vaultFailure(error,res);}catch(e){next(e);}}
});
router.delete('/websites/:websiteId/environments/:environmentId/credentials/:credentialId',authenticate,writeRoles,async(req,res,next)=>{
  try{const scope=await resolveEnvironment(req,res);if(!scope)return;const credential=await deleteWebsiteCredential(credentialFilter(req,scope.website,scope.environment));if(!credential)return res.status(404).json({error:'Credential not found.'});await audit(req.user._id,scope.website,scope.environment,'deleted',credential);res.json({deleted:true,credential:publicCredential(credential)});}catch(error){try{vaultFailure(error,res);}catch(e){next(e);}}
});

export default router;
