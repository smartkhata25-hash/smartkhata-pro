const interval = 15 * 60 * 1000;

function createFinancialBackupSchedule({ database, destination, recoveryKey, clock = Date.now }) {
  if (!database || typeof destination !== "string" || !destination || !Buffer.isBuffer(recoveryKey) || recoveryKey.length !== 32) {
    throw new TypeError("A protected database, backup destination and recovery key are required.");
  }
  let backup;
  let failed = false;
  let next = clock() + interval;
  let timer;

  function status() {
    return { configured: true, ready: Boolean(backup && backup.revision === database.metadata().revision), failed,
      lastVerifiedAt: backup?.verifiedAt ?? null, next };
  }

  function runDue() {
    const now = clock();
    if (now < next) return status();
    next = now + interval;
    const { revision } = database.metadata();
    if (backup?.revision === revision && !failed) return status();
    try {
      const created = database.createBackup(destination, recoveryKey);
      backup = { revision: created.revision, verifiedAt: now };
      failed = false;
    } catch {
      failed = true;
    }
    return status();
  }

  return Object.freeze({
    status, runDue,
    start() { if (!timer) { timer = setInterval(runDue, interval); timer.unref?.(); } },
    stop() { clearInterval(timer); timer = undefined; },
  });
}

module.exports = { createFinancialBackupSchedule, interval };
