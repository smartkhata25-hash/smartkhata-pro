const express = require("express");
const mongoose = require("mongoose");
const authenticate = require("../middleware/authMiddleware");
const { requireCurrentWindowsApp } = require("../middleware/windowsAppVersion");
const Installation = require("../models/Installation");
const User = require("../models/User");
const UserDevice = require("../models/UserDevice");
const Counter = require("../models/Counter");
const { normalizeModuleConfig } = require("../utils/moduleConfig");
const { getEffectivePermissions } = require("../utils/permissionList");
const { isDeviceBlocked } = require("../services/tenantActivity");
const { day, projections, browserFeatures, effectiveReadPolicy, digest } = require("../services/offlineReadPolicy");
const { createFinancialAuthority } = require("../services/financialAuthority");
const { assertSyntheticFinancialDatabase, isSyntheticFinancialDatabase, businessMayUseOffline, entitlementHosted, fenceDevicePolicyChange,
  withConnectedFinancialExclusion } = require("../services/financialFence");
const { effectivePackage, Package } = require("../services/offlinePackage");
const { offlineSigner, publicDeviceKey, verifyProof, nonce } = require("../services/offlineReadTokens");
const { tradingOfflineSnapshot } = require("../services/tradingOfflineSnapshot");
const { accountingReplica, replicaRevisionCurrent } = require("../services/tradingReplica");
const { hashPayload } = require("../services/accountingCommand");
const { tradingProvisionalPosting } = require("../services/tradingProvisionalPosting");
const { tradingLedgerHistory } = require("../services/tradingLedgerHistory");

const objectId = (value) => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const uuid = (value) => typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(value);
const deny = (message = "Offline read authorization is unavailable.", status = 403, code) =>
  Object.assign(new Error(message), { status, ...(code && { code }) });
const { ProvisionalBatch, ProvisionalReceipt } = require("../models/FinancialSync");
const { validateChunk } = require("../services/syncProtocol");

function actor(req) {
  return { tenantId: String(req.user.id), actorId: String(req.actorId) };
}

function checkFreshLogin(req, now) {
  const { at } = req.onlineAuthentication || {};
  if (!Number.isSafeInteger(at) || at > now || now - at > 15 * 60000) throw deny("Sign in online again before enrolling.", 403, "FRESH_LOGIN_REQUIRED");
}

async function currentAccess(req, session = null, lockGrant = false) {
  const { tenantId, actorId } = actor(req);
  const active = { isDeleted: { $ne: true }, deletionPending: { $ne: true }, adminBlocked: { $ne: true } };
  const user = await User.findOne({ ...active, _id: actorId }).session(session).lean();
  const owner = actorId === tenantId ? user : await User.findOne({ ...active, _id: tenantId }).session(session).lean();
  const role = user?.accountRole || "owner";
  if (!user || !owner || (owner.accountRole && owner.accountRole !== "owner") || user.mustChangePassword ||
      (role === "staff" ? user.staffStatus === "blocked" || String(user.businessOwnerId) !== tenantId :
        role !== "owner" || actorId !== tenantId)) throw deny();
  const availableUntil = Math.min(...[user, owner].map((account) => account.offlineReadUntil ? +account.offlineReadUntil : Infinity));
  if (availableUntil <= Date.now()) throw deny();
  const config = normalizeModuleConfig(owner);
  const paid = await effectivePackage(tenantId, Date.now(), session, lockGrant);
  return {
    accountRole: role, ...config, availableUntil: Math.min(availableUntil, paid.expiresAt ?? Infinity), paid,
    preferredDeviceId: owner.preferredOfflineDevice ? String(owner.preferredOfflineDevice) : null,
    permissions: role === "staff" ? getEffectivePermissions(user.permissions || [], config, user.permissionModules) : [],
  };
}

function requirePaid(access) {
  if (!access.paid.read) throw deny("Offline is not enabled for this business.", 403, "OFFLINE_NOT_ENABLED");
  return access;
}

// After an administrator turns Offline off, the device that holds an open provisional batch may still
// reconcile it (freeze, post, verify, restore). It can never prepare a new batch.
async function withReconciliation(tenantId, deviceId, access, session = null) {
  if (access.paid.write) return access;
  const open = await ProvisionalBatch.exists({ tenantId, state: { $ne: "closed" }, "binding.deviceId": String(deviceId) }).session(session);
  if (!open) throw deny("Offline is not enabled for this business.", 403, "OFFLINE_NOT_ENABLED");
  return { ...access, reconcileOnly: true };
}

function installerLink(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash &&
      url.pathname.toLowerCase().endsWith(".exe") ? url.href : null;
  } catch { return null; }
}

function publicDevice(row, now = Date.now()) {
  const { platform, status, features, days, generation, lastSuccessfulSync, permissionRevision, number, lastSeen } = row.offlineRead;
  const age = lastSeen ? now - +lastSeen : Infinity;
  return { id: String(row._id), actorId: String(row.userId), platform, status, features, days, generation,
    lastSuccessfulSync, permissionRevision, number: number ? String(number).padStart(3, "0") : null, name: row.deviceName,
    firstRegistered: row.createdAt, lastSeen, connection: age <= 240000 ? "online" : age <= 15 * 60000 ? "recent" : lastSeen ? "disconnected" : "unknown" };
}

