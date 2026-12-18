const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { Authority, AuthorityEvent, NumberAllocation, DocumentSeries } = require("../models/FinancialAuthority");
const User = require("../models/User");
const Device = require("../models/UserDevice");
const Installation = require("../models/Installation");
const PeriodLock = require("../models/PeriodLock");
const { activationBlockers, DOMAIN } = require("./financialCoverage");
const { authorityError, assertSyntheticFinancialDatabase, touchWriterAuthority, touchCloudAuthority } = require("./financialFence");
const { offlineSigner, verifyProof, nonce } = require("./offlineReadTokens");
const { hasCapability } = require("./offlineCapabilities");
const { hashPayload } = require("./accountingCommand");
const { numberSettings, reserveRange, retireRanges, assignContinuousCounter, documentSeries } = require("./documentNumbers");
const { formatNumber } = require("./documentNumberFormat");
const { effectivePackage } = require("./offlinePackage");
const { isModuleEnabled, normalizeModuleConfig } = require("../utils/moduleConfig");
const { getEffectivePermissions, hasPermission, isPermissionAvailable } = require("../utils/permissionList");
const { additionalTradingRules } = require("./tradingCommandCatalogue");

const expiryWindow = 48 * 3600000;
const reauthWindow = 5 * 60000;
const oid = (value) => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const evidenceId = (value) => typeof value === "string" && /^[a-zA-Z0-9_:-]{1,128}$/.test(value);
const sequence = (value) => Number.isSafeInteger(value) && value >= 0;
const activeUser = { isDeleted: { $ne: true }, adminBlocked: { $ne: true }, deletionPending: { $ne: true } };
const refused = (code, message, status) => { throw authorityError(code, message, status); };
const invalidState = () => refused("AUTHORITY_STATE_CONFLICT", "The authority is no longer in the required state.");
const finalSequenceProof = ({ tenantId, epoch, version, finalSequence }) => hashPayload({ action: "freeze", tenantId, epoch, version, finalSequence });
const delegatedPermissions = Object.freeze({
  ...Object.fromEntries(Object.entries(additionalTradingRules).filter(([, rule]) => !rule.ownerOnly)
    .map(([type, { permission }]) => [`trading:${type}`, permission])),
  "trading:purchase.create": "purchases.create", "trading:sale.create": "sales.create",
  "trading:receipt.create": "receive_payments.create", "trading:pay-bill.create": "pay_bills.create",
  "trading:transfer.create": "accounts.edit",
  "trading:sale-return.create": "refunds.create", "trading:purchase-return.create": "purchase_returns.create",
  "trading:expense.post": "expenses.create",
});

const transitions = Object.freeze({
  prepare: ["cloud transferred", "preparing"], barrier: ["preparing", "activation_pending"], activate: ["activation_pending", "active"],
  freeze: ["active", "frozen"], drain: ["frozen", "drain_pending"], verifyDrain: ["drain_pending", "surrender_pending"],
  surrender: ["surrender_pending", "transferred"], beginRecovery: ["activation_pending active frozen drain_pending surrender_pending", "recovery_required"],
  retire: ["recovery_required", "retired"], release: ["retired", "transferred"], cancelPreparation: ["preparing", "cloud"],
});

async function transaction(work) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session), { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  } finally { await session.endSession(); }
}

async function requireOwner(req, session, now, fresh = true) {
  const tenantId = String(req?.user?.id);
  const actorId = String(req?.actorId);
  if (!oid(tenantId) || actorId !== tenantId || req?.user?.accountRole !== "owner") {
    refused("FORBIDDEN", "Only the business owner can manage this authority.", 403);
  }
  const owner = await User.findOne({ _id: tenantId, ...activeUser }).select("accountRole mustChangePassword").session(session).lean();
  if (!owner || owner.mustChangePassword || (owner.accountRole && owner.accountRole !== "owner")) refused("FORBIDDEN", "The owner account is unavailable.", 403);
  if (fresh) {
    const { installationId, at } = req.onlineAuthentication || {};
    if (!sequence(at) || at > now || now - at > reauthWindow || !oid(installationId) ||
        !await Installation.exists({ _id: installationId, userId: actorId, isActive: true }).session(session)) {
      refused("OWNER_REAUTH_REQUIRED", "Sign in online again to approve an authority change.", 403);
    }
  }
  return { tenantId, actorId };
}

