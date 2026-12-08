import test from 'node:test';
import assert from 'node:assert/strict';
import {environmentDisplayStatus,publicEnvironment} from '../integrations/website-connectors/environment-status.js';

test('disabled environments never expose a Verified connection state',()=>{
  const value=publicEnvironment({status:'disabled',connectionStatus:'connected',lastVerifiedAt:new Date(),verification:{checks:{accessibility:{status:'pass'}}}});
  assert.equal(value.displayStatus,'disabled');
  assert.equal(value.connectionStatus,'disconnected');
  assert.equal(value.verification.checks.accessibility.status,'pass');
});

test('enabled environments use pending, failed, and verified status consistently',()=>{
  assert.equal(environmentDisplayStatus({status:'enabled',connectionStatus:'pending'}),'pending');
  assert.equal(environmentDisplayStatus({status:'enabled',connectionStatus:'verification_required'}),'pending');
  assert.equal(environmentDisplayStatus({status:'enabled',connectionStatus:'failed',lastVerifiedAt:new Date()}),'failed');
  assert.equal(environmentDisplayStatus({status:'enabled',connectionStatus:'connected'}),'pending');
  assert.equal(environmentDisplayStatus({status:'enabled',connectionStatus:'connected',lastVerifiedAt:new Date()}),'verified');
  assert.equal(environmentDisplayStatus({status:'removed'}),'removed');
});
