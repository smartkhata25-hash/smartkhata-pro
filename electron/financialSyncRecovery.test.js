const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { generateKeyPairSync, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { openProtectedDatabase, generateRecoveryKey } = require("../backend/services/protectedDatabase");
const { beginNumberClock, initializeNumberContinuity, createSyntheticNumberLedger, openNumberedSyncStore,
  recoverCommittedNumberContinuity } = require("../backend/services/localFinancialNumbers");
const { createFinancialOutbox } = require("../backend/services/financialSyncOutbox");
const { offlineSigner } = require("../backend/services/offlineReadTokens");

const identity = { tenantId: "400000000000000000000001", actorId: "400000000000000000000001",
  clientDeviceId: "400000000000000000000002", installationId: "fixture-installation", installationGeneration: 1,
  holderId: "desktop:sync-fixture", domain: "connected-financial", epoch: 4 };
const operation = { module: "trading", operation: "purchase.create", ruleVersion: "fixture-trading-v1" };
const draft = { commandId: "fixture-crash", documentId: "fixture-document", idempotencyKey: "fixture-crash", module: operation.module,
  type: operation.operation, ruleVersion: operation.ruleVersion, protocolVersion: 1, schemaVersion: 1, businessDate: "2026-11-01",
  expectedVersions: [{ recordId: "fixture-stock", version: 0 }], payload: { stockId: "fixture-stock", quantity: 2, amount: 100, paid: 30 } };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "smartkhata-sync-recovery-"));
  const databaseDir = path.join(root, "database");
  const continuityDir = path.join(root, "continuity");
  const scope = { tenantId: identity.tenantId, installationId: identity.installationId };
  const options = { rootKey: generateRecoveryKey(), scope };
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = pair.publicKey.export({ type: "spki", format: "pem" });
  const privateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" });
  const signer = offlineSigner(privateKey);
  const now = Date.now();
  const handshake = beginNumberClock(publicKey);
  const clock = handshake.establish(signer.issue({ type: "synthetic-write-time", ...identity, at: now, challenge: handshake.challenge }), identity);
  const grant = signer.issue({ type: "synthetic-write-grant", ...identity, operations: [operation], issuedAt: now, exp: now + 120000 });
  const certificate = signer.issue({ type: "synthetic-number-range", ...identity, allocationId: randomUUID(), seriesId: "a".repeat(64),
    start: 14, end: 15, series: { module: "trading", type: "purchase-internal", series: "CRASH", fiscalPeriod: null } });
  const input = { draft, grant, certificate };
  function open(create = false) {
    const database = openProtectedDatabase(databaseDir, { ...options, create });
    const continuity = openProtectedDatabase(continuityDir, { ...options, create });
    t.after(() => { database.close(); continuity.close(); });
    return { database, continuity };
  }
  const live = open(true);
  initializeNumberContinuity(live.database, live.continuity, identity, clock);
  t.after(() => {
    options.rootKey.fill(0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^smartkhata-sync-recovery-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const outbox = (database, continuity) => createFinancialOutbox({ identity, publicKey,
    store: openNumberedSyncStore(database, continuity, identity), numbering: createSyntheticNumberLedger({ database, continuity, publicKey,
      context: identity, clock }) });
  const ticket = { databaseDir, continuityDir, identity, publicKey, privateKey, scope, key: options.rootKey.toString("hex"), input };
  return { root, live, open, input, outbox, ticket, publicKey };
}

const childScript = `
const fs = require('node:fs');
const { openProtectedDatabase } = require(process.argv[1]);
const local = require(process.argv[2]);
const { createFinancialOutbox } = require(process.argv[3]);
const { offlineSigner } = require(process.argv[4]);
const f = JSON.parse(fs.readFileSync(0, 'utf8'));
const options = { scope: f.scope, rootKey: Buffer.from(f.key, 'hex') };
const db = openProtectedDatabase(f.databaseDir, options);
const anchor = openProtectedDatabase(f.continuityDir, options);
const hello = local.beginNumberClock(f.publicKey);
const clock = hello.establish(offlineSigner(f.privateKey).issue({ type: 'synthetic-write-time', ...f.identity,
  at: Date.now(), challenge: hello.challenge }), f.identity);
const hold = () => {
  fs.writeSync(1, 'held');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
};
let marks = 0;
const continuity = f.stage === 'after-primary' ? { ...anchor, transact(...args) {
  if (++marks === 2) hold();
  return anchor.transact(...args);
} } : anchor;
const numbering = local.createSyntheticNumberLedger({ database: db, continuity, publicKey: f.publicKey, context: f.identity, clock });
const store = local.openNumberedSyncStore(db, continuity, f.identity);
const outbox = createFinancialOutbox({ store, numbering, publicKey: f.publicKey, identity: f.identity });
outbox.enqueue(f.input, f.stage === 'before-primary' ? hold : undefined);
outbox.claim(1);
hold();`;

async function terminateAt(f, stage) {
  const child = spawn(process.execPath, ["-e", childScript, require.resolve("../backend/services/protectedDatabase"),
    require.resolve("../backend/services/localFinancialNumbers"), require.resolve("../backend/services/financialSyncOutbox"),
    require.resolve("../backend/services/offlineReadTokens")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let errorText = "";
  child.stderr.on("data", (bytes) => { errorText += bytes; });
  const exited = once(child, "exit");
  child.stdin.end(JSON.stringify({ ...f.ticket, stage }));
  try {
    const result = await Promise.race([once(child.stdout, "data").then(([bytes]) => bytes.toString()), exited.then(() => errorText)]);
    assert.equal(result, "held");
  } finally { child.kill(); await exited; }
}

for (const stage of ["before-primary", "after-primary", "after-claim"]) {
  test(`forced Windows process termination at ${stage}`, { timeout: 15000 }, async (t) => {
    const f = fixture(t);
    f.live.database.close();
    f.live.continuity.close();
    await terminateAt(f, stage);
    const { database, continuity } = f.open();
    try {
      if (stage !== "after-claim") {
        assert.throws(() => f.outbox(database, continuity), { code: "LOCAL_NUMBER_RECOVERY_REQUIRED" });
        assert.equal(database.metadata().revision, stage === "before-primary" ? 0 : 1);
        if (stage === "before-primary") {
          assert.equal(database.readRecord("sync-q-1"), undefined);
          assert.throws(() => recoverCommittedNumberContinuity(database, continuity, identity), { code: "LOCAL_NUMBER_RECOVERY_REQUIRED" });
          return;
        }
        recoverCommittedNumberContinuity(database, continuity, identity);
      }
      const outbox = f.outbox(database, continuity);
      assert.equal(outbox.list()[0].state, stage === "after-claim" ? "sending" : "pending");
      const original = outbox.list()[0];
      if (stage === "after-claim") outbox.recoverSending();
      const [saved] = outbox.list();
      assert.equal(saved.state, stage === "after-claim" ? "awaiting-acknowledgement" : "pending");
      assert.deepEqual(saved.envelope, original.envelope);
      assert.equal(saved.commandId, draft.commandId);
      assert.equal(saved.envelope.printedNumber, "CRASH-000014");
      assert.equal(saved.effects.payments[0].amount, 30);
    } finally { database.close(); continuity.close(); }
  });
}

test("a compatible reopen preserves pending rules and an unknown schema preserves evidence but blocks activation", (t) => {
  const f = fixture(t);
  const { database, continuity } = f.live;
  const original = f.outbox(database, continuity).enqueue(f.input);
  assert.deepEqual(f.outbox(database, continuity).list()[0], original);
  const store = openNumberedSyncStore(database, continuity, identity);
  store.transact((tx) => tx.put("head", { ...tx.get("head"), schema: 99 }));
  assert.throws(() => createFinancialOutbox({ store, identity, publicKey: f.publicKey }), { code: "SYNC_MIGRATION_REQUIRED" });
  assert.deepEqual(store.read((tx) => tx.get("q-1")), original);
});
