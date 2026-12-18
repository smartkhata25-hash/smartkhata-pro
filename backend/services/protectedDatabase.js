const fs = require("node:fs");
const path = require("node:path");
const { createHmac, hkdfSync, randomBytes, randomUUID, timingSafeEqual } = require("node:crypto");
const {
  applicationId, assertIntegrity, BUSY_TIMEOUT_MS, diskStatus, failure,
  inTransaction, localPath, migrate, schemaVersion,
} = require("./localDatabase");

const DATABASE_ID = 0x534b5032;
const BACKUP_ID = 0x534b4232;
const BACKUP_SOURCE_VERSION = 1;
const FILE = "protected.sqlite";
const BACKUP_PREFIX = "smartkhata-protected-";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RECORDS = `CREATE TABLE protected_record (
  id TEXT PRIMARY KEY NOT NULL,
  content BLOB NOT NULL
) STRICT, WITHOUT ROWID;`;
const MIGRATIONS = Object.freeze([`${RECORDS}
  CREATE TABLE protected_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    store_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991)
  ) STRICT;`]);
const BACKUP_MIGRATIONS = Object.freeze([`${MIGRATIONS[0]}
  CREATE TABLE backup_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    backup_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    source_version INTEGER NOT NULL
  ) STRICT;`]);
const READ_META = "SELECT store_id AS storeId, revision FROM protected_meta WHERE id = 1";
const INSERT_META = "INSERT INTO protected_meta VALUES (1, ?, ?)";
const READ_RECORD = "SELECT content FROM protected_record WHERE id = ?";
const PUT_RECORD = `INSERT INTO protected_record VALUES (?, ?)
  ON CONFLICT(id) DO UPDATE SET content = excluded.content`;

function keyOf(secret, scope, purpose, backupId = "") {
  if (!Buffer.isBuffer(secret) || secret.length !== 32) {
    throw failure("LOCAL_KEY_REQUIRED", "A 256-bit local key is required.");
  }
  if (typeof scope?.tenantId !== "string" || !ID.test(scope.tenantId) ||
      typeof scope.installationId !== "string" || !ID.test(scope.installationId)) {
    throw failure("LOCAL_SCOPE_REQUIRED", "Tenant and installation scope is required.");
  }
  return Buffer.from(hkdfSync("sha256", secret, "Smart Khata protected storage v1",
    JSON.stringify([purpose, scope.tenantId, scope.installationId, backupId]), 32));
}

const assertRecordId = (id) => {
  if (typeof id !== "string" || !ID.test(id)) throw failure("LOCAL_RECORD", "Invalid record identifier.");
};

function driver() {
  // Electron packages the pinned Node-API binary. A future LAN process can use
  // the same service with the driver's prebuild for its own supported host.
  return process.platform === "win32" && process.arch === "x64"
    ? require("better-sqlite3-multiple-ciphers/win32-x64")
    : require("better-sqlite3-multiple-ciphers");
}

function assertEncryption(db) {
  const settings = {
    cipher: "sqlcipher", legacy: "4", hmac_use: "1", plaintext_header_size: "0",
    encrypt_temp_db: "1", temp_store: "2",
  };
  for (const [name, value] of Object.entries(settings)) {
    if (String(db.pragma(name, { simple: true })) !== value) {
      throw failure("LOCAL_CIPHER", "Required SQLite encryption capabilities are unavailable.");
    }
  }
}

