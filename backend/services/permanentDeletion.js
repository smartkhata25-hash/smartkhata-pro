const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const User = require("../models/User");
const Installation = require("../models/Installation");
const InviteCode = require("../models/InviteCode");
const PasswordReset = require("../models/PasswordReset");
const Notification = require("../models/Notification");
const UserDeletion = require("../models/UserDeletion");
const { businessRecords, accountRecords } = require("./deletionRegistry");
const storage = require("./deletionStorage");
const { normalizeModuleConfig } = require("../utils/moduleConfig");
const { clearProgress } = require("./backupProgressService");
const { clearUserDashboardCache } = require("./dashboardCacheService");
const { clearUserProductPerformanceCache } = require("./reports/productPerformanceCacheService");
const { clearTravelReportCache } = require("./travel/travelReportCacheService");
const { touchCloudAuthority, withConnectedFinancialExclusion } = require("./financialFence");

function refusal(message, status = 409) {
  return Object.assign(new Error(message), { status });
}

function isOwner(user) {
  return [undefined, null, "", "owner"].includes(user.accountRole) && !user.businessOwnerId;
}

async function inspectTarget(targetId, adminId, session = null) {
  if (!mongoose.isObjectIdOrHexString(targetId)) throw refusal("Invalid user ID.", 400);
  const target = await User.findById(targetId).session(session).lean();
  if (!target) throw refusal("User not found.", 404);
  if (String(target._id) === String(adminId) || target.role !== "staff") {
    throw refusal("Privileged accounts cannot be permanently deleted.", 403);
  }
  if (target.deletionHold) throw refusal("This account is subject to a deletion hold.");

  const owner = isOwner(target);
  if (!owner && (target.accountRole !== "staff" || !target.businessOwnerId)) {
    throw refusal("Account ownership could not be verified.");
  }
  const tenant = owner ? target : await User.findById(target.businessOwnerId).session(session).lean();
  if (!tenant || !isOwner(tenant) || (!owner && (tenant.deletionPending || tenant.isDeleted || tenant.deletionHold))) {
    throw refusal("The business owner is unavailable or subject to a deletion hold.");
  }

  const linked = await User.find({ businessOwnerId: target._id }).session(session).lean();
  if (linked.length && (!owner || linked.some((user) =>
    user.accountRole !== "staff" || user.role !== "staff" || user.deletionHold || user.deletionPending
  ))) {
    throw refusal("A linked account has ambiguous ownership, privileged access, a hold, or a separate deletion in progress.");
  }
  if (!target.deletionPending) {
    let blocked = target.staffStatus === "blocked" && !owner;
    if (owner) {
      blocked = Boolean(await Installation.exists({ userId: target._id }).session(session)) &&
        !(await Installation.exists({ userId: target._id, isActive: true }).session(session));
    }
    if (!blocked) throw refusal("Block this account before requesting permanent deletion.");
  }
  return { target, tenant, owner, linked, ids: [target._id, ...linked.map((user) => user._id)] };
}

async function preview(targetId, adminId, storageProvider = storage) {
  const { target, tenant, owner, linked, ids } = await inspectTarget(targetId, adminId);
  const counts = [];
  if (owner) {
    for (const { model, field } of businessRecords) {
      counts.push({ name: model.modelName, count: await model.countDocuments({ [field]: target._id }) });
    }
  }
  const modules = normalizeModuleConfig(tenant).enabledModules;
  const configuredModules = Object.keys(modules).filter((module) => modules[module] ||
    counts.some(({ name, count }) => count > 0 && name.toLowerCase().startsWith(module)));
  const inventory = { backupCount: 0, storageBytes: 0, retentionNotice: storage.retentionNotice };
  for (const id of ids) {
    const scope = await storageProvider.previewStorage(id).catch((error) => {
      throw refusal(`Storage inventory is unavailable (${diagnosticCode(error)}).`, 503);
    });
    inventory.backupCount += scope.backupCount;
    inventory.storageBytes += scope.storageBytes;
  }
  const audit = await UserDeletion.findById(target._id).select("status failure").lean();
  return {
    id: target._id, tenantId: tenant._id, name: target.name, email: target.email,
    accountType: owner ? "Business owner" : "Staff",
    status: audit?.status || "blocked", failure: audit?.failure,
    modules: configuredModules, staffCount: linked.length,
    recordCount: counts.reduce((total, entry) => total + entry.count, 0),
    ...inventory,
  };
}

