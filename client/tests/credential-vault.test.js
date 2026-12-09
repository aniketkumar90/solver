import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('credential vault UI labels stored secrets as unverified and never reveals values', () => {
  const source = fs.readFileSync(new URL('../src/CredentialVault.jsx', import.meta.url), 'utf8');
  assert.match(source, /Stored · unverified/);
  assert.match(source, /type="password"/);
  assert.match(source, /autoComplete="new-password"/);
  assert.equal(source.includes('window.prompt'), false);
  assert.match(source, /disable/);
  assert.match(source, /enable/);
  assert.match(source, /revoke/);
});
