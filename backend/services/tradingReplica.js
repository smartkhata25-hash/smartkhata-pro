const { randomUUID } = require("node:crypto");
const { Bootstrap } = require("../models/FinancialSync");
const { Authority, DocumentSeries } = require("../models/FinancialAuthority");
const { documentSeries } = require("./documentNumbers");
const { tradingRule } = require("./tradingPostingRules");
const { onlinePaymentFloor, onlineSaleReturnFloor } = require("./onlinePaymentNumbers");
const { finalPrefix, operations: provisionalOperations } = require("./tradingProvisionalProtocol");
const { cloudStates } = require("./financialCoverage");
const Counter = require("../models/Counter");
const Invoice = require("../models/Invoice");
const PurchaseInvoice = require("../models/PurchaseInvoice");
const { Types } = require("mongoose");
const { createTradingMongoPosting, tradingReplicaSelection, tradingReplicaSettlements } = require("./tradingMongoPosting");
const { SALE_RULE, PURCHASE_RULE, extendedRules } = require("./tradingPostingRules");
const { additionalTradingRules } = require("./tradingCommandCatalogue");
const { hashPayload } = require("./accountingCommand");
const { key, chunkSignature, syncError, writerBootstrapLimits } = require("./syncProtocol");
const { accountingRecords, changesBetween } = require("./tradingReplicaProtocol");
const { tradingReplicaChanges } = require("./tradingReplicaJournal");

const posting = createTradingMongoPosting();
const catalogue = Object.freeze({ "sale.create": SALE_RULE, "purchase.create": PURCHASE_RULE,
  ...Object.fromEntries(Object.entries({ ...extendedRules, ...additionalTradingRules }).map(([type, rule]) => [type, rule.version])) });
const operations = Object.entries(catalogue).map(([operation, ruleVersion]) => ({ module: "trading", operation, ruleVersion }));
const clockWindow = 12 * 3600000;
const transferWindow = 5 * 60000;
const transferId = /^[a-f0-9-]{36}$/;
const hash = /^sha256:[a-f0-9]{64}$/;
const cursorLife = 7 * 86400000;

function refuse(code, message, status) { throw syncError(code, message, status); }

async function documentFloor(Model, owner, field, expression, session) {
  const [row] = await Model.aggregate([
    { $match: { [owner.field]: owner.id, [field]: { $regex: expression } } },
    { $project: { number: { $convert: { input: { $arrayElemAt: [{ $split: [`$${field}`, "-"] }, -1] },
      to: "double", onError: null, onNull: null } } } },
    { $group: { _id: null, high: { $max: "$number" } } },
  ]).session(session);
  const high = row?.high ?? 0;
  if (!Number.isSafeInteger(high) || high >= Number.MAX_SAFE_INTEGER - 1) refuse("INVALID_COUNTER", "The accounting counter requires review.");
  return high;
}

// Counters of the document series other than sale and purchase invoices (cheap: no document scans for the offline-only series).
// Receipts, payments and sale returns continue the online RCV-/PB-/R- counters; the rest are offline-only series (PR, EXP, TRF, ADJ, JV, OB).
async function seriesFloors(tenantId, session) {
  const series = {};
  for (const [type, prefix] of Object.entries(finalPrefix)) {
    const spec = { module: "trading", type: tradingRule({ type, module: "trading", ruleVersion: provisionalOperations[type] }).series, series: prefix };
    const approved = new Map([[JSON.stringify([spec.module, spec.type, spec.series]), { fiscal: false }]]);
    const row = await DocumentSeries.findById(documentSeries(tenantId, spec, approved)._id).select("highWater").session(session).lean();
    series[type] = Number.isSafeInteger(row?.highWater) ? row.highWater : 0;
  }
  series["receipt.create"] = await onlinePaymentFloor("receipt", tenantId, session);
  series["pay-bill.create"] = await onlinePaymentFloor("payment", tenantId, session);
  series["sale-return.create"] = await onlineSaleReturnFloor(tenantId, session);
  return series;
}

