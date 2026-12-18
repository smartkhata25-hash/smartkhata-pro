const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");

const APPLICATION_ID = 0x534b4841;
const BUSY_TIMEOUT_MS = 1000;
const MIN_FREE_BYTES = 32 * 1024 * 1024;
const migrations = Object.freeze([
  `
  CREATE TABLE runtime_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL CHECK (revision >= 0)
  ) STRICT;
  INSERT INTO runtime_meta VALUES (1, 0);
  CREATE TABLE runtime_checkpoint (
    runtime_id INTEGER NOT NULL REFERENCES runtime_meta(id),
    sequence INTEGER NOT NULL CHECK (sequence > 0),
    kind TEXT NOT NULL CHECK (kind IN ('health', 'maintenance')),
    PRIMARY KEY (runtime_id, sequence)
  ) STRICT;
  `,
]);

const failure = (code, message) => Object.assign(new Error(message), { code });
const sqlite = () => require("node:sqlite");

function localPath(location) {
  if (typeof location !== "string" || !path.isAbsolute(location) ||
      /^(?:\\\\|\/\/)/.test(location) ||
      (process.platform === "win32" && location.slice(2).includes(":"))) {
    throw failure("LOCAL_PATH", "An absolute path on a local volume is required.");
  }
  let current = path.resolve(location);
  for (;;) {
    const entry = fs.lstatSync(current, { throwIfNoEntry: false });
    if (entry?.isSymbolicLink()) throw failure("LOCAL_PATH", "Linked paths are not supported.");
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(location);
}

function inTransaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = work();
    if (value && typeof value.then === "function") {
      // Invalidate the transaction before the async callback can resume.
      Promise.resolve(value).catch(() => {});
      throw failure("LOCAL_ASYNC_TRANSACTION", "Local transactions require synchronous work.");
    }
    db.exec("COMMIT");
    return value;
  } catch (error) {
    try {
      if (db.isTransaction ?? db.inTransaction) db.exec("ROLLBACK");
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], "Local database rollback failed.");
    }
    throw error;
  }
}

const schemaVersion = (db) => db.prepare("PRAGMA user_version").get().user_version;
const applicationId = (db) => db.prepare("PRAGMA application_id").get().application_id;

function assertIntegrity(db, full = false) {
  const pragma = full ? "integrity_check" : "quick_check";
  const results = db.prepare("PRAGMA " + pragma).all();
  if (results.length !== 1 || results[0][pragma] !== "ok" || db.prepare("PRAGMA foreign_key_check").get()) {
    throw failure("LOCAL_INTEGRITY", "Local database integrity verification failed.");
  }
}

function migrate(db, steps = migrations, id = APPLICATION_ID) {
  const current = schemaVersion(db);
  if (current > steps.length) throw failure("LOCAL_SCHEMA_NEWER", "Local database needs a newer app version.");
  if (current === steps.length) return;
  inTransaction(db, () => {
    const lockedVersion = schemaVersion(db);
    if (lockedVersion > steps.length) throw failure("LOCAL_SCHEMA_NEWER", "Local database needs a newer app version.");
    for (let i = lockedVersion; i < steps.length; i++) {
      db.exec(steps[i]);
      db.exec("PRAGMA user_version = " + (i + 1));
    }
    db.exec("PRAGMA application_id = " + id);
    assertIntegrity(db);
  });
}

function diskStatus(directory) {
  const { bavail, bsize } = fs.statfsSync(directory);
  const freeBytes = bavail * bsize;
  return { freeBytes, lowSpace: freeBytes < MIN_FREE_BYTES };
}

const fileHash = (file) => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  fs.createReadStream(file).on("error", reject).on("data", (data) => hash.update(data))
    .on("end", () => resolve(hash.digest("hex")));
});

function inspectDatabaseFile(file, full) {
  const db = new (sqlite().DatabaseSync)(localPath(file), { readOnly: true });
  try {
    if (applicationId(db) !== APPLICATION_ID) throw failure("LOCAL_DATABASE_ID", "Unrecognized database.");
    assertIntegrity(db, full);
    return { schemaVersion: schemaVersion(db), revision: db.prepare("SELECT revision FROM runtime_meta WHERE id = 1").get().revision };
  } finally {
    db.close();
  }
}

async function inspectBackup(directory) {
  const root = localPath(directory);
  if (root.endsWith(".partial")) throw failure("LOCAL_BACKUP_INVALID", "Backup did not finish.");
  const metadata = JSON.parse(fs.readFileSync(localPath(path.join(root, "manifest.json")), "utf8"));
  const file = path.join(root, "foundation.sqlite");
  // Backups are sealed, checkpointed standalone SQLite files.
  if (fs.existsSync(file + "-wal") || fs.existsSync(file + "-shm") ||
      metadata.format !== 1 || metadata.applicationId !== APPLICATION_ID ||
      await fileHash(localPath(file)) !== metadata.sha256) {
    throw failure("LOCAL_BACKUP_INVALID", "Backup verification failed.");
  }
  const actual = inspectDatabaseFile(file, true);
  if (actual.schemaVersion !== metadata.schemaVersion || actual.revision !== metadata.revision) {
    throw failure("LOCAL_BACKUP_INVALID", "Backup metadata does not match the database.");
  }
  return { ...actual, createdAt: metadata.createdAt, readOnly: true };
}

