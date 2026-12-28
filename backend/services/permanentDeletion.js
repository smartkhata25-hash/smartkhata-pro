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

const availableLease = (now, recovery = false) => [
  { status: { $in: recovery ? ["pending"] : ["pending", "failed"] } },
  { status: "deleting", $or: [{ leaseUntil: { $lte: now } }, { leaseUntil: null }] },
];
const ownedLease = (_id, lease) => ({ _id, lease, status: "deleting", leaseUntil: { $gt: new Date() } });

function deletionStatus(item, now = new Date()) {
  let state = item.status;
  if (item.status === "deleting" && !(item.leaseUntil > now)) state = "interrupted";
  if (item.recoveryBlocked && ["pending", "interrupted"].includes(state)) state = "failed";
  const authorizedCollections = String(item._id) === String(item.tenantId) ? businessRecords.length : 0;
  return {
    _id: item._id, tenantId: item.tenantId, administratorId: item.administratorId,
    status: item.status, state, retryable: ["failed", "interrupted"].includes(state),
    completedCollections: item.finishedCollections?.length ?? (item.status === "deleted" ? null : 0),
    totalCollections: authorizedCollections, lastProgressAt: item.lastProgressAt || item.updatedAt,
    createdAt: item.createdAt, completedAt: item.completedAt, storage: item.storage,
    counts: item.counts, failure: item.failure,
  };
}

async function inspectTarget(targetId, adminId, session = null) {
  if (!mongoose.isObjectIdOrHexString(targetId)) throw refusal("Invalid user ID.", 400);
  const target = await User.findById(targetId).select("+activeOperations").session(session).lean();
  if (!target || target.isDeleted) throw refusal("User not found.", 404);
  if (String(target._id) === String(adminId) || target.role !== "staff") {
    throw refusal("Privileged accounts cannot be permanently deleted.", 403);
  }
  if (target.deletionHold) throw refusal("This account is subject to a deletion hold.");

  const owner = isOwner(target);
  if (!owner && (target.accountRole !== "staff" || !target.businessOwnerId)) {
    throw refusal("Account ownership could not be verified.");
  }
  const tenant = owner ? target : await User.findById(target.businessOwnerId).select("+activeOperations").session(session).lean();
  if (!tenant || !isOwner(tenant) || (!owner && (tenant.deletionPending || tenant.isDeleted || tenant.deletionHold))) {
    throw refusal("The business owner is unavailable or subject to a deletion hold.");
  }

  const linked = await User.find({ businessOwnerId: target._id }).select("+activeOperations").session(session).lean();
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
  const audit = await UserDeletion.findById(target._id).lean();
  if (target.deletionPending && audit) return {
    ...deletionStatus(audit), id: target._id, name: target.name, email: target.email,
    accountType: owner ? "Business owner" : "Staff", modules: [], staffCount: linked.length,
    retentionNotice: storage.retentionNotice,
  };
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
  return {
    id: target._id, tenantId: tenant._id, name: target.name, email: target.email,
    accountType: owner ? "Business owner" : "Staff",
    status: audit?.status || "blocked", failure: audit?.failure,
    modules: configuredModules, staffCount: linked.length,
    recordCount: counts.reduce((total, entry) => total + entry.count, 0),
    ...inventory,
  };
}

async function verifyAdministrator(adminId, session = null) {
  const admin = await User.findById(adminId).session(session).lean();
  if (!admin || admin.role !== "admin" || !isOwner(admin) || admin.isDeleted ||
      admin.adminBlocked || admin.deletionPending) throw refusal("Administrator authority could not be verified.", 403);
}

async function verifyStaged(plan, tenantId, adminId, email, environment, session = null) {
  const { target, tenant, ids, linked, owner } = plan;
  const audit = await UserDeletion.findById(target._id).select("+authorization").session(session).lean();
  if (!audit || !target.deletionPending || String(audit.tenantId) !== tenantId || audit.status === "deleted" ||
      [target, ...linked].some((user) => !user.adminBlocked || user.activeOperations?.length) ||
      (!owner && tenant.activeOperations?.length)) throw refusal("Deletion state requires review.");
  if (environment && (audit.authorization?.environment !== environment || audit.authorization.email !== email ||
      audit.authorization.members !== ids.map(String).sort().join(",") ||
      String(audit.administratorId) !== adminId || audit.storage?.status !== "cleaned" ||
      !["pending", "deleting"].includes(audit.status) ||
      (audit.status === "deleting" && audit.leaseUntil > new Date()))) {
    throw refusal("Stored deletion authorization requires review.", 403);
  }
}

async function stage(targetId, adminId, email, tenantId, environment, recovery) {
  return mongoose.connection.transaction(async (session) => {
    await verifyAdministrator(adminId, session);
    await touchCloudAuthority(tenantId, session);
    const plan = await inspectTarget(targetId, adminId, session);
    const { target, tenant, ids, linked, owner } = plan;
    if (target.email !== email || String(tenant._id) !== tenantId) {
      throw refusal("The target email or business identity no longer matches the preview.", 400);
    }
    if (target.deletionPending) {
      await verifyStaged(plan, tenantId, adminId, email, recovery ? environment : null, session);
      return;
    }
    if (recovery) throw refusal("The account deletion lock is missing.");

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
      status: "pending", counts, lastProgressAt: new Date(),
      ...(environment && { authorization: { environment, email, members: ids.map(String).sort().join(",") } }),
    }], { session });
  });
}

