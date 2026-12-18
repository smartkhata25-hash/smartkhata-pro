const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

async function withRuntimeKey(directory, safeStorage, work, { initialize = false } = {}) {
  if (typeof work !== "function") throw new TypeError("A trusted key consumer is required.");
  if (process.platform !== "win32" || !await safeStorage.isAsyncEncryptionAvailable()) {
    throw Object.assign(new Error("Windows key protection is unavailable."), { code: "LOCAL_KEY_UNAVAILABLE" });
  }
  const file = path.join(directory, "runtime-key.dpapi");
  const existing = await fs.lstat(file).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  let key;
  if (existing) {
    try {
      if (!existing.isFile() || existing.isSymbolicLink()) throw new Error();
      const { result } = await safeStorage.decryptStringAsync(await fs.readFile(file));
      if (!/^[a-f0-9]{64}$/.test(result)) throw new Error();
      key = Buffer.from(result, "hex");
    } catch {
      throw Object.assign(new Error("The protected key could not be decrypted."), { code: "LOCAL_KEY_INVALID" });
    }
  } else {
    const protectedData = await fs.lstat(path.join(directory, "protected")).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (!initialize || protectedData) {
      throw Object.assign(new Error("The protected key is missing."), { code: "LOCAL_KEY_MISSING" });
    }
    key = randomBytes(32);
  }
  try {
    if (!existing) {
      const sealed = await safeStorage.encryptStringAsync(key.toString("hex"));
      await fs.writeFile(file, sealed, { flag: "wx", mode: 0o600, flush: true });
    }
    return await work(key);
  } finally {
    key.fill(0);
  }
}

async function protectRuntimeKey(directory, safeStorage) {
  try {
    return await withRuntimeKey(directory, safeStorage, () => true, { initialize: true });
  } catch (error) {
    if (error.code === "LOCAL_KEY_UNAVAILABLE") return false;
    throw error;
  }
}

module.exports = { protectRuntimeKey, withRuntimeKey };