function openLocalDatabase(directory) {
  const root = localPath(directory);
  if (root.endsWith(".partial") || fs.existsSync(path.join(root, "manifest.json"))) {
    throw failure("LOCAL_BACKUP_READ_ONLY", "Backup directories may only be inspected read-only.");
  }
  fs.mkdirSync(root, { recursive: true });
  const file = localPath(path.join(root, "foundation.sqlite"));
  const existing = fs.statSync(file, { throwIfNoEntry: false });
  if (existing && (!existing.isFile() || existing.size === 0)) {
    throw failure("LOCAL_DATABASE_ID", "Existing database was preserved for recovery.");
  }
  const { DatabaseSync, backup } = sqlite();
  if (typeof backup !== "function") throw failure("LOCAL_SQLITE_VERSION", "SQLite online backup support is required.");
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: true });
  try {
    db.exec("PRAGMA busy_timeout = " + BUSY_TIMEOUT_MS);
    if ((existing && applicationId(db) !== APPLICATION_ID) || schemaVersion(db) > migrations.length) {
      throw failure("LOCAL_DATABASE_ID", "Existing database is unrecognized or newer than this app.");
    }
    if (existing) assertIntegrity(db);
    if (db.prepare("PRAGMA journal_mode = WAL").get().journal_mode !== "wal") {
      throw failure("LOCAL_WAL", "SQLite could not enable WAL.");
    }
    db.exec("PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA wal_autocheckpoint = 1000;");
    migrate(db);
    const read = db.prepare("SELECT revision FROM runtime_meta WHERE id = 1");
    const advance = db.prepare("UPDATE runtime_meta SET revision = revision + 1 WHERE id = 1 AND revision = ?");
    const append = db.prepare("INSERT INTO runtime_checkpoint (runtime_id, sequence, kind) VALUES (?, ?, ?)");
    let pendingBackup = null;
    let closed = false;

    return Object.freeze({
      health({ verify = false } = {}) {
        if (verify) assertIntegrity(db);
        return {
          schemaVersion: schemaVersion(db), revision: read.get().revision,
          journalMode: "wal", synchronous: "full", ...diskStatus(root),
          sensitiveDataAllowed: false, offlinePostingEnabled: false,
        };
      },
      transact(work) {
        if (diskStatus(root).lowSpace) throw failure("LOCAL_LOW_SPACE", "Insufficient local disk space.");
        return inTransaction(db, () => {
          let active = true;
          const requireActive = () => {
            if (!active) throw failure("LOCAL_TRANSACTION_CLOSED", "Local transaction has ended.");
          };
          try {
            return work(Object.freeze({
              advanceRevision(expected) {
                requireActive();
                if (!Number.isSafeInteger(expected) || expected < 0 || expected >= Number.MAX_SAFE_INTEGER) {
                  throw failure("LOCAL_REVISION", "Invalid expected revision.");
                }
                if (!advance.run(expected).changes) throw failure("LOCAL_VERSION_CONFLICT", "Local revision changed.");
                return expected + 1;
              },
              appendCheckpoint(runtimeId, sequence, kind) {
                requireActive();
                if (!Number.isSafeInteger(runtimeId) || !Number.isSafeInteger(sequence) ||
                    !["health", "maintenance"].includes(kind)) {
                  throw failure("LOCAL_CHECKPOINT", "Invalid checkpoint metadata.");
                }
                append.run(runtimeId, sequence, kind);
              },
            }));
          } finally {
            active = false;
          }
        });
      },
      async createBackup(destination, { ifChangedSince } = {}) {
        if (closed || db.isTransaction || pendingBackup) throw failure("LOCAL_BUSY", "Local backup is unavailable.");
        if (read.get().revision === ifChangedSince) return null;
        const rootBackup = localPath(destination);
        const relative = path.relative(root, rootBackup);
        if (relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) {
          throw failure("LOCAL_PATH", "Choose a backup location outside the active database directory.");
        }
        fs.mkdirSync(rootBackup, { recursive: true });
        if (diskStatus(rootBackup).lowSpace) throw failure("LOCAL_LOW_SPACE", "Insufficient backup disk space.");
        const name = "smartkhata-" + randomUUID();
        const pending = path.join(rootBackup, name + ".partial");
        const finished = path.join(rootBackup, name);
        fs.mkdirSync(pending);
        const target = path.join(pending, "foundation.sqlite");
        pendingBackup = (async () => {
          await backup(db, target);
          const copy = new DatabaseSync(target);
          try {
            if (copy.prepare("PRAGMA journal_mode = DELETE").get().journal_mode !== "delete") {
              throw failure("LOCAL_BACKUP_INVALID", "Could not seal the backup.");
            }
          } finally {
            copy.close();
          }
          const metadata = {
            format: 1, applicationId: APPLICATION_ID, createdAt: new Date().toISOString(),
            ...inspectDatabaseFile(target, true), sha256: await fileHash(target),
          };
          fs.writeFileSync(path.join(pending, "manifest.json"), JSON.stringify(metadata), { flag: "wx", flush: true });
          fs.renameSync(pending, finished);
          return { directory: finished, ...metadata };
        })();
        try {
          return await pendingBackup;
        } finally {
          pendingBackup = null;
        }
      },
      async close() {
        if (closed) return;
        if (db.isTransaction) throw failure("LOCAL_BUSY", "Finish the transaction before shutdown.");
        closed = true;
        if (pendingBackup) await pendingBackup.catch(() => {});
        try {
          db.exec("PRAGMA wal_checkpoint(PASSIVE)");
        } finally {
          db.close();
        }
      },
    });
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = {
  openLocalDatabase, inspectBackup, migrate, inTransaction, assertIntegrity,
  localPath, diskStatus, schemaVersion, applicationId, failure, BUSY_TIMEOUT_MS,
};