async function registeredWriter(tenantId, deviceId, session) {
  if (!oid(deviceId)) refused("WRITER_DEVICE_INVALID", "Select an eligible registered Windows device.", 403);
  const device = await Device.findOne({ _id: deviceId, "offlineRead.tenantId": tenantId,
    "offlineRead.platform": "windows", "offlineRead.status": "approved" }).session(session).lean();
  const enrolled = device?.offlineRead;
  const user = device && await User.findOne({ _id: device.userId, ...activeUser, staffStatus: { $ne: "blocked" },
    $or: [{ _id: tenantId, accountRole: { $in: ["owner", null] } }, { businessOwnerId: tenantId, accountRole: "staff" }] })
    .select("_id mustChangePassword").session(session).lean();
  if (!enrolled || !sequence(enrolled.generation) || enrolled.generation < 1 || !evidenceId(enrolled.installationId) ||
      !user || user.mustChangePassword || !await Installation.exists({ _id: enrolled.loginInstallation,
        userId: device.userId, isActive: true }).session(session)) {
    refused("WRITER_DEVICE_INVALID", "The device or its registered actor is no longer eligible.", 403);
  }
  return { id: `desktop:${enrolled.installationId}`, deviceId, installationId: enrolled.installationId,
    installationGeneration: enrolled.generation, deviceActorId: String(device.userId), publicKey: enrolled.publicKey };
}

function operationsOf(operations) {
  if (!Array.isArray(operations) || !operations.length || operations.length > 20) {
    refused("WRITER_OPERATION_SCOPE", "Choose a supported set of writer operations.", 400);
  }
  const seen = new Set();
  return operations.map((value) => {
    const { module, operation, ruleVersion } = value || {};
    const key = `${module}:${operation}`;
    if (!hasCapability(module, operation) || !evidenceId(ruleVersion) || seen.has(key)) {
      refused("WRITER_OPERATION_SCOPE", "The selected operation or rule version is unsupported.", 400);
    }
    seen.add(key);
    return { module, operation, ruleVersion };
  });
}

function publicAuthority(row) {
  const holder = row.holder;
  return { tenantId: row._id, domain: row.domain, state: row.state, epoch: row.epoch, version: row.version,
    holder: holder && { id: holder.id, deviceId: holder.deviceId, installationId: holder.installationId,
      installationGeneration: holder.installationGeneration, operations: holder.operations, expiresAt: holder.expiresAt, numberMode: holder.numberMode },
    activationId: row.activation?.id, frozenSequence: row.drain?.frozenSequence, offlinePostingEnabled: false, productionActivationEnabled: false };
}

function intrinsic(tenantId) {
  return { _id: tenantId, domain: DOMAIN, state: "cloud", epoch: 1, version: 0, fence: 0 };
}