let verifiedEnvironment;

const recoveryScope = (environment) => ({
  "authorization.environment": environment, "storage.status": "cleaned",
  recoveryAttempts: { $lt: 3 },
});

function startRecovery(verifiedLoopback, env = process.env) {
  const environment = env.SMARTKHATA_DELETION_RECOVERY_ID;
  const connection = mongoose.connection;
  if (!verifiedLoopback || env.SMARTKHATA_DELETION_RECOVERY !== "true" ||
      env.SMARTKHATA_OFFLINE_HOST_MODE !== "isolated-loopback" ||
      connection.readyState !== 1 || connection.name !== "smartkhata_authority_test" ||
      connection.host !== "127.0.0.1" || !/^[a-f0-9]{32}$/.test(environment || "")) return;
  const client = connection.getClient();
  if (client?.options?.directConnection !== true) return;
  const binding = () => connection.readyState === 1 && connection.getClient() === client &&
    connection.name === "smartkhata_authority_test" && connection.host === "127.0.0.1" &&
    env.SMARTKHATA_OFFLINE_HOST_MODE === "isolated-loopback" && env.SMARTKHATA_DELETION_RECOVERY === "true" &&
    env.SMARTKHATA_DELETION_RECOVERY_ID === environment
    ? environment : null;
  verifiedEnvironment = binding;
  let stopped = false;
  let timer;
  let active;

  async function recover() {
    if (!binding() || stopped) return;
    const query = {
      ...recoveryScope(environment),
      recoveryBlocked: { $ne: true },
      $or: availableLease(new Date(), true),
    };
    const jobs = await UserDeletion.find(query).select("+authorization").sort({ leaseUntil: 1 }).limit(1).lean();
    const job = jobs[0];
    if (!job || stopped || !binding()) return;
    try {
      await execute({ targetId: job._id, tenantId: job.tenantId, adminId: job.administratorId,
        email: job.authorization?.email, recovery: true });
    } catch (error) {
      // Do not change lease eligibility: another worker may already hold the financial
      // exclusion and be about to claim this job. A successful claim clears the diagnostic.
      await UserDeletion.updateOne({ ...query, _id: job._id, lease: job.lease ?? null }, {
        $set: { recoveryBlocked: true,
          failure: error.status ? error.message : `Automatic recovery stopped (${diagnosticCode(error)}).` },
      });
    }
  }

  function schedule(delay) {
    timer = setTimeout(() => {
      active = recover().catch((error) => console.error("Deletion recovery scan failed:", diagnosticCode(error)))
        .finally(() => { if (!stopped) schedule(5 * 60 * 1000); });
    }, delay);
    timer.unref();
  }
  schedule(5000);
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
    if (verifiedEnvironment === binding) verifiedEnvironment = null;
  };
}

async function execute({ targetId, adminId, email, tenantId, background = false, recovery = false }, storageProvider = storage) {
  if (![targetId, adminId, tenantId].every((id) => mongoose.isObjectIdOrHexString(id))) {
    throw refusal("Invalid deletion identity.", 400);
  }
  targetId = String(targetId).toLowerCase();
  adminId = String(adminId).toLowerCase();
  tenantId = String(tenantId).toLowerCase();
  const environment = verifiedEnvironment?.();
  if (recovery && !environment) throw refusal("Automatic deletion recovery is unavailable.", 403);
  if (recovery) {
    await verifyAdministrator(adminId);
    const plan = await inspectTarget(targetId, adminId);
    if (plan.target.email !== email || String(plan.tenant._id) !== tenantId) {
      throw refusal("The target email or business identity no longer matches the request.", 400);
    }
    await verifyStaged(plan, tenantId, adminId, email, environment);
  }
  let acknowledge;
  const started = new Promise((resolve) => { acknowledge = resolve; });
  const cleanup = withConnectedFinancialExclusion(tenantId, async () => {
    await stage(targetId, adminId, email, tenantId, environment, recovery);
    const lease = randomUUID();
    const leaseUntil = () => new Date(Date.now() + 15 * 60 * 1000);
    const audit = await UserDeletion.findOneAndUpdate({
      _id: targetId, tenantId, $or: availableLease(new Date(), recovery),
      ...(recovery && recoveryScope(environment)),
    }, {
      $set: { status: "deleting", lease, leaseUntil: leaseUntil() },
      $unset: { failure: 1, recoveryBlocked: 1 },
      ...(recovery && { $inc: { recoveryAttempts: 1 } }),
    }, { returnDocument: "after" }).lean();
    if (!audit) throw refusal("Deletion is already running. Check deletion history.");
    acknowledge({ _id: targetId, status: "deleting" });
    return runCleanup({ targetId, tenantId, adminId, audit, lease, leaseUntil, storageProvider, recovery });
  }, { pristine: true }).catch(async (error) => {
    if (error.code === "AUTHORITY_CONFLICT") {
      const failure = "Financial authority and retained accounting evidence require review before permanent deletion.";
      await UserDeletion.updateOne({ _id: targetId, tenantId, $or: availableLease(new Date()) }, { $set: { failure } });
      throw refusal(failure);
    }
    throw error;
  });
  if (!background) return cleanup;
  void cleanup.catch((error) => console.error("Permanent deletion stopped:", error.status ? error.message : error.name));
  return Promise.race([started, cleanup]);
}

