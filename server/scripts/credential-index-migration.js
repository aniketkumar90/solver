export const credentialIndexes = [
  ['websitecredentials', { credentialId: 1 }, { name: 'credentialId_1', unique: true }],
  [
    'websitecredentials',
    { owner: 1, websiteId: 1, environmentId: 1, integrationKey: 1, keyName: 1 },
    { unique: true, name: 'credential_scope_key_1', partialFilterExpression: { status: { $in: ['active', 'disabled'] } } }
  ],
  ['websitecredentials', { owner: 1, websiteId: 1, environmentId: 1, status: 1 }, { name: 'credential_scope_status_1' }]
];


function duplicates(rows, keyOf, idOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(idOf(row));
  }
  return [...groups.values()].filter(ids => ids.length > 1);
}

export async function inspectCredentialIndexData(db) {
  const rows = await db
    .collection('websitecredentials')
    .find({}, { projection: { _id: 1, credentialId: 1, owner: 1, websiteId: 1, environmentId: 1, integrationKey: 1, keyName: 1, status: 1 } })
    .toArray();
  const nonRevoked = rows.filter(row => row.status === 'active' || row.status === 'disabled');
  const duplicateGroups = {
    credentialId: duplicates(rows, row => String(row.credentialId || ''), row => String(row._id)),
    scopedActiveKey: duplicates(
      nonRevoked,
      row => `${row.owner}\0${row.websiteId}\0${row.environmentId}\0${String(row.integrationKey || '').toLowerCase()}\0${String(row.keyName || '').trim()}`,
      row => row.credentialId || String(row._id)
    )
  };
  return {
    safe: !Object.values(duplicateGroups).some(groups => groups.length > 0),
    recordCount: rows.length,
    activeOrDisabledCount: nonRevoked.length,
    duplicateGroupCounts: Object.fromEntries(Object.entries(duplicateGroups).map(([key, value]) => [key, value.length])),
    duplicateRecordIds: Object.fromEntries(Object.entries(duplicateGroups).filter(([, value]) => value.length > 0).map(([key, value]) => [key, [...new Set(value.flat())]]))
  };
}

export async function applyCredentialIndexes(db, { inspection, approved = false, databaseConfirmed = false } = {}) {
  if (!inspection?.safe) return { status: 'blocked', changesApplied: false, reason: 'DUPLICATE_CREDENTIALS_FOUND' };
  if (!approved) return { status: 'blocked', changesApplied: false, reason: 'EXPLICIT_INDEX_APPROVAL_REQUIRED' };
  if (!databaseConfirmed) return { status: 'blocked', changesApplied: false, reason: 'DATABASE_IDENTITY_CONFIRMATION_REQUIRED' };
  const currentInspection = await inspectCredentialIndexData(db);
  if (!currentInspection.safe) return { status: 'blocked', changesApplied: false, reason: 'DUPLICATE_CREDENTIALS_FOUND' };
  for (const [collection, keys, options] of credentialIndexes) {
    await db.collection(collection).createIndex(keys, options);
  }
  return { status: 'applied', changesApplied: true, indexesCreated: credentialIndexes.map(([, , options]) => options.name) };
}
