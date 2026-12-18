const mongoose = require("mongoose");
const { createHash } = require("node:crypto");
const User = require("../models/User");
const Device = require("../models/UserDevice");
const Installation = require("../models/Installation");
const { Authority, DocumentSeries, NumberAllocation } = require("../models/FinancialAuthority");
const models = require("../models/FinancialSync");
const { assertSyntheticFinancialDatabase, touchWriterAuthority } = require("./financialFence");
const { requireOwner } = require("./financialAuthority");
const { DOMAIN } = require("./financialCoverage");
const { formatNumber } = require("./documentNumberFormat");
const { normalizeModuleConfig, isModuleEnabled } = require("../utils/moduleConfig");
const { getEffectivePermissions, hasPermission, isPermissionAvailable } = require("../utils/permissionList");
const { offlineSigner, verifyProof, nonce } = require("./offlineReadTokens");
const { hashPayload } = require("./accountingCommand");
const { protocol, id, key, syncError, fixtureRule, canonicalEnvelope, syntheticEffects, chunkSignature, receiptHash,
  businessDuplicateKeys, writerBootstrapLimits } = require("./syncProtocol");

const { Inbox, Document, Effects, Stock, Consumed, Cursor, Change, Conflict, Seal, Bootstrap } = models;
const oid = (value) => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const reject = (code, message, status) => { throw syncError(code, message, status); };
const accountAvailable = { isDeleted: { $ne: true }, adminBlocked: { $ne: true }, deletionPending: { $ne: true } };
const binding = ({ tenantId, actorId, clientDeviceId, installationId, installationGeneration }) =>
  ({ tenantId, actorId, deviceId: clientDeviceId, installationId, generation: installationGeneration });

async function inMongo(work) {
  assertSyntheticFinancialDatabase();
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session), {
      readConcern: { level: "snapshot" }, writeConcern: { w: "majority" },
    });
  } finally { await session.endSession(); }
}

async function deviceContext(req, deviceId, session, lock = false) {
  const tenantId = String(req.user?.id);
  const actorId = String(req.actorId);
  if (![tenantId, actorId, deviceId].every(oid)) reject("AUTHENTICATION_REQUIRED", "A registered session is required.", 401);
  const query = { _id: deviceId, userId: actorId, "offlineRead.tenantId": tenantId,
    "offlineRead.status": "approved", "offlineRead.platform": "windows" };
  const device = await Device.findOne(query).session(session).lean();
  if (!device) reject("DEVICE_REVOKED", "The registered device is unavailable.", 403);
  const enrolled = device.offlineRead;
  const sessionInstallation = req.onlineAuthentication?.installationId;
  const installation = { _id: enrolled.loginInstallation, userId: device.userId, isActive: true };
  if (!oid(sessionInstallation) || !await Installation.exists({ _id: sessionInstallation, userId: device.userId, isActive: true }).session(session) ||
      !await Installation.exists(installation).session(session)) reject("DEVICE_REVOKED", "The linked online installation is unavailable.", 403);
  const owner = await User.findOne({ _id: tenantId, ...accountAvailable }).session(session).lean();
  const actor = tenantId === actorId ? owner : await User.findOne({ _id: actorId, businessOwnerId: tenantId,
    accountRole: "staff", staffStatus: { $ne: "blocked" }, ...accountAvailable }).session(session).lean();
  if (!owner || (owner.accountRole && owner.accountRole !== "owner") || !actor || actor.mustChangePassword) {
    reject("ACCOUNT_UNAVAILABLE", "The account is blocked or unavailable.", 403);
  }
  if (lock) {
    const increment = { $inc: { financialSyncFence: 1 } };
    await Device.collection.updateOne({ _id: device._id }, increment, { session });
    await Installation.collection.updateOne(installation, increment, { session });
    if (String(installation._id) !== sessionInstallation) {
      await Installation.collection.updateOne({ _id: new mongoose.Types.ObjectId(sessionInstallation) }, increment, { session });
    }
    for (const _id of new Set([tenantId, actorId])) await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(_id) }, increment, { session });
  }
  const config = normalizeModuleConfig(owner);
  const permissions = getEffectivePermissions(actor.permissions, config, actor.permissionModules);
  const ownerActor = tenantId === actorId;
  return { tenantId, actorId, clientDeviceId: deviceId, installationId: enrolled.installationId,
    installationGeneration: enrolled.generation, publicKey: enrolled.publicKey,
    permissionRevision: hashPayload([enrolled.generation, enrolled.days, [...enrolled.features].sort(), ownerActor, config.enabledModules, [...permissions].sort()]),
    readDays: enrolled.days,
    mayRead: enrolled.features.includes("synthetic-financial-feed"),
    mayPostTrading: enrolled.features.includes("development-trading-writer"),
    allows: (module, permission) => isModuleEnabled(config, module) && isPermissionAvailable(permission, config) &&
      (ownerActor || hasPermission(permissions, permission)) };
}

