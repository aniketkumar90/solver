import { createHash } from 'node:crypto';

export function computeSnapshotHash(payload) {
  const canonical = JSON.stringify(payload, Object.keys(payload || {}).sort());
  return createHash('sha256').update(canonical).digest('hex');
}

export function computeFieldDiff(before = {}, after = {}) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const diff = [];
  for (const key of keys) {
    const prev = before?.[key] ?? null;
    const next = after?.[key];
    if (next === undefined) continue;
    if (JSON.stringify(prev) !== JSON.stringify(next)) {
      diff.push({ field: key, before: prev, after: next });
    }
  }
  return diff;
}
