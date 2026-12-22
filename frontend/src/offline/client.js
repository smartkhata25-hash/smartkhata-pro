import { createReplica, offlineApi } from './replica.mjs';
import { browserStore } from './browserStore.mjs';

const disabled = Object.freeze({ enabled: false, offlinePostingEnabled: false });
const anchor = process.env.REACT_APP_OFFLINE_READ_PUBLIC_KEY;
export const isBrowserReadPilot = !window.smartKhataOfflineRead && window.isSecureContext &&
  Boolean(window.crypto?.subtle && window.indexedDB && navigator.locks && /^[\w-]{87}$/.test(anchor || ''));

function createClient() {
  const desktop = window.smartKhataOfflineRead;
  if (desktop) return Object.fromEntries(Object.keys(desktop).map((method) => [method, async (...args) => {
    const result = await desktop[method](...args);
    if (result?.error) throw Object.assign(new Error(result.error), { code: result.error, ...(result.reason && { reason: result.reason }),
      ...(result.details && { details: result.details }) });
    return result;
  }]));
  if (isBrowserReadPilot) {
    try {
      return createReplica({ platform: 'browser', anchor, api: offlineApi(process.env.REACT_APP_API_BASE_URL),
        store: browserStore(() => window.dispatchEvent(new Event('smartkhata-offline-read-invalidated'))) });
    } catch { /* Invalid addresses leave the pilot unavailable. */ }
  }
  return null;
}

export const offlineRead = createClient();
export const offlineStatus = () => offlineRead?.status() || Promise.resolve(disabled);

// UI entitlement comes from the existing authenticated /status response, never from local enrollment
// or the presence of a Windows writer. Keep it only for the authenticated session that verified it.
const entitlementEvent = 'smartkhata-offline-entitlement-changed';
const entitlementCacheKey = 'smartkhata-verified-offline-entitlement';
let verifiedEntitlement = restoreEntitlement();
let authorizationRequest = null;

function sessionIdentity() {
  try {
    const session = localStorage.getItem('token');
    const actorId = localStorage.getItem('userId');
    const user = JSON.parse(localStorage.getItem('user') || 'null');
    if (!session || !actorId || String(user?._id || '') !== actorId) return null;
    const tenantId = String(user.businessOwnerId || actorId);
    const parts = session.split('.');
    const signature = parts.length === 3 ? parts[2] : '';
    return { session, actorId, tenantId, signature, key: JSON.stringify([session, actorId, tenantId]) };
  } catch { return null; }
}

// Session storage survives a temporary offline reload. Bind the cached server decision to the
// actual actor, tenant and JWT signature; never duplicate the bearer token or use a device flag.
function storeEntitlement(identity, status) {
  try {
    if (!identity?.signature || !status) sessionStorage.removeItem(entitlementCacheKey);
    else sessionStorage.setItem(entitlementCacheKey, JSON.stringify({
      actorId: identity.actorId, tenantId: identity.tenantId, signature: identity.signature,
      status: { actorId: status.actorId, tenantId: status.tenantId, enabled: status.enabled,
        owner: status.owner, enrolled: status.enrolled, package: { read: status.package.read, expiresAt: status.package.expiresAt } },
    }));
  } catch { /* In-memory verification still works when session storage is unavailable. */ }
}

function matchesEntitlement(identity, status) {
  return status?.actorId === identity.actorId && status?.tenantId === identity.tenantId &&
    typeof status.enabled === 'boolean' && status.package?.read === status.enabled;
}

function restoreEntitlement() {
  try {
    const identity = sessionIdentity();
    const cached = JSON.parse(sessionStorage.getItem(entitlementCacheKey) || 'null');
    if (identity?.signature && cached?.signature === identity.signature && cached.actorId === identity.actorId &&
        cached.tenantId === identity.tenantId && matchesEntitlement(identity, cached.status)) {
      return { key: identity.key, status: cached.status };
    }
    sessionStorage.removeItem(entitlementCacheKey);
  } catch { /* An unknown or malformed decision grants no access. */ }
  return null;
}

export const getOfflineSessionKey = () => sessionIdentity()?.key || '';
export const getVerifiedOfflineEntitlement = () =>
  verifiedEntitlement?.key === getOfflineSessionKey() ? verifiedEntitlement.status : null;

