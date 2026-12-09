import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';

const ALGORITHM='A256GCM-ENVELOPE-v1';
const KEYRING_ENV='CREDENTIAL_VAULT_KEYRING';
const ACTIVE_VERSION_ENV='CREDENTIAL_VAULT_ACTIVE_KEY_VERSION';

export class CredentialVaultError extends Error {
  constructor(code,message='Credential vault is unavailable.') { super(message); this.name='CredentialVaultError'; this.code=code; }
}

function fail(code){throw new CredentialVaultError(code);}
function decodeKey(value){
  if(typeof value!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(value))fail('VAULT_KEY_INVALID');
  const bytes=Buffer.from(value,'base64');
  if(bytes.length!==32||bytes.toString('base64')!==value)fail('VAULT_KEY_INVALID');
  return bytes;
}
export function readVaultKeyring(env=process.env){
  const raw=env[KEYRING_ENV],activeVersion=env[ACTIVE_VERSION_ENV];
  if(!raw||!activeVersion)fail('VAULT_KEY_MISSING');
  let parsed;
  try{parsed=JSON.parse(raw);}catch{fail('VAULT_KEY_INVALID');}
  if(!parsed||Array.isArray(parsed)||typeof parsed!=='object'||!Object.keys(parsed).length)fail('VAULT_KEY_INVALID');
  const keys=new Map();
  for(const [version,value] of Object.entries(parsed)){
    if(!/^[A-Za-z0-9_-]{1,32}$/.test(version))fail('VAULT_KEY_INVALID');
    keys.set(version,decodeKey(value));
  }
  if(!keys.has(activeVersion))fail('VAULT_ACTIVE_KEY_VERSION_INVALID');
  return{keys,activeVersion};
}
function scopeParts(scope){
  const fields=['owner','websiteId','environmentId','integrationKey','keyName'];
  for(const field of fields)if(scope?.[field]===undefined||scope[field]===null||String(scope[field]).length===0)fail('VAULT_SCOPE_INVALID');
  return Object.fromEntries(fields.map(field=>[field,String(scope[field])]));
}
function aad(scope,purpose,version=''){return Buffer.from(JSON.stringify({service:'solver-credential-vault',format:1,purpose,keyVersion:version,...scopeParts(scope)}));}
function encryptGcm(key,plaintext,associatedData){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:16});
  cipher.setAAD(associatedData);
  const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  return{ciphertext:ciphertext.toString('base64'),iv:iv.toString('base64'),authTag:cipher.getAuthTag().toString('base64')};
}
function decryptGcm(key,encrypted,associatedData){
  try{
    const iv=Buffer.from(encrypted.iv,'base64'),tag=Buffer.from(encrypted.authTag,'base64'),ciphertext=Buffer.from(encrypted.ciphertext,'base64');
    if(iv.length!==12||tag.length!==16)fail('CREDENTIAL_DECRYPTION_FAILED');
    const decipher=createDecipheriv('aes-256-gcm',key,iv,{authTagLength:16});decipher.setAAD(associatedData);decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext),decipher.final()]);
  }catch(error){if(error instanceof CredentialVaultError)throw error;fail('CREDENTIAL_DECRYPTION_FAILED');}
}

export function encryptCredential(value,scope,{env=process.env,credentialId=randomUUID()}={}){
  if(typeof value!=='string'||value.length<1||Buffer.byteLength(value,'utf8')>8192)fail('CREDENTIAL_VALUE_INVALID');
  const normalizedScope=scopeParts(scope),{keys,activeVersion}=readVaultKeyring(env),dataKey=randomBytes(32),kek=keys.get(activeVersion);
  const plaintext=Buffer.from(value,'utf8');
  try{
    const secret=encryptGcm(dataKey,plaintext,aad(normalizedScope,'credential'));
    const wrapped=encryptGcm(kek,dataKey,aad(normalizedScope,'data-key',activeVersion));
    return{credentialId,algorithm:ALGORITHM,ciphertext:secret.ciphertext,iv:secret.iv,authTag:secret.authTag,wrappedDataKey:wrapped.ciphertext,wrappedDataKeyIv:wrapped.iv,wrappedDataKeyAuthTag:wrapped.authTag,keyVersion:activeVersion};
  }finally{plaintext.fill(0);dataKey.fill(0);}
}

function unwrapDataKey(encrypted,scope,keyring){
  if(encrypted?.algorithm!==ALGORITHM)fail('CREDENTIAL_FORMAT_UNSUPPORTED');
  const kek=keyring.keys.get(encrypted.keyVersion);if(!kek)fail('VAULT_KEY_VERSION_UNAVAILABLE');
  const dataKey=decryptGcm(kek,{ciphertext:encrypted.wrappedDataKey,iv:encrypted.wrappedDataKeyIv,authTag:encrypted.wrappedDataKeyAuthTag},aad(scope,'data-key',encrypted.keyVersion));
  if(dataKey.length!==32)fail('CREDENTIAL_DECRYPTION_FAILED');
  return dataKey;
}

// Call only after the request has passed tenant, website, environment, and role authorization.
export function decryptCredential(encrypted,expectedScope,{env=process.env}={}){
  const scope=scopeParts(expectedScope),storedScope=scopeParts(encrypted),{keys,activeVersion}=readVaultKeyring(env);
  for(const field of Object.keys(scope))if(scope[field]!==storedScope[field])fail('CREDENTIAL_SCOPE_MISMATCH');
  const dataKey=unwrapDataKey(encrypted,scope,{keys,activeVersion});let plaintext;
  try{plaintext=decryptGcm(dataKey,{ciphertext:encrypted.ciphertext,iv:encrypted.iv,authTag:encrypted.authTag},aad(scope,'credential'));return plaintext.toString('utf8');}
  finally{dataKey.fill(0);plaintext?.fill(0);}
}

// Rewrap the random data key under the active KEK without decrypting the stored secret.
export function rewrapCredentialKey(encrypted,scope,{env=process.env}={}){
  const normalizedScope=scopeParts(scope),{keys,activeVersion}=readVaultKeyring(env),dataKey=unwrapDataKey(encrypted,normalizedScope,{keys,activeVersion});
  try{
    const wrapped=encryptGcm(keys.get(activeVersion),dataKey,aad(normalizedScope,'data-key',activeVersion));
    return{wrappedDataKey:wrapped.ciphertext,wrappedDataKeyIv:wrapped.iv,wrappedDataKeyAuthTag:wrapped.authTag,keyVersion:activeVersion};
  }finally{dataKey.fill(0);}
}

export const CREDENTIAL_VAULT_ALGORITHM=ALGORITHM;
