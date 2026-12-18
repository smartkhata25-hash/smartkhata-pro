const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { hkdfSync } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const { openProtectedDatabase, inspectProtectedBackup, generateRecoveryKey } = require("../backend/services/protectedDatabase");

const marker = "SYNTHETIC_CUSTOMER_ALI_STOCK_LEDGER_2971";
const fixturePayload = Buffer.from(marker.repeat(256));
const scope = { tenantId: "tenant-fixture", installationId: "installation-fixture" };
const ready = (prerequisitesMet) => ({ prerequisitesMet, sensitiveDataAllowed: false, offlinePostingEnabled: false });

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smartkhata-protected-test-"));
  const active = path.join(directory, "protected");
  const rootKey = generateRecoveryKey();
  const recoveryKey = generateRecoveryKey();
  const options = { scope, rootKey };
  t.after(() => {
    rootKey.fill(0);
    recoveryKey.fill(0);
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("smartkhata-protected-test-"));
    fs.rmSync(directory, { force: true, recursive: true });
  });
  return {
    directory, active, file: path.join(active, "protected.sqlite"), options, recoveryKey,
    open: () => openProtectedDatabase(active, { ...options, create: true }),
  };
}

function assertEncryptedFile(file) {
  const bytes = fs.readFileSync(file);
  assert.ok(bytes.length >= 4096);
  assert.equal(bytes.includes(marker), false);
  assert.equal(bytes.includes("SQLite Format 3\0"), false);
  return bytes;
}

test("creates authenticated encrypted pages and WAL, and only the scoped key reopens them", (t) => {
  const f = fixture(t);
  const db = f.open();
  try {
    db.transact(0, (tx) => tx.put("customer", fixturePayload));
    const wal = assertEncryptedFile(f.file + "-wal");
    assert.ok([0x377f0682, 0x377f0683].includes(wal.readUInt32BE(0)));
    assert.equal(wal.readUInt32BE(8), 4096);
  } finally {
    db.close();
  }
  const bytes = assertEncryptedFile(f.file);
  const stock = new DatabaseSync(f.file, { readOnly: true });
  try {
    assert.throws(() => stock.prepare("SELECT * FROM sqlite_schema").all(), /not a database/i);
  } finally {
    stock.close();
  }
  for (const invalid of [
    { ...f.options, rootKey: f.recoveryKey },
    { ...f.options, scope: { ...scope, tenantId: "other-tenant" } },
    { ...f.options, scope: { ...scope, installationId: "other-installation" } },
  ]) assert.throws(() => openProtectedDatabase(f.active, { ...invalid, create: true }), { code: "LOCAL_DATABASE_AUTH" });
  assert.deepEqual(fs.readFileSync(f.file), bytes);
  const reopened = openProtectedDatabase(f.active, f.options);
  try {
    reopened.transact(1, (tx) => assert.deepEqual(tx.get("customer"), fixturePayload));
  } finally {
    reopened.close();
  }
});

test("missing key or database fails closed and preserves existing files and orphaned WAL", (t) => {
  const f = fixture(t);
  assert.throws(() => openProtectedDatabase(f.active, { scope, create: true }), { code: "LOCAL_KEY_REQUIRED" });
  assert.throws(() => openProtectedDatabase(f.active, f.options), { code: "LOCAL_DATABASE_MISSING" });
  assert.equal(fs.existsSync(f.active), false);
  fs.mkdirSync(f.active);
  fs.writeFileSync(f.file + "-wal", "orphaned artifact");
  assert.throws(f.open, { code: "LOCAL_DATABASE_MISSING" });
  assert.equal(fs.readFileSync(f.file + "-wal", "utf8"), "orphaned artifact");
  fs.unlinkSync(f.file + "-wal");
  f.open().close();
  const bytes = fs.readFileSync(f.file);
  assert.throws(() => openProtectedDatabase(f.active, { scope, create: true }), { code: "LOCAL_KEY_REQUIRED" });
  assert.deepEqual(fs.readFileSync(f.file), bytes);
});