function openEncrypted(file, key, { create = false, readonly = false } = {}) {
  const Database = driver();
  if (create) fs.closeSync(fs.openSync(file, "wx", 0o600));
  else {
    const handle = fs.openSync(file, "r");
    try {
      const header = Buffer.alloc(16);
      if (fs.readSync(handle, header) !== header.length || header.equals(Buffer.from("SQLite Format 3\0"))) {
        throw failure("LOCAL_DATABASE_AUTH", "The encrypted database could not be authenticated.");
      }
    } finally {
      fs.closeSync(handle);
    }
  }
  for (const suffix of ["-wal", "-shm", "-journal"]) localPath(file + suffix);
  const db = new Database(file, { readonly, fileMustExist: !create, timeout: BUSY_TIMEOUT_MS });
  try {
    db.exec(`PRAGMA cipher = 'sqlcipher'; PRAGMA legacy = 4; PRAGMA hmac_use = 1;
      PRAGMA plaintext_header_size = 0; PRAGMA encrypt_temp_db = 1; PRAGMA temp_store = MEMORY;`);
    assertEncryption(db);
    db.key(key);
    // Force an authenticated page read before allowing any write or migration.
    applicationId(db);
    db.exec("PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = ON;");
    return db;
  } catch (error) {
    db.close();
    if (error.code === "LOCAL_CIPHER") throw error;
    throw failure("LOCAL_DATABASE_AUTH", "The encrypted database could not be authenticated.");
  }
}

function readMeta(db) {
  const meta = db.prepare(READ_META).get();
  if (!meta || !UUID.test(meta.storeId) || !Number.isSafeInteger(meta.revision) || meta.revision < 0) {
    throw failure("LOCAL_INTEGRITY", "Protected database metadata is invalid.");
  }
  return meta;
}

function configureDurability(db, mode) {
  if (db.pragma("journal_mode = " + mode, { simple: true }) !== mode) {
    throw failure("LOCAL_DURABILITY", "Required SQLite journal mode is unavailable.");
  }
  db.exec("PRAGMA synchronous = FULL;");
  assertDurability(db, mode);
}

function assertDurability(db, mode) {
  if (db.pragma("synchronous", { simple: true }) !== 2 ||
      db.pragma("journal_mode", { simple: true }) !== mode ||
      db.pragma("foreign_keys", { simple: true }) !== 1) {
    throw failure("LOCAL_DURABILITY", "Required SQLite durability capabilities are unavailable.");
  }
}

function backupTag(file, key) {
  const mac = createHmac("sha256", key);
  const input = fs.openSync(file, "r");
  const chunk = Buffer.alloc(64 * 1024);
  try {
    let bytes;
    while ((bytes = fs.readSync(input, chunk)) !== 0) mac.update(chunk.subarray(0, bytes));
    return mac.digest();
  } finally {
    fs.closeSync(input);
  }
}

function inspectSnapshot(directory, backupId, scope, recoveryKey, recordId, recordIds) {
  const key = keyOf(recoveryKey, scope, "backup database", backupId);
  const tagKey = keyOf(recoveryKey, scope, "backup authentication", backupId);
  let db;
  try {
    const file = localPath(path.join(directory, FILE));
    if (["-wal", "-shm", "-journal"].some((suffix) => fs.existsSync(file + suffix))) {
      throw failure("LOCAL_BACKUP_INVALID", "The backup is not a standalone database.");
    }
    const tagFile = localPath(path.join(directory, "backup.auth"));
    if (fs.statSync(tagFile).size !== 32 || !timingSafeEqual(fs.readFileSync(tagFile), backupTag(file, tagKey))) {
      throw failure("LOCAL_BACKUP_INVALID", "Backup authentication failed.");
    }
    db = openEncrypted(file, key, { readonly: true });
    if (applicationId(db) !== BACKUP_ID || schemaVersion(db) !== BACKUP_MIGRATIONS.length) {
      throw failure("LOCAL_BACKUP_INVALID", "Unrecognized encrypted backup format.");
    }
    assertIntegrity(db, true);
    const metadata = db.prepare("SELECT * FROM backup_meta WHERE id = 1").get();
    if (metadata?.backup_id !== backupId || metadata.source_version !== BACKUP_SOURCE_VERSION) {
      throw failure("LOCAL_BACKUP_INVALID", "Backup metadata does not match.");
    }
    return {
      ...readMeta(db), createdAt: metadata.created_at, schemaVersion: metadata.source_version, readOnly: true,
      ...(recordId === undefined ? {} : { content: db.prepare(READ_RECORD).get(recordId)?.content }),
      ...(recordIds === undefined ? {} : { records: Object.fromEntries(recordIds.map((id) =>
        [id, db.prepare(READ_RECORD).get(id)?.content])) }),
    };
  } catch {
    throw failure("LOCAL_BACKUP_INVALID", "The encrypted backup could not be authenticated and verified.");
  } finally {
    key.fill(0);
    tagKey.fill(0);
    db?.close();
  }
}