const writerMatches = (row, who) => row?.domain === DOMAIN && row.holder?.deviceId === who.clientDeviceId &&
  row.holder.deviceActorId === who.actorId && row.holder.installationId === who.installationId &&
  row.holder.installationGeneration === who.installationGeneration && row.holder.publicKey === who.publicKey;
const authHash = (challenge, body) => `${challenge}.${hashPayload(body)}`;

function createFinancialSyncInbox({ signingKey, clock = Date.now, hooks = {}, posting }) {
  const signer = offlineSigner(signingKey);
  const readCursor = (who, sequence, asOf) => signer.issue({ type: "financial-cursor", v: protocol, ...binding(who),
    permissionRevision: who.permissionRevision, sequence, asOf, exp: asOf + who.readDays * 86400000 });

  async function writerBundle(who, row, session) {
    const asOf = clock();
    const data = await posting.baseline(who, row.holder, session);
    return chunkSignature("financial-writer-baseline", { ...data, epoch: row.epoch, holderId: row.holder.id,
      expiresAt: row.holder.expiresAt, asOf }, binding(who), signer);
  }

  async function writerBootstrapPage(who, row, { page, transferId }, session) {
    const { pageBytes, pages, ttl } = writerBootstrapLimits;
    if (!Number.isInteger(page) || page < 0 || page >= pages ||
        (page === 0 ? transferId !== null : typeof transferId !== "string" || !/^[a-zA-Z0-9_-]{32}$/.test(transferId))) {
      reject("INVALID_ENVELOPE", "The writer bootstrap page request is invalid.", 400);
    }
    const scope = { ...binding(who), permissionRevision: who.permissionRevision };
    const manifestKey = key(who.tenantId, row.epoch, "writer-bootstrap");
    const now = clock();
    let saved = await Bootstrap.findById(manifestKey).session(session).lean();
    if (saved && saved.manifest.scopeHash !== key(scope)) {
      reject("WRITER_BASELINE_UNAVAILABLE", "Writer permissions changed. Verify the device and prepare the writer again.");
    }
    if (!saved || saved.manifest.exp <= now) {
      if (page !== 0) reject("BASELINE_RESTART_REQUIRED", "The accounting bootstrap expired before completion.");
      await touchWriterAuthority(row, session);
      const bundle = await writerBundle(who, row, session);
      const wire = Buffer.from(JSON.stringify(bundle));
      const total = Math.ceil(wire.length / pageBytes);
      if (total > pages) reject("BASELINE_LIMIT", "The accounting bootstrap exceeds its protected storage budget.", 413);
      const manifest = { id: nonce(), epoch: row.epoch, holderId: row.holder.id, total, length: wire.length,
        digest: createHash("sha256").update(wire).digest("hex"), scopeHash: key(scope), exp: Math.min(row.holder.expiresAt, bundle.data.asOf + ttl) };
      const expiresAt = new Date(manifest.exp);
      await Bootstrap.updateOne({ _id: manifestKey }, { $set: { tenantId: who.tenantId, expiresAt, manifest } }, { upsert: true, session });
      await Bootstrap.insertMany(Array.from({ length: total }, (_, index) => ({ _id: key(manifest.id, index), tenantId: who.tenantId,
        expiresAt, bytes: wire.subarray(index * pageBytes, (index + 1) * pageBytes).toString("base64") })), { session });
      saved = { manifest };
    }
    const { manifest } = saved;
    if ((page > 0 && transferId !== manifest.id) || page >= manifest.total) {
      reject("BASELINE_RESTART_REQUIRED", "Resume the authorized accounting bootstrap from its first page.");
    }
    const part = await Bootstrap.findOne({ _id: key(manifest.id, page), tenantId: who.tenantId }).session(session).lean();
    if (!part?.bytes) reject("BASELINE_RESTART_REQUIRED", "An accounting bootstrap page is unavailable.");
    return chunkSignature("financial-writer-baseline-page", { manifest, page, bytes: part.bytes }, scope, signer);
  }

  async function baselinePage(who, to, continuation, session) {
    const scope = { ...binding(who), permissionRevision: who.permissionRevision };
    const now = clock();
    const next = continuation ? signer.read(continuation) : null;
    if (continuation && (!next || next.type !== "financial-baseline-continuation" || next.v !== protocol ||
        Object.entries(scope).some(([field, value]) => next[field] !== value) || next.to !== to || next.expiresAt <= now)) {
      reject("BASELINE_RESTART_REQUIRED", "The financial revision or permission changed during the baseline download.", 409);
    }
    const page = next?.page ?? 0;
    if (page >= 256) reject("BASELINE_LIMIT", "The authorized baseline exceeds the supported page limit.", 413);
    const generation = next?.transferId ?? nonce();
    const cursor = next?.cursor ?? readCursor(who, to, now);
    const expiresAt = next?.expiresAt ?? now + 15 * 60000;
    const rows = await Document.find({ tenantId: who.tenantId, ...(next ? { _id: { $gt: next.after } } : {}) })
      .sort({ _id: 1 }).limit(129).session(session).lean();
    const records = [];
    let bytes = 0;
    let consumed = 0;
    for (const row of rows.slice(0, 128)) {
      const projection = who.mayRead && who.allows(row.module, row.permission) ? project(row) : [];
      const length = Buffer.byteLength(JSON.stringify(projection));
      if (length > 2 * 1024 * 1024) reject("BASELINE_LIMIT", "A projected financial record exceeds the page limit.", 413);
      if (bytes + length > 2 * 1024 * 1024) break;
      records.push(...projection);
      bytes += length;
      consumed++;
    }
    const remaining = consumed < rows.length;
    const after = remaining ? signer.issue({ type: "financial-baseline-continuation", v: protocol, ...scope,
      to, cursor, transferId: generation, page: page + 1, after: rows[consumed - 1]._id, expiresAt }) : null;
    return chunkSignature("financial-baseline-page", { to, cursor, generation, page, expiresAt, after,
      coverage: "authorized-financial-fixtures", records }, scope, signer);
  }

  async function authenticated(req, packet, purpose, session, lock = false) {
    const claims = signer.read(packet?.challenge);
    if (!claims || claims.type !== "financial-sync-proof" || claims.purpose !== purpose || claims.exp <= clock()) {
      reject("DEVICE_PROOF_REQUIRED", "A current device proof is required.", 403);
    }
    const who = await deviceContext(req, claims.deviceId, session, lock);
    if (claims.tenantId !== who.tenantId || claims.actorId !== who.actorId || claims.generation !== who.installationGeneration ||
        !verifyProof(who.publicKey, authHash(packet.challenge, packet.body), packet.proof)) {
      reject("DEVICE_PROOF_REQUIRED", "The device proof does not match this request.", 403);
    }
    return who;
  }

  function audit(who, commandId, identityHash, epoch, code) {
    const _id = key(who.tenantId, commandId, identityHash, code);
    return Conflict.updateOne({ _id }, { $setOnInsert: { tenantId: who.tenantId, commandId, identityHash, epoch, code,
      at: new Date(clock()), binding: binding(who) } }, { upsert: true });
  }

  async function commit(req, packet) {
    let attempted;
    try {
      const result = await inMongo(async (session) => {
        attempted = undefined;
        const who = await authenticated(req, packet, "upload", session, true);
        const grant = signer.read(packet.body.grant);
        if (!grant || grant.type !== "synthetic-write-grant" || grant.tenantId !== who.tenantId || grant.actorId !== who.actorId ||
            grant.clientDeviceId !== who.clientDeviceId || grant.installationId !== who.installationId ||
            grant.installationGeneration !== who.installationGeneration || grant.domain !== DOMAIN) {
          reject("INVALID_GRANT", "The write grant does not match this device and actor.", 403);
        }
        const { command, identityHash } = canonicalEnvelope(packet.body, { ...who, epoch: grant.epoch, holderId: grant.holderId });
        const commandKey = key(who.tenantId, command.commandId);
        attempted = { who, commandKey, commandId: command.commandId, identityHash, epoch: grant.epoch };
        const existing = await Inbox.findById(commandKey).session(session).lean();
        if (existing) {
          if (existing.identityHash !== identityHash || existing.epoch !== grant.epoch || existing.deviceId !== who.clientDeviceId) {
            reject("COMMAND_IDENTITY_CONFLICT", "The command identity already has a different committed result.");
          }
          return { receipt: existing.receipt, replayed: true };
        }
        const realPosting = posting?.supports(command) ? posting : null;
        const rule = realPosting ? realPosting.rule(command) : fixtureRule(command);
        if (!who.allows(command.module, rule.permission) || !grant.operations?.some((operation) => operation.module === command.module &&
            operation.operation === command.type && operation.ruleVersion === command.ruleVersion)) reject("FORBIDDEN", "The operation is outside the current permission or write grant.", 403);
        const row = await Authority.findById(who.tenantId).session(session).lean();
        const continuous = row?.holder?.numberMode === "continuous";
        const admits = continuous ? row.state === "drain_pending" && command.localSequence <= row.drain?.frozenSequence : row?.state === "active";
        if (!writerMatches(row, who) || row.epoch !== grant.epoch || row.holder.id !== grant.holderId || !admits ||
            continuous !== (grant.numberMode === "continuous")) {
          reject("STALE_AUTHORITY", "The command requires authority review.");
        }
        const now = clock();
        if (!Number.isSafeInteger(grant.issuedAt) || !Number.isSafeInteger(grant.exp) || grant.issuedAt > now ||
            grant.exp <= now || now >= row.holder.expiresAt || grant.exp > row.holder.expiresAt) {
          reject("ISSUANCE_UNVERIFIED", "No trusted issuance evidence is available for this expired command.");
        }
        await touchWriterAuthority(row, session);
        if (await Inbox.exists({ tenantId: who.tenantId, epoch: row.epoch, sequence: command.localSequence }).session(session)) {
          reject("SEQUENCE_CONFLICT", "The local sequence is already assigned to a different command.");
        }
        for (const predecessor of command.dependencies) {
          const prior = await Inbox.findById(key(who.tenantId, predecessor)).session(session).lean();
          if (!prior || prior.epoch !== row.epoch || prior.sequence >= command.localSequence) reject("MISSING_DEPENDENCY", "A required predecessor has not committed.");
        }
        const ref = command.numberAllocation;
        const series = await DocumentSeries.findById(ref.seriesId).session(session).lean();
        const reserved = continuous ? series?.continuous : await NumberAllocation.findById(ref.allocationId).session(session).lean();
        const certificate = signer.read(packet.body.allocation);
        const number = Number(ref.number);
        if (!reserved || !series || reserved._id !== ref.allocationId || reserved.status !== "reserved" || reserved.uncertain ||
            reserved.tenantId !== who.tenantId || series.tenantId !== who.tenantId ||
            reserved.epoch !== row.epoch || reserved.seriesId !== ref.seriesId || reserved.holderId !== row.holder.id ||
            reserved.installationId !== who.installationId || reserved.installationGeneration !== who.installationGeneration ||
            series.module !== command.module || series.type !== rule.series || number < reserved.start || number > reserved.end ||
            certificate?.type !== "synthetic-number-range" || certificate.allocationId !== ref.allocationId ||
            certificate.seriesId !== ref.seriesId || certificate.epoch !== row.epoch || certificate.tenantId !== who.tenantId ||
            certificate.installationId !== who.installationId || certificate.installationGeneration !== who.installationGeneration ||
            continuous !== (certificate.mode === "continuous") || (continuous && number !== series.highWater + 1) ||
            packet.body.printedNumber !== formatNumber(series, number)) reject("STALE_NUMBER_ALLOCATION", "The certified number allocation is invalid.");
        const numberKey = key(who.tenantId, series._id, number);
        if (await Consumed.exists({ _id: numberKey }).session(session)) reject("DUPLICATE_NUMBER", "The final number has already been issued.");

        const effects = realPosting ? await realPosting.calculate({ command, number: packet.body.printedNumber, who, session }) :
          syntheticEffects(command, packet.body.printedNumber);
        const effectsHash = hashPayload(effects);
        if (effectsHash !== packet.body.effectsHash) reject("EFFECTS_MISMATCH", "Local and authoritative financial effects differ.");
        const entityKey = key(who.tenantId, command.module, command.documentId);
        if (await Document.exists({ _id: entityKey }).session(session)) reject("DOCUMENT_IDENTITY_CONFLICT", "The document identity is already assigned.");
        const source = realPosting ? await realPosting.persist({ command, effects, session }) : await applyFixtureStock(command, effects, session);
        const projection = { tenantId: who.tenantId, module: command.module, permission: rule.view,
          entityId: command.documentId, commandId: command.commandId, version: 1, ...source };
        await Document.create([{ _id: entityKey, ...projection }], { session });
        await Effects.create([{ _id: commandKey, tenantId: who.tenantId, commandId: command.commandId,
          journal: effects.journal, inventory: effects.stock, payments: effects.payments, accounts: effects.account, parties: effects.party,
          costing: effects.products }], { session });
        await Consumed.create([{ _id: numberKey, tenantId: who.tenantId, seriesId: series._id, number,
          commandId: command.commandId, epoch: row.epoch }], { session });
        const advanced = continuous ? await DocumentSeries.updateOne({ _id: series._id, highWater: number - 1,
          "continuous._id": reserved._id }, { $set: { highWater: number } }, { session }) :
          await NumberAllocation.updateOne({ _id: reserved._id, remaining: { $gt: 0 } }, { $inc: { remaining: -1 } }, { session });
        if (!advanced.matchedCount) reject("STALE_NUMBER_ALLOCATION", "The number ownership changed during the financial posting.");
        const cursor = await Cursor.findOneAndUpdate({ _id: who.tenantId }, { $inc: { sequence: 1 }, $setOnInsert: { tenantId: who.tenantId } },
          { session, upsert: true, new: true, setDefaultsOnInsert: false }).lean();
        await Change.create([{ _id: key(who.tenantId, cursor.sequence), tenantId: who.tenantId, module: command.module,
          permission: rule.view, sequence: cursor.sequence, commandId: command.commandId, changes: project(projection) }], { session });
        const receipt = chunkSignature("financial-receipt", { commandId: command.commandId, documentId: command.documentId,
          number: packet.body.printedNumber, sequence: command.localSequence, epoch: row.epoch, cursor: cursor.sequence,
          identityHash, effectsHash, stockVersion: source.stockVersion, committedAt: now }, binding(who), signer);
        await Inbox.create([{ _id: commandKey, ...binding(who), epoch: row.epoch, sequence: command.localSequence,
          commandId: command.commandId, identityHash, installationId: who.installationId,
          generation: who.installationGeneration, receipt, createdAt: new Date(now) }], { session });
        await hooks.beforeCommit?.(command.commandId);
        return { receipt, replayed: false };
      });
      await hooks.afterCommit?.(result);
      return result;
    } catch (cause) {
      if (cause.name === "CommandError") throw syncError(cause.code, "The financial command envelope is invalid.", 422);
      if (!attempted) throw cause;
      const { who, commandKey, commandId, identityHash, epoch } = attempted;
      if (cause.statusCode) {
        await audit(who, commandId, identityHash, epoch, cause.code);
        throw cause;
      }
      const saved = await Inbox.findById(commandKey).lean().catch(() => null);
      if (saved?.identityHash === identityHash && saved.deviceId === who.clientDeviceId) return { receipt: saved.receipt, replayed: true };
      throw syncError("COMMIT_UNRESOLVED", "No committed receipt is available yet. Retry with the same identity.", 503);
    }
  }

  return Object.freeze({
    challenge(req, deviceId, purpose) {
      return inMongo(async (session) => {
        if (!["upload", "feed", "baseline", "drain", "recovery", ...(posting ? ["trading-start", "review"] : [])].includes(purpose)) {
          reject("UNSUPPORTED_VERSION", "Unknown synchronization operation.", 400);
        }
        const who = await deviceContext(req, deviceId, session);
        return signer.issue({ type: "financial-sync-proof", ...binding(who), purpose, generation: who.installationGeneration,
          nonce: nonce(), exp: clock() + 60000 });
      });
    },
    commit,
    review(req, packet) {
      return inMongo(async (session) => {
        if (!posting) reject("OFFLINE_DISABLED", "Financial review is unavailable.", 403);
        const now = clock();
        await requireOwner(req, session, now);
        const who = await authenticated(req, packet, "review", session, true);
        const scope = binding(who);
        const { commandId, identityHash, decision, code, originalCommandId, epoch } = packet.body || {};
        if (!id(commandId) || typeof identityHash !== "string" || !/^sha256:[a-f0-9]{64}$/.test(identityHash) ||
            !Number.isSafeInteger(epoch) || epoch < 1 || !["retained", "confirmed-distinct"].includes(decision)) {
          reject("SYNC_REVIEW_INVALID", "The requested review is invalid.", 422);
        }
        if (decision === "confirmed-distinct") {
          if (!id(originalCommandId) || originalCommandId === commandId || code !== "POSSIBLE_BUSINESS_DUPLICATE") {
            reject("SYNC_REVIEW_INVALID", "Two distinct receipts are required.", 422);
          }
          const receipts = await Inbox.find({ ...scope, epoch,
            commandId: { $in: [commandId, originalCommandId] } }).session(session).lean();
          const current = receipts.find((entry) => entry.commandId === commandId);
          const original = receipts.find((entry) => entry.commandId === originalCommandId);
          if (current?.identityHash !== identityHash || !original || original.sequence >= current.sequence) {
            reject("SYNC_REVIEW_INVALID", "The two verified receipts do not match this review.");
          }
          const documents = await Document.find({ tenantId: who.tenantId, module: "trading",
            entityId: { $in: receipts.map(({ receipt }) => receipt.data.documentId) }, tombstone: false }).select("source").session(session).lean();
          const [first, second] = documents.map(({ source }) => businessDuplicateKeys(source));
          if (!first?.some((candidate) => second?.includes(candidate))) {
            reject("SYNC_REVIEW_INVALID", "The two verified documents do not match the duplicate criteria.");
          }
        } else {
          if (typeof code !== "string" || !/^[A-Z_]{4,64}$/.test(code) || code === "OWNER_REVIEW" ||
              !await Conflict.exists({ _id: key(who.tenantId, commandId, identityHash, code), epoch,
                "binding.deviceId": scope.deviceId, "binding.installationId": scope.installationId,
                "binding.generation": scope.generation }).session(session)) {
            reject("SYNC_REVIEW_INVALID", "The original conflict could not be verified.");
          }
        }
        const reviewId = key(scope, epoch, commandId, identityHash, decision, code, originalCommandId ?? null);
        const saved = await Conflict.findOneAndUpdate({ _id: reviewId }, { $setOnInsert: {
          tenantId: who.tenantId, commandId, identityHash, epoch, code: "OWNER_REVIEW", binding: scope, at: new Date(now),
          review: { reviewId, commandId, identityHash, epoch, decision, code, originalCommandId: originalCommandId ?? null,
            reviewedBy: who.actorId, reviewedAt: now },
        } }, { session, new: true, upsert: true }).lean();
        return chunkSignature("financial-conflict-review", saved.review, scope, signer);
      });
    },
    tradingStart(req, packet) {
      return inMongo(async (session) => {
        if (!posting) reject("OFFLINE_DISABLED", "The development writer is unavailable.", 403);
        const who = await authenticated(req, packet, "trading-start", session);
        const row = await Authority.findById(who.tenantId).session(session).lean();
        if (!writerMatches(row, who) || row.state !== "active" || row.epoch !== packet.body.epoch || row.holder.expiresAt <= clock()) {
          reject("STALE_AUTHORITY", "An active development writer is required.");
        }
        if (await Inbox.exists({ tenantId: who.tenantId, epoch: row.epoch }).session(session)) {
          reject("WRITER_BASELINE_UNAVAILABLE", "An existing writer epoch requires recovery instead of a new baseline.");
        }
        if (packet.body.paged === true) return writerBootstrapPage(who, row, packet.body, session);
        const bundle = await writerBundle(who, row, session);
        if (Buffer.byteLength(JSON.stringify(bundle)) > 3 * 1024 * 1024) {
          reject("BASELINE_LIMIT", "Download this writer bootstrap in authenticated pages.", 413);
        }
        return bundle;
      });
    },
    recovery(req, packet) {
      return inMongo(async (session) => {
        const who = await authenticated(req, packet, "recovery", session);
        const { epoch, commandIds, requestId } = packet.body;
        if (typeof requestId !== "string" || !/^[\w-]{32}$/.test(requestId) ||
            !Number.isSafeInteger(epoch) || epoch < 1 || !Array.isArray(commandIds) || commandIds.length > 50 ||
            !commandIds.every((id) => typeof id === "string" && /^[a-z0-9._:-]{1,128}$/i.test(id)) ||
            new Set(commandIds).size !== commandIds.length) reject("INVALID_ENVELOPE", "The recovery request is invalid.", 400);
        const authority = await Authority.findById(who.tenantId).session(session).lean();
        const rows = await Inbox.find({ _id: { $in: commandIds.map((id) => key(who.tenantId, id)) }, tenantId: who.tenantId,
          deviceId: who.clientDeviceId, installationId: who.installationId, generation: who.installationGeneration, epoch }).session(session).lean();
        return chunkSignature("financial-recovery", { requestId, epoch, currentEpoch: authority?.epoch ?? null,
          currentHolder: writerMatches(authority, who), active: authority?.state === "active",
          installationId: who.installationId, generation: who.installationGeneration, commandIds,
          receipts: rows.map((row) => row.receipt) }, binding(who), signer);
      });
    },
    feed(req, packet) {
      return inMongo(async (session) => {
        const who = await authenticated(req, packet, "feed", session);
        const claims = signer.read(packet.body.cursor);
        if (!claims || claims.type !== "financial-cursor" || claims.v !== protocol || claims.tenantId !== who.tenantId ||
            claims.actorId !== who.actorId || claims.deviceId !== who.clientDeviceId || claims.exp <= clock()) {
          reject("CURSOR_REBASELINE", "Download an authorized baseline before continuing.");
        }
        if (claims.permissionRevision !== who.permissionRevision) reject("SYNC_PERMISSION_CHANGED", "The current permission scope has changed.");
        const groups = await Change.find({ tenantId: who.tenantId, sequence: { $gt: claims.sequence } }).sort({ sequence: 1 }).limit(25).session(session).lean();
        const to = groups.at(-1)?.sequence ?? claims.sequence;
        const visible = groups.filter(({ module, permission }) => who.mayRead && who.allows(module, permission)).map((group) => ({
          cursor: group.sequence, commandId: group.commandId, changes: group.changes,
        }));
        return chunkSignature("financial-feed", { from: claims.sequence, to, cursor: readCursor(who, to, clock()), groups: visible },
          { ...binding(who), permissionRevision: who.permissionRevision }, signer);
      });
    },
    baseline(req, packet) {
      return inMongo(async (session) => {
        const who = await authenticated(req, packet, "baseline", session);
        const checkpoint = await Cursor.findById(who.tenantId).session(session).lean();
        const to = checkpoint?.sequence || 0;
        if (packet.body.paged === true) return baselinePage(who, to, packet.body.continuation, session);
        const rows = await Document.find({ tenantId: who.tenantId }).sort({ _id: 1 }).limit(4097).session(session).lean();
        if (rows.length > 4096) reject("BASELINE_LIMIT", "This fixture needs a paged baseline.", 413);
        const records = rows.filter((row) => who.mayRead && who.allows(row.module, row.permission)).flatMap(project);
        if (Buffer.byteLength(JSON.stringify(records)) > 3 * 1024 * 1024) reject("BASELINE_LIMIT", "This fixture needs a paged baseline.", 413);
        return chunkSignature("financial-baseline", { to, cursor: readCursor(who, to, clock()), generation: nonce(),
          coverage: "authorized-financial-fixtures", records },
        { ...binding(who), permissionRevision: who.permissionRevision }, signer);
      });
    },
    sealDrain(req, packet) {
      return inMongo(async (session) => {
        const who = await authenticated(req, packet, "drain", session, true);
        const row = await Authority.findById(who.tenantId).session(session).lean();
        const proof = packet.body;
        if (!writerMatches(row, who) || row.epoch !== proof.epoch || row.state !== "drain_pending" ||
            !Number.isSafeInteger(proof.finalSequence) || proof.finalSequence < 0 || proof.finalSequence > 10000 ||
            (row.holder.numberMode === "continuous" && row.drain?.frozenSequence !== proof.finalSequence) ||
            !/^sha256:[a-f0-9]{64}$/.test(proof.commandHash || "")) reject("DRAIN_UNVERIFIED", "The drain evidence cannot be verified.");
        await touchWriterAuthority(row, session);
        const receipts = await Inbox.find({ tenantId: who.tenantId, epoch: row.epoch }).sort({ sequence: 1 }).limit(10001).session(session).lean();
        const checkpoint = (await Cursor.findById(who.tenantId).session(session).lean())?.sequence ?? 0;
        if (receipts.length !== proof.finalSequence || checkpoint !== proof.checkpoint ||
            receipts.some((entry, index) => entry.sequence !== index + 1 || entry.deviceId !== who.clientDeviceId ||
              entry.installationId !== who.installationId || entry.generation !== who.installationGeneration) ||
            receiptHash(receipts.map((entry) => entry.receipt.data)) !== proof.commandHash) {
          reject("DRAIN_UNVERIFIED", "The durable receipts or reconciliation checkpoint do not match the sealed queue.");
        }
        const series = await DocumentSeries.find({ tenantId: who.tenantId }).sort({ _id: 1 }).select("_id highWater").session(session).lean();
        const _id = key(who.tenantId, row.epoch, "drain");
        const evidence = { durablyDrained: true, finalSequence: receipts.length, serverReceiptThrough: receipts.length,
          checkpointId: `sync-${checkpoint}`, numberHighWaterDigest: hashPayload(series.map(({ _id, highWater }) => [_id, highWater])) };
        await Seal.updateOne({ _id, commandHash: proof.commandHash, checkpoint }, { $setOnInsert: { tenantId: who.tenantId,
          epoch: row.epoch, finalSequence: receipts.length, evidence } }, { upsert: true, session });
        return chunkSignature("financial-drain", evidence, binding(who), signer);
      });
    },
  });
}

