const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { test } = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { openLocalDatabase, inspectBackup, migrate } = require("../backend/services/localDatabase");
const { registerRuntimeStatus, APP_URL } = require("./runtimeIpc");

const fixture = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smartkhata-sqlite-test-"));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith("smartkhata-sqlite-test-"));
    fs.rmSync(dir, { force: true, recursive: true });
  });
  return dir;
};

const write = (db, revision) => db.transact((tx) => {
  const next = tx.advanceRevision(revision);
  tx.appendCheckpoint(1, next, "health");
  return next;
});

test("real SQLite initializes, commits across tables and survives reopening", async (t) => {
  const dir = fixture(t);
  let db = openLocalDatabase(dir);
  const initial = db.health({ verify: true });
  assert.equal(initial.schemaVersion, 1);
  assert.equal(initial.journalMode, "wal");
  assert.equal(initial.synchronous, "full");
  assert.equal(initial.sensitiveDataAllowed, false);
  assert.equal(initial.offlinePostingEnabled, false);
  assert.equal(write(db, 0), 1);
  await db.close();
  db = openLocalDatabase(dir);
  assert.equal(db.health().revision, 1);
  assert.throws(() => db.transact((tx) => tx.appendCheckpoint(1, 1, "maintenance")), /UNIQUE/);
  await db.close();
});

test("failed version migration is atomic and an existing file is preserved", (t) => {
  const file = path.join(fixture(t), "migration.sqlite");
  const db = new DatabaseSync(file);
  try {
    migrate(db, ["CREATE TABLE existing (value INTEGER); INSERT INTO existing VALUES (7);"]);
    assert.throws(() => migrate(db, ["", "CREATE TABLE partial (v INTEGER); INSERT INTO missing VALUES (1);"]));
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 1);
    assert.equal(db.prepare("SELECT value FROM existing").get().value, 7);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'partial'").get(), undefined);
  } finally {
    db.close();
  }
});

test("rollback, FK, uniqueness, version guard and async/sensitive data boundaries", async (t) => {
  const db = openLocalDatabase(fixture(t));
  try {
    assert.throws(() => db.transact((tx) => {
      tx.advanceRevision(0);
      tx.appendCheckpoint(8, 1, "health");
    }), /FOREIGN KEY/);
    assert.equal(db.health().revision, 0);
    assert.equal(write(db, 0), 1);
    assert.throws(() => db.transact((tx) => {
      tx.advanceRevision(1);
      tx.appendCheckpoint(1, 1, "health");
    }), /UNIQUE/);
    assert.throws(() => write(db, 0), { code: "LOCAL_VERSION_CONFLICT" });
    assert.throws(() => db.transact((tx) => tx.appendCheckpoint(1, 2, "financial payload")), { code: "LOCAL_CHECKPOINT" });
    let escaped;
    assert.throws(() => db.transact(async (tx) => {
      escaped = tx;
      tx.advanceRevision(1);
    }), { code: "LOCAL_ASYNC_TRANSACTION" });
    assert.throws(() => escaped.advanceRevision(1), { code: "LOCAL_TRANSACTION_CLOSED" });
    assert.equal(db.health().revision, 1);
    assert.equal(write(db, 1), 2);
  } finally {
    await db.close();
  }
});

test("two connections serialize writes and a locked writer can retry", async (t) => {
  const dir = fixture(t);
  const db = openLocalDatabase(dir);
  const other = new DatabaseSync(path.join(dir, "foundation.sqlite"));
  try {
    other.exec("BEGIN IMMEDIATE");
    assert.throws(() => write(db, 0), /locked/);
    other.exec("ROLLBACK");
    assert.equal(write(db, 0), 1);
    assert.equal(other.prepare("SELECT revision FROM runtime_meta").get().revision, 1);
  } finally {
    other.close();
    await db.close();
  }
});

