const { Authority } = require("../models/FinancialAuthority");
const { ProvisionalBatch } = require("../models/FinancialSync");
const { DOMAIN, coverage, cloudStates } = require("./financialCoverage");
const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const legacyContext = new AsyncLocalStorage();

const authorityError = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const authorityConflict = () => authorityError("AUTHORITY_CONFLICT", "This business's accounting is reserved by another writer or is undergoing a transfer.");

// Set only by isolatedOfflineHost after the database, login privileges, indexes and cohort are verified on this exact connection.
// `tenants` limits the connected-writer lease to authorized Trading businesses; other businesses keep the plain online path.
// It is either a fixed Set (isolated test hosts) or, in production, an async predicate (tenantId, session) that answers from the
// Super Admin entitlement stored in the database, so adding a customer never needs a hosting change.
let hostedEvidence = null;

function bindHostedFinancialEvidence(connection, { client, name, valid, tenants = null }) {
  if (connection !== mongoose.connection || connection.readyState !== 1 || connection.getClient() !== client ||
      connection.name !== name || typeof valid !== "function" || !valid() ||
      (tenants !== null && !(tenants instanceof Set) && typeof tenants !== "function")) {
    throw authorityError("AUTHORITY_ACTIVATION_UNAVAILABLE", "Hosted offline verification is unavailable.", 503);
  }
  const evidence = { client, name, valid, tenants };
  hostedEvidence = evidence;
  // Any closed or replaced connection must be verified again before financial offline operations resume.
  connection.once("close", () => { if (hostedEvidence === evidence) hostedEvidence = null; });
}

function hostedTestDatabase(connection) {
  const evidence = hostedEvidence;
  if (!evidence) return false;
  if (connection.getClient() === evidence.client && connection.name === evidence.name && evidence.valid()) return true;
  hostedEvidence = null;
  return false;
}

function isSyntheticFinancialDatabase() {
  const { connection } = mongoose;
  if (connection.readyState !== 1) return false;
  if (connection.name === "smartkhata_authority_test" && connection.host === "127.0.0.1" &&
    connection.getClient()?.options.directConnection === true) return true;
  return hostedTestDatabase(connection);
}

// Whether connected financial writes of this business take the authority lease. The loopback test database fences every tenant.
async function fencedFinancialTenant(tenantId, session = null) {
  if (!isSyntheticFinancialDatabase()) return false;
  const tenants = hostedEvidence?.tenants;
  if (typeof tenants === "function") return Boolean(await tenants(String(tenantId), session));
  return !tenants || tenants.has(String(tenantId));
}

// True on a verified production host, where each business is authorized by its Super Admin entitlement (the caller's
// `access.paid` decision). The loopback test host keeps explicit environment cohorts (`legacyList`) instead.
function entitlementHosted() {
  return isSyntheticFinancialDatabase() && typeof hostedEvidence?.tenants === "function";
}

// Whether a business takes part in offline replica journaling and provisional writing.
async function businessMayUseOffline(tenantId, legacyList, session = null) {
  const tenants = hostedEvidence?.tenants;
  if (typeof tenants === "function") return isSyntheticFinancialDatabase() && Boolean(await tenants(String(tenantId), session));
  return (legacyList || "").split(",").includes(String(tenantId));
}

function assertSyntheticFinancialDatabase() {
  if (!isSyntheticFinancialDatabase()) {
    throw authorityError("AUTHORITY_ACTIVATION_UNAVAILABLE", "Synthetic financial operations require the isolated loopback test database.", 503);
  }
}

async function touchWriterAuthority(row, session) {
  if (!session?.inTransaction()) throw authorityError("FENCE_TRANSACTION_REQUIRED", "A financial transaction is required.", 503);
  const updated = await Authority.updateOne({ _id: row._id, domain: DOMAIN, epoch: row.epoch, state: row.state,
    version: row.version, legacyWriter: null, fence: { $lt: Number.MAX_SAFE_INTEGER } }, { $inc: { fence: 1 } }, { session });
  if (!updated.matchedCount) throw authorityConflict();
}

// Reconciliation barrier: after an offline writer froze its entries, connected writers wait until the owner
// restores online mode from a verified seal. It uses the established AUTHORITY_CONFLICT code, so every existing
// caller keeps its handling (sign-in still succeeds, write routes answer with a conflict); `reason` names it.
async function assertNoOfflineReconciliation(tenantId, session) {
  if (!isSyntheticFinancialDatabase()) return;
  const query = ProvisionalBatch.exists({ tenantId: String(tenantId), state: { $in: ["draining", "verified"] } });
  if (await (session ? query.session(session) : query)) {
    throw Object.assign(authorityError("AUTHORITY_CONFLICT",
      "Offline entries are being reconciled. New entries can be saved after the owner restores online mode.", 423),
    { reason: "OFFLINE_RECONCILIATION_IN_PROGRESS" });
  }
}

