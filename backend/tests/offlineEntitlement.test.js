const assert = require("node:assert/strict");
const { test } = require("node:test");
const { evaluatePackage, entitlementUpdate, ENTITLEMENT } = require("../services/offlinePackage");

const now = Date.parse("2026-12-12T10:00:00Z");
const legacy = (extra) => ({ enabled: true, suspendWriting: false, paymentStatus: "paid", startsAt: now - 1e6, expiresAt: now + 1e6, ...extra });

test("entitlement is a simple on/off without dates or payment", () => {
  assert.deepEqual(evaluatePackage({ mode: ENTITLEMENT, enabled: true }, now), { state: "active", read: true, write: true });
  assert.deepEqual(evaluatePackage({ mode: ENTITLEMENT, enabled: false }, now), { state: "disabled", read: false, write: false });
  // Leftover legacy fields never affect an entitlement record.
  assert.equal(evaluatePackage({ mode: ENTITLEMENT, enabled: true, expiresAt: now - 1, paymentStatus: "unpaid" }, now).write, true);
  assert.equal(evaluatePackage({ mode: ENTITLEMENT, enabled: "yes" }, now).write, false);
  assert.equal(evaluatePackage(null, now).write, false);
});

test("legacy packages keep their original evaluation until migrated", () => {
  assert.equal(evaluatePackage(legacy(), now).state, "active");
  assert.equal(evaluatePackage(legacy({ expiresAt: now }), now).state, "expired");
  assert.equal(evaluatePackage(legacy({ paymentStatus: "pending" }), now).write, false);
  assert.equal(evaluatePackage(legacy({ suspendWriting: true }), now).write, false);
});

test("switching to entitlement keeps history and the last legacy package, version-guarded", () => {
  const record = { _id: "6b1bdda211a39ee91792a7cc", version: 3, settings: legacy({ chargePaisa: 500000 }), history: [{}, {}, {}] };
  const { filter, update } = entitlementUpdate(record, "admin1", true, now);
  assert.deepEqual(filter, { _id: record._id, version: 3 });
  assert.deepEqual(update.$set.settings, { mode: ENTITLEMENT, enabled: true, changedAt: now, changedBy: "admin1" });
  assert.equal(update.$set.legacySettings, record.settings);
  assert.deepEqual(update.$inc, { version: 1 });
  assert.deepEqual(update.$push.history, { version: 4, kind: ENTITLEMENT, actorId: "admin1", at: now, enabled: true });
  assert.equal("$unset" in update, false, "history and legacy data are never removed");

  const next = { ...record, version: 4, settings: update.$set.settings, legacySettings: record.settings };
  const again = entitlementUpdate(next, "admin2", false, now + 1);
  assert.equal("legacySettings" in again.update.$set, false, "the original legacy package is not overwritten");
  assert.equal(again.update.$push.history.version, 5);
});

test("a business without any record starts at version 0 and is off unless explicitly enabled", () => {
  const { filter, update } = entitlementUpdate({ _id: "6b1bdda211a39ee91792a7cc" }, "admin1", false, now);
  assert.equal(filter.version, 0);
  assert.equal(update.$set.settings.enabled, false);
  assert.equal("legacySettings" in update.$set, false);
});

test("migration enables only a currently active paid legacy package", () => {
  const migrated = (settings) => evaluatePackage(settings, now).state === "active";
  assert.equal(migrated(legacy()), true);
  for (const settings of [legacy({ suspendWriting: true }), legacy({ paymentStatus: "unpaid" }), legacy({ expiresAt: now - 1 }),
    legacy({ startsAt: now + 1 }), legacy({ enabled: false }), undefined]) assert.equal(migrated(settings), false);
});