// Which businesses may use Offline is decided by the Super Admin entitlement in the database, never by a hosting variable.
// `tenants` is an optional explicit list used only by isolated test hosts; production passes none.
function createOfflineReadRouter({
  tenants = [],
  windowsSetup = process.env.SMARTKHATA_WINDOWS_SETUP_URL,
  signingKey = process.env.SMARTKHATA_OFFLINE_READ_PRIVATE_KEY,
} = {}) {
  const router = express.Router();
  const financialAuthority = createFinancialAuthority();
  const cohort = new Set(tenants);
  // A business is known to the offline service once the Super Admin has configured it (On or Off). Off businesses stay
  // known so that a device holding an open offline batch can still reconcile it. Verified-host and entitlement checks follow per route.
  const configured = async (tenantId) => cohort.has(tenantId) ||
    (isSyntheticFinancialDatabase() && Boolean(await Package.exists({ _id: tenantId })));
  // On a verified production host every check below is answered by `access.paid` (the Super Admin entitlement, read fresh in the
  // same request); only isolated loopback test hosts consult their explicit environment cohorts.
  const tradingAllowed = async (tenantId, session = null) => entitlementHosted() ||
    businessMayUseOffline(tenantId, process.env.SMARTKHATA_TRADING_OFFLINE_TENANTS, session);
  const provisionalAllowed = async (tenantId, session = null) => entitlementHosted() || (
    await tradingAllowed(tenantId, session) && await businessMayUseOffline(tenantId, process.env.SMARTKHATA_TRADING_PROVISIONAL_TENANTS, session));
  const setupLink = installerLink(windowsSetup);
  const setupAsset = process.env.SMARTKHATA_WINDOWS_TEST_RELEASE_ASSET_ID;
  const setupReadToken = process.env.SMARTKHATA_WINDOWS_TEST_RELEASE_READ_TOKEN;
  // Production integration: the release repository is configuration, never a source literal. Without it the direct route stays closed.
  const setupRepository = process.env.SMARTKHATA_WINDOWS_SETUP_REPOSITORY;
  const directSetup = /^[1-9]\d{0,19}$/.test(setupAsset || "") && Boolean(setupReadToken) &&
    /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(setupRepository || "");
  let signer;
  if (signingKey) {
    try { signer = offlineSigner(signingKey); } catch { /* A misconfigured host stays disabled. */ }
  }
  router.use(requireCurrentWindowsApp());
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    // A server that is not configured for Offline is a service fault (503), never a decision about this account: devices keep their data.
    if (!signer) return res.status(503).json({ code: "OFFLINE_SERVICE_UNAVAILABLE" });
    next();
  }, authenticate, async (req, res, next) => {
    try {
      // Offline is not turned on for this business (a deliberate, account-level decision).
      if (!await configured(actor(req).tenantId)) return res.status(403).json({ code: "OFFLINE_READ_DISABLED" });
      next();
    } catch { res.status(503).json({ code: "OFFLINE_SERVICE_UNAVAILABLE" }); }
  });

  // Offline replies are compressed with Node's built-in gzip when the device accepts it (no new dependency): the Hobby
  // workspace's monthly outbound allowance is small, and these replies are repetitive JSON.
  async function sendJson(req, res, data) {
    const body = Buffer.from(JSON.stringify(data));
    if (body.length < 1024 || !/\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) {
      return res.type("application/json").send(body);
    }
    const packed = await require("node:util").promisify(require("node:zlib").gzip)(body, { level: 6 });
    res.set({ "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
    return res.type("application/json").send(packed);
  }
  const handler = (work) => async (req, res) => {
    try { await sendJson(req, res, await work(req)); } catch (error) {
      const status = error.status ?? error.statusCode;
      if (!status) console.error("Offline read request failed:", error.name);
      res.status(status ?? 503).json({ message: status ? error.message : "Offline refresh is temporarily unavailable.",
        ...(typeof error.code === "string" && /^[A-Z_]{4,48}$/.test(error.code) && { code: error.code }),
        ...(status && error.details && typeof error.details === "object" && { details: error.details }),
      });
    }
  };
  const binding = (req, deviceId) => {
    const { actorId, tenantId } = actor(req);
    if (!objectId(deviceId)) throw deny();
    return { _id: deviceId, userId: actorId, "offlineRead.tenantId": tenantId };
  };
  async function checkInstallation(req, boundInstallation) {
    const { actorId, tenantId } = actor(req);
    const loginId = req.onlineAuthentication?.installationId;
    if (!objectId(loginId) || !await Installation.exists({ _id: loginId, userId: actorId, isActive: true }) ||
        (boundInstallation && !await Installation.exists({ _id: boundInstallation, userId: actorId, isActive: true })) ||
        await isDeviceBlocked(tenantId)) throw deny("A currently authorized online login is required.", 403, "LOGIN_REQUIRED");
    return loginId;
  }
  function readChallenge(req, purpose, payload) {
    const { challenge, proof } = req.body || {};
    const claims = signer.read(challenge);
    const who = actor(req);
    if (!claims || claims.type !== purpose || claims.tenantId !== who.tenantId || claims.actorId !== who.actorId ||
        claims.exp <= Date.now() || !verifyProof(claims.publicKey, payload === undefined ? challenge : `${challenge}.${hashPayload(payload)}`, proof)) {
      throw deny("Device proof was rejected.");
    }
    return claims;
  }

  async function permitTradingReplica(req, device, access) {
    const scope = "This signed-in installation is outside the authorized Windows Trading accounting scope.";
    if (!access.reconcileOnly && !await tradingAllowed(actor(req).tenantId)) throw deny(scope, 403, "OFFLINE_NOT_AVAILABLE");
    if (!access.enabledModules.trading) throw deny(scope, 403, "OFFLINE_NOT_AVAILABLE");
    if (!access.paid.write && !access.reconcileOnly) throw deny("Offline is not enabled for this business.", 403, "OFFLINE_NOT_ENABLED");
    if (access.accountRole !== "owner") throw deny(scope, 403, "OWNER_REQUIRED");
    if (device.offlineRead.platform !== "windows") throw deny(scope, 403, "WINDOWS_REQUIRED");
    if (access.preferredDeviceId !== String(device._id)) throw deny("Select this computer as the offline Windows writer.", 403, "DEVICE_NOT_PREFERRED");
    if (String(device.offlineRead.loginInstallation) !== req.onlineAuthentication?.installationId) {
      throw deny("Sign in on this computer with the account that registered it.", 403, "LOGIN_INSTALLATION_CHANGED");
    }
    assertSyntheticFinancialDatabase();
  }

  function preparationEligibility(access, device, deviceId) {
    if (access.accountRole !== "owner") throw deny("Only the business owner can prepare offline accounting.", 403, "OWNER_REQUIRED");
    if (!access.paid.write) throw deny("Offline is not enabled for this business.", 403, "OFFLINE_NOT_ENABLED");
    if (device.offlineRead.platform !== "windows") throw deny("Offline accounting is prepared on Windows.", 403, "WINDOWS_REQUIRED");
    if (access.preferredDeviceId !== String(deviceId)) throw deny("Select this computer as the offline Windows writer.", 403, "DEVICE_NOT_PREFERRED");
  }

  router.get("/status", handler(async (req) => {
    const access = await currentAccess(req);
    const tradingReplica = access.accountRole === "owner" && access.paid.write && access.enabledModules.trading && await tradingAllowed(actor(req).tenantId);
    return { ...actor(req), enabled: access.paid.read, package: access.paid, owner: access.accountRole === "owner",
      tradingReplica, windowsSetup: tradingReplica ? setupLink : null, windowsSetupDirect: Boolean(tradingReplica && directSetup), features: projections.trading };
  }));

  router.get("/windows-setup/download", handler(async (req, res) => {
    assertSyntheticFinancialDatabase();
    const { tenantId, actorId } = actor(req);
    const access = await currentAccess(req);
    if (!directSetup || actorId !== tenantId || !access.paid.write || access.accountRole !== "owner" ||
        !access.enabledModules.trading || !await tradingAllowed(tenantId)) throw deny();
    const target = `https://api.github.com/repos/${setupRepository}/releases/assets/` + setupAsset;
    const upstream = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: {
      Authorization: "Bearer " + setupReadToken, Accept: "application/octet-stream", "User-Agent": "SmartKhata-Installer",
    } }).catch(() => null);
    if (upstream?.body) await upstream.body.cancel().catch(() => {});
    const location = upstream && [302, 307].includes(upstream.status) && upstream.headers.get("location");
    let url;
    try { url = new URL(location); } catch { throw deny("The installer is temporarily unavailable.", 503); }
    if (url.protocol !== "https:" || !["release-assets.githubusercontent.com", "objects.githubusercontent.com"].includes(url.hostname) ||
        url.port || url.username || url.password || url.hash) throw deny("The installer is temporarily unavailable.", 503);
    res.set("Cache-Control", "no-store");
    return { url: url.href };
  }));

  router.post("/challenge", handler(async (req) => {
    let access = await currentAccess(req);
    if (req.body?.purpose !== "trading-provisional") requirePaid(access);
    const who = actor(req);
    const now = Date.now();
    const { purpose, deviceId, publicKey, installationId, platform } = req.body || {};
    if (purpose === "enroll") {
      checkFreshLogin(req, now);
      const installation = await checkInstallation(req);
      if (!uuid(installationId) || !["windows", "browser"].includes(platform) || !publicDeviceKey(publicKey)) throw deny();
      return { challenge: signer.issue({ ...who, type: purpose, publicKey, installation, installationId, platform, exp: now + 120000, nonce: nonce() }) };
    }
    if (!["refresh", "heartbeat", "prepare-check", "trading-replica", "trading-ledger", "trading-provisional"].includes(purpose)) throw deny();
    const filter = { ...binding(req, deviceId), "offlineRead.status": "approved" };
    const device = await UserDevice.findOne(binding(req, deviceId)).lean();
    if (device?.offlineRead.status === "pending") throw deny("The owner must approve this device.", 409, "DEVICE_PENDING_APPROVAL");
    if (!device || device.offlineRead.status !== "approved") throw deny("The device has not been approved or has been revoked.", 403, "DEVICE_NOT_APPROVED");
    await checkInstallation(req, device.offlineRead.loginInstallation);
    let checked;
    if (purpose === "trading-replica") {
      await permitTradingReplica(req, device, access);
      const { cursor } = req.body;
      if (typeof cursor === "string" && cursor.length <= 1200 &&
          await replicaRevisionCurrent({ device, ...who, cursor, signer })) checked = hashPayload(cursor);
    }
    if (purpose === "trading-ledger") await permitTradingReplica(req, device, access);
    if (purpose === "trading-provisional") {
      access = await withReconciliation(who.tenantId, device._id, access);
      await permitTradingReplica(req, device, access);
      if (!access.reconcileOnly && !await provisionalAllowed(who.tenantId)) throw deny(undefined, 403, "OFFLINE_NOT_AVAILABLE");
    }
    if (purpose === "prepare-check") {
      checkFreshLogin(req, now);
      preparationEligibility(access, device, deviceId);
    }
    if (purpose !== "refresh") return { challenge: signer.issue({ ...who, type: purpose, deviceId, publicKey: device.offlineRead.publicKey,
      generation: device.offlineRead.generation, issuedAt: now, exp: now + 45000, nonce: nonce(),
      ...(checked && { checked }) }) };
    const policy = effectiveReadPolicy(access, device.offlineRead);
    if (!policy.scope.length) throw deny();
    const challenge = signer.issue({ ...who, type: purpose, deviceId, publicKey: device.offlineRead.publicKey,
      generation: device.offlineRead.generation, revision: policy.revision, exp: now + 120000, nonce: nonce() });
    if (!(await UserDevice.updateOne({ ...filter, "offlineRead.generation": device.offlineRead.generation },
      { $set: { "offlineRead.challenge": digest(challenge) } })).matchedCount) throw deny();
    return { challenge };
  }));

  async function provedDevice(req, purpose) {
    const claims = readChallenge(req, purpose);
    const filter = { ...binding(req, claims.deviceId), "offlineRead.status": "approved",
      "offlineRead.generation": claims.generation, "offlineRead.publicKey": claims.publicKey };
    const device = await UserDevice.findOne(filter).lean();
    if (!device) throw deny("The device was revoked or replaced.");
    await checkInstallation(req, device.offlineRead.loginInstallation);
    return { claims, filter, device };
  }

  router.post("/heartbeat", handler(async (req) => {
    requirePaid(await currentAccess(req));
    const { claims, filter } = await provedDevice(req, "heartbeat");
    const lastSeen = new Date(claims.issuedAt);
    if (!(await UserDevice.updateOne(filter, { $max: { "offlineRead.lastSeen": lastSeen } })).matchedCount) throw deny();
    return { verifiedAt: lastSeen };
  }));

  router.post("/trading-replica", handler(async (req) => {
    const request = req.body?.request;
    if (!request || Buffer.byteLength(JSON.stringify(request)) > 1600) throw deny("The accounting request is invalid.", 400);
    const claims = readChallenge(req, "trading-replica", request);
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(async () => {
        const access = requirePaid(await currentAccess(req, session, true));
        const device = await UserDevice.findOne({
          ...binding(req, claims.deviceId), "offlineRead.status": "approved", "offlineRead.generation": claims.generation,
          "offlineRead.publicKey": claims.publicKey,
        }).session(session).lean();
        if (!device) throw deny("The device was revoked or replaced.");
        await checkInstallation(req, device.offlineRead.loginInstallation);
        await permitTradingReplica(req, device, access);
        return accountingReplica({ device, ...actor(req), access, request, signer, session });
      }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
    } finally { await session.endSession(); }
  }));

  // Complete historical ledgers for the offline copy: bounded, chunk-diffed and read at one snapshot.
  // The request lists the chunk digests the device already holds (upload only); a long ledger needs a few tens of kilobytes.
  const { ledgerRequestBytes } = require("../services/ledgerChunks");
  router.post("/trading-ledger", handler(async (req) => {
    const request = req.body?.request;
    if (!request || Buffer.byteLength(JSON.stringify(request)) > ledgerRequestBytes) throw deny("The ledger request is invalid.", 400);
    const claims = readChallenge(req, "trading-ledger", request);
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(async () => {
        const access = requirePaid(await currentAccess(req, session, true));
        const device = await UserDevice.findOne({
          ...binding(req, claims.deviceId), "offlineRead.status": "approved", "offlineRead.generation": claims.generation,
          "offlineRead.publicKey": claims.publicKey,
        }).session(session).lean();
        if (!device) throw deny("The device was revoked or replaced.");
        await checkInstallation(req, device.offlineRead.loginInstallation);
        await permitTradingReplica(req, device, access);
        return tradingLedgerHistory({ device, ...actor(req), request, signer, session });
      }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
    } finally { await session.endSession(); }
  }));

  const { maxPosts } = require("../services/tradingProvisionalProtocol");
  router.post("/trading-provisional", handler(async (req) => {
    const request = req.body?.request;
    if (!request || typeof request !== "object" || Array.isArray(request) ||
        Buffer.byteLength(JSON.stringify(request)) > 60000) throw deny("The provisional writer request is invalid.", 400);
    const claims = readChallenge(req, "trading-provisional", request);
    const actorScope = actor(req);
    // Off businesses are refused here unless this device still holds an open batch (reconcile-only; posting re-checks it).
    if (!await provisionalAllowed(actorScope.tenantId) && !await ProvisionalBatch.exists({ tenantId: actorScope.tenantId,
      state: { $ne: "closed" }, "binding.deviceId": claims.deviceId })) throw deny();
    if (request.recoverExpired === true) {
      if (request.action !== "freeze" || request.offset !== 0) throw deny();
      checkFreshLogin(req, Date.now());
    }
    // The first preparation needs a fresh sign-in. The same approved device generation may renew its own prepared
    // (or restored) state while online and idle; device proof, login installation and entitlement are still checked.
    if (request.action === "prepare" && !await ProvisionalBatch.exists({ tenantId: actorScope.tenantId, state: { $in: ["prepared", "closed"] },
      "binding.deviceId": claims.deviceId, "binding.generation": claims.generation, closure: { $nin: ["lost-unsynced", "lost-partial"] } })) {
      checkFreshLogin(req, Date.now());
    }
    const session = await mongoose.startSession();
    try {
      // One device proof covers a bounded ordered list. Each entry commits independently
      // with a fresh authorization, device fence, command check and signed receipt.
      const submit = (packet) => session.withTransaction(async () => {
        const access = await withReconciliation(actorScope.tenantId, claims.deviceId, await currentAccess(req, session, true), session);
        const filter = { ...binding(req, claims.deviceId), "offlineRead.status": "approved",
          "offlineRead.generation": claims.generation, "offlineRead.publicKey": claims.publicKey };
        const device = await UserDevice.findOne(filter).session(session).lean();
        if (!device) throw deny("The device was revoked or replaced.");
        await checkInstallation(req, device.offlineRead.loginInstallation);
        await permitTradingReplica(req, device, access);
        await UserDevice.collection.updateOne(filter, { $inc: { financialSyncFence: 1 } }, { session });
        const who = { ...actorScope, deviceId: claims.deviceId, installationId: device.offlineRead.installationId,
          generation: claims.generation };
        return tradingProvisionalPosting({ who, access, request: packet, signer, session,
          authorization: { challenge: req.body.challenge, proof: req.body.proof },
          currentCheckpoint: (cursor) => replicaRevisionCurrent({ device, ...actorScope, cursor, signer, session }) });
      }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
      if (request.action !== "post-many") return await submit(request);
      if (!Array.isArray(request.entries) || !request.entries.length || request.entries.length > maxPosts) throw deny();
      const receipts = [];
      for (const { draft, effectHash } of request.entries) {
        try {
          receipts.push(await submit({ action: "post", batchId: request.batchId, draft, effectHash }));
        } catch (error) {
          if (!receipts.length || !error.statusCode) throw error;
          break; // The next request retries the first unresolved entry.
        }
      }
      return { receipts };
    } finally { await session.endSession(); }
  }));

  router.post("/prepare-check", handler(async (req) => {
    const now = Date.now();
    const access = requirePaid(await currentAccess(req));
    checkFreshLogin(req, now);
    const { device, claims } = await provedDevice(req, "prepare-check");
    preparationEligibility(access, device, claims.deviceId);
    const state = await financialAuthority.status(req);
    const provisional = await provisionalAllowed(actor(req).tenantId);
    if (provisional) await permitTradingReplica(req, device, access);
    return { package: access.paid.state, device: publicDevice(device, now), authority: state.state,
      preparationAvailable: provisional, provisional, blockers: provisional ? [] : state.blockers };
  }));

  router.post("/enroll", handler(async (req) => {
    const claims = readChallenge(req, "enroll");
    requirePaid(await currentAccess(req));
    checkFreshLogin(req, Date.now());
    const loginId = await checkInstallation(req);
    if (loginId !== claims.installation) throw deny();
    const { tenantId, actorId, publicKey, platform, installationId } = claims;
    const deviceId = `offline-${digest(publicKey)}`;
    // A stable primary key prevents duplicate registry entries during concurrent enrollment.
    const _id = require("node:crypto").createHash("sha256").update(`${actorId}:${deviceId}`).digest("hex").slice(0, 24);
    const session = await mongoose.startSession();
    try {
      const row = await session.withTransaction(async () => {
        requirePaid(await currentAccess(req, session, true));
        const filter = { _id, userId: actorId, deviceId };
        const current = await UserDevice.findOne(filter).session(session).lean();
        if (current && (String(current.offlineRead.tenantId) !== tenantId || current.offlineRead.installationId !== installationId ||
            current.offlineRead.platform !== platform || current.offlineRead.publicKey !== publicKey || current.offlineRead.status === "revoked")) throw deny();
        const lastSeen = new Date();
        // The same registered computer (proved by its own device key, with a fresh owner sign-in) keeps its number, approval
        // and offline writer selection when its online login installation changes (app update or a new internet address).
        if (current?.offlineRead.number) {
          if (String(current.offlineRead.loginInstallation) !== loginId) {
            await mongoose.connection.collection("offlinedeviceaudits").insertOne({ tenantId, actorId, deviceId: String(current._id),
              number: String(current.offlineRead.number).padStart(3, "0"), action: "login-rebound", at: lastSeen,
              from: String(current.offlineRead.loginInstallation), to: loginId }, { session });
          }
          return UserDevice.findOneAndUpdate(filter, { $set: { "offlineRead.lastSeen": lastSeen,
            "offlineRead.loginInstallation": new mongoose.Types.ObjectId(loginId) } }, { new: true, session }).lean();
        }
        const counter = await Counter.findOneAndUpdate({ type: "offline-read-device", userId: tenantId }, { $inc: { seq: 1 } },
          { new: true, upsert: true, setDefaultsOnInsert: false, session }).lean();
        if (!Number.isSafeInteger(counter.seq) || counter.seq < 1) throw deny("The device registry number is unavailable.", 409);
        if (current) return UserDevice.findOneAndUpdate(filter, { $set: {
          "offlineRead.number": counter.seq, "offlineRead.lastSeen": lastSeen,
        } }, { new: true, session }).lean();
        const [created] = await UserDevice.create([{ ...filter, deviceName: platform === "windows" ? "Windows offline reader" : "Browser offline reader",
          offlineRead: { tenantId, loginInstallation: loginId, installationId, publicKey, platform,
            status: "pending", generation: 1, features: [], days: 1, number: counter.seq, lastSeen } }], { session });
        return created.toObject();
      }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
      return publicDevice(row);
    } finally { await session.endSession(); }
  }));

  router.get("/devices", handler(async (req) => {
    const access = await currentAccess(req);
    if (access.accountRole !== "owner") throw deny();
    const { tenantId } = actor(req);
    const rows = await UserDevice.find({ "offlineRead.tenantId": tenantId }).sort({ "offlineRead.number": 1, _id: 1 }).limit(250).lean();
    const accounts = await User.find({ _id: { $in: rows.map((row) => row.userId) },
      $or: [{ _id: tenantId }, { accountRole: "staff", businessOwnerId: tenantId }] }).select("name accountRole staffStatus").lean();
    const byActor = new Map(accounts.map((account) => [String(account._id), account]));
    const { state, holder, productionActivationEnabled, blockers } = await financialAuthority.status(req);
    return { devices: rows.filter((row) => byActor.has(String(row.userId))).map((row) => {
      const account = byActor.get(String(row.userId));
      return { ...publicDevice(row), accountName: account.name, accountRole: account.accountRole || "owner",
        accountBlocked: account.staffStatus === "blocked", eligible: access.paid.write && row.offlineRead.platform === "windows" &&
          row.offlineRead.status === "approved" && Number.isSafeInteger(row.offlineRead.number) && account.staffStatus !== "blocked" };
    }), package: access.paid, preferredDeviceId: access.preferredDeviceId, features: projections.trading, browserFeatures,
      financialAuthority: { state, productionActivationEnabled, blockers, holder: holder ?
        { deviceId: holder.deviceId, operations: holder.operations, expiresAt: holder.expiresAt } : null } };
  }));

  router.patch("/devices/:id", handler(async (req) => {
    if (!objectId(req.params.id)) throw deny();
    const { status, features, days, generation } = req.body || {};
    if (!["approved", "revoked"].includes(status) || !Array.isArray(features) ||
        features.length > projections.trading.length || features.some((key) => !projections.trading.includes(key)) ||
        !Number.isInteger(days) || days < 1 || days > 7 || !Number.isSafeInteger(generation)) throw deny("Invalid offline policy.", 400);
    const { tenantId } = actor(req);
    const row = await mongoose.connection.transaction(async (session) => {
      const access = await currentAccess(req, session);
      if (access.accountRole !== "owner") throw deny();
      const filter = { _id: req.params.id, "offlineRead.tenantId": tenantId, "offlineRead.generation": generation };
      const existing = await UserDevice.findOne(filter).session(session).lean();
      if (!existing) throw deny("The device policy has changed or is unavailable.", 409);
      if (status === "approved") requirePaid({ paid: await effectivePackage(tenantId, Date.now(), session, true) });
      if (existing.offlineRead.platform === "browser" && features.some((key) => !browserFeatures.includes(key))) {
        throw deny("Browser devices support the product catalogue and authorized stock quantities.", 400);
      }
      // Changing generation would invalidate the only proof that can reconcile this batch.
      if (await ProvisionalBatch.exists({ tenantId, state: { $ne: "closed" }, "binding.deviceId": req.params.id }).session(session)) {
        throw deny("Restore online mode on this computer before changing its permissions.", 409, "WRITER_RECOVERY_REQUIRED");
      }
      await fenceDevicePolicyChange(tenantId, req.params.id, session);
      const updated = await UserDevice.findOneAndUpdate(filter, {
        $set: { "offlineRead.status": status, "offlineRead.features": [...new Set(features)], "offlineRead.days": days },
        $inc: { "offlineRead.generation": 1 }, $unset: { "offlineRead.challenge": 1, "offlineRead.permissionRevision": 1 },
      }, { new: true, session }).lean();
      if (!updated) throw deny("The device policy has changed.", 409);
      return updated;
    }, { writeConcern: { w: "majority" } });
    return publicDevice(row);
  }));

  // Lost or stolen computer: the owner confirms with a fresh sign-in and the device number. The device is revoked at once.
  // Its offline batch is never closed blindly: entries the server never received need an explicit acknowledgement.
  router.post("/devices/:id/lost", handler(async (req) => {
    if (!objectId(req.params.id)) throw deny();
    const now = Date.now();
    checkFreshLogin(req, now);
    const { confirmNumber, acknowledgeUnsynced } = req.body || {};
    const { tenantId, actorId } = actor(req);
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(async () => {
        const access = await currentAccess(req, session);
        if (access.accountRole !== "owner") throw deny("Only the business owner can do this.", 403, "OWNER_REQUIRED");
        const device = await UserDevice.findOne({ _id: req.params.id, "offlineRead.tenantId": tenantId }).session(session).lean();
        if (!device) throw deny("Unknown device.", 404);
        const number = device.offlineRead.number ? String(device.offlineRead.number).padStart(3, "0") : "";
        if (!number || String(confirmNumber) !== number) throw deny("Type the device number to confirm.", 400, "CONFIRMATION_REQUIRED");
        const batch = await ProvisionalBatch.findOne({ tenantId, state: { $ne: "closed" }, "binding.deviceId": String(device._id) }).session(session).lean();
        const resolved = batch ? Math.max(0, (batch.next ?? 1) - 1) : 0;
        const outcomes = batch ? await ProvisionalReceipt.find({ tenantId, batchId: batch.batchId })
          .select("commandId draftHash receipt").session(session).lean() : [];
        if (outcomes.length !== resolved || outcomes.some((entry) => {
          validateChunk(entry.receipt, signer, "trading-provisional-receipt", { ...batch.binding,
            clientDeviceId: batch.binding.deviceId, installationGeneration: batch.binding.generation });
          if (entry.receipt.data.batchId !== batch.batchId || entry.receipt.data.commandId !== entry.commandId ||
              entry.receipt.data.draftHash !== entry.draftHash) return true;
          const expected = batch.manifest[entry.receipt.data.sequence - 1];
          return !expected || expected.id !== entry.commandId || expected.digest !== entry.draftHash;
        })) throw deny("Check the signed receipts before replacing this device.", 409, "WRITER_RECOVERY_REQUIRED");
        const rejected = outcomes.filter((entry) => entry.receipt.data.outcome === "rejected").length;
        const posted = resolved - rejected;
        const frozen = batch?.total ?? batch?.manifest?.length ?? 0;
        const unsynced = batch?.state === "draining" ? frozen - resolved : null;
        let closure = null;
        if (batch?.state === "verified") closure = "lost-verified"; // every entry is already posted: nothing is lost
        else if (batch?.state === "prepared") {
          if (acknowledgeUnsynced !== true) {
            throw Object.assign(deny("Entries made offline on this computer and never synced cannot be recovered. Confirm to continue.", 409,
              "LOST_DEVICE_UNSYNCED"), { details: { state: "prepared", posted: 0, unsynced: "unknown" } });
          }
          closure = "lost-unsynced";
        } else if (batch?.state === "draining") {
          if (acknowledgeUnsynced !== unsynced) {
            throw Object.assign(deny(`${unsynced} entries were not synced from this computer. Type the number to confirm.`, 409,
              "LOST_DEVICE_UNSYNCED"), { details: { state: "draining", posted, unsynced } });
          }
          closure = "lost-partial";
        }
        await UserDevice.collection.updateOne({ _id: device._id }, { $set: { "offlineRead.status": "revoked", "offlineRead.features": [],
          "offlineRead.lostAt": new Date(now) }, $inc: { "offlineRead.generation": 1 },
        $unset: { "offlineRead.challenge": 1, "offlineRead.permissionRevision": 1 } }, { session });
        const preferred = access.preferredDeviceId === String(device._id);
        if (preferred) await User.updateOne({ _id: tenantId, preferredOfflineDevice: device._id }, { $unset: { preferredOfflineDevice: 1 } }, { session });
        if (batch) {
          await ProvisionalBatch.collection.updateOne({ _id: batch._id, state: batch.state }, { $set: { state: "closed", closure, closedAt: new Date(now),
            lost: { at: new Date(now), by: actorId, previousState: batch.state, frozen, posted, rejected, unsynced } } }, { session });
        }
        await mongoose.connection.collection("offlinedeviceaudits").insertOne({ tenantId, actorId, deviceId: String(device._id), number,
          action: "reported-lost", at: new Date(now), wasPreferred: preferred,
          batch: batch ? { batchId: batch.batchId, previousState: batch.state, frozen, posted, rejected, unsynced, closure } : null }, { session });
        return { device: { ...publicDevice({ ...device, offlineRead: { ...device.offlineRead, status: "revoked" } }, now), lost: true },
          batch: batch ? { previousState: batch.state, posted, unsynced, closure } : null, chooseReplacement: preferred };
      }, { writeConcern: { w: "majority" } });
    } finally { await session.endSession(); }
  }));

  router.patch("/devices/:id/identity", handler(async (req) => {
    const access = await currentAccess(req);
    const { tenantId } = actor(req);
    const { name, prefer } = req.body || {};
    if (access.accountRole !== "owner" || !objectId(req.params.id)) throw deny();
    const filter = { _id: req.params.id, "offlineRead.tenantId": tenantId };
    if (prefer === true) {
      return withConnectedFinancialExclusion(tenantId, async () => {
        if (await ProvisionalBatch.exists({ tenantId, state: { $ne: "closed" }, "binding.deviceId": { $ne: req.params.id } })) {
          throw deny("Reconcile the existing offline computer before selecting a replacement.", 409, "WRITER_RECOVERY_REQUIRED");
        }
        const device = await UserDevice.findOne({ ...filter, "offlineRead.platform": "windows", "offlineRead.status": "approved",
          "offlineRead.number": { $gte: 1 } }).lean();
        if (!access.paid.write || !device || !await Installation.exists({ _id: device.offlineRead.loginInstallation, userId: device.userId, isActive: true }) ||
            !await User.exists({ _id: device.userId, isDeleted: { $ne: true }, mustChangePassword: { $ne: true }, adminBlocked: { $ne: true },
              $or: [{ _id: tenantId }, { businessOwnerId: tenantId, accountRole: "staff", staffStatus: { $ne: "blocked" } }] })) {
          throw deny("Select an eligible approved Windows device.", 409);
        }
        await User.updateOne({ _id: tenantId }, { $set: { preferredOfflineDevice: device._id } });
        return { preferredDeviceId: String(device._id) };
      });
    }
    if (typeof name !== "string" || !name.trim() || name.length > 80) throw deny("Enter a device name of up to 80 characters.", 400);
    const row = await UserDevice.findOneAndUpdate(filter, { $set: { deviceName: name.trim() } }, { new: true }).lean();
    if (!row) throw deny("Unknown device.", 404);
    return publicDevice(row);
  }));

  router.post("/snapshot", handler(async (req) => {
    const claims = readChallenge(req, "refresh");
    const filter = { ...binding(req, claims.deviceId), "offlineRead.status": "approved",
      "offlineRead.generation": claims.generation, "offlineRead.publicKey": claims.publicKey };
    const device = await UserDevice.findOneAndUpdate({ ...filter, "offlineRead.challenge": digest(req.body.challenge) },
      { $unset: { "offlineRead.challenge": 1 } }, { new: true }).lean();
    if (!device) throw deny("Refresh proof was used, revoked, or replaced.");
    await checkInstallation(req, device.offlineRead.loginInstallation);
    const { tenantId, actorId } = actor(req);
    const session = await mongoose.startSession();
    let snapshot;
    let policy;
    let asOf;
    try {
      await session.withTransaction(async () => {
        asOf = Date.now();
        const access = requirePaid(await currentAccess(req, session, true));
        policy = effectiveReadPolicy(access, device.offlineRead);
        if (!policy.scope.length || policy.revision !== claims.revision) throw deny();
        snapshot = JSON.stringify(await tradingOfflineSnapshot(tenantId, policy.scope, asOf, session));
      }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, readPreference: "primary" });
    } finally { await session.endSession(); }

    const current = requirePaid(await currentAccess(req));
    await checkInstallation(req, device.offlineRead.loginInstallation);
    if (effectiveReadPolicy(current, device.offlineRead).revision !== policy.revision) throw deny();
    if (Buffer.byteLength(snapshot) > 4 * 1024 * 1024) throw deny("Offline data exceeds the snapshot limit.", 413);
    const approved = await UserDevice.updateOne({ ...filter, $or: [{ "offlineRead.lastSuccessfulSync": { $exists: false } },
      { "offlineRead.lastSuccessfulSync": { $lt: new Date(asOf) } }] },
    { $set: { "offlineRead.lastSuccessfulSync": new Date(asOf), "offlineRead.lastSeen": new Date(asOf), "offlineRead.permissionRevision": policy.revision } });
    if (!approved.matchedCount) throw deny("The device changed or another refresh completed.", 409);
    const offline = device.offlineRead;
    return { snapshot, grant: signer.issue({ type: "offline-read", version: 1, snapshotId: nonce(),
      tenantId, actorId, deviceId: claims.deviceId, installationId: offline.installationId, publicKey: offline.publicKey,
      platform: offline.platform, generation: offline.generation, permissionRevision: policy.revision,
      scope: policy.scope, asOf, exp: Math.min(asOf + policy.ttl, current.availableUntil, asOf + 7 * day), hash: digest(snapshot) }) };
  }));
  return router;
}

module.exports = createOfflineReadRouter();
module.exports.createOfflineReadRouter = createOfflineReadRouter;