async function touchCloudAuthority(tenantId, session, { provisioned = false } = {}) {
  if (!session?.inTransaction()) throw authorityError("FENCE_TRANSACTION_REQUIRED", "A financial transaction is required.", 503);
  const id = String(tenantId);
  // Connected (online) writers stop at the barrier; the provisional writer and authority transitions pass provisioned.
  if (!provisioned) await assertNoOfflineReconciliation(id, session);
  // A real tenant stays implicitly cloud-owned while provisioning and activation are unavailable.
  // A provisioned test domain always uses the same durable row as transitions and number allocation.
  const state = await Authority.findById(id).select("domain state epoch legacyWriter").session(session).lean();
  if (!state) {
    if (provisioned) throw authorityConflict();
    return;
  }
  const legacy = legacyContext.getStore();
  const held = legacy?.active && legacy.tenantId === id && legacy.lease === state.legacyWriter ? legacy.lease : null;
  if (state.domain !== DOMAIN || !cloudStates.includes(state.state) || (state.legacyWriter && !held)) throw authorityConflict();
  const result = await Authority.updateOne({ _id: id, domain: DOMAIN, epoch: state.epoch, state: state.state,
    legacyWriter: held, fence: { $lt: Number.MAX_SAFE_INTEGER } }, { $inc: { fence: 1 } }, { session });
  if (!result.matchedCount) throw authorityConflict();
}

// Hold the majority-persisted lease until the operation and any rollback finish.
// A crash leaves the holder in place for recovery.
async function withConnectedFinancialExclusion(ownerId, work, { pristine = false } = {}) {
  const tenantId = String(ownerId);
  if (!/^[a-f0-9]{24}$/.test(tenantId)) return work();
  const nested = legacyContext.getStore();
  if (!pristine && nested?.active && nested.tenantId === tenantId) return work();
  if (await fencedFinancialTenant(tenantId)) {
    await Authority.updateOne({ _id: tenantId }, { $setOnInsert: { domain: DOMAIN, state: "cloud", epoch: 1, version: 0, fence: 0 } },
      { upsert: true, writeConcern: { w: "majority" } });
  } else if (!await Authority.exists({ _id: tenantId })) return work();
  const lease = randomUUID();
  const allowed = pristine ? { state: "cloud", epoch: 1 } : { state: { $in: cloudStates } };
  const assigned = await Authority.updateOne({ _id: tenantId, domain: DOMAIN, ...allowed, legacyWriter: null,
    $or: [{ legacyRevision: { $exists: false } }, { legacyRevision: { $lt: Number.MAX_SAFE_INTEGER - 1 } }] },
    { $set: { legacyWriter: lease }, $inc: { legacyRevision: 1 } }, { writeConcern: { w: "majority" } });
  if (!assigned.matchedCount) throw authorityConflict();
  const context = { tenantId, lease, active: true };
  try {
    // The freeze itself cannot commit while this lease is held (it touches the same authority row).
    await assertNoOfflineReconciliation(tenantId);
    return await legacyContext.run(context, work);
  } finally {
    context.active = false;
    try {
      await Authority.updateOne({ _id: tenantId, legacyWriter: lease }, { $unset: { legacyWriter: "" }, $inc: { legacyRevision: 1 } },
        { writeConcern: { w: "majority" } });
    } catch (cause) {
      console.error("Financial writer lease release requires review", cause.code || cause.name);
    }
  }
}

function withLegacyFinancialFence(handler) {
  return async (req, res) => {
    try {
      const tenantId = req.user?.businessOwnerId || req.user?.id || req.userId;
      return await withConnectedFinancialExclusion(tenantId, () => handler(req, res));
    } catch (cause) {
      if (!res.headersSent) return res.status(cause.statusCode || 503).json({ code: cause.code || "FINANCIAL_WRITE_UNAVAILABLE",
        error: cause.statusCode ? cause.message : "The financial writer is temporarily unavailable." });
    }
  };
}

function fenceCloudFinancialWrite(tenantId, entry, session) {
  if (coverage[entry] !== "transactional") throw authorityError("FINANCIAL_PATH_UNFENCED", "This financial path has no transactional fence.", 503);
  return touchCloudAuthority(tenantId, session);
}

async function rejectUnfencedWhenReserved(tenantId) {
  const state = await Authority.findById(String(tenantId)).select("domain state").lean();
  if (state && (state.domain !== DOMAIN || !cloudStates.includes(state.state))) throw authorityConflict();
}

async function fenceDevicePolicyChange(tenantId, deviceId, session) {
  const id = String(tenantId);
  const row = isSyntheticFinancialDatabase()
    ? await Authority.findOneAndUpdate({ _id: id }, { $setOnInsert: { domain: DOMAIN, state: "cloud", epoch: 1, version: 0, fence: 0 } },
      { session, upsert: true, new: true }).lean()
    : await Authority.findById(id).session(session).lean();
  if (!row) return;
  if (String(row.holder?.deviceId) === String(deviceId) && !["cloud", "transferred"].includes(row.state)) {
    throw authorityError("WRITER_RECOVERY_REQUIRED", "Reconcile or recover this writer before changing its device permissions.");
  }
  await touchWriterAuthority(row, session);
}

module.exports = { authorityError, authorityConflict, isSyntheticFinancialDatabase, bindHostedFinancialEvidence, businessMayUseOffline, entitlementHosted, assertSyntheticFinancialDatabase, touchWriterAuthority,
  touchCloudAuthority, fenceCloudFinancialWrite, rejectUnfencedWhenReserved, fenceDevicePolicyChange, withLegacyFinancialFence, withConnectedFinancialExclusion };