const publishEntitlement = (identity, status) => {
  if (identity && identity.key !== getOfflineSessionKey()) return;
  verifiedEntitlement = identity && status ? { key: identity.key, status } : null;
  storeEntitlement(identity, status);
  window.dispatchEvent(new Event(entitlementEvent));
};

export function subscribeOfflineEntitlement(notify) {
  const changed = () => {
    const key = getOfflineSessionKey();
    if (verifiedEntitlement && verifiedEntitlement.key !== key) {
      verifiedEntitlement = null;
      storeEntitlement(null, null);
    }
    if (authorizationRequest && authorizationRequest.key !== key) authorizationRequest = null;
    notify();
  };
  const events = [entitlementEvent, 'storage', 'smartkhata-login-success', 'smartkhata-offline-read-changed'];
  events.forEach(event => window.addEventListener(event, changed));
  return () => events.forEach(event => window.removeEventListener(event, changed));
}

const temporaryFailure = (cause) =>
  ['NETWORK_TIMEOUT', 'NETWORK_UNREACHABLE', 'SERVER_FAILURE', 'RATE_LIMITED', 'OFFLINE_SERVICE_UNAVAILABLE']
    .some(reason => reason === cause?.reason || reason === cause?.code);

export async function authorizeOfflineAccess(session) {
  const identity = sessionIdentity();
  if (!identity || identity.session !== session) return null;
  if (authorizationRequest?.key === identity.key) return authorizationRequest.promise;
  if (verifiedEntitlement?.key !== identity.key) publishEntitlement(identity, null);
  const request = { key: identity.key };
  request.promise = Promise.resolve().then(async () => {
    if (authorizationRequest !== request || getOfflineSessionKey() !== identity.key) return null;
    let status;
    try {
      if (offlineRead) status = await offlineRead.authorize(session);
      else if (!window.smartKhataRuntime) status = await offlineApi(process.env.REACT_APP_API_BASE_URL)('/status', session);
      else return null;
      // The server supplies the actor, tenant and Super Admin-controlled package. Local status alone
      // has enabled:true even before enrollment, and must never grant this UI entitlement.
      const verified = matchesEntitlement(identity, status);
      if (authorizationRequest !== request || identity.key !== getOfflineSessionKey()) return null;
      publishEntitlement(identity, verified ? status : null);
      return status;
    } catch (cause) {
      if (authorizationRequest === request && !temporaryFailure(cause)) publishEntitlement(identity, null);
      throw cause;
    } finally {
      if (authorizationRequest === request) authorizationRequest = null;
    }
  });
  authorizationRequest = request;
  return request.promise;
}

export function noteOfflineAuthorizationFailure(cause, session) {
  const identity = sessionIdentity();
  if (identity?.session !== session || temporaryFailure(cause)) return;
  const reason = cause.reason || cause.code;
  if (reason === 'OFFLINE_NOT_ENABLED') {
    const previous = getVerifiedOfflineEntitlement();
    // The business entitlement has been explicitly switched off. Keep its verified registration
    // available only for the existing pending-batch recovery path.
    if (previous) publishEntitlement(identity, { ...previous, enabled: false, package: { ...previous.package, read: false } });
  } else if (['OFFLINE_READ_DISABLED', 'LOGIN_REQUIRED'].includes(reason)) {
    publishEntitlement(identity, null);
  }
}
// An expired or rejected online session only locks offline data. It never deletes the device registration,
// encrypted accounting data or pending entries: nothing can be used again without the owner's next verified
// sign-in. Only the explicit logout action removes the local registration (and that keeps unfinished financial work).
export async function endOfflineSession() {
  authorizationRequest = null;
  publishEntitlement(null, null);
  await window.smartKhataTradingReplica?.lock().catch(() => {});
  await offlineRead?.lock().catch(() => {});
  window.dispatchEvent(new Event('smartkhata-offline-read-changed'));
}

export async function clearOfflineRead() {
  authorizationRequest = null;
  publishEntitlement(null, null);
  await window.smartKhataTradingReplica?.lock().catch(() => {});
  if (!offlineRead) return;
  await offlineRead.lock().catch(() => {});
  await offlineRead.logout().catch(() => {});
  window.dispatchEvent(new Event('smartkhata-offline-read-changed'));
}
