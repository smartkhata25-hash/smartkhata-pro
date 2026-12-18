const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { windowsReadStore, guardFinancialWork } = require("./offlineReadStore");

// Reversible stand-in for DPAPI: the test checks which state survives, not the encryption.
const safeStorage = {
  encryptStringAsync: async (value) => Buffer.from(value),
  decryptStringAsync: async (value) => ({ result: value.toString() }),
};
const tenantId = "6b1bdda211a39ee91792a7cc";
const deviceId = "d1483a4a899bcc53c54b0280";

async function setup(t, withFinancialStore) {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), "sk-retention-"));
  t.after(() => fs.rm(runtime, { recursive: true, force: true }));
  const store = windowsReadStore(runtime, safeStorage);
  const identity = await store.makeIdentity();
  await store.save({ identity, binding: { tenantId, actorId: tenantId, id: deviceId }, salt: "s", verifier: "v", meta: { id: "m" } });
  if (withFinancialStore) {
    const database = path.join(runtime, "protected", "trading", tenantId, deviceId, "database");
    await fs.mkdir(database, { recursive: true });
    await fs.writeFile(path.join(database, "protected.sqlite"), "x");
  }
  return store;
}

test("clear keeps the device identity while financial work is unfinished", async (t) => {
  guardFinancialWork(async () => true);
  const store = await setup(t, true);
  await store.clear();
  const kept = await store.load();
  assert.equal(kept.binding.id, deviceId);
  assert.equal(kept.retainedForReconciliation, true);
  assert.equal(kept.meta, undefined, "the read-only copy is removed");
  assert.equal(kept.verifier, "v", "the unlock verifier stays so pending work can be synced");
});

test("clear fails safe when unfinished work cannot be ruled out", async (t) => {
  guardFinancialWork(async () => { throw new Error("store unavailable"); });
  const store = await setup(t, true);
  await store.clear();
  assert.equal((await store.load()).binding.id, deviceId);
});

test("clear removes the identity when the batch is finished or there is no financial store", async (t) => {
  guardFinancialWork(async () => false);
  const finished = await setup(t, true);
  await finished.clear();
  assert.equal(await finished.load(), undefined);
  guardFinancialWork(async () => true);
  const plain = await setup(t, false);
  await plain.clear();
  assert.equal(await plain.load(), undefined);
});