function inspectProtectedBackup(directory, { scope, recoveryKey, recordId, recordIds } = {}) {
  const root = localPath(directory);
  const name = path.basename(root);
  const backupId = name.slice(BACKUP_PREFIX.length);
  if (!name.startsWith(BACKUP_PREFIX) || !UUID.test(backupId)) {
    throw failure("LOCAL_BACKUP_INVALID", "The encrypted backup is incomplete or unrecognized.");
  }
  if (recordId !== undefined) assertRecordId(recordId);
  if (recordIds !== undefined) {
    if (recordId !== undefined || !Array.isArray(recordIds) || recordIds.length > 51) throw new TypeError("Invalid backup record selection.");
    recordIds.forEach(assertRecordId);
  }
  return inspectSnapshot(root, backupId, scope, recoveryKey, recordId, recordIds);
}

function createSnapshot(db, root, destination, scope, recoveryKey) {
  const backupId = randomUUID();
  const key = keyOf(recoveryKey, scope, "backup database", backupId);
  const tagKey = keyOf(recoveryKey, scope, "backup authentication", backupId);
  try {
    const target = localPath(destination);
    const relative = path.relative(root, target);
    if (!relative || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
      throw failure("LOCAL_PATH", "Choose a backup location outside the active database directory.");
    }
    fs.mkdirSync(target, { recursive: true });
    if (diskStatus(target).lowSpace) throw failure("LOCAL_LOW_SPACE", "Insufficient backup disk space.");
    const finished = path.join(target, BACKUP_PREFIX + backupId);
    const pending = finished + ".partial";
    fs.mkdirSync(pending, { mode: 0o700 });
    const file = path.join(pending, FILE);
    const copy = openEncrypted(file, key, { create: true });
    try {
      configureDurability(copy, "delete");
      migrate(copy, BACKUP_MIGRATIONS, BACKUP_ID);
      inTransaction(db, () => {
        // The format is intentionally tied to this foundation schema. A new
        // source schema must explicitly extend the encrypted snapshot format.
        const version = schemaVersion(db);
        if (version !== BACKUP_SOURCE_VERSION || db.prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT IN ('protected_meta', 'protected_record')"
        ).get()) throw failure("LOCAL_BACKUP_SCHEMA", "This protected schema needs an updated backup format.");
        assertIntegrity(db, true);
        const { storeId, revision } = readMeta(db);
        inTransaction(copy, () => {
          copy.prepare(INSERT_META).run(storeId, revision);
          copy.prepare("INSERT INTO backup_meta VALUES (1, ?, ?, ?)").run(backupId, new Date().toISOString(), version);
          const insert = copy.prepare(PUT_RECORD);
          for (const { id, content } of db.prepare("SELECT id, content FROM protected_record").iterate()) {
            insert.run(id, content);
          }
        });
      });
    } finally {
      copy.close();
    }
    fs.writeFileSync(path.join(pending, "backup.auth"), backupTag(file, tagKey), { flag: "wx", flush: true, mode: 0o600 });
    const metadata = inspectSnapshot(pending, backupId, scope, recoveryKey);
    fs.renameSync(pending, finished);
    return { directory: finished, ...metadata };
  } finally {
    key.fill(0);
    tagKey.fill(0);
  }
}