async function runCleanup({ targetId, tenantId, adminId, audit, lease, leaseUntil, storageProvider, recovery }) {
  let step = "storage cleanup";
  try {
    const checkpoint = async () => {
      const held = await User.exists({
        $or: [{ _id: targetId }, { businessOwnerId: targetId }, { _id: tenantId }],
        deletionHold: true,
      });
      if (held) throw refusal("Account deletion is paused because of a deletion hold.");
      const result = await UserDeletion.updateOne(ownedLease(targetId, lease), { $set: { leaseUntil: leaseUntil() } });
      if (!result.matchedCount) throw refusal("Deletion worker lost its lease.");
    };
    let storageResult = audit.storage;
    if (storageResult?.status !== "cleaned") {
      if (recovery) throw refusal("Storage cleanup requires manual review.");
      await checkpoint();
      const { ids } = await inspectTarget(targetId, adminId);
      for (const id of ids) {
        const scope = await storageProvider.cleanStorage(String(id), checkpoint);
        if (scope?.status !== "cleaned") throw new Error("Storage cleanup could not be verified");
      }
      storageResult = { status: "cleaned", retentionNotice: storage.retentionNotice };
      const saved = await UserDeletion.updateOne(ownedLease(targetId, lease),
        { $set: { storage: storageResult, lastProgressAt: new Date() } });
      if (!saved.matchedCount) throw refusal("Deletion worker lost its lease.");
    }
    if (String(audit.tenantId) === targetId) {
      const finished = new Set(audit.finishedCollections);
      for (const { model, field } of businessRecords) {
        if (finished.has(model.modelName)) continue;
        step = `database cleanup for ${model.modelName}`;
        await cleanCollection({ model, field, targetId, lease, leaseUntil });
      }
    }
    step = "account and notification cleanup";
    const result = await mongoose.connection.transaction(async (session) => {
      await touchCloudAuthority(tenantId, session);
      const current = await UserDeletion.findOne(ownedLease(targetId, lease)).session(session).lean();
      if (!current) throw refusal("Deletion worker lost its lease.");
      const { target, tenant, ids, linked } = await inspectTarget(targetId, adminId, session);
      if (!target.deletionPending || String(tenant._id) !== tenantId || current.storage?.status !== "cleaned" ||
          [target, ...linked].some((user) => !user.adminBlocked || user.activeOperations?.length) ||
          (targetId === tenantId && !businessRecords.every(({ model }) => current.finishedCollections?.includes(model.modelName)))) {
        throw refusal("Required deletion checkpoints or account locks are missing.");
      }
      const counts = { ...current.counts };
      const notifications = await Notification.deleteMany({ userId: { $in: ids } }).session(session);
      counts.Notification = notifications.deletedCount;
      await Notification.updateMany({ seenBy: { $in: ids } }, { $pull: { seenBy: { $in: ids } } }, { session });
      const users = await User.deleteMany({ _id: { $in: ids }, role: "staff" }).session(session);
      if (users.deletedCount !== ids.length) throw refusal("Account membership changed during deletion.");
      counts.User = users.deletedCount;
      const completed = await UserDeletion.findOneAndUpdate(ownedLease(targetId, lease), {
        $set: { status: "deleted", counts, completedAt: new Date(), lastProgressAt: new Date() },
        $unset: { lease: 1, leaseUntil: 1, authorization: 1 },
      }, { session, returnDocument: "after" }).lean();
      if (!completed) throw refusal("Deletion worker lost its lease.");
      return deletionStatus(completed);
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
    if (step === "storage cleanup" && audit.storage?.status !== "cleaned") {
      failureState.storage = { status: "incomplete", retentionNotice: storage.retentionNotice };
    }
    await UserDeletion.updateOne(ownedLease(targetId, lease), {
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
      const auditFilter = ownedLease(targetId, lease);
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
        $set: { leaseUntil: leaseUntil(), lastProgressAt: new Date() },
        $inc: { [`counts.${model.modelName}`]: removed.deletedCount },
      };
      if (rows.length < 500) update.$addToSet = { finishedCollections: model.modelName };
      const saved = await UserDeletion.updateOne(ownedLease(targetId, lease), update, { session });
      if (!saved.matchedCount) throw refusal("Deletion worker lost its lease.");
      return rows.length < 500;
    });
  }
}

module.exports = { preview, execute, refusal, deletionStatus, startRecovery };
