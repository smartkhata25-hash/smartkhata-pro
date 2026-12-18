const assert = require("node:assert/strict");
const { test } = require("node:test");
const cron = require("node-cron");
const User = require("../models/User");
const Installation = require("../models/Installation");
const { initProgress } = require("../services/backupProgressService");
const { startAutoBackup } = require("../services/backupScheduler");

function interceptCron(t) {
  let callback;
  const stop = t.mock.fn();
  t.mock.method(cron, "schedule", (expression, run, { timezone }) => {
    assert.equal(expression, "0 14 * * *");
    assert.equal(timezone, "Asia/Karachi");
    callback = run;
    return { stop };
  });
  const shutdown = startAutoBackup();
  return { run: callback, stop, shutdown };
}

test("backup scheduler shutdown waits for an in-progress scheduled batch", async (t) => {
  const owners = Promise.withResolvers();
  t.mock.method(User, "find", () => ({ lean: () => owners.promise }));
  const { run, stop, shutdown } = interceptCron(t);

  const batch = run();
  let finished = false;
  const shuttingDown = shutdown().then(() => { finished = true; });
  try {
    await Promise.resolve();
    assert.equal(stop.mock.callCount(), 1);
    assert.equal(finished, false);
  } finally {
    owners.resolve([]);
    await Promise.all([batch, shuttingDown]);
  }
  assert.equal(finished, true);
});

test("backup scheduler shutdown cancels a pending automatic retry", async (t) => {
  const ownerId = "100000000000000000000099";
  const retry = {};
  t.mock.method(User, "find", () => ({ lean: async () => [{ _id: ownerId }] }));
  t.mock.method(User, "exists", async () => ({ _id: ownerId }));
  t.mock.method(Installation, "exists", async () => null);
  initProgress(ownerId);
  const scheduleRetry = t.mock.method(globalThis, "setTimeout", (_callback, delay) => {
    assert.equal(delay, 30 * 60 * 1000);
    return retry;
  });
  const cancelRetry = t.mock.method(globalThis, "clearTimeout", () => {});
  const { run, shutdown } = interceptCron(t);
  try {
    await run();
    assert.equal(scheduleRetry.mock.callCount(), 1);
  } finally { await shutdown(); }
  assert.equal(cancelRetry.mock.calls[0].arguments[0], retry);
});