test("committed pages recover after forced termination and in-progress transaction rolls back", {
  timeout: 15000,
}, async (t) => {
  const dir = fixture(t);
  const program = `
    const { openLocalDatabase } = require(process.argv[1]);
    const db = openLocalDatabase(process.argv[2]);
    db.transact(tx => { tx.advanceRevision(0); tx.appendCheckpoint(1, 1, "health"); });
    db.transact(tx => {
      tx.advanceRevision(1);
      tx.appendCheckpoint(1, 2, "maintenance");
      process.stdout.write("in-transaction");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    });
  `;
  const child = spawn(process.execPath, ["-e", program, require.resolve("../backend/services/localDatabase"), dir],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const done = once(child, "exit");
  try {
    const marker = await Promise.race([once(child.stdout, "data").then(([data]) => String(data)), done.then(() => "exited")]);
    assert.match(marker, /in-transaction/);
    assert.equal(child.kill(), true);
    await done;
    const recovered = openLocalDatabase(dir);
    try {
      assert.equal(recovered.health({ verify: true }).revision, 1);
      assert.equal(write(recovered, 1), 2);
    } finally {
      await recovered.close();
    }
  } finally {
    child.kill();
    await done;
  }
});

test("SQLITE_FULL from a real page quota leaves earlier committed data recoverable", async (t) => {
  const dir = fixture(t);
  const initial = openLocalDatabase(dir);
  write(initial, 0);
  await initial.close();
  const limited = new DatabaseSync(path.join(dir, "foundation.sqlite"));
  try {
    const pages = limited.prepare("PRAGMA page_count").get().page_count;
    limited.exec("PRAGMA max_page_count = " + pages + "; BEGIN IMMEDIATE");
    limited.exec("UPDATE runtime_meta SET revision = 999");
    assert.throws(() => limited.exec("CREATE TABLE too_large (value BLOB); INSERT INTO too_large VALUES (zeroblob(1048576))"),
      (error) => error.errcode === 13);
    if (limited.isTransaction) limited.exec("ROLLBACK");
  } finally {
    limited.close();
  }
  const recovered = openLocalDatabase(dir);
  assert.equal(recovered.health({ verify: true }).revision, 1);
  await recovered.close();
});

test("online backup is consistent, verified, change-aware and inspection-only", async (t) => {
  const root = fixture(t);
  const db = openLocalDatabase(path.join(root, "active"));
  try {
    write(db, 0);
    const backup = await db.createBackup(path.join(root, "backups"));
    write(db, 1);
    const info = await inspectBackup(backup.directory);
    assert.equal(info.revision, 1);
    assert.equal(info.schemaVersion, 1);
    assert.equal(info.readOnly, true);
    assert.throws(() => openLocalDatabase(backup.directory), { code: "LOCAL_BACKUP_READ_ONLY" });
    await assert.rejects(db.createBackup(path.join(root, "active", "nested")), { code: "LOCAL_PATH" });
    assert.equal(await db.createBackup(path.join(root, "backups"), { ifChangedSince: 2 }), null);
    fs.appendFileSync(path.join(backup.directory, "foundation.sqlite"), "tampered");
    await assert.rejects(inspectBackup(backup.directory), { code: "LOCAL_BACKUP_INVALID" });
    const unavailable = path.join(root, "blocked");
    fs.writeFileSync(unavailable, "");
    await assert.rejects(db.createBackup(unavailable));
    assert.equal(db.health({ verify: true }).revision, 2);
  } finally {
    await db.close();
  }
});

test("unknown or corrupt existing database is never deleted or reset", (t) => {
  const root = fixture(t);
  const file = path.join(root, "foundation.sqlite");
  const damaged = Buffer.from("evidence-of-a-damaged-file");
  fs.writeFileSync(file, damaged);
  assert.throws(() => openLocalDatabase(root));
  assert.deepEqual(fs.readFileSync(file), damaged);
  fs.writeFileSync(file, Buffer.alloc(0));
  assert.throws(() => openLocalDatabase(root), { code: "LOCAL_DATABASE_ID" });
  assert.equal(fs.statSync(file).size, 0);
});

test("IPC only returns a sanitized status to the expected window and main frame", () => {
  let handler;
  const frame = { url: APP_URL + "#/login" };
  const contents = { mainFrame: frame };
  registerRuntimeStatus({ handle: (_channel, callback) => { handler = callback; } },
    () => ({ webContents: contents }),
    () => ({ state: "ready", lowSpace: false, keyProtected: true, shellAvailable: true, key: "private" }));
  const trusted = { sender: contents, senderFrame: frame };
  assert.deepEqual(handler(trusted), {
    state: "ready", lowSpace: false, keyProtected: true, shellAvailable: true,
    sensitiveDataAllowed: false, offlinePostingEnabled: false,
  });
  assert.throws(() => handler(trusted, { sql: "SELECT *" }), /Unauthorized/);
  assert.throws(() => handler({ sender: {}, senderFrame: frame }), /Unauthorized/);
  assert.throws(() => handler({ sender: contents, senderFrame: { ...frame } }), /Unauthorized/);
  frame.url = "https://example.invalid/index.html";
  assert.throws(() => handler(trusted), /Unauthorized/);
});
