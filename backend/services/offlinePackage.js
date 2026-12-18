const mongoose = require("mongoose");
const { Authority } = require("../models/FinancialAuthority");
const User = require("../models/User");
const Device = require("../models/UserDevice");
const { assertSyntheticFinancialDatabase, isSyntheticFinancialDatabase } = require("./financialFence");

const schema = new mongoose.Schema({ _id: String, version: Number, grantFence: Number, settings: mongoose.Schema.Types.Mixed,
  history: [mongoose.Schema.Types.Mixed] }, { autoCreate: false, autoIndex: false, versionKey: false });
const Package = mongoose.model("OfflinePackage", schema);
const TENANT_ID = /^[a-f0-9]{24}$/;
const day = 86400000;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

function businessDay(input) {
  if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input)) fail("Enter a valid package date.");
  const time = Date.parse(`${input}T00:00:00.000Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== input) fail("Enter a valid package date.");
  return time - 5 * 3600000;
}

function settingsOf(input) {
  const { enabled, suspendWriting, chargePaisa, startsOn, expiresOn, paymentStatus, paymentMethod, reference } = input || {};
  if (typeof enabled !== "boolean" || typeof suspendWriting !== "boolean" || !Number.isSafeInteger(chargePaisa) ||
      chargePaisa < 0 || chargePaisa > 10000000000 || !["paid", "pending", "unpaid"].includes(paymentStatus) ||
      !["cash", "bank", "online", "cheque", "manual", "none"].includes(paymentMethod) ||
      (paymentStatus === "paid" && paymentMethod === "none") || typeof reference !== "string" || reference.length > 120) {
    fail("Check the offline package charge and payment details.");
  }
  const startsAt = businessDay(startsOn);
  const expiresAt = businessDay(expiresOn) + day;
  if (expiresAt <= startsAt) fail("Package expiry must follow activation.");
  return { enabled, suspendWriting, chargePaisa, startsOn, expiresOn, startsAt, expiresAt, paymentStatus, paymentMethod, reference: reference.trim() };
}

// Offline is a one-time purchased facility: a business is either entitled or not, until an administrator changes it.
// Legacy package records (dates, payment status) are evaluated with their original rules until they are migrated.
const ENTITLEMENT = "entitlement";
const entitlementGranted = { "settings.mode": ENTITLEMENT, "settings.enabled": true };

function evaluatePackage(settings, now = Date.now()) {
  if (settings?.mode === ENTITLEMENT) {
    return settings.enabled === true ? { state: "active", read: true, write: true } : { state: "disabled", read: false, write: false };
  }
  if (!settings?.enabled) return { state: "disabled", read: false, write: false };
  if (settings.expiresAt <= now) return { state: "expired", read: false, write: false };
  if (settings.startsAt > now) return { state: "scheduled", read: false, write: false };
  if (settings.paymentStatus !== "paid") return { state: settings.paymentStatus, read: false, write: false };
  return { state: settings.suspendWriting ? "writing-suspended" : "active", read: true, write: !settings.suspendWriting, expiresAt: settings.expiresAt };
}

// Emergency kill switch (SMARTKHATA_OFFLINE_KILL_SWITCH, any value except empty/off/0/false): every business is treated as
// Offline Off. No new offline period, enrollment or download starts; a device holding an open batch can still reconcile it
// (the existing reconcile-only path), so nothing made offline is stranded or discarded. Online use is unaffected.
function offlineKillSwitchActive(env = process.env) {
  const value = String(env.SMARTKHATA_OFFLINE_KILL_SWITCH ?? "").trim().toLowerCase();
  return value !== "" && !["off", "0", "false"].includes(value);
}

async function effectivePackage(tenantId, now = Date.now(), session = null, lockGrant = false) {
  if (lockGrant && !session?.inTransaction()) throw new Error("A package grant must use the snapshot transaction.");
  if (offlineKillSwitchActive()) return { state: "suspended", read: false, write: false };
  const query = lockGrant ? Package.findOneAndUpdate({ _id: tenantId, $or: [entitlementGranted, { "settings.mode": { $exists: false },
    "settings.enabled": true, "settings.paymentStatus": "paid", "settings.startsAt": { $lte: now }, "settings.expiresAt": { $gt: now } }] },
  { $inc: { grantFence: 1 } }, { new: true }) : Package.findById(tenantId);
  const record = await query.select("settings").session(session).lean();
  return evaluatePackage(record?.settings, now);
}

async function findBusiness(tenantId) {
  if (!TENANT_ID.test(tenantId)) fail("Unknown business account.", 404);
  const user = await User.findOne({ _id: tenantId, accountRole: { $in: ["owner", null, ""] }, role: { $ne: "admin" },
    isDeleted: { $ne: true }, deletionPending: { $ne: true } }).select("name email preferredOfflineDevice").lean();
  if (!user) fail("Unknown business account.", 404);
  return user;
}

async function getOfflinePackage(tenantId) {
  assertSyntheticFinancialDatabase();
  const business = await findBusiness(tenantId);
  const record = await Package.findById(tenantId).lean();
  const authority = await Authority.findById(tenantId).select("state holder.deviceId holder.expiresAt").lean();
  const devices = await Device.find({ "offlineRead.tenantId": business._id })
    .select("deviceName userId offlineRead.number offlineRead.platform offlineRead.status offlineRead.lastSeen offlineRead.lastSuccessfulSync")
    .sort({ "offlineRead.number": 1, _id: 1 }).lean();
  return { business, devices, version: record?.version ?? 0, settings: record?.settings ?? null, history: record?.history ?? [],
    access: evaluatePackage(record?.settings), authority: { state: authority?.state ?? "cloud", deviceId: authority?.holder?.deviceId ?? null,
      expiresAt: authority?.holder?.expiresAt ?? null, pendingCommands: null } };
}

async function getOfflineAdministrationSummary(now = Date.now()) {
  assertSyntheticFinancialDatabase();
  const active = { role: { $ne: "admin" }, isDeleted: { $ne: true } };
  const [businesses, staff] = await Promise.all([
    User.find({ ...active, accountRole: { $in: ["owner", null, ""] } }).select("_id").lean(),
    User.countDocuments({ ...active, accountRole: "staff" }),
  ]);
  const ids = businesses.map(({ _id }) => _id);
  const [packages, devices] = await Promise.all([
    Package.find({ _id: { $in: ids.map(String) } }).select("settings").lean(),
    Device.aggregate([
      { $match: { "offlineRead.tenantId": { $in: ids } } },
      { $group: { _id: "$offlineRead.tenantId", count: { $sum: 1 }, recent: { $sum: { $cond: [
        { $and: [{ $eq: ["$offlineRead.status", "approved"] }, { $gte: ["$offlineRead.lastSeen", new Date(now - 15 * 60000)] }] }, 1, 0,
      ] } } } },
    ]),
  ]);
  return {
    businesses: ids.length, staff,
    packages: packages.map(({ _id, settings }) => ({ id: _id, enabled: settings?.enabled === true,
      state: evaluatePackage(settings, now).state, expiresOn: settings?.expiresOn ?? null })),
    devices: devices.map(({ _id, count, recent }) => ({ id: String(_id), count, recent })),
  };
}

async function saveOfflinePackage(tenantId, actorId, input) {
  assertSyntheticFinancialDatabase();
  await findBusiness(tenantId);
  const { version } = input || {};
  if (!Number.isSafeInteger(version) || version < 0) fail("Check the package history version.");
  // A business on the simple entitlement never returns to dated or payment-based packages.
  if (await Package.exists({ _id: tenantId, "settings.mode": ENTITLEMENT })) fail("Use the Offline On/Off control for this business.", 409);
  const settings = settingsOf(input);
  const at = Date.now();
  let result;
  try {
    result = await Package.findOneAndUpdate({ _id: tenantId, version }, { $set: { settings }, $inc: { version: 1 },
      $push: { history: { version: version + 1, actorId: String(actorId), at, ...settings } } },
    { new: true, upsert: version === 0, setDefaultsOnInsert: false }).lean();
  } catch (cause) {
    if (cause.code !== 11000) throw cause;
  }
  if (!result) fail("The package was updated by another administrator. Reload and try again.", 409);
  return getOfflinePackage(tenantId);
}

const ownerFilter = { role: { $ne: "admin" }, accountRole: { $in: ["owner", null, ""] }, isDeleted: { $ne: true } };
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function entitlementUpdate(record, actorId, enabled, at) {
  const version = record?.version ?? 0;
  const settings = { mode: ENTITLEMENT, enabled, changedAt: at, changedBy: String(actorId) };
  // The first switch to the simple entitlement keeps the last legacy package beside the full history.
  const keepLegacy = record?.settings && record.settings.mode !== ENTITLEMENT && !record.legacySettings ? { legacySettings: record.settings } : {};
  return { filter: { _id: record?._id, version }, update: { $set: { settings, ...keepLegacy }, $inc: { version: 1 },
    $push: { history: { version: version + 1, kind: ENTITLEMENT, actorId: String(actorId), at, enabled } } } };
}

async function setOfflineEntitlement(tenantId, actorId, input) {
  assertSyntheticFinancialDatabase();
  await findBusiness(tenantId);
  const { enabled, version } = input || {};
  if (typeof enabled !== "boolean" || !Number.isSafeInteger(version) || version < 0) fail("Choose Offline On or Off.");
  const record = await Package.findById(tenantId).lean();
  if ((record?.version ?? 0) !== version) fail("This business was updated by another administrator. Reload and try again.", 409);
  const { filter, update } = entitlementUpdate(record || { _id: tenantId }, actorId, enabled, Date.now());
  let result;
  try {
    result = await Package.findOneAndUpdate(filter, update, { new: true, upsert: version === 0, setDefaultsOnInsert: false }).lean();
  } catch (cause) {
    if (cause.code !== 11000) throw cause;
  }
  if (!result) fail("This business was updated by another administrator. Reload and try again.", 409);
  return { id: tenantId, enabled: evaluatePackage(result.settings).write, version: result.version, changedAt: result.settings.changedAt };
}

async function listOfflineEntitlements({ q = "", status = "all", page = 1, size = 20 } = {}) {
  // Reading is always allowed so the Admin Panel can show the real state, including a host that is not (yet) verified for
  // offline financial work or an active emergency kill switch. Changing a setting still requires the verified host.
  const host = { ready: isSyntheticFinancialDatabase(), killSwitch: offlineKillSwitchActive() };
  const limit = Math.min(Math.max(Number.parseInt(size, 10) || 20, 5), 50);
  const search = String(q).trim().slice(0, 80);
  const filter = { ...ownerFilter, ...(search && { $or: ["businessName", "name", "fullName", "email"]
    .map((field) => ({ [field]: { $regex: escape(search), $options: "i" } })) }) };
  const packages = await Package.find({}).select("settings version").lean();
  const enabledIds = packages.filter(({ settings }) => evaluatePackage(settings).write).map(({ _id }) => _id);
  const enabledObjectIds = enabledIds.filter((id) => TENANT_ID.test(id)).map((id) => new mongoose.Types.ObjectId(id));
  const scoped = status === "enabled" ? { ...filter, _id: { $in: enabledObjectIds } } :
    status === "disabled" ? { ...filter, _id: { $nin: enabledObjectIds } } : filter;
  const [total, enabledCount, owners] = await Promise.all([User.countDocuments(scoped),
    User.countDocuments({ ...ownerFilter, _id: { $in: enabledObjectIds } }), User.countDocuments(ownerFilter)]);
  const pages = Math.max(1, Math.ceil(total / limit));
  const current = Math.min(Math.max(Number.parseInt(page, 10) || 1, 1), pages);
  const users = await User.find(scoped).select("businessName name fullName email").sort({ businessName: 1, name: 1, _id: 1 })
    .skip((current - 1) * limit).limit(limit).lean();
  const ids = users.map(({ _id }) => _id);
  const byId = new Map(packages.map((row) => [row._id, row]));
  const [devices, busy] = await Promise.all([
    Device.aggregate([{ $match: { "offlineRead.tenantId": { $in: ids }, "offlineRead.status": { $ne: "revoked" } } },
      { $group: { _id: "$offlineRead.tenantId", count: { $sum: 1 } } }]),
    mongoose.connection.db.collection("tradingprovisionalbatches").find({ tenantId: { $in: ids.map(String) }, state: { $ne: "closed" } })
      .project({ tenantId: 1 }).toArray(),
  ]);
  const deviceCount = new Map(devices.map(({ _id, count }) => [String(_id), count]));
  const pending = new Set(busy.map(({ tenantId }) => tenantId));
  return { total, page: current, pages, size: limit, host, counts: { all: owners, enabled: enabledCount, disabled: owners - enabledCount },
    rows: users.map((user) => {
      const row = byId.get(String(user._id));
      const enabled = evaluatePackage(row?.settings).write;
      return { id: String(user._id), business: user.businessName || user.name || "", owner: user.fullName || user.name || "", email: user.email,
        enabled, effective: enabled && host.ready && !host.killSwitch, legacy: Boolean(row?.settings && row.settings.mode !== ENTITLEMENT),
        changedAt: row?.settings?.changedAt ?? null, version: row?.version ?? 0, devices: deviceCount.get(String(user._id)) ?? 0,
        reconciling: pending.has(String(user._id)) };
    }) };
}

// One-time, idempotent: a currently active paid package becomes an indefinite entitlement; everything else becomes Off.
// History and the last legacy settings are retained.
async function migrateLegacyOfflinePackages(actorId = "migration", now = Date.now()) {
  assertSyntheticFinancialDatabase();
  const report = [];
  for (const record of await Package.find({ "settings.mode": { $ne: ENTITLEMENT } }).lean()) {
    const legacy = evaluatePackage(record.settings, now);
    const enabled = legacy.state === "active";
    const { filter, update } = entitlementUpdate(record, actorId, enabled, now);
    update.$push.history.migratedFrom = legacy.state;
    const result = await Package.updateOne(filter, update);
    report.push({ id: record._id, from: legacy.state, enabled, updated: result.modifiedCount === 1 });
  }
  return report;
}

module.exports = { Package, effectivePackage, offlineKillSwitchActive, evaluatePackage, getOfflinePackage, saveOfflinePackage, getOfflineAdministrationSummary,
  setOfflineEntitlement, listOfflineEntitlements, migrateLegacyOfflinePackages, entitlementUpdate, ENTITLEMENT };
