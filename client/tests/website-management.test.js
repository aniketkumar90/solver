import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('website management UI exposes environment CRUD, verification status, and safe confirmation flows',async()=>{
  const app=await read('../src/App.jsx');
  for(const contract of [
    'function WebsiteEnvironmentManager',
    'Save and verify',
    'Last checked:',
    'Delete environment confirmation',
    'confirmation}}',
    'Production',
    'function WebsiteProfileControls',
    'Edit website details',
    'Archive website',
    'Remove from SOLVER',
    'Website domain removal confirmation',
    'Pending setup jobs to cancel',
    'inactive={Boolean(w.archivedAt||w.removedAt)}',
    'disabled={!!busy||!!w.archivedAt||!!w.removedAt}'
  ])assert.ok(app.includes(contract),`missing UI contract: ${contract}`);
});

test('website list provides lifecycle filters, pagination, loading and recoverable error states',async()=>{
  const list=await read('../src/WebsiteList.jsx');
  for(const contract of [
    "state==='active'",
    "state==='archived'",
    'admin&&<option value="removed">Removed</option>',
    'aria-label="Website lifecycle filter"',
    'Loading websites',
    'Unable to load websites.',
    'Previous',
    'Next',
    'Restore'
  ])assert.ok(list.includes(contract),`missing list contract: ${contract}`);
});
