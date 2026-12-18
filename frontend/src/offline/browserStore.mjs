import { generateIdentity, seal, unseal } from "./replica.mjs";

async function browserStorageStatus(request = false) {
  const storage = navigator.storage;
  if (!storage) return "unknown";
  try {
    const persisted = await (request ? storage.persist?.() : storage.persisted?.());
    return persisted === undefined ? "unknown" : persisted ? "persistent" : "best-effort";
  } catch { return "unknown"; }
}

function browserStore(onPeerChange) {
  const notifications = typeof BroadcastChannel === "function" ? new BroadcastChannel("smartkhata-offline-snapshot") : null;
  if (notifications) notifications.onmessage = ({ data }) => { if (data === "replica-changed") onPeerChange?.(); };
  const announce = () => notifications?.postMessage("replica-changed");
  const database = () => new Promise((resolve, reject) => {
    const request = indexedDB.open("smartkhata-offline-read", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("replica");
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Offline storage is in use."));
    request.onsuccess = () => resolve(request.result);
  });
  async function record(mode, work) {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const tx = mode === "readwrite" ? db.transaction("replica", mode, { durability: "strict" }) : db.transaction("replica", mode);
        tx.onabort = () => reject(tx.error);
        let request;
        try { request = work(tx.objectStore("replica")); }
        catch (error) { tx.abort(); reject(error); return; }
        tx.oncomplete = () => resolve(request.result);
      });
    } finally { db.close(); }
  }
  const save = (state) => record("readwrite", (db) => db.put(state, "active"));
  return {
    exclusive: (work) => navigator.locks.request("smartkhata-offline-replica", work),
    makeIdentity: generateIdentity,
    load: () => record("readonly", (db) => db.get("active")),
    async clear() { await record("readwrite", (db) => db.delete("active")); announce(); },
    save,
    async discard(state) {
      const { packed, meta, ...rest } = state;
      await save(rest);
      announce();
      return rest;
    },
    async read(state, key) {
      return JSON.parse(await unseal(key, state.packed, "offline-replica-v1"));
    },
    async publish(state, envelope, key) {
      const packed = await seal(key, JSON.stringify(envelope), "offline-replica-v1");
      await save({ ...state, packed });
      announce();
    },
  };
}

export { browserStore, browserStorageStatus };