test("detects authenticated page tampering and rejects plaintext SQLite without migration", (t) => {
  const f = fixture(t);
  const db = f.open();
  try {
    db.transact(0, (tx) => tx.put("customer", fixturePayload));
  } finally {
    db.close();
  }
  const bytes = fs.readFileSync(f.file);
  const corrupt = Buffer.from(bytes);
  corrupt[128] ^= 1;
  fs.writeFileSync(f.file, corrupt);
  assert.throws(f.open, { code: "LOCAL_DATABASE_AUTH" });
  assert.deepEqual(fs.readFileSync(f.file), corrupt);
  const plaintext = path.join(f.directory, "plaintext");
  fs.mkdirSync(plaintext);
  const plainFile = path.join(plaintext, "protected.sqlite");
  const sql = new DatabaseSync(plainFile);
  sql.exec("CREATE TABLE example (v TEXT)");
  sql.close();
  const plain = fs.readFileSync(plainFile);
  assert.throws(() => openProtectedDatabase(plaintext, { ...f.options, create: true }), { code: "LOCAL_DATABASE_AUTH" });
  assert.deepEqual(fs.readFileSync(plainFile), plain);
});

test("commits records and revision atomically and rolls back failed and asynchronous writes", (t) => {
  const f = fixture(t);
  const db = f.open();
  const second = openProtectedDatabase(f.active, f.options);
  try {
    db.transact(0, (tx) => tx.put("customer", fixturePayload));
    assert.throws(() => second.transact(0, () => {}), { code: "LOCAL_VERSION_CONFLICT" });
    assert.throws(() => db.transact(1, (tx) => {
      tx.put("supplier", fixturePayload);
      tx.put("customer", Buffer.from("replacement"));
      throw new Error("synthetic failure");
    }), /synthetic failure/);
    let escaped;
    assert.throws(() => second.transact(1, async (tx) => {
      escaped = tx;
      tx.put("supplier", fixturePayload);
    }), { code: "LOCAL_ASYNC_TRANSACTION" });
    assert.throws(() => escaped.get("customer"), { code: "LOCAL_TRANSACTION_CLOSED" });
    second.transact(1, (tx) => {
      assert.equal(tx.get("supplier"), undefined);
      assert.deepEqual(tx.get("customer"), fixturePayload);
    });
  } finally {
    second.close();
    db.close();
  }
});

