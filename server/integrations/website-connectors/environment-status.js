export function environmentDisplayStatus(environment = {}) {
  if (environment.status === 'removed' || environment.removedAt) return 'removed';
  if (environment.status !== 'enabled') return 'disabled';
  if (environment.connectionStatus === 'failed') return 'failed';
  if (environment.connectionStatus === 'connected' && environment.lastVerifiedAt) return 'verified';
  return 'pending';
}

export function publicEnvironment(environment) {
  if (!environment) return environment;
  const value = typeof environment.toObject === 'function' ? environment.toObject() : { ...environment };
  const displayStatus = environmentDisplayStatus(value);
  return {
    ...value,
    displayStatus,
    ...(value.status === 'disabled' ? { connectionStatus: 'disconnected' } : {})
  };
}
