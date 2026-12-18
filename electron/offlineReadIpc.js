const { createReplica, offlineApi } = require("../frontend/src/offline/replica.mjs");
const { windowsReadStore } = require("./offlineReadStore");
const { isRuntimeSender } = require("./runtimeIpc");

const methods = {
  status: [], authorize: [4096], enroll: [4096, 128], unlock: [128], refresh: [4096],
  read: [], lock: [], logout: [], devices: [4096], heartbeat: [4096], prepareCheck: [4096], rename: [4096, 24, 80], prefer: [4096, 24],
};

function registerOfflineRead(ipcMain, getWindow, runtime, safeStorage) {
  let replica;
  const anchor = process.env.SMARTKHATA_OFFLINE_READ_PUBLIC_KEY;
  const target = process.env.SMARTKHATA_OFFLINE_READ_API;
  if (runtime && process.platform === "win32" && target && /^[\w-]{87}$/.test(anchor || "")) {
    try {
      replica = createReplica({ platform: "windows", anchor, api: offlineApi(target), store: windowsReadStore(runtime, safeStorage) });
    } catch { /* An invalid pilot configuration leaves the feature disabled. */ }
  }
  for (const [method, limits] of Object.entries(methods)) {
    ipcMain.handle(`smart-khata:offline-read:${method}`, async (event, ...args) => {
      if (!isRuntimeSender(event, getWindow()) || args.length !== limits.length ||
          args.some((value, i) => typeof value !== "string" || !value || value.length > limits[i])) return { error: "DENIED" };
      if (!replica) return method === "status" ? { enabled: false, offlinePostingEnabled: false } : { error: "OFFLINE_READ_DISABLED" };
      try { return await replica[method](...args); } catch (cause) {
        return { error: /^[A-Z_]{4,32}$/.test(cause.code || "") ? cause.code : "UNAVAILABLE",
          ...(/^[A-Z_]{4,32}$/.test(cause.reason || "") && { reason: cause.reason }) };
      }
    });
  }
  // Windows DPAPI device key: register and open without a passphrase.
  for (const [method, run] of Object.entries({ enrollDevice: (token) => replica.enroll(token, ""), unlockDevice: () => replica.unlock("") })) {
    ipcMain.handle(`smart-khata:offline-read:${method}`, async (event, ...args) => {
      if (!isRuntimeSender(event, getWindow()) || args.length !== (method === "enrollDevice" ? 1 : 0) ||
          args.some((value) => typeof value !== "string" || !value || value.length > 4096)) return { error: "DENIED" };
      if (!replica) return { error: "OFFLINE_READ_DISABLED" };
      try { return await run(...args); } catch (cause) {
        return { error: /^[A-Z_]{4,32}$/.test(cause.code || "") ? cause.code : "UNAVAILABLE",
          ...(/^[A-Z_]{4,32}$/.test(cause.reason || "") && { reason: cause.reason }) };
      }
    });
  }
  ipcMain.handle("smart-khata:offline-read:reportLost", async (event, token, id, confirmation, ...extra) => {
    const { confirmNumber, acknowledgeUnsynced } = confirmation || {};
    if (!isRuntimeSender(event, getWindow()) || !replica || extra.length || typeof token !== "string" || token.length > 4096 ||
        typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id) || typeof confirmNumber !== "string" || confirmNumber.length > 8 ||
        ![undefined, true].includes(acknowledgeUnsynced) && !Number.isSafeInteger(acknowledgeUnsynced)) return { error: "DENIED" };
    try {
      return await replica.reportLost(token, id, { confirmNumber, ...(acknowledgeUnsynced !== undefined && { acknowledgeUnsynced }) });
    } catch (cause) {
      return { error: cause.code === "DENIED" ? "DENIED" : "REFRESH_FAILED", ...(/^[A-Z_]{4,32}$/.test(cause.reason || "") && { reason: cause.reason }),
        ...(cause.details && { details: cause.details }) };
    }
  });
  ipcMain.handle("smart-khata:offline-read:policy", async (event, token, id, policy, ...extra) => {
    if (!isRuntimeSender(event, getWindow()) || !replica || extra.length || typeof token !== "string" || token.length > 4096 ||
        typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id) || typeof policy?.status !== "string" ||
        !Number.isInteger(policy.days) || !Number.isSafeInteger(policy.generation) || !Array.isArray(policy.features) ||
        policy.features.length > 25 || policy.features.some((item) => typeof item !== "string" || item.length > 30)) return { error: "DENIED" };
    try {
      const { status, features, days, generation } = policy;
      return await replica.policy(token, id, { status, features, days, generation });
    } catch (cause) {
      // The server's reason (for example WRITER_RECOVERY_REQUIRED) lets the owner's page offer the right next step.
      return { error: "POLICY_UPDATE_FAILED", ...(/^[A-Z_]{4,32}$/.test(cause?.reason || "") && { reason: cause.reason }) };
    }
  });
  // A device-key computer reopens its protected store on demand, so offline posting is not blocked by the idle lock.
  const writerUnlocked = async () => {
    const status = await replica?.status();
    if (status?.unlocked) return true;
    if (!status?.deviceKey) return false;
    return (await replica.unlock("").catch(() => null))?.unlocked === true;
  };
  return Object.assign(() => replica?.lock(), { writerUnlocked });
}

module.exports = { registerOfflineRead };
