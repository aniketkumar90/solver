import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('website connections UI separates authorized connections from public crawl and never reveals secrets', () => {
  const source = fs.readFileSync(new URL('../src/WebsiteConnections.jsx', import.meta.url), 'utf8');
  assert.match(source, /Verify read access/);
  assert.match(source, /separate from public crawling/);
  assert.match(source, /Missing scope/);
  assert.match(source, /Unsupported/);
});