test("committed encrypted WAL survives forced process termination and an unfinished write rolls back", {
  timeout: 15000,
}, async (t) => {
  const f = fixture(t);
  const program = `
    const { openProtectedDatabase } = require(process.argv[1]);
    const chunks = [];
    process.stdin.on('data', chunk => chunks.push(chunk));
    process.stdin.on('end', () => {
      const rootKey = Buffer.concat(chunks);
      const db = openProtectedDatabase(process.argv[2], { rootKey, scope: ${JSON.stringify(scope)}, create: true });
      rootKey.fill(0);
      const payload = Buffer.from(${JSON.stringify(marker)}.repeat(256));
      db.transact(0, tx => tx.put('committed', payload));
      db.transact(1, tx => {
        tx.put('unfinished', payload);
        process.stdout.write('in-transaction');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      });
    });`;
  const child = spawn(process.execPath, ["-e", program, require.resolve("../backend/services/protectedDatabase"), f.active],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const done = once(child, "exit");
  child.stdin.end(f.options.rootKey);
  try {
    const message = await Promise.race([once(child.stdout, "data").then(([data]) => String(data)), done.then(() => "exited")]);
    assert.equal(message, "in-transaction");
    assert.equal(child.kill(), true);
    await done;
    assertEncryptedFile(f.file + "-wal");
    const recovered = openProtectedDatabase(f.active, f.options);
    try {
      recovered.transact(1, (tx) => {
        assert.deepEqual(tx.get("committed"), fixturePayload);
        assert.equal(tx.get("unfinished"), undefined);
      });
    } finally {
      recovered.close();
    }
  } finally {
    child.kill();
    await done;
  }
});

test("SQLite3MC encrypts rollback pages and keeps temporary tables in memory with the selected profile", (t) => {
  const f = fixture(t);
  const source = f.open();
  source.transact(0, (tx) => tx.put("customer", fixturePayload));
  source.close();
  const Driver = require("better-sqlite3-multiple-ciphers");
  const db = new Driver(f.file, { fileMustExist: true });
  const key = Buffer.from(hkdfSync("sha256", f.options.rootKey, "Smart Khata protected storage v1",
    JSON.stringify(["active database", scope.tenantId, scope.installationId, ""]), 32));
  try {
    db.exec(`PRAGMA cipher = 'sqlcipher'; PRAGMA legacy = 4; PRAGMA hmac_use = 1;
      PRAGMA encrypt_temp_db = 1; PRAGMA temp_store = MEMORY;`);
    db.key(key);
    db.exec("PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; BEGIN IMMEDIATE;");
    db.prepare("UPDATE protected_record SET content = ? WHERE id = 'customer'").run(Buffer.alloc(fixturePayload.length, 65));
    assertEncryptedFile(f.file + "-journal");
    db.exec("ROLLBACK; CREATE TEMP TABLE sort_fixture (content TEXT);");
    const insert = db.prepare("INSERT INTO sort_fixture VALUES (?)");
    db.transaction(() => {
      for (let i = 0; i < 400; i++) insert.run(i + fixturePayload.toString());
    })();
    assert.equal(db.pragma("temp_store", { simple: true }), 2);
    assert.equal(String(db.pragma("encrypt_temp_db", { simple: true })), "1");
    assert.equal(db.pragma("database_list").find(({ name }) => name === "temp")?.file, "");
    assert.ok(db.prepare("SELECT content FROM sort_fixture ORDER BY content DESC LIMIT 1").get().content.includes(marker));
    assert.deepEqual(db.prepare("SELECT content FROM protected_record").get().content, fixturePayload);
  } finally {
    key.fill(0);
    db.close();
  }
});

test("authenticates portable encrypted recovery without device key and leaves damaged backups intact", (t) => {
  const f = fixture(t);
  const db = f.open();
  let backup;
  try {
    db.transact(0, (tx) => tx.put("supplier", fixturePayload));
    backup = db.createBackup(path.join(f.directory, "backups"), f.recoveryKey);
  } finally {
    db.close();
  }
  f.options.rootKey.fill(0);
  const replacement = path.join(f.directory, "replacement", path.basename(backup.directory));
  fs.cpSync(backup.directory, replacement, { recursive: true });
  const file = path.join(replacement, "protected.sqlite");
  const bytes = assertEncryptedFile(file);
  assert.deepEqual(fs.readdirSync(replacement).sort(), ["backup.auth", "protected.sqlite"]);
  const options = { recoveryKey: f.recoveryKey, scope, recordId: "supplier" };
  const inspected = inspectProtectedBackup(replacement, options);
  assert.equal(inspected.readOnly, true);
  assert.equal(inspected.revision, 1);
  assert.deepEqual(inspected.content, fixturePayload);
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.throws(() => openProtectedDatabase(replacement, { ...f.options, create: true }), { code: "LOCAL_BACKUP_READ_ONLY" });
  assert.throws(() => inspectProtectedBackup(replacement, { ...options, recoveryKey: undefined }), { code: "LOCAL_KEY_REQUIRED" });
  assert.throws(() => inspectProtectedBackup(replacement, { ...options, recoveryKey: f.options.rootKey }), { code: "LOCAL_BACKUP_INVALID" });
  assert.throws(() => inspectProtectedBackup(replacement, { ...options, scope: { ...scope, tenantId: "unrelated" } }),
    { code: "LOCAL_BACKUP_INVALID" });
  bytes[bytes.length - 17] ^= 1;
  fs.writeFileSync(file, bytes);
  assert.throws(() => inspectProtectedBackup(replacement, options), { code: "LOCAL_BACKUP_INVALID" });
  assert.deepEqual(fs.readFileSync(file), bytes);
});

test("an interrupted encrypted backup publication preserves the last verified copy and the live records", { timeout: 25000 }, async (t) => {
  const f = fixture(t);
  const destination = path.join(f.directory, "backups");
  const db = f.open();
  let verified;
  try {
    db.transact(0, (tx) => tx.put("accepted", fixturePayload));
    verified = db.createBackup(destination, f.recoveryKey);
    db.transact(1, (tx) => tx.put("pending", fixturePayload));
  } finally { db.close(); }
  const program = `
    const fs = require("node:fs");
    const { openProtectedDatabase } = require(process.argv[1]);
    const keys = fs.readFileSync(0);
    const live = openProtectedDatabase(process.argv[2], { rootKey: keys.subarray(0, 32), scope: ${JSON.stringify(scope)} });
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (!from.endsWith(".partial")) return rename(from, to);
      fs.writeSync(1, "verified-before-publication");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    };
    live.createBackup(process.argv[3], keys.subarray(32));
    keys.fill(0);
    live.close();
  `;
  const child = spawn(process.execPath, ["-e", program, require.resolve("../backend/services/protectedDatabase"),
    f.active, destination], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const done = once(child, "exit");
  const keys = Buffer.concat([f.options.rootKey, f.recoveryKey]);
  child.stdin.end(keys, () => keys.fill(0));
  try {
    const reached = await Promise.race([once(child.stdout, "data").then(([data]) => String(data)), done.then(() => "exited")]);
    assert.equal(reached, "verified-before-publication");
    child.kill();
    await done;
    const partial = fs.readdirSync(destination).find((name) => name.endsWith(".partial"));
    assert.ok(partial);
    const options = { scope, recoveryKey: f.recoveryKey, recordIds: ["accepted", "pending"] };
    assert.throws(() => inspectProtectedBackup(path.join(destination, partial), options), { code: "LOCAL_BACKUP_INVALID" });
    const previous = inspectProtectedBackup(verified.directory, options);
    assert.deepEqual(previous.records.accepted, fixturePayload);
    assert.equal(previous.records.pending, undefined);
    const recovered = openProtectedDatabase(f.active, f.options);
    try {
      assert.deepEqual(recovered.readRecord("pending"), fixturePayload);
      const latest = recovered.createBackup(destination, f.recoveryKey);
      assert.deepEqual(inspectProtectedBackup(latest.directory, options).records.pending, fixturePayload);
      assert.throws(() => openProtectedDatabase(latest.directory, f.options), { code: "LOCAL_BACKUP_READ_ONLY" });
    } finally { recovered.close(); }
  } finally {
    child.kill();
    await done;
  }
});

test("readiness fails closed on missing, wrong-key, stale, unrelated, partial and unavailable backups", (t) => {
  const f = fixture(t);
  const db = f.open();
  try {
    assert.deepEqual(db.securityReadiness(), ready(false));
    assert.throws(() => db.createBackup(f.active, f.recoveryKey), { code: "LOCAL_PATH" });
    const blocked = path.join(f.directory, "blocked");
    fs.writeFileSync(blocked, "unavailable target");
    assert.throws(() => db.createBackup(blocked, f.recoveryKey));
    const backup = db.createBackup(path.join(f.directory, "backups"), f.recoveryKey);
    const checks = { backupDirectory: backup.directory, recoveryKey: f.recoveryKey };
    assert.deepEqual(db.securityReadiness(checks), ready(true));
    assert.deepEqual(db.securityReadiness({ ...checks, recoveryKey: f.options.rootKey }), ready(false));
    const partial = backup.directory + ".partial";
    fs.cpSync(backup.directory, partial, { recursive: true });
    assert.deepEqual(db.securityReadiness({ ...checks, backupDirectory: partial }), ready(false));
    const unrelated = openProtectedDatabase(path.join(f.directory, "unrelated"), { ...f.options, create: true });
    try {
      assert.deepEqual(unrelated.securityReadiness(checks), ready(false));
    } finally {
      unrelated.close();
    }
    db.transact(0, (tx) => tx.put("customer", fixturePayload));
    assert.deepEqual(db.securityReadiness(checks), ready(false));
    const latest = db.createBackup(path.join(f.directory, "backups"), f.recoveryKey);
    assert.deepEqual(db.securityReadiness({ ...checks, backupDirectory: latest.directory }), ready(true));
    db.close();
    assert.deepEqual(db.securityReadiness({ ...checks, backupDirectory: latest.directory }), ready(false));
  } finally {
    db.close();
  }
});