async function stage(targetId, adminId, email, tenantId) {
  return mongoose.connection.transaction(async (session) => {
    await touchCloudAuthority(tenantId, session);
    const plan = await inspectTarget(targetId, adminId, session);
    const { target, tenant, ids, linked, owner } = plan;
    if (target.email !== email || String(tenant._id) !== tenantId) {
      throw refusal("The target email or business identity no longer matches the preview.", 400);
    }
    if (target.deletionPending) {
      const audit = await UserDeletion.findById(target._id).session(session).lean();
      if (!audit || String(audit.tenantId) !== tenantId) throw refusal("Deletion state requires review.");
      return;
    }

    // Serialize against authenticated work, login provisioning, backup and restore.
    // For a staff target, also serialize against in-flight owner staff management.
    if (!owner) {
      const guard = await User.updateOne(
        { _id: tenant._id, "activeOperations.0": { $exists: false }, deletionPending: { $ne: true } },
        { $inc: { deletionFence: 1 } }, { session, timestamps: false },
      );
      if (!guard.matchedCount) throw refusal("The business has work in progress. Try again when it finishes.");
    }
    const locked = await User.updateOne(
      { _id: target._id, "activeOperations.0": { $exists: false } },
      { $set: { deletionPending: true, adminBlocked: true } }, { session },
    );
    if (!locked.matchedCount) throw refusal("The account has work in progress. Try again when it finishes.");
    if (linked.length) {
      const result = await User.updateMany(
        { _id: { $in: linked.map((user) => user._id) }, "activeOperations.0": { $exists: false } },
        { $set: { adminBlocked: true } }, { session },
      );
      if (result.matchedCount !== linked.length) throw refusal("Linked staff have work in progress. Try again.");
    }

    const counts = {};
    for (const model of accountRecords.filter((entry) => entry !== Notification)) {
      const result = await model.deleteMany({ userId: { $in: ids } }).session(session);
      counts[model.modelName] = result.deletedCount;
    }
    const emails = [target, ...linked].map((user) => user.email).filter(Boolean);
    // These credential records have no owner IDs. Resolve their unique email
    // from the already-verified and locked account documents.
    for (const model of [PasswordReset, InviteCode]) {
      const emailScope = { email: { $in: emails } };
      const rows = await model.find(emailScope).select("_id").session(session).lean();
      const result = await model.deleteMany({ ...emailScope, _id: { $in: rows.map((row) => row._id) } }).session(session);
      counts[model.modelName] = result.deletedCount;
    }
    await UserDeletion.create([{
      _id: target._id, administratorId: adminId, tenantId: tenant._id,
      status: "pending", counts,
    }], { session });
  });
}

async function execute({ targetId, adminId, email, tenantId, background = false }, storageProvider = storage) {
  let acknowledge;
  const started = new Promise((resolve) => { acknowledge = resolve; });
  const cleanup = withConnectedFinancialExclusion(tenantId, async () => {
    await stage(targetId, adminId, email, tenantId);
    targetId = String(new mongoose.Types.ObjectId(targetId));
    const lease = randomUUID();
    const leaseUntil = () => new Date(Date.now() + 15 * 60 * 1000);
    const audit = await UserDeletion.findOneAndUpdate({
      _id: targetId,
      $or: [{ status: { $in: ["pending", "failed"] } }, { status: "deleting", leaseUntil: { $lt: new Date() } }],
    }, {
      $set: { status: "deleting", lease, leaseUntil: leaseUntil() },
      $unset: { failure: 1 },
    }, { returnDocument: "after" }).lean();
    if (!audit) throw refusal("Deletion is already running. Check deletion history.");
    acknowledge({ _id: targetId, status: "deleting" });
    return runCleanup({ targetId, tenantId, adminId, audit, lease, leaseUntil, storageProvider });
  }, { pristine: true }).catch((error) => {
    if (error.code === "AUTHORITY_CONFLICT") throw refusal("Financial authority and retained accounting evidence require review before permanent deletion.");
    throw error;
  });
  if (!background) return cleanup;
  void cleanup.catch((error) => console.error("Permanent deletion stopped:", error.status ? error.message : error.name));
  return Promise.race([started, cleanup]);
}

