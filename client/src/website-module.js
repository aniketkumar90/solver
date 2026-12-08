export function setupResumeStorageKey(userId) {
  return `solver:website-setup:${String(userId || 'unknown')}`;
}

export function setupDraftStorageKey(userId) {
  return `${setupResumeStorageKey(userId)}:draft`;
}

export function readSetupResume(storage, key) {
  try {
    const value = JSON.parse(storage.getItem(key) || 'null');
    if (!value || typeof value.websiteId !== 'string' || !/^[a-z0-9_-]{1,120}$/i.test(value.websiteId.trim())) return null;
    return { websiteId: value.websiteId, step: 5 };
  } catch {
    return null;
  }
}

export function saveSetupResume(storage, key, websiteId) {
  if (typeof websiteId !== 'string' || !/^[a-z0-9_-]{1,120}$/i.test(websiteId.trim())) return false;
  try {
    storage.setItem(key, JSON.stringify({ websiteId: websiteId.trim(), step: 5 }));
    return true;
  } catch {
    return false;
  }
}

export function clearSetupResume(storage, key) {
  try {
    storage.removeItem(key);
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }
}

export function readSetupDraft(storage, key) {
  try {
    const value = JSON.parse(storage.getItem(key) || 'null');
    const form=value?.form,profile=form?.technologyProfile;
    if (!value || typeof value.requestKey !== 'string' || value.requestKey.length>120 || !form || typeof form.name!=='string' || typeof form.url!=='string' || typeof form.description!=='string' || !profile || typeof profile!=='object' || Array.isArray(profile)) return null;
    return { requestKey: value.requestKey, form: value.form, step: Number.isInteger(value.step) ? Math.min(4, Math.max(0, value.step)) : 0, saveLocked: Boolean(value.saveLocked) };
  } catch {
    return null;
  }
}

export function saveSetupDraft(storage, key, draft) {
  if (!draft?.requestKey || !draft?.form || typeof draft.form !== 'object') return false;
  try {
    storage.setItem(key, JSON.stringify({ requestKey: draft.requestKey, form: draft.form, step: draft.step, saveLocked: Boolean(draft.saveLocked) }));
    return true;
  } catch {
    return false;
  }
}

export function clearSetupDraft(storage, key) {
  try {
    storage.removeItem(key);
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }
}

export function environmentDisplayStatus(environment = {}) {
  if (environment.status === 'removed' || environment.removedAt) return 'removed';
  if (environment.status !== 'enabled') return 'disabled';
  if (environment.connectionStatus === 'failed') return 'failed';
  if (environment.connectionStatus === 'connected' && environment.lastVerifiedAt) return 'verified';
  return 'pending';
}

export function createLatestRequestGuard() {
  let generation = 0;
  return {
    begin() {
      generation += 1;
      return generation;
    },
    isCurrent(requestId) {
      return requestId === generation;
    },
    invalidate() {
      generation += 1;
    }
  };
}
