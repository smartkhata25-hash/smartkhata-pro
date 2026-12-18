const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { BACKUP_DIR, TEMP_DIR } = require("../config/backupPaths");
const { listTenantObjects, deleteTenantObject } = require("./cloudListService");

const retentionNotice = "Local cleanup covers this server's backup directories. Shared database snapshots, provider-retained copies, downloads and legacy uploads without verified exclusive ownership follow their existing retention policies.";

async function listLocal(directory, pattern, directories = false) {
  try {
    // Refuse a redirected storage directory.
    const stats = await fs.lstat(directory);
    if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error("Unsafe backup directory");
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => pattern.test(entry.name) && (directories ? entry.isDirectory() : entry.isFile()))
      .map((entry) => path.join(directory, entry.name));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function inventory(userId) {
  const id = String(userId);
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Error("Invalid storage ownership ID");
  const backupPattern = new RegExp(`^smartkhata-(?:safety-)?backup-${id}-\\d+\\.zip$`);
  const [backups, temp, downloads, uploads, cloud] = await Promise.all([
    listLocal(BACKUP_DIR, backupPattern),
    listLocal(TEMP_DIR, new RegExp(`^(?:(?:regular|safety)-${id}-\\d+-[a-z0-9]+|restore-${id}-\\d+)$`), true),
    listLocal(os.tmpdir(), new RegExp(`^smartkhata-download-${id}-\\d+-[a-z0-9]+-smartkhata-backup-${id}-\\d+\\.zip$`)),
    listLocal(path.resolve(__dirname, "../../uploads/temp-backups"), new RegExp(`^backup-${id}-\\d+-[a-f0-9]+\\.zip$`)),
    listTenantObjects(id),
  ]);
  return { backups, temp, downloads, uploads, cloud };
}

async function previewStorage(userId) {
  const { backups, cloud } = await inventory(userId);
  const sizes = await Promise.all(backups.map((file) => fs.stat(file)));
  return {
    backupCount: backups.length + cloud.filter((item) => item.backup).length,
    storageBytes: sizes.reduce((total, item) => total + item.size, 0) +
      cloud.reduce((total, item) => total + item.size, 0),
    retentionNotice,
  };
}

async function cleanStorage(userId, checkpoint) {
  const { backups, temp, downloads, uploads, cloud } = await inventory(userId);
  for (const file of [...backups, ...downloads, ...uploads]) {
    await checkpoint();
    await fs.rm(file, { force: true });
  }
  for (const directory of temp) {
    await checkpoint();
    await fs.rm(directory, { recursive: true, force: true });
  }
  for (const { key } of cloud) {
    await checkpoint();
    await deleteTenantObject(userId, key);
  }
  const remaining = await inventory(userId);
  if (Object.values(remaining).some((entries) => entries.length)) {
    throw Object.assign(new Error("Tenant storage is still present"), { code: "StorageStillPresent" });
  }
  return { status: "cleaned", retentionNotice };
}

module.exports = { previewStorage, cleanStorage, retentionNotice };