async function onlineFloors(tenantId, session) {
  const userId = new Types.ObjectId(tenantId);
  const counters = await Counter.find({ userId, type: { $in: ["sale_invoice", "trading_purchase_internal"] } })
    .select("type seq").session(session).lean();
  const rows = new Map(counters.map(({ type, seq }) => [type, seq]));
  for (const value of rows.values()) {
    if (!Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER - 1) refuse("INVALID_COUNTER", "The accounting counter requires review.");
  }
  const sale = await documentFloor(Invoice, { field: "createdBy", id: userId }, "billNo", /^[0-9]+$/, session);
  const purchase = await documentFloor(PurchaseInvoice, { field: "userId", id: userId }, "internalDocumentNumber", /^(?:PUR|PI|P)-[0-9]+$/, session);
  const series = await seriesFloors(tenantId, session);
  return { ...series, "sale.create": Math.max(sale, rows.get("sale_invoice") ?? (sale === 0 ? 1000 : 0)),
    "purchase.create": Math.max(purchase, rows.get("trading_purchase_internal") ?? (purchase === 0 ? 1000 : 0)) };
}

function packed(value) {
  const bytes = Buffer.from(JSON.stringify(value));
  const { pageBytes, pages } = writerBootstrapLimits;
  if (bytes.length > pageBytes * pages) refuse("BASELINE_LIMIT", "This accounting snapshot exceeds the supported offline size.", 413);
  return Array.from({ length: Math.ceil(bytes.length / pageBytes) }, (_, ix) =>
    bytes.subarray(ix * pageBytes, (ix + 1) * pageBytes).toString("base64"));
}

const indexKey = (scope, id) => key("trading-replica-manifest", scope, id);
const partKey = (scope, id, kind, page) => key("trading-replica-page", scope, id, kind, page);
const deviceScope = (device, tenantId, actorId) => ({ tenantId, actorId, deviceId: String(device._id),
  installationId: device.offlineRead.installationId, generation: device.offlineRead.generation });
const cursorScope = (who) => key("trading-replica", who);
const authorityRevision = (row) => ({ epoch: row.epoch, version: row.version, legacyRevision: row.legacyRevision ?? 0, fence: row.fence });
const revisionDomain = (cursor, revision) => ["epoch", "version", "legacyRevision"].every((field) => cursor[field] === revision[field]);

function readCursor(signer, scope, value, now) {
  const cursor = signer.read(value);
  return cursor?.type === "trading-accounting-cursor" && cursor.scope === scope && cursor.exp > now &&
    transferId.test(cursor.id) && hash.test(cursor.digest) && Number.isSafeInteger(cursor.fence) ? cursor : null;
}

// floors: 2 marks cursors issued by a server whose incremental packets carry the document-series counters. A device prepared
// earlier (no marker) receives them once, in a small counters-only packet, and then continues incrementally.
const floorsVersion = 2;
const issueCursor = (signer, scope, id, digest, revision, now) =>
  signer.issue({ type: "trading-accounting-cursor", scope, id, digest, ...revision, floors: floorsVersion, exp: now + cursorLife });

async function replicaRevisionCurrent({ device, tenantId, actorId, cursor, signer, session = null }) {
  const prior = readCursor(signer, cursorScope(deviceScope(device, tenantId, actorId)), cursor, Date.now());
  if (!prior) return false;
  const row = await Authority.findById(tenantId).select("state epoch version fence legacyRevision legacyWriter").session(session).lean();
  if (!row || row.legacyWriter || !cloudStates.includes(row.state)) return false;
  const revision = authorityRevision(row);
  return revisionDomain(prior, revision) && prior.fence === revision.fence && prior.floors === floorsVersion;
}

async function priorSnapshot(scope, request, session) {
  if (!request) return null;
  if (!transferId.test(request.id) || !hash.test(request.digest)) refuse("INVALID_CHECKPOINT", "The last local accounting checkpoint is invalid.", 400);
  const row = await Bootstrap.findById(indexKey(scope, request.id)).session(session).lean();
  if (row?.manifest?.digest !== request.digest || +row.expiresAt <= Date.now()) return null;
  const parts = await Bootstrap.find({
    _id: { $in: Array.from({ length: row.manifest.parts }, (_, page) => partKey(scope, request.id, "state", page)) },
  }).session(session).lean();
  if (parts.length !== row.manifest.parts) return null;
  const entries = new Map(parts.map(({ _id, bytes }) => [_id, bytes]));
  const buffers = Array.from({ length: row.manifest.parts }, (_, page) => Buffer.from(entries.get(partKey(scope, request.id, "state", page)), "base64"));
  const snapshot = JSON.parse(Buffer.concat(buffers).toString());
  return hashPayload(snapshot) === request.digest ? snapshot : null;
}