function createFinancialAuthority({ syntheticEvidence, signingKey, approvedSeries = new Map(), ranges, clock = Date.now } = {}) {
  const settings = numberSettings(ranges);
  const signer = signingKey && offlineSigner(signingKey);
  // No environment flag or application route can opt a production database into this adapter.
  function requireSynthetic() {
    if (!syntheticEvidence || !signer) {
      refused("AUTHORITY_ACTIVATION_UNAVAILABLE", "Financial authority remains cloud-owned until connected write paths and synchronization are verified.", 503);
    }
    assertSyntheticFinancialDatabase();
  }

  async function currentWriter(row, session) {
    const holder = row.holder;
    const current = await registeredWriter(row._id, holder?.deviceId, session);
    if (current.installationId !== holder.installationId || current.installationGeneration !== holder.installationGeneration ||
        current.publicKey !== holder.publicKey || current.deviceActorId !== holder.deviceActorId) {
      refused("WRITER_GENERATION_CHANGED", "The registered writer generation changed. Recover or prepare a fresh writer.");
    }
    return current;
  }

  async function manualAccess(tenantId, deviceId, now, session) {
    const entitlement = await effectivePackage(tenantId, now, session, true);
    const owner = await User.findById(tenantId).select("preferredOfflineDevice").session(session).lean();
    if (!entitlement.write || String(owner?.preferredOfflineDevice) !== deviceId) {
      refused("OFFLINE_PACKAGE_REQUIRED", "The paid package and preferred Windows device must still be eligible.", 403);
    }
    return entitlement.expiresAt;
  }

  async function lockedActive(req, epoch, now, session) {
    const { tenantId } = await requireOwner(req, session, now);
    requireSynthetic();
    const row = await Authority.findById(tenantId).session(session).lean();
    if (!row || row.state !== "active" || row.epoch !== epoch || now >= row.holder.expiresAt) invalidState();
    await currentWriter(row, session);
    await touchWriterAuthority(row, session);
    return row;
  }

  async function checkpoint(row, session) {
    const proof = await syntheticEvidence.baseline(row._id, row.activation.id, session);
    if (!proof || proof.runtime !== true || proof.encrypted !== true || proof.backup !== true || !evidenceId(proof.snapshotId) ||
        !evidenceId(proof.checkpointId) || !/^sha256:[a-f\d]{64}$/.test(proof.digest || "") || proof.fence !== row.fence) {
      refused("BASELINE_UNVERIFIED", "A verified encrypted snapshot, backup and final cloud checkpoint are required.");
    }
    return { snapshotId: proof.snapshotId, checkpointId: proof.checkpointId, digest: proof.digest, fence: proof.fence,
      legacyRevision: row.legacyRevision ?? 0 };
  }

  function verifyAcknowledgement(holder, token, proof, type, now) {
    const claims = signer.read(token);
    if (claims?.type !== type || claims.exp <= now || !verifyProof(holder.publicKey, token, proof)) {
      refused("WRITER_PROOF_REQUIRED", "The writer acknowledgment is invalid or expired.", 403);
    }
    return claims;
  }

  async function verifiedDrain(row, session) {
    const proof = await syntheticEvidence.drain?.(row._id, row.epoch, session);
    if (!proof || proof.durablyDrained !== true || !sequence(proof.finalSequence) || proof.serverReceiptThrough !== proof.finalSequence ||
        !evidenceId(proof.checkpointId) || !/^sha256:[a-f\d]{64}$/.test(proof.numberHighWaterDigest || "")) {
      refused("DRAIN_UNVERIFIED", "Durable queue, server receipts and number reconciliation must be verified.");
    }
    const series = await DocumentSeries.find({ tenantId: row._id }).sort({ _id: 1 }).select("_id highWater").session(session).lean();
    if (proof.numberHighWaterDigest !== hashPayload(series.map(({ _id, highWater }) => [_id, highWater]))) {
      refused("DRAIN_UNVERIFIED", "The verified number high-water checkpoint does not match the server.");
    }
    return { finalSequence: proof.finalSequence, checkpointId: proof.checkpointId, numberHighWaterDigest: proof.numberHighWaterDigest };
  }

  async function step(req, action, input = {}) {
    return transaction(async (session) => {
      const now = clock();
      const { tenantId, actorId } = await requireOwner(req, session, now);
      requireSynthetic();
      const row = await Authority.findById(tenantId).session(session).lean();
      const rule = Object.hasOwn(transitions, action) && transitions[action];
      if (row?.legacyWriter && ["barrier", "activate"].includes(action)) {
        refused("AUTHORITY_CONFLICT", "An online financial writer has not finished.");
      }
      if (!row || row.domain !== DOMAIN || !rule || !rule[0].split(" ").includes(row.state) || row.version !== input.version ||
          !sequence(row.version + 1) || !sequence(row.epoch + 1)) invalidState();
      const changed = { ...row, version: row.version + 1, state: rule[1] };
      let detail;
      let challenge;
      let rangesIssued;

      switch (action) {
        case "prepare": {
          const holder = await registeredWriter(tenantId, input.deviceId, session);
          if (input.installationGeneration !== holder.installationGeneration) refused("WRITER_GENERATION_CHANGED", "The device generation changed.");
          if (await AuthorityEvent.exists({ tenantId, action: { $in: ["surrender", "retire"] },
            "detail.previousInstallation": holder.installationId, "detail.previousGeneration": holder.installationGeneration }).session(session)) {
            refused("WRITER_INSTALLATION_RETIRED", "This installation generation was retired. Enroll a fresh generation.");
          }
          if (input.continuous === true) await manualAccess(tenantId, input.deviceId, now, session);
          changed.holder = { ...holder, operations: operationsOf(input.operations), ...(input.continuous === true && { numberMode: "continuous" }) };
          changed.activation = { id: randomUUID() };
          changed.drain = null;
          changed.recovery = null;
          detail = { ...changed.activation, deviceId: holder.deviceId, installationGeneration: holder.installationGeneration };
          break;
        }
        case "barrier": {
          await currentWriter(row, session);
          if (row.holder.numberMode === "continuous") await manualAccess(tenantId, row.holder.deviceId, now, session);
          const baseline = await checkpoint(row, session);
          changed.activation = { ...row.activation, baseline, nonce: nonce() };
          detail = baseline;
          break;
        }
        case "activate": {
          await currentWriter(row, session);
          const proof = verifyAcknowledgement(row.holder, input.challenge, input.proof, "write-activation", now);
          const baseline = await checkpoint(row, session);
          if (proof.tenantId !== tenantId || proof.activationId !== row.activation.id || proof.epoch !== row.epoch ||
              proof.installationGeneration !== row.holder.installationGeneration || proof.nonce !== row.activation.nonce ||
              proof.baseline !== hashPayload(baseline) || proof.baseline !== hashPayload(row.activation.baseline)) {
            refused("BASELINE_UNVERIFIED", "The acknowledgment does not match the final cloud baseline.");
          }
          if (!Array.isArray(input.series) || !input.series.length || input.series.length > 12) {
            refused("NUMBER_SERIES_UNAPPROVED", "Select the initial authorized number series.", 400);
          }
          changed.epoch++;
          const continuous = row.holder.numberMode === "continuous";
          const packageExpiry = continuous ? await manualAccess(tenantId, row.holder.deviceId, now, session) : Infinity;
          changed.holder = { ...row.holder, expiresAt: Math.min(now + expiryWindow, packageExpiry) };
          rangesIssued = [];
          for (const spec of input.series) rangesIssued.push(await (continuous ? assignContinuousCounter : reserveRange)(changed, spec,
            { approved: approvedSeries, settings, session, now }));
          detail = { checkpointId: baseline.checkpointId, allocationIds: rangesIssued.map(({ _id }) => _id) };
          break;
        }
        case "freeze": {
          if (row.holder.numberMode === "continuous") {
            await currentWriter(row, session);
            if (!sequence(input.finalSequence) || input.finalSequence > 10000 || !verifyProof(row.holder.publicKey,
              finalSequenceProof({ tenantId, epoch: row.epoch, version: row.version, finalSequence: input.finalSequence }), input.proof)) {
              refused("DRAIN_UNVERIFIED", "The writer must confirm its durable final sequence.");
            }
            changed.drain = { frozenSequence: input.finalSequence };
          }
          break;
        }
        case "verifyDrain": {
          await currentWriter(row, session);
          changed.drain = { ...await verifiedDrain(row, session), nonce: nonce() };
          detail = { finalSequence: changed.drain.finalSequence, checkpointId: changed.drain.checkpointId };
          break;
        }
        case "surrender": {
          await currentWriter(row, session);
          const proof = verifyAcknowledgement(row.holder, input.challenge, input.proof, "write-surrender", now);
          const verified = await verifiedDrain(row, session);
          const { nonce: drainNonce, ...recorded } = row.drain;
          if (proof.tenantId !== tenantId || proof.epoch !== row.epoch || proof.nonce !== drainNonce ||
              proof.drain !== hashPayload(verified) || proof.drain !== hashPayload(recorded)) {
            refused("DRAIN_UNVERIFIED", "The writer did not acknowledge the verified drain checkpoint.");
          }
          await retireRanges(row, "surrender", session, now);
          changed.epoch++;
          changed.holder = null;
          changed.activation = null;
          detail = { ...recorded, previousEpoch: row.epoch, previousInstallation: row.holder.installationId,
            previousGeneration: row.holder.installationGeneration };
          break;
        }
        case "beginRecovery": {
          if (!recoveryReasons.includes(input.reason)) refused("RECOVERY_REASON_REQUIRED", "Choose a recovery reason.", 400);
          const proof = await syntheticEvidence.recovery?.(tenantId, row.epoch, session);
          if (!proof || !evidenceId(proof.cloudCheckpoint) || !["verified", "unavailable", "outdated"].includes(proof.backup)) {
            refused("RECOVERY_EVIDENCE_REQUIRED", "Review the last cloud checkpoint and available backup evidence.");
          }
          const allocations = await NumberAllocation.find({ tenantId, epoch: row.epoch }).select("seriesId start end status").session(session).lean();
          changed.recovery = { id: randomUUID(), reason: input.reason, previousEpoch: row.epoch, previousHolder: row.holder.id,
            previousInstallation: row.holder.installationId, previousGeneration: row.holder.installationGeneration,
            cloudCheckpoint: proof.cloudCheckpoint, backup: proof.backup,
            allocations: allocations.map(({ _id, seriesId, start, end, status }) => ({ id: _id, seriesId, start, end, status })) };
          detail = changed.recovery;
          break;
        }
        case "retire": {
          if (input.recoveryId !== row.recovery.id || input.decision !== "quarantine-old-epoch") {
            refused("RECOVERY_APPROVAL_REQUIRED", "Explicit approval to quarantine the old epoch is required.");
          }
          await retireRanges(row, "exceptional-recovery", session, now);
          changed.epoch++;
          changed.holder = null;
          changed.activation = null;
          changed.recovery = { ...row.recovery, decision: input.decision, replacementEpoch: changed.epoch };
          detail = changed.recovery;
          break;
        }
        case "release": {
          if (input.recoveryId !== row.recovery.id) refused("RECOVERY_APPROVAL_REQUIRED", "Confirm the retired authority recovery.");
          if (await DocumentSeries.exists({ tenantId, "continuous.uncertain": true }).session(session)) {
            refused("RECOVERY_EVIDENCE_REQUIRED", "An uncertain continuous counter must be reconciled before online restoration.");
          }
          detail = { recoveryId: input.recoveryId, epoch: row.epoch };
          break;
        }
        case "cancelPreparation":
          changed.holder = null;
          changed.activation = null;
          break;
      }

      const { _id, ...values } = changed;
      const updated = await Authority.updateOne({ _id, epoch: row.epoch, version: row.version, fence: row.fence,
        legacyRevision: row.legacyRevision ?? null }, { $set: values }, { session });
      if (!updated.matchedCount) invalidState();
      await AuthorityEvent.create([{ _id: `${tenantId}:${changed.version}`, tenantId, actorId, domain: DOMAIN, action,
        from: row.state, to: changed.state, epoch: changed.epoch, version: changed.version, at: new Date(now), detail }], { session });
      if (action === "barrier" || action === "verifyDrain") challenge = challengeFor(changed, now);
      return { ...publicAuthority(changed), ...(challenge && { challenge }), ...(rangesIssued && {
        ranges: rangesIssued.map((range) => signedRange(range, signer)), activationResult: signer.issue({ type: "synthetic-activation-result", tenantId,
          activationId: changed.activation.id, epoch: changed.epoch, installationId: changed.holder.installationId,
          installationGeneration: changed.holder.installationGeneration, checkpointId: changed.activation.baseline.checkpointId, exp: changed.holder.expiresAt }),
      }) };
    });
  }

  function challengeFor(row, now) {
    const common = { tenantId: row._id, epoch: row.epoch, exp: now + 120000 };
    if (row.state === "activation_pending") return signer.issue({ ...common, type: "write-activation", activationId: row.activation.id,
      installationGeneration: row.holder.installationGeneration, nonce: row.activation.nonce, baseline: hashPayload(row.activation.baseline) });
    if (row.state === "surrender_pending") {
      const { nonce: drainNonce, ...proof } = row.drain;
      return signer.issue({ ...common, type: "write-surrender", nonce: drainNonce, drain: hashPayload(proof) });
    }
    invalidState();
  }

  return Object.freeze({
    async status(req) {
      const { tenantId } = await requireOwner(req, null, clock(), false);
      const row = await Authority.findById(tenantId).lean();
      return { ...publicAuthority(row || intrinsic(tenantId)), blockers: activationBlockers };
    },
    async initialize(req) {
      return transaction(async (session) => {
        const { tenantId } = await requireOwner(req, session, clock());
        requireSynthetic();
        const { _id, ...fields } = intrinsic(tenantId);
        const row = await Authority.findOneAndUpdate({ _id }, { $setOnInsert: fields }, { session, new: true, upsert: true }).lean();
        return publicAuthority(row);
      });
    },
    step,
    async fixtureLockPeriod(req, { year, month } = {}) {
      requireSynthetic();
      if (!Number.isInteger(year) || year < 1900 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) {
        refused("INVALID_ACCOUNTING_PERIOD", "Select a valid business calendar period.", 422);
      }
      return transaction(async (session) => {
        const now = clock();
        const { tenantId } = await requireOwner(req, session, now);
        await touchCloudAuthority(tenantId, session, { provisioned: true });
        const identity = { userId: tenantId, year, month: month - 1 };
        await PeriodLock.updateOne(identity, { $setOnInsert: { ...identity, lockedAt: new Date(now) } }, { session, upsert: true });
        return { year, month, locked: true };
      });
    },
    async challenge(req) {
      const now = clock();
      const { tenantId } = await requireOwner(req, null, now);
      requireSynthetic();
      const row = await Authority.findById(tenantId).lean();
      if (!row) invalidState();
      return challengeFor(row, now);
    },
    async reserve(req, { epoch, series, lowVolume = false } = {}) {
      return transaction(async (session) => {
        const now = clock();
        const row = await lockedActive(req, epoch, now, session);
        return signedRange(await reserveRange(row, series, { approved: approvedSeries, settings, lowVolume, session, now }), signer);
      });
    },
    async fixtureWriteGrant(req, { epoch } = {}) {
      return transaction(async (session) => {
        const now = clock();
        const { _id: tenantId, holder } = await lockedActive(req, epoch, now, session);
        if (holder.numberMode === "continuous") await manualAccess(tenantId, holder.deviceId, now, session);
        const owner = await User.findById(tenantId).select("enabledModules defaultModule").session(session).lean();
        const actor = await User.findById(holder.deviceActorId).select("permissions permissionModules").session(session).lean();
        if (!owner || !actor) refused("FORBIDDEN", "The writer's actor is unavailable.", 403);
        const config = normalizeModuleConfig(owner);
        const permissions = getEffectivePermissions(actor.permissions, config, actor.permissionModules);
        const scope = holder.operations.filter(({ module, operation }) => {
          const permission = delegatedPermissions[`${module}:${operation}`];
          return isModuleEnabled(config, module) && (holder.deviceActorId === tenantId ||
            (permission && isPermissionAvailable(permission, config) && hasPermission(permissions, permission)));
        });
        if (!scope.length) refused("FORBIDDEN", "This actor has no authorized operations for the writer.", 403);
        return signer.issue({ type: "synthetic-write-grant", tenantId, domain: DOMAIN, epoch, holderId: holder.id,
          clientDeviceId: holder.deviceId, actorId: holder.deviceActorId, installationId: holder.installationId,
          installationGeneration: holder.installationGeneration, operations: scope, issuedAt: now, exp: holder.expiresAt,
          ...(holder.numberMode && { numberMode: holder.numberMode }) });
      });
    },
    async fixtureWriteTime(req, { epoch, challenge } = {}) {
      if (typeof challenge !== "string" || !/^[\w-]{32}$/.test(challenge)) {
        refused("WRITER_TIME_UNVERIFIED", "A fresh writer time challenge is required.", 400);
      }
      return transaction(async (session) => {
        const now = clock();
        const { _id: tenantId, holder } = await lockedActive(req, epoch, now, session);
        if (holder.numberMode === "continuous") await manualAccess(tenantId, holder.deviceId, now, session);
        return signer.issue({ type: "synthetic-write-time", tenantId, epoch, installationId: holder.installationId, at: now, challenge });
      });
    },
    fixtureOnlinePost(req, spec, post) {
      requireSynthetic();
      return transaction(async (session) => {
        const { tenantId } = await requireOwner(req, session, clock());
        await touchCloudAuthority(tenantId, session, { provisioned: true });
        const { _id } = documentSeries(tenantId, spec, approvedSeries);
        const series = await DocumentSeries.findOneAndUpdate({ _id, continuous: null, highWater: { $lt: Number.MAX_SAFE_INTEGER - 1 } },
          { $inc: { highWater: 1 } }, { new: true, session }).lean();
        if (!series) refused("NUMBER_SERIES_UNAPPROVED", "A verified surrendered counter is required.");
        return post(formatNumber(series, series.highWater), session);
      });
    },
  });
}

const recoveryReasons = Object.freeze(["lost", "stolen", "disk-failure", "damaged-database", "missing-recovery-key", "unreachable", "outdated-backup"]);

function signedRange(range, signer) {
  const { _id, seriesId, tenantId, domain, epoch, holderId, installationId, installationGeneration, start, end, series, mode } = range;
  const claims = { type: "synthetic-number-range", allocationId: _id, seriesId, tenantId, domain, epoch, holderId,
    installationId, installationGeneration, start, end, series, ...(mode && { mode }) };
  return { ...claims, certificate: signer.issue(claims) };
}

function classifyReplay(epoch, currentEpoch) {
  if (!sequence(epoch) || epoch < 1 || !sequence(currentEpoch) || currentEpoch < 1 || epoch !== currentEpoch) {
    return { allowed: false, code: "STALE_AUTHORITY", disposition: "quarantine" };
  }
  return { allowed: false, code: "OFFLINE_NOT_READY", disposition: "await-verified-sync" };
}

module.exports = { createFinancialAuthority, classifyReplay, expiryWindow, finalSequenceProof, requireOwner };