async function runCleanup({ targetId, tenantId, adminId, audit, lease, leaseUntil, storageProvider }) {
  let step = "storage cleanup";
  try {
    const checkpoint = async () => {
      const held = await User.exists({
        $or: [{ _id: targetId }, { businessOwnerId: targetId }, { _id: tenantId }],
        deletionHold: true,
      });
      if (held) throw refusal("Account deletion is paused because of a deletion hold.");
      const result = await UserDeletion.updateOne({ _id: targetId, lease }, { $set: { leaseUntil: leaseUntil() } });
      if (!result.matchedCount) throw refusal("Deletion worker lost its lease.");
    };
    let storageResult = audit.storage;
    if (storageResult?.status !== "cleaned") {
      await checkpoint();
      const { ids } = await inspectTarget(targetId, adminId);
      for (const id of ids) {
        const scope = await storageProvider.cleanStorage(String(id), checkpoint);
        if (scope?.status !== "cleaned") throw new Error("Storage cleanup could not be verified");
      }
      storageResult = { status: "cleaned", retentionNotice: storage.retentionNotice };
      const saved = await UserDeletion.updateOne({ _id: targetId, lease }, { $set: { storage: storageResult } });
      if (!saved.matchedCount) throw refusal("Deletion worker lost its lease.");
    }
    if (String(audit.tenantId) === targetId) {
      for (const { model, field } of businessRecords) {
        step = `database cleanup for ${model.modelName}`;
        await cleanCollection({ model, field, targetId, lease, leaseUntil });
      }
    }
    step = "account and notification cleanup";
    const result = await mongoose.connection.transaction(async (session) => {
      await touchCloudAuthority(tenantId, session);
      const current = await UserDeletion.findOne({ _id: targetId, lease }).session(session).lean();
      if (!current) throw refusal("Deletion worker lost its lease.");
      const { target, ids } = await inspectTarget(targetId, adminId, session);
      if (!target.deletionPending) throw refusal("Deletion lock is missing.");
      const counts = { ...current.counts };
      const notifications = await Notification.deleteMany({ userId: { $in: ids } }).session(session);
      counts.Notification = notifications.deletedCount;
      await Notification.updateMany({ seenBy: { $in: ids } }, { $pull: { seenBy: { $in: ids } } }, { session });
      const users = await User.deleteMany({ _id: { $in: ids }, role: "staff" }).session(session);
      if (users.deletedCount !== ids.length) throw refusal("Account membership changed during deletion.");
      counts.User = users.deletedCount;
      return UserDeletion.findOneAndUpdate({ _id: targetId, lease }, {
        $set: { status: "deleted", counts, completedAt: new Date() },
        $unset: { lease: 1, leaseUntil: 1, finishedCollections: 1 },
      }, { session, returnDocument: "after" }).select("-lease -leaseUntil -finishedCollections").lean();
    });
    clearProgress(targetId);
    if (String(targetId) === String(tenantId)) {
      clearUserDashboardCache(targetId);
      clearUserProductPerformanceCache(targetId);
      clearTravelReportCache(targetId);
    }
    return result;
  } catch (error) {
    const detail = error.status === 409 ? error.message : diagnosticCode(error);
    const failure = `${step} failed (${detail}).`;
    const failureState = { status: "failed", failure };
    if (step === "storage cleanup") failureState.storage = { status: "incomplete", retentionNotice: storage.retentionNotice };
    await UserDeletion.updateOne({ _id: targetId, lease }, {
      $set: failureState,
      $unset: { lease: 1, leaseUntil: 1 },
    });
    throw refusal(`${failure} The account remains blocked. Retry from Admin Device Control.`);
  }
}

function diagnosticCode(error) {
  const code = String(error.codeName || error.code || error.name || "Error");
  return /^[\w-]{1,60}$/.test(code) ? code : "Error";
}

async function cleanCollection({ model, field, targetId, lease, leaseUntil }) {
  const filter = { [field]: targetId };
  let finished = false;
  while (!finished) {
    finished = await mongoose.connection.transaction(async (session) => {
      await touchCloudAuthority(targetId, session);
      const auditFilter = { _id: targetId, lease };
      const job = await UserDeletion.findOne(auditFilter).session(session).lean();
      if (!job) throw refusal("Deletion worker lost its lease.");
      if (job.finishedCollections?.includes(model.modelName)) return true;
      const owner = await User.exists({ _id: targetId, deletionPending: true, deletionHold: { $ne: true } }).session(session);
      const heldStaff = await User.exists({ businessOwnerId: targetId, deletionHold: true }).session(session);
      if (!owner || heldStaff) throw refusal("Account deletion is paused or subject to a hold.");
      const rows = await model.find(filter).select("_id").limit(500).session(session).lean();
      const removed = rows.length
        ? await model.deleteMany({ ...filter, _id: { $in: rows.map((row) => row._id) } }).session(session)
        : { deletedCount: 0 };
      if (removed.deletedCount !== rows.length) throw refusal("The matched business records changed during cleanup.");
      const update = {
        $set: { leaseUntil: leaseUntil() },
        $inc: { [`counts.${model.modelName}`]: removed.deletedCount },
      };
      if (rows.length < 500) update.$addToSet = { finishedCollections: model.modelName };
      await UserDeletion.updateOne(auditFilter, update, { session });
      return rows.length < 500;
    });
  }
}

module.exports = { preview, execute, refusal };