async function accountingPage({ who, scope, id, page, signer, session }) {
  const row = await Bootstrap.findById(indexKey(scope, id)).session(session).lean();
  const manifest = row?.manifest;
  if (!manifest || manifest.transferUntil <= Date.now() || page >= manifest.pages) {
    refuse("REPLICA_RESTART", "The accounting transfer expired. Request a fresh checkpoint.");
  }
  const part = await Bootstrap.findById(partKey(scope, id, "wire", page)).session(session).lean();
  if (!part?.bytes) refuse("REPLICA_RESTART", "An accounting transfer page is unavailable.");
  const { pages, wireDigest, from, digest, asOf, validUntil, transferUntil, cursor } = manifest;
  return chunkSignature("trading-accounting-page", { id, pages, wireDigest, from, digest, asOf, validUntil, transferUntil, page,
    ...(cursor && { cursor }), bytes: part.bytes }, who, signer);
}

async function incrementalPacket({ tenantId, selection, session, prior, now, validUntil, parties }) {
  const state = await tradingReplicaSelection(tenantId, selection, session, { parties });
  const records = accountingRecords({ state: { ...state } }, {});
  delete records.metadata;
  const targets = [
    ...selection.products.map((id) => "products:" + id),
    ...selection.accounts.map((id) => "accounts:" + id),
    ...[...selection.sales, ...selection.purchases].map((id) => "originals:" + id),
    ...selection.references.map(({ partyId, reference }) => "references:" + hashPayload([partyId, reference]).slice(7)),
    ...selection.receipts.map((id) => "receipts:" + id),
    ...selection.payments.map((id) => "payments:" + id),
  ];
  const counter = selection.saleCounter ? await Counter.findOne({ type: "sale_invoice", userId: tenantId })
    .select("seq").session(session).lean() : null;
  if (selection.saleCounter && (!Number.isSafeInteger(counter?.seq) || counter.seq < 1)) return null;
  const purchase = selection.purchases.length ? await Counter.findOne({ type: "trading_purchase_internal", userId: tenantId })
    .select("seq").session(session).lean() : null;
  if (purchase && (!Number.isSafeInteger(purchase.seq) || purchase.seq < 1)) return null;
  const result = { id: randomUUID(), from: prior.digest, asOf: now, validUntil,
    upsert: Object.entries(records), remove: [...new Set(targets)].filter((id) => !Object.hasOwn(records, id)),
    system: state.system, saleCounter: counter?.seq ?? null, purchaseCounter: purchase?.seq ?? null,
    counters: await seriesFloors(tenantId, session) };
  return Buffer.byteLength(JSON.stringify(result)) <= writerBootstrapLimits.pageBytes * 4 ? result : null;
}

// A device whose cursor predates the series counters: nothing else changed, so only the counters are sent (about 300 bytes).
async function countersPacket({ tenantId, session, prior, now, validUntil }) {
  return { id: randomUUID(), from: prior.digest, asOf: now, validUntil, upsert: [], remove: [], system: null,
    saleCounter: null, purchaseCounter: null, counters: await seriesFloors(tenantId, session) };
}

