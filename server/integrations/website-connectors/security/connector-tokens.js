import crypto from 'node:crypto';
export function createConnectorToken(){return `slv_${crypto.randomBytes(32).toString('base64url')}`;}
export function hashConnectorToken(token){return crypto.createHash('sha256').update(token,'utf8').digest('hex');}
export function compareToken(token,expectedHash){if(typeof token!=='string'||typeof expectedHash!=='string')return false;const actual=Buffer.from(hashConnectorToken(token),'hex');const expected=Buffer.from(expectedHash,'hex');return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected);}
export function connectorTokenMatches(record,token){return Boolean(record&&!record.revokedAt&&compareToken(token,record.tokenHash));}
