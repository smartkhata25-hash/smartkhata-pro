const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes, randomUUID, hkdfSync } = require("node:crypto");
const { localPath } = require("../backend/services/localDatabase");
const { openProtectedDatabase } = require("../backend/services/protectedDatabase");
const { generateIdentity, base64, bytes, seal, unseal } = require("../frontend/src/offline/replica.mjs");
const { withRuntimeKey } = require("./runtimeKey");

// Registered by the Windows accounting writer: resolves true while the device identity still keys unfinished financial work.
let financialGuard;
function guardFinancialWork(check) { financialGuard = check; }

function windowsReadStore(runtime, safeStorage) {
  const directory = localPath(path.join(runtime, "protected", "offline-read"));
  const file = path.join(directory, "state.dpapi");
  const remove = async (disk) => {
    if (disk && /^[a-f\d-]{36}$/.test(disk.id)) {
      const target = localPath(path.join(directory, `replica-${disk.id}`));
      if (path.dirname(target) === directory) await fs.rm(target, { recursive: true, force: true });
    }
  };

  async function load() {
    const info = await fs.lstat(file).catch((cause) => { if (cause.code !== "ENOENT") throw cause; });
    if (!info) return undefined;
    if (!info.isFile() || info.isSymbolicLink() || info.size > 65536) throw new Error("Offline device state is unavailable.");
    const { result } = await safeStorage.decryptStringAsync(await fs.readFile(file));
    const state = JSON.parse(result);
    const identity = state.identity;
    identity.privateKey = await crypto.subtle.importKey("pkcs8", bytes(identity.privateKey),
      { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
    return state;
  }

  async function save(state) {
    const encoded = base64(await crypto.subtle.exportKey("pkcs8", state.identity.privateKey));
    const sealed = await safeStorage.encryptStringAsync(JSON.stringify({ ...state, identity: { ...state.identity, privateKey: encoded } }));
    await fs.mkdir(localPath(directory), { recursive: true });
    const pending = path.join(directory, `${randomUUID()}.dpapi`);
    try {
      await fs.writeFile(pending, sealed, { flag: "wx", mode: 0o600, flush: true });
      await fs.rename(pending, localPath(file));
    } finally { await fs.rm(pending, { force: true }); }
  }

  async function withDatabase(state, disk, create, work) {
    const root = localPath(path.join(directory, `replica-${disk.id}`));
    const scope = { tenantId: state.binding.tenantId, installationId: `${state.identity.id}-${state.binding.actorId}` };
    return withRuntimeKey(runtime, safeStorage, (master) => {
      const rootKey = Buffer.from(hkdfSync("sha256", master, bytes(disk.secret), "offline read database", 32));
      const recovery = Buffer.from(hkdfSync("sha256", master, bytes(disk.secret), "offline read backup", 32));
      let db;
      try {
        db = openProtectedDatabase(path.join(root, "database"), { scope, rootKey, create });
        return work(db, recovery, root);
      } finally {
        db?.close();
        rootKey.fill(0);
        recovery.fill(0);
      }
    });
  }

  const freshDisk = () => ({ id: randomUUID(), secret: base64(randomBytes(32)) });
  const verify = (db, recoveryKey, root) => {
    const backup = db.createBackup(path.join(root, "backup"), recoveryKey);
    if (!db.securityReadiness({ backupDirectory: backup.directory, recoveryKey }).prerequisitesMet) throw new Error("Offline verification failed.");
  };

  return {
    // The whole state file is sealed with Windows DPAPI (current Windows user), so it may hold a random device key.
    deviceKeyProtection: safeStorage.isEncryptionAvailable?.() === false ? undefined : "dpapi",
    makeIdentity: () => generateIdentity(true), load, save,
    async preflight() {
      const disk = freshDisk();
      try {
        await withDatabase({ binding: { tenantId: "preflight", actorId: "preflight" }, identity: { id: "preflight" } }, disk, true, verify);
      } finally { await remove(disk); }
    },
    async read(state, key) {
      if (!state.disk) throw new Error("Offline snapshot is unavailable.");
      const payload = await withDatabase(state, state.disk, false, (db) => db.readRecord("snapshot"));
      return JSON.parse(await unseal(key, JSON.parse(payload.toString()), "offline-replica-v1"));
    },
    async publish(state, envelope, key) {
      const packed = await seal(key, JSON.stringify(envelope), "offline-replica-v1");
      const disk = freshDisk();
      try {
        await withDatabase(state, disk, true, (db, recovery, root) => {
          db.transact(0, (tx) => tx.put("snapshot", Buffer.from(JSON.stringify(packed))));
          verify(db, recovery, root);
        });
        await save({ ...state, disk });
      } catch (cause) {
        await remove(disk).catch(() => {});
        throw cause;
      }
      await remove(state.disk).catch(() => {});
    },
    async discard(state) {
      const { disk, meta, ...rest } = state;
      await save(rest);
      await remove(disk).catch(() => {});
      return rest;
    },
    async clear() {
      const state = await load().catch(() => undefined);
      // The Windows accounting store and its provisional queue are keyed by this device identity.
      // While that store exists, keep the identity so pending financial work can still be reconciled;
      // only the read-only copy is removed. Revocation is still enforced by the server.
      const { tenantId, id: deviceId } = state?.binding || {};
      const financial = [tenantId, deviceId].every((value) => /^[a-f0-9]{24}$/.test(value || "")) &&
        await fs.access(localPath(path.join(runtime, "protected", "trading", tenantId, deviceId, "database", "protected.sqlite")))
          .then(() => true, () => false);
      // If unfinished work cannot be ruled out, keep the identity (fail safe). Financial files are never deleted here.
      if (financial && (!financialGuard || await Promise.resolve().then(() => financialGuard(state)).catch(() => true))) {
        const { disk, meta, ...rest } = state;
        await save({ ...rest, retainedForReconciliation: true });
        await remove(disk).catch(() => {});
        return;
      }
      await fs.rm(localPath(file), { force: true });
      await remove(state?.disk).catch(() => {});
    },
  };
}

module.exports = { windowsReadStore, guardFinancialWork };
