import { bytes, seal, unseal } from '../../offline/replica.mjs';

const purpose = 'smartkhata-personal-notebook-v1';
const empty = () => ({ notes: {}, pending: {} });
export const notebookId = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)),
  value => value.toString(16).padStart(2, '0')).join('');

export function createNotebookStore(session, identity) {
  const supported = Boolean(window.crypto?.subtle && window.indexedDB && navigator.locks);
  let key;
  let memory = empty();
  let operations = Promise.resolve();
  const record = async (mode, action) => {
    const db = await new Promise((resolve, reject) => {
      const request = window.indexedDB.open(purpose, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('records');
      request.onblocked = request.onerror = () => reject(request.error || new Error('Storage unavailable'));
      request.onsuccess = () => resolve(request.result);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('records', mode);
        const request = action(tx.objectStore('records'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || new Error('Storage unavailable'));
      });
    } finally { db.close(); }
  };
  const get = (name) => record('readonly', store => store.get(name));
  const put = (name, value) => record('readwrite', store => store.put(value, name));
  const importKey = raw => window.crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const sessionKey = async () => importKey(await window.crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(`${purpose}:session:${session}`)));
  const load = async () => {
    const entry = key && await get(identity);
    return entry ? JSON.parse(await unseal(key, entry, identity)) : memory;
  };
  const exclusive = (work) => {
    const result = operations.then(() => supported
      ? navigator.locks.request(`${purpose}:${identity}`, work) : work());
    operations = result.catch(() => {});
    return result;
  };
  return {
    get durable() { return Boolean(key); },
    get needsKey() { return supported && !key; },
    synchronize: (work) => supported ? navigator.locks.request(`${purpose}:${identity}:sync`, work) : work(),
    read: () => exclusive(async () => {
      if (supported && !key) {
        const wrapped = await get(`${identity}:key`);
        if (wrapped) {
          try { key = await importKey(bytes(await unseal(await sessionKey(), wrapped, identity))); }
          catch { /* A new login must unlock this user's notebook online. */ }
        }
      }
      return load();
    }),
    unlock: (secret) => exclusive(async () => {
      if (!supported || key) return;
      const unlocked = await importKey(bytes(secret));
      await put(`${identity}:key`, await seal(await sessionKey(), secret, identity));
      key = unlocked;
    }),
    change: (transform) => exclusive(async () => {
      const previous = await load();
      const next = transform(previous);
      if (next === previous) return previous;
      if (key) await put(identity, await seal(key, JSON.stringify(next), identity));
      memory = next;
      return next;
    }),
  };
}
