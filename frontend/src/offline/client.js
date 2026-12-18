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
// An expired or rejected online session only locks offline data. It never deletes the device registration,
// encrypted accounting data or pending entries: nothing can be used again without the owner's next verified
// sign-in. Only the explicit logout action removes the local registration (and that keeps unfinished financial work).
export async function endOfflineSession() {
  await window.smartKhataTradingReplica?.lock().catch(() => {});
  await offlineRead?.lock().catch(() => {});
  window.dispatchEvent(new Event('smartkhata-offline-read-changed'));
}

export async function clearOfflineRead() {
  await window.smartKhataTradingReplica?.lock().catch(() => {});
  if (!offlineRead) return;
  await offlineRead.lock().catch(() => {});
  await offlineRead.logout().catch(() => {});
  window.dispatchEvent(new Event('smartkhata-offline-read-changed'));
}
