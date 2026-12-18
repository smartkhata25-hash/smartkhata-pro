const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash, generateKeyPairSync, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { openProtectedDatabase, generateRecoveryKey } = require("../backend/services/protectedDatabase");
const { offlineSigner } = require("../backend/services/offlineReadTokens");
const { beginNumberClock, initializeNumberContinuity, createSyntheticNumberLedger } = require("../backend/services/localFinancialNumbers");

const context = { tenantId: "100000000000000000000001", actorId: "100000000000000000000002", clientDeviceId: "100000000000000000000003",
  domain: "connected-financial", holderId: "desktop:fixture", installationId: "fixture-installation", installationGeneration: 3, epoch: 5 };
const operation = { module: "trading", operation: "purchase.create", ruleVersion: "trading-purchase-gross-discount-v2" };
const seriesId = "a".repeat(64);
const marker = "SYNTHETIC_PHASE4_PURCHASE_STOCK_RECEIPT";
const recordId = (key) => `effect-${createHash("sha256").update(key).digest("hex")}`;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "smartkhata-number-test-"));
  const options = { rootKey: generateRecoveryKey(), scope: { tenantId: context.tenantId, installationId: context.installationId } };
  const databaseDir = path.join(root, "database");
  const continuityDir = path.join(root, "continuity");
  const database = openProtectedDatabase(databaseDir, { ...options, create: true });
  const continuity = openProtectedDatabase(continuityDir, { ...options, create: true });
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = key.publicKey.export({ type: "spki", format: "pem" });
  const privateKey = key.privateKey.export({ type: "pkcs8", format: "pem" });
  const signer = offlineSigner(privateKey);
  const now = Date.now();
  let tick = 1;
  let wall = now;
  const handshake = beginNumberClock(publicKey, { wall: () => wall, monotonic: () => tick });
  const timeReply = signer.issue({ type: "synthetic-write-time", ...context, at: now, challenge: handshake.challenge });
  const clock = handshake.establish(timeReply, context);
  initializeNumberContinuity(database, continuity, context, clock);
  const grant = signer.issue({ type: "synthetic-write-grant", ...context, operations: [operation], issuedAt: now, exp: now + 10000 });
  const range = { type: "synthetic-number-range", ...context, allocationId: randomUUID(), seriesId, start: 11, end: 12,
    series: { module: "trading", type: "purchase-internal", series: "TRD-P", fiscalPeriod: null } };
  t.after(() => {
    database.close();
    continuity.close();
    options.rootKey.fill(0);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("smartkhata-number-test-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const certificate = (changes = {}) => signer.issue({ ...range, ...changes });
  const ledger = createSyntheticNumberLedger({ database, continuity, publicKey, context, clock });
  const command = (id) => ({ ...operation, id: `command-${id}`, documentId: `purchase-${id}` });
  const input = (id, override = {}) => ({ fixture: "synthetic", grant, allocation: certificate(), command: command(id), ...override });
  return { root, databaseDir, continuityDir, options, database, continuity, privateKey, publicKey, clock, timeReply,
    grant, range, now, setTick: (value) => { tick = value; }, setWall: (value) => { wall = value; },
    ledger, certificate, command, input };
}

test("printed number, command and fixture invoice, journal, inventory and outbox commit atomically", (t) => {
  const f = fixture(t);
  const receipt = f.ledger.issue(f.input(1), (write, issued) => {
    for (const key of ["invoice", "journal", "stock", "outbox"]) write(key, Buffer.from(`${marker}:${key}`));
    return issued;
  });
  assert.equal(receipt.printedNumber, "TRD-P-000011");
  assert.equal(Object.hasOwn(receipt, "billNo"), false);
  for (const key of ["invoice", "journal", "stock", "outbox"]) assert.equal(f.database.readRecord(recordId(key)).toString(), `${marker}:${key}`);
  assert.equal(f.database.metadata().revision, 1);
  assert.deepEqual(f.ledger.lookup(seriesId, 11), receipt);
  assert.throws(() => f.ledger.issue(f.input(1), () => null), { code: "NUMBER_DUPLICATE" });
  assert.throws(() => f.ledger.issue(f.input(2, { command: { ...f.command(2), documentId: f.command(1).documentId } }), () => null),
    { code: "NUMBER_DUPLICATE" });
  const voided = f.ledger.void({ seriesId, number: 11, reason: "fixture-void", grant: f.grant, command: f.command(1) });
  assert.equal(voided.printedNumber, receipt.printedNumber);
  assert.equal(f.ledger.lookup(seriesId, 11).status, "voided");
  assert.throws(() => f.ledger.issue(f.input(2, { allocation: f.certificate({ allocationId: randomUUID() }) }), () => null), { code: "NUMBER_DUPLICATE" });
  assert.equal(f.ledger.issue(f.input(2), (_write, result) => result).number, 12);
  assert.throws(() => f.ledger.issue(f.input(3), () => null), { code: "NUMBER_RANGE_EXHAUSTED" });
  assert.equal(f.ledger.lookup(seriesId, 11).printedNumber, "TRD-P-000011");
  const db = fs.readFileSync(path.join(f.databaseDir, "protected.sqlite"));
  const wal = fs.readFileSync(path.join(f.databaseDir, "protected.sqlite-wal"));
  assert.equal(db.includes("SQLite Format 3\0"), false);
  assert.equal(db.includes(marker), false);
  assert.equal(wal.includes(marker), false);
});

test("rollback, invalid rule, cross-tenant grant, old generation and stale allocation fail closed", (t) => {
  const f = fixture(t);
  assert.throws(() => f.ledger.issue(f.input(1), (write) => {
    write("invoice", Buffer.from(marker));
    throw new Error("injected before commit");
  }), /injected before commit/);
  assert.equal(f.database.metadata().revision, 0);
  assert.equal(f.database.readRecord(recordId("invoice")), undefined);
  assert.equal(f.ledger.lookup(seriesId, 11), undefined);
  assert.throws(() => f.ledger.issue(f.input(1, { command: { ...f.command(1), ruleVersion: "another-rule" } }), () => null), { code: "FORBIDDEN" });
  for (const override of [{ epoch: 4 }, { installationGeneration: 2 }, { tenantId: "100000000000000000000000" },
    { series: { ...f.range.series, type: "sale-invoice" } }]) {
    assert.throws(() => f.ledger.issue(f.input(1, { allocation: f.certificate(override) }), () => null), { code: "STALE_NUMBER_ALLOCATION" });
  }
  const foreign = offlineSigner(f.privateKey).issue({ type: "synthetic-write-grant", ...context, tenantId: "100000000000000000000000",
    operations: [operation], exp: f.now + 10000, issuedAt: f.now });
  assert.throws(() => f.ledger.issue(f.input(1, { grant: foreign }), () => null), { code: "STALE_AUTHORITY" });
  assert.throws(() => f.ledger.issue(f.input(1, { fixture: "customer" }), () => null), { code: "OFFLINE_DISABLED" });
  const saved = f.ledger.issue(f.input(1), (_write, receipt) => receipt);
  assert.equal(saved.number, 11);
});

test("trusted monotonic time expires grants and rejects wall-clock rollback or a replay after restart", (t) => {
  const f = fixture(t);
  const restarted = beginNumberClock(f.publicKey);
  assert.throws(() => restarted.establish(f.timeReply, context), { code: "WRITER_TIME_UNVERIFIED" });
  f.setTick(10001);
  assert.throws(() => f.ledger.issue(f.input(1), () => null), { code: "WRITER_GRANT_EXPIRED" });
  f.setWall(f.now - 10000);
  assert.throws(() => f.ledger.issue(f.input(1), () => null), { code: "WRITER_TIME_UNVERIFIED" });
  assert.equal(f.database.metadata().revision, 0);
});

test("old backups and earlier active-file copies cannot reset the independent high-water anchor", (t) => {
  const f = fixture(t);
  const old = path.join(f.root, "old-active-copy");
  fs.mkdirSync(old);
  f.database.close();
  fs.copyFileSync(path.join(f.databaseDir, "protected.sqlite"), path.join(old, "protected.sqlite"));
  const live = openProtectedDatabase(f.databaseDir, f.options);
  const recoveryKey = generateRecoveryKey();
  try {
    const backup = live.createBackup(path.join(f.root, "backup"), recoveryKey);
    const ledger = createSyntheticNumberLedger({ database: live, continuity: f.continuity, publicKey: f.publicKey, context, clock: f.clock });
    ledger.issue(f.input(1), () => {});
    assert.throws(() => openProtectedDatabase(backup.directory, f.options), { code: "LOCAL_BACKUP_READ_ONLY" });
    const earlier = openProtectedDatabase(old, f.options);
    try {
      assert.throws(() => createSyntheticNumberLedger({ database: earlier, continuity: f.continuity, publicKey: f.publicKey, context, clock: f.clock }),
        { code: "LOCAL_NUMBER_RECOVERY_REQUIRED" });
    } finally { earlier.close(); }
  } finally { live.close(); recoveryKey.fill(0); }
});

test("forced process interruption leaves no number issued and blocks unsafe restart", { timeout: 20000 }, async (t) => {
  const f = fixture(t);
  f.database.close();
  f.continuity.close();
  const script = `
    const { openProtectedDatabase } = require(process.argv[1]);
    const { beginNumberClock, createSyntheticNumberLedger } = require(process.argv[2]);
    const { offlineSigner } = require(process.argv[3]);
    const chunks = [];
    process.stdin.on('data', (chunk) => chunks.push(chunk));
    process.stdin.on('end', () => {
      const f = JSON.parse(Buffer.concat(chunks));
      const opts = { rootKey: Buffer.from(f.key, 'hex'), scope: f.scope };
      const db = openProtectedDatabase(f.database, opts);
      const continuity = openProtectedDatabase(f.continuity, opts);
      const handshake = beginNumberClock(f.pub);
      const reply = offlineSigner(f.sign).issue({ type: 'synthetic-write-time', ...f.context, at: Date.now(), challenge: handshake.challenge });
      const clock = handshake.establish(reply, f.context);
      const ledger = createSyntheticNumberLedger({ database: db, continuity, publicKey: f.pub, context: f.context, clock });
      ledger.issue(f.input, (write) => {
        write('invoice', Buffer.from('synthetic incomplete invoice'));
        process.stdout.write('in-transaction');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      });
    });`;
  const child = spawn(process.execPath, ["-e", script, require.resolve("../backend/services/protectedDatabase"),
    require.resolve("../backend/services/localFinancialNumbers"), require.resolve("../backend/services/offlineReadTokens")],
  { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const done = once(child, "exit");
  child.stdin.end(JSON.stringify({ database: f.databaseDir, continuity: f.continuityDir, key: f.options.rootKey.toString("hex"),
    pub: f.publicKey, sign: f.privateKey, context, scope: f.options.scope, input: f.input(1) }));
  try {
    assert.equal(await Promise.race([done.then(() => "exited"), once(child.stdout, "data").then(([data]) => String(data))]), "in-transaction");
    assert.equal(child.kill(), true);
    await done;
    const main = openProtectedDatabase(f.databaseDir, f.options);
    const independent = openProtectedDatabase(f.continuityDir, f.options);
    try {
      assert.equal(main.metadata().revision, 0);
      assert.equal(main.readRecord(recordId("invoice")), undefined);
      assert.throws(() => createSyntheticNumberLedger({ database: main, continuity: independent, publicKey: f.publicKey, context, clock: f.clock }),
        { code: "LOCAL_NUMBER_RECOVERY_REQUIRED" });
    } finally { main.close(); independent.close(); }
  } finally { child.kill(); await done; }
});