function openProtectedDatabase(directory, { scope, rootKey, create = false } = {}) {
  const root = localPath(directory);
  const trustedScope = { tenantId: scope?.tenantId, installationId: scope?.installationId };
  const key = keyOf(rootKey, trustedScope, "active database");
  let db;
  try {
    if (root.endsWith(".partial") || path.basename(root).startsWith(BACKUP_PREFIX) ||
        fs.existsSync(path.join(root, "backup.auth"))) {
      throw failure("LOCAL_BACKUP_READ_ONLY", "Encrypted backups can only be inspected read-only.");
    }
    const file = localPath(path.join(root, FILE));
    const existing = fs.existsSync(file);
    if (!existing && (!create || ["-wal", "-shm", "-journal"].some((suffix) =>
      fs.lstatSync(file + suffix, { throwIfNoEntry: false })))) {
      throw failure("LOCAL_DATABASE_MISSING", "The encrypted database is missing.");
    }
    if (create) fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    if (diskStatus(root).lowSpace) throw failure("LOCAL_LOW_SPACE", "Insufficient local disk space.");
    db = openEncrypted(file, key, { create: !existing });
    if (existing) {
      if (applicationId(db) !== DATABASE_ID || schemaVersion(db) !== MIGRATIONS.length) {
        throw failure("LOCAL_DATABASE_ID", "The encrypted database belongs to an unsupported format.");
      }
      assertIntegrity(db, true);
      readMeta(db);
    }
    configureDurability(db, "wal");
    db.exec("PRAGMA wal_autocheckpoint = 1000;");
    if (!existing) {
      // Include the store identity in the same migration transaction.
      migrate(db, [`${MIGRATIONS[0]} INSERT INTO protected_meta VALUES (1, '${randomUUID()}', 0);`], DATABASE_ID);
    }
    const put = db.prepare(PUT_RECORD);
    const read = db.prepare(READ_RECORD);
    const advance = db.prepare("UPDATE protected_meta SET revision = revision + 1 WHERE id = 1 AND revision = ?");
    return Object.freeze({
      metadata() {
        return readMeta(db);
      },
      readRecord(id) {
        assertRecordId(id);
        return read.get(id)?.content;
      },
      transact(expectedRevision, work) {
        if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER) {
          throw failure("LOCAL_REVISION", "Invalid expected revision.");
        }
        if (diskStatus(root).lowSpace) throw failure("LOCAL_LOW_SPACE", "Insufficient local disk space.");
        return inTransaction(db, () => {
          if (!advance.run(expectedRevision).changes) throw failure("LOCAL_VERSION_CONFLICT", "Local revision changed.");
          let active = true;
          function check(id) {
            if (!active) throw failure("LOCAL_TRANSACTION_CLOSED", "Local transaction has ended.");
            assertRecordId(id);
          }
          try {
            return work(Object.freeze({
              get(id) {
                check(id);
                return read.get(id)?.content;
              },
              put(id, content) {
                check(id);
                if (!Buffer.isBuffer(content)) throw failure("LOCAL_RECORD", "Protected content must be a buffer.");
                put.run(id, content);
              },
            }));
          } finally {
            active = false;
          }
        });
      },
      createBackup(destination, recoveryKey) {
        if (!db.open || db.inTransaction) throw failure("LOCAL_BUSY", "Protected backup is unavailable.");
        return createSnapshot(db, root, destination, trustedScope, recoveryKey);
      },
      securityReadiness({ backupDirectory, recoveryKey } = {}) {
        let prerequisitesMet = false;
        try {
          prerequisitesMet = inTransaction(db, () => {
            assertEncryption(db);
            assertDurability(db, "wal");
            assertIntegrity(db, true);
            if (diskStatus(root).lowSpace) return false;
            const active = readMeta(db);
            const backup = inspectProtectedBackup(backupDirectory, { scope: trustedScope, recoveryKey });
            return active.storeId === backup.storeId && active.revision === backup.revision;
          });
        } catch {
          // Paths, key errors and database details stay inside the trusted host.
        }
        return { prerequisitesMet, sensitiveDataAllowed: false, offlinePostingEnabled: false };
      },
      close() {
        if (!db.open) return;
        if (db.inTransaction) throw failure("LOCAL_BUSY", "Finish the protected transaction before shutdown.");
        db.close();
      },
    });
  } catch (error) {
    db?.close();
    throw error;
  } finally {
    key.fill(0);
  }
}

module.exports = { openProtectedDatabase, inspectProtectedBackup, generateRecoveryKey: () => randomBytes(32) };