async function applyFixtureStock(command, effects, session) {
  const movement = effects.stock[0];
  const recordKey = key(command.tenantId, command.module, movement.id);
  const current = await Stock.findById(recordKey).session(session).lean();
  const version = current?.version ?? 0;
  if (command.expectedVersions.length !== 1 || command.expectedVersions[0].recordId !== movement.id ||
      command.expectedVersions[0].version !== version) reject("VERSION_CONFLICT", "The expected stock version has changed.");
  const quantity = (current?.quantity ?? 0) + movement.delta;
  if (!Number.isSafeInteger(quantity) || quantity < 0) reject("FINANCIAL_INVARIANT", "The resulting stock quantity is invalid.");
  const stockVersion = version + 1;
  await Stock.updateOne({ _id: recordKey }, { $set: { tenantId: command.tenantId, module: command.module, entityId: movement.id,
    quantity, version: stockVersion } }, { session, upsert: true });
  const tombstone = effects.projection.tombstone;
  return { source: effects.source, tombstone, stockVersion, value: tombstone ? null : effects.source,
    summary: tombstone ? null : { stockVersion, journalLines: effects.journal.length, paymentCount: effects.payments.length } };
}

function project({ module, entityId, version, tombstone, value, summary }) {
  const reference = { module, entityId, version, tombstone };
  return [{ ...reference, entityType: "document", value }, { ...reference, entityType: "posting-summary", value: summary }];
}

async function readSyncDrainEvidence(tenantId, epoch, session) {
  assertSyntheticFinancialDatabase();
  if (!session?.inTransaction()) return null;
  const seal = await Seal.findById(key(tenantId, epoch, "drain")).session(session).lean();
  const cursor = await Cursor.findById(tenantId).session(session).lean();
  return seal && (cursor?.sequence ?? 0) === seal.checkpoint ? seal.evidence : null;
}

module.exports = { createFinancialSyncInbox, authHash, readSyncDrainEvidence };