async function accountingReplica({ device, tenantId, actorId, access, request, signer, session }) {
  const who = deviceScope(device, tenantId, actorId);
  const scope = cursorScope(who);
  const authority = await Authority.findById(tenantId).select("state epoch version fence legacyRevision legacyWriter").session(session).lean();
  if (authority && !cloudStates.includes(authority.state)) {
    refuse("WRITER_RECOVERY_REQUIRED", "Synchronize or recover the existing financial writer first.");
  }
  if (!request || typeof request !== "object" || Array.isArray(request)) refuse("INVALID_CHECKPOINT", "The accounting transfer request is invalid.", 400);
  if (request.transfer !== undefined) {
    if (!transferId.test(request.transfer) || !Number.isInteger(request.page) || request.page < 1 || request.page >= writerBootstrapLimits.pages) {
      refuse("INVALID_CHECKPOINT", "The requested accounting page is invalid.", 400);
    }
    return accountingPage({ who, scope, id: request.transfer, page: request.page, signer, session });
  }
  const now = Date.now();
  const validUntil = Math.min(now + clockWindow, access.availableUntil);
  const incremental = request.protocol === 2;
  // Windows clients that support offline Trading Parties say so; older clients keep their previous accounting records.
  if (request.features !== undefined && (!Array.isArray(request.features) || request.features.length > 8 ||
      request.features.some((feature) => typeof feature !== "string" || feature.length > 32))) {
    refuse("INVALID_CHECKPOINT", "The accounting transfer request is invalid.", 400);
  }
  const parties = request.features?.includes("parties") === true;
  if (incremental && (!authority || authority.legacyWriter)) {
    refuse("REPLICA_BUSY", "Wait for the connected financial operation to finish before refreshing.");
  }
  const revision = incremental ? authorityRevision(authority) : null;
  const prior = incremental && readCursor(signer, scope, request.cursor, now);
  if (prior && revisionDomain(prior, revision)) {
    if (prior.fence === revision.fence && prior.floors !== floorsVersion) {
      const packet = await countersPacket({ tenantId, session, prior, now, validUntil });
      const digest = hashPayload(packet);
      return chunkSignature("trading-accounting-delta", { ...packet, digest,
        cursor: issueCursor(signer, scope, packet.id, digest, revision, now) }, who, signer);
    }
    if (prior.fence === revision.fence) {
      return chunkSignature("trading-accounting-unchanged", { id: prior.id, digest: prior.digest, asOf: now, validUntil,
        cursor: issueCursor(signer, scope, prior.id, prior.digest, revision, now) }, who, signer);
    }
    const selection = await tradingReplicaChanges(tenantId, prior.fence, revision.fence, session);
    if (selection) {
      const packet = await incrementalPacket({ tenantId, selection, session, prior, now, validUntil, parties });
      if (packet) {
        const digest = hashPayload(packet);
        return chunkSignature("trading-accounting-delta", { ...packet, digest,
          cursor: issueCursor(signer, scope, packet.id, digest, revision, now) }, who, signer);
      }
    }
  }
  const previous = incremental ? null : await priorSnapshot(scope, request.checkpoint, session);
  const baseline = await posting.baseline({ tenantId, actorId, mayPostTrading: true, allows: (module) => module === "trading" },
    { operations }, session, { parties });
  if (incremental) Object.assign(baseline.state, await tradingReplicaSettlements(tenantId, session));
  const records = accountingRecords({ ...baseline, numberingVersion: 1, ...(parties && { partyVersion: 1 }) }, await onlineFloors(tenantId, session));
  const digest = hashPayload(records);
  if (previous && request.checkpoint.digest === digest) {
    await Bootstrap.updateMany({ tenantId, "manifest.replicaScope": scope, "manifest.id": request.checkpoint.id },
      { $set: { expiresAt: new Date(now + clockWindow) } }, { session });
    return chunkSignature("trading-accounting-unchanged", { id: request.checkpoint.id, digest, asOf: now, validUntil }, who, signer);
  }
  const id = randomUUID();
  const from = previous ? request.checkpoint.digest : null;
  const change = { from, to: digest, ...changesBetween(previous ?? {}, records) };
  const source = incremental ? [] : packed(records);
  const wire = packed(change);
  const manifest = { replicaScope: scope, id, from, digest, wireDigest: hashPayload(change), parts: source.length,
    pages: wire.length, asOf: now, validUntil, transferUntil: now + transferWindow,
    ...(incremental && { cursor: issueCursor(signer, scope, id, digest, revision, now) }) };
  const expiresAt = new Date(now + clockWindow);
  const pages = (kind, entries) => entries.map((bytes, page) => ({ _id: partKey(scope, id, kind, page), tenantId,
    manifest: { replicaScope: scope, id }, expiresAt, bytes }));
  await Bootstrap.insertMany([{ _id: indexKey(scope, id), tenantId, manifest, expiresAt }, ...pages("state", source), ...pages("wire", wire)], { session });
  await Bootstrap.deleteMany({ tenantId, "manifest.replicaScope": scope,
    "manifest.id": { $nin: [id, ...(previous ? [request.checkpoint.id] : [])] } }, { session });
  return accountingPage({ who, scope, id, page: 0, signer, session });
}

module.exports = { accountingReplica, onlineFloors, seriesFloors, catalogue, replicaRevisionCurrent };

