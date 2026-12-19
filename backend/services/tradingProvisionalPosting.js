const { randomUUID } = require("node:crypto");
const { Authority, DocumentSeries, NumberAllocation } = require("../models/FinancialAuthority");
const Counter = require("../models/Counter");
const Notification = require("../models/Notification");
const { Consumed, ProvisionalBatch, ProvisionalReceipt } = require("../models/FinancialSync");
const { DOMAIN, cloudStates } = require("./financialCoverage");
const { assertSyntheticFinancialDatabase, touchCloudAuthority, businessMayUseOffline, entitlementHosted } = require("./financialFence");
const { documentSeries } = require("./documentNumbers");
const { nextTradingInvoiceCounter } = require("./tradingInvoiceCounter");
const { createTradingMongoPosting } = require("./tradingMongoPosting");
const { recordTradingReplicaChange } = require("./tradingReplicaJournal");
const { onlineFloors } = require("./tradingReplica");
const { key, chunkSignature, validateChunk } = require("./syncProtocol");
const { hashPayload } = require("./accountingCommand");
const { getBusinessDateKey } = require("../utils/businessDate");
const { tradingRule } = require("./tradingPostingRules");
const { nextOnlinePaymentNumber, nextOnlineSaleReturnNumber } = require("./onlinePaymentNumbers");
const { operations, maxCommands, maxQueue, masterTypes, finalPrefix, finalNumber, commandId, digest, provisionalCommand,
  reconciliationHash, provisionalNumber, receiptsHash, reject } = require("./tradingProvisionalProtocol");

const { expectedVersions } = require("./tradingProvisionalEffects");
const { reviewable } = require("./tradingProvisionalProtocol");
const { accountingRecords, postingBaseline } = require("./tradingReplicaProtocol");
const posting = createTradingMongoPosting();
const windowMs = 12 * 3600000;

// Documents without an online counter get their own offline series (new series start at 1; nothing existing is touched).
async function allocateSeriesNumber(who, command, session) {
  const prefix = finalPrefix[command.type];
  const spec = { module: "trading", type: tradingRule(command).series, series: prefix };
  const approved = new Map([[JSON.stringify([spec.module, spec.type, spec.series]), { fiscal: false }]]);
  const { _id: seriesId, ...fields } = documentSeries(who.tenantId, spec, approved);
  const series = await DocumentSeries.findOneAndUpdate({ _id: seriesId }, { $setOnInsert: fields, $inc: { highWater: 1 } },
    { session, upsert: true, new: true, setDefaultsOnInsert: false }).lean();
  const number = series.highWater;
  if (!Number.isSafeInteger(number) || number < 1) reject("INVALID_COUNTER", "Reconcile the document series.");
  const allocationId = randomUUID();
  await NumberAllocation.create([{ _id: allocationId, tenantId: who.tenantId, seriesId, domain: DOMAIN, epoch: command.authorityEpoch,
    holderId: command.authorityHolderId, installationId: who.installationId, installationGeneration: who.generation,
    start: number, end: number, remaining: 0, status: "consumed", reservedAt: new Date() }], { session });
  await Consumed.create([{ _id: key(who.tenantId, seriesId, number), tenantId: who.tenantId, seriesId, number,
    commandId: command.commandId, epoch: command.authorityEpoch }], { session });
  return { printed: `${prefix}-${number}`, ref: { seriesId, allocationId, number: String(number) } };
}

// Receipts, payments and sale returns continue the business's online RCV-/PB-/R- sequences (the counters online posting uses).
// A retry never reaches this point: the stored receipt of an already posted entry is returned first.
async function allocateOnlineSeriesNumber(who, command, session) {
  const prefix = finalPrefix[command.type];
  const printed = command.type === "sale-return.create" ? await nextOnlineSaleReturnNumber(who.tenantId, { session }) :
    await nextOnlinePaymentNumber(command.type === "receipt.create" ? "receipt" : "payment", who.tenantId, { session });
  const number = Number(printed.slice(prefix.length + 1));
  if (!finalNumber(command.type, printed) || !Number.isSafeInteger(number)) {
    reject("INVALID_COUNTER", "Reconcile the existing document counter.");
  }
  const spec = { module: "trading", type: tradingRule(command).series, series: prefix };
  const approved = new Map([[JSON.stringify([spec.module, spec.type, spec.series]), { fiscal: false }]]);
  const { _id: seriesId, ...fields } = documentSeries(who.tenantId, spec, approved);
  await DocumentSeries.updateOne({ _id: seriesId }, { $setOnInsert: fields, $max: { highWater: number } }, { session, upsert: true });
  const allocationId = randomUUID();
  await NumberAllocation.create([{ _id: allocationId, tenantId: who.tenantId, seriesId, domain: DOMAIN, epoch: command.authorityEpoch,
    holderId: command.authorityHolderId, installationId: who.installationId, installationGeneration: who.generation,
    start: number, end: number, remaining: 0, status: "consumed", reservedAt: new Date() }], { session });
  await Consumed.create([{ _id: key(who.tenantId, seriesId, number), tenantId: who.tenantId, seriesId, number,
    commandId: command.commandId, epoch: command.authorityEpoch }], { session });
  return { printed: `${prefix}-${number}`, ref: { seriesId, allocationId, number: String(number) } };
}

async function allocateFinalNumber(who, command, session) {
  if (masterTypes.has(command.type)) return { printed: "", ref: undefined };
  if (["receipt.create", "pay-bill.create", "sale-return.create"].includes(command.type)) return allocateOnlineSeriesNumber(who, command, session);
  if (!["sale.create", "purchase.create"].includes(command.type)) return allocateSeriesNumber(who, command, session);
  const purchase = command.type === "purchase.create";
  const counter = purchase ? "trading_purchase_internal" : "sale_invoice";
  const type = purchase ? "purchase-internal" : "sale-invoice";
  const spec = { module: "trading", type, series: purchase ? "PUR" : "ONLINE" };
  const approved = new Map([[JSON.stringify([spec.module, spec.type, spec.series]), { fiscal: false }]]);
  const { _id: seriesId, ...fields } = documentSeries(who.tenantId, spec, approved);
  if (!await Counter.exists({ userId: who.tenantId, type: counter }).session(session)) {
    const seq = (await onlineFloors(who.tenantId, session))[command.type];
    await Counter.updateOne({ userId: who.tenantId, type: counter },
      { $setOnInsert: { seq } }, { upsert: true, session, setDefaultsOnInsert: false });
  }
  const number = await nextTradingInvoiceCounter(who.tenantId, counter, session);
  if (!Number.isSafeInteger(number) || number < 1) reject("INVALID_COUNTER", "Reconcile the existing invoice counter.");
  const allocationId = randomUUID();
  await DocumentSeries.updateOne({ _id: seriesId }, { $setOnInsert: fields, $max: { highWater: number } }, { session, upsert: true });
  await NumberAllocation.create([{ _id: allocationId, tenantId: who.tenantId, seriesId, domain: DOMAIN, epoch: command.authorityEpoch,
    holderId: command.authorityHolderId, installationId: who.installationId, installationGeneration: who.generation,
    start: number, end: number, remaining: 0, status: "consumed", reservedAt: new Date() }], { session });
  await Consumed.create([{ _id: key(who.tenantId, seriesId, number), tenantId: who.tenantId, seriesId, number,
    commandId: command.commandId, epoch: command.authorityEpoch }], { session });
  return { printed: purchase ? `PUR-${number}` : String(number), ref: { seriesId, allocationId, number: String(number) } };
}

async function tradingProvisionalPosting({ who, access, request, signer, session, currentCheckpoint, authorization }) {
  assertSyntheticFinancialDatabase();
  const { tenantId, actorId } = who;
  // Authorization is the Super Admin entitlement (access.paid) or, after it is turned off, reconcile-only for an open batch.
  // The environment cohort exists only for the isolated loopback test host.
  if (!session?.inTransaction() || tenantId !== actorId || !(access.paid.write || access.reconcileOnly) ||
      !(access.reconcileOnly || entitlementHosted() || await businessMayUseOffline(tenantId, process.env.SMARTKHATA_TRADING_PROVISIONAL_TENANTS, session))) {
    reject("PROVISIONAL_NOT_ALLOWED", "This owner has no isolated provisional writer entitlement.", 403);
  }
  // With Offline turned off, pending work can still be reconciled, but no new offline period can start.
  if (access.reconcileOnly && request.action === "prepare") reject("OFFLINE_NOT_ENABLED", "Offline is not enabled for this business.", 403);
  const _id = key("trading-provisional-batch", tenantId);
  const now = Date.now();
  const row = await Authority.findById(tenantId).session(session).lean();
  if (!row || !cloudStates.includes(row.state) || row.legacyWriter) reject("AUTHORITY_CONFLICT", "The connected financial writer is busy.");
  const current = await ProvisionalBatch.findById(_id).session(session).lean();
  const bound = current && Object.entries(who).every(([name, value]) => current.binding[name] === value);

  if (request.action === "prepare") {
    if (current && current.state !== "closed" && (!bound || current.state !== "prepared")) {
      reject("PROVISIONAL_RECOVERY_REQUIRED", "Recover the existing provisional batch before preparing another one.");
    }
    if (!await currentCheckpoint(request.cursor)) reject("PROVISIONAL_REFRESH_REQUIRED", "Refresh the verified accounting checkpoint first.");
    const batchId = current?.state === "prepared" ? current.batchId : randomUUID();
    const expiresAt = Math.min(now + windowMs, access.availableUntil);
    const data = { batchId, epoch: row.epoch, issuedAt: now, expiresAt, cursorHash: hashPayload(request.cursor), operations };
    await ProvisionalBatch.updateOne({ _id }, { $set: { tenantId, batchId, epoch: row.epoch, binding: who, state: "prepared", next: 1, manifest: [],
      checkpoint: data.cursorHash, issuedAt: new Date(now), expiresAt: new Date(expiresAt) },
    $unset: { seal: "", total: "", closure: "", closedAt: "", lost: "", recovery: "" } }, { session, upsert: true });
    return chunkSignature("trading-provisional-grant", data, who, signer);
  }
  if (!bound || request.batchId !== current.batchId) reject("PROVISIONAL_NOT_ALLOWED", "The batch belongs to a different installation.", 403);
  const { batchId } = current;
  if (row.epoch !== current.epoch && !["verified", "closed"].includes(current.state)) {
    reject("PROVISIONAL_RECOVERY_REQUIRED", "The financial authority changed. Preserve the pending invoices for review.");
  }
  if (request.action === "freeze") {
    // The manifest arrives in bounded segments (at most maxCommands each), in order; retries of a segment are idempotent.
    const manifest = request.manifest;
    const offset = request.offset ?? 0;
    const total = request.total ?? manifest?.length;
    if (!Array.isArray(manifest) || !manifest.length && total !== 0 || manifest.length > maxCommands ||
        !Number.isSafeInteger(offset) || !Number.isSafeInteger(total) || offset < 0 || total < 0 || total > maxQueue ||
        offset + manifest.length > total || (offset + manifest.length < total && manifest.length !== maxCommands) ||
        manifest.some((entry) => !commandId(entry?.id) || !digest(entry.digest)) ||
        new Set(manifest.map(({ id }) => id)).size !== manifest.length) reject("PROVISIONAL_COMMAND_INVALID", "The batch manifest is invalid.", 422);
    const barrier = () => chunkSignature("trading-provisional-barrier", { batchId, offset, total, manifestHash: hashPayload(manifest) }, who, signer);
    if (current.state === "prepared") {
      if (offset !== 0) reject("PROVISIONAL_SEQUENCE_CONFLICT", "The manifest must start with its first segment.");
      validateChunk(request.grant, signer, "trading-provisional-grant",
        { ...who, clientDeviceId: who.deviceId, installationGeneration: who.generation });
      if (request.grant.data.batchId !== batchId || request.grant.data.epoch !== current.epoch ||
          request.grant.data.cursorHash !== current.checkpoint || request.grant.data.expiresAt !== +current.expiresAt) {
        reject("PROVISIONAL_RECOVERY_REQUIRED", "The original signed authorization does not match the batch.");
      }
      const expired = +current.expiresAt <= now;
      if (expired && request.recoverExpired !== true) {
        reject("EXPIRED_BATCH_REVIEW_REQUIRED", "Sign in again and review the saved entries.");
      }
      const recovery = expired ? { at: now, actorId, deviceId: who.deviceId, grant: request.grant,
        firstSegmentHash: hashPayload(manifest), total, proof: authorization } : null;
      // Serializes with connected writers: an online write holding the lease makes this transaction fail and retry.
      await touchCloudAuthority(tenantId, session, { provisioned: true });
      const frozen = await ProvisionalBatch.updateOne({ _id, state: "prepared" }, { $set: { state: "draining", manifest, total, ...(recovery && { recovery }) } }, { session });
      // The batch document is reused by the next preparation, so the owner's expired-grant decision is also kept in the
      // durable device audit, in the same transaction. Every retained entry still requires its own reviewed decision.
      if (recovery && frozen.modifiedCount) {
        await ProvisionalBatch.db.collection("offlinedeviceaudits").insertOne({ tenantId, actorId, deviceId: who.deviceId,
          action: "expired-grant-recovery", at: new Date(now), batch: { batchId, epoch: current.epoch, total,
            issuedAt: current.issuedAt, expiresAt: current.expiresAt, firstSegmentHash: recovery.firstSegmentHash } }, { session });
      }
      return barrier();
    }
    const known = current.total ?? current.manifest.length;
    if (current.state !== "draining" || total !== known) reject("PROVISIONAL_IDENTITY_CONFLICT", "The frozen manifest must remain unchanged.");
    if (offset < current.manifest.length) {
      if (hashPayload(manifest) !== hashPayload(current.manifest.slice(offset, offset + manifest.length))) {
        reject("PROVISIONAL_IDENTITY_CONFLICT", "The frozen manifest must remain unchanged.");
      }
      return barrier();
    }
    if (offset !== current.manifest.length || current.manifest.some(({ id }) => manifest.some((entry) => entry.id === id))) {
      reject("PROVISIONAL_SEQUENCE_CONFLICT", "Upload the manifest segments in order.");
    }
    const appended = await ProvisionalBatch.updateOne({ _id, state: "draining", manifest: { $size: offset } },
      { $push: { manifest: { $each: manifest } } }, { session });
    if (!appended.modifiedCount) reject("PROVISIONAL_SEQUENCE_CONFLICT", "Upload the manifest segments in order.");
    return barrier();
  }
  if (["post", "review", "amend", "reject"].includes(request.action)) {
    const draftHash = hashPayload([request.draft, request.effectHash]);
    const receiptId = key("trading-provisional-receipt", tenantId, request.draft?.commandId);
    const prior = await ProvisionalReceipt.findById(receiptId).session(session).lean();
    if (prior) {
      if (prior.batchId !== batchId || prior.draftHash !== draftHash) reject("PROVISIONAL_IDENTITY_CONFLICT", "The invoice identity was already used.");
      return prior.receipt;
    }
    if (current.state !== "draining" || current.manifest.length !== (current.total ?? current.manifest.length) ||
        current.manifest[current.next - 1]?.digest !== draftHash ||
        current.manifest[current.next - 1]?.id !== request.draft?.commandId) {
      reject("PROVISIONAL_SEQUENCE_CONFLICT", "The invoice does not match the next frozen command.");
    }
    const originalId = request.draft.reentryOf;
    const originalReceiptId = originalId && key("trading-provisional-receipt", tenantId, originalId);
    const origin = originalReceiptId && await ProvisionalReceipt.findById(originalReceiptId).session(session).lean();
    if (originalId !== undefined && (!origin || origin.tenantId !== tenantId || origin.batchId === batchId ||
        origin.amendment?.original?.reentryOf || origin.amendment?.original?.type !== request.draft.type || origin.receipt?.data?.outcome !== "rejected")) {
      reject("REENTRY_NOT_ALLOWED", "A prior rejected entry of this transaction type is required.");
    }
    if (origin) {
      validateChunk(origin.receipt, signer, "trading-provisional-receipt",
        { ...origin.binding, clientDeviceId: origin.binding.deviceId, installationGeneration: origin.binding.generation });
      if (origin.receipt.data.commandId !== originalId || origin.receipt.data.batchId !== origin.batchId ||
          origin.reentry?.commandId) {
        reject("REENTRY_NOT_ALLOWED", "This rejected entry already has a verified replacement.");
      }
    }
    let command = provisionalCommand(request.draft, { ...who, clientDeviceId: who.deviceId, batchId, epoch: row.epoch }, current.next);
    if (command.businessDate < getBusinessDateKey(current.issuedAt) || command.businessDate > getBusinessDateKey(new Date(now)) ||
        command.businessDate > getBusinessDateKey(current.expiresAt)) reject("PROVISIONAL_DATE_INVALID", "The business date is outside the authorized offline period.", 422);
    const numberBefore = provisionalNumber(batchId, current.next);
    const actor = { ...who, mayPostTrading: true, allows: (module) => module === "trading" };
    const calculate = (entry) => posting.calculate({ command: entry, number: numberBefore, who: actor, session });
    let effects;
    let conflict;
    if (current.recovery && request.action === "post") {
      reject("EXPIRED_ENTRY_REVIEW_REQUIRED", "Confirm this retained entry using current verified accounts.");
    }
    try {
      effects = await calculate(command);
      if (reconciliationHash(effects) !== request.effectHash) conflict = "PROVISIONAL_EFFECTS_CONFLICT";
    } catch (error) {
      if (!reviewable.has(error.code)) throw error;
      conflict = error.code;
    }
    if (current.recovery) conflict ||= "EXPIRED_ENTRY_REVIEW_REQUIRED";
    let amendment;
    if (request.action !== "post") {
      if (!conflict) reject("PROVISIONAL_REVIEW_STALE", "This entry is no longer in conflict. Retry synchronization.");
      const holder = { operations: Object.entries(operations).map(([operation, ruleVersion]) =>
        ({ module: "trading", operation, ruleVersion })) };
      const snapshot = await posting.baseline(actor, holder, session);
      const records = accountingRecords(snapshot, {});
      const revision = hashPayload([who, batchId, current.next, draftHash, conflict, records]);
      if (request.action === "review") {
        return chunkSignature("trading-provisional-review", { batchId, draftHash, revision, conflict, records }, who, signer);
      }
      if (request.revision !== revision) reject("PROVISIONAL_REVIEW_STALE", "Reopen this entry to review the latest accounting data.");
      const reason = request.reason?.trim?.();
      if (!reason || reason.length > 250) reject("REVIEW_REQUIRED", "Give a reason for this decision.", 422);
      amendment = { action: request.action, original: request.draft, originalEffectHash: request.effectHash,
        reason, conflict, revision, actorId, deviceId: who.deviceId, at: now,
        authorization: { ...authorization, requestHash: hashPayload(request) }, ...(current.recovery && { recovery: current.recovery }) };
      if (request.action === "reject") {
        if (request.confirm !== numberBefore) reject("REVIEW_REQUIRED", "Confirm the exact provisional reference.");
        await touchCloudAuthority(tenantId, session, { provisioned: true });
        const receipt = chunkSignature("trading-provisional-receipt", { batchId, commandId: command.commandId,
          documentId: command.documentId, sequence: current.next, provisionalNumber: numberBefore, number: "",
          draftHash, outcome: "rejected", effectHash: hashPayload(amendment), decidedAt: now, reason }, who, signer);
        return recordOutcome(receipt, amendment);
      }
      const corrected = { ...request.draft, payload: request.payload };
      if (command.type.endsWith(".update") && corrected.payload?.recordId !== command.payload.recordId) {
        reject("PROVISIONAL_IDENTITY_CONFLICT", "The target record cannot change.");
      }
      corrected.expectedVersions = expectedVersions(corrected, postingBaseline(records).state);
      command = provisionalCommand(corrected, { ...who, clientDeviceId: who.deviceId, batchId, epoch: row.epoch }, current.next);
      effects = await calculate(command);
      amendment.corrected = corrected;
    } else if (conflict) reject(conflict, "Review the current accounting details for this entry.");
    async function recordOutcome(receipt, decision) {
      await ProvisionalReceipt.create([{ _id: receiptId, tenantId, batchId, commandId: command.commandId, binding: who,
        draftHash, receipt, amendment: decision }], { session });
      const advanced = await ProvisionalBatch.updateOne({ _id, batchId, state: "draining", next: current.next },
        { $inc: { next: 1 } }, { session });
      if (!advanced.modifiedCount) reject("PROVISIONAL_SEQUENCE_CONFLICT", "The pending entry changed.");
      return receipt;
    }
    await touchCloudAuthority(tenantId, session, { provisioned: true });
    if (origin) {
      const linked = await ProvisionalReceipt.updateOne({ _id: originalReceiptId, reentry: { $exists: false } },
        { $set: { reentry: { commandId: command.commandId, documentId: command.documentId, batchId, at: now } } }, { session });
      if (!linked.modifiedCount) reject("REENTRY_NOT_ALLOWED", "This rejected entry already has a verified replacement.");
    }
    const effectHash = reconciliationHash(effects);
    const { printed, ref } = await allocateFinalNumber(who, command, session);
    effects.source.number = printed;
    await posting.persist({ command: { ...command, numberAllocation: ref }, effects, session });
    const purchase = command.type === "purchase.create";
    const accounts = effects.account.map(({ id }) => id);
    const products = effects.products.map(({ id }) => id);
    // Types the incremental journal cannot describe (returns, master records) leave a gap, which makes devices take a fresh baseline.
    const journal = command.type === "sale.create" || purchase ? { accounts, products, sales: purchase ? [] : [command.documentId],
      purchases: purchase ? [command.documentId] : [], saleCounter: !purchase,
      references: purchase ? [{ partyId: effects.source.partyId, reference: effects.source.supplierReference }] : [] } :
      command.type === "receipt.create" ? { accounts, receipts: [command.documentId] } :
        command.type === "pay-bill.create" ? { accounts, payments: [command.documentId] } :
          ["expense.post", "transfer.create", "stock.adjust", "journal.create", "opening.post", "opening.account"].includes(command.type) ?
            { accounts, products } : null;
    if (journal) await recordTradingReplicaChange(tenantId, journal, session);
    const expectedNumber = request.draft.expectedDisplayNumber;
    if (amendment || (expectedNumber && printed !== expectedNumber)) {
      const from = expectedNumber || numberBefore;
      const date = command.businessDate;
      const party = effects.source.partyName || "";
      const amount = effects.source.net ?? 0;
      const changes = printed && printed !== from ? `Invoice number ${from} changed to ${printed}.` : "Financial entry corrected.";
      // Owner-only notice with an action to open (and reprint) the document under its final number.
      const kind = { "sale.create": "sale", "purchase.create": "purchase", "receipt.create": "receipt", "pay-bill.create": "payment" }[command.type];
      const tradingInvoice = kind ? { documentId: command.documentId, kind, expectedNumber, finalNumber: printed } : undefined;
      const documentLabel = { sale: "Sale", purchase: "Purchase", receipt: "Payment received", payment: "Bill paid" }[kind] ||
        command.type.split(".")[0].replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());
      const details = [documentLabel, party, date, amount].filter((part) => part !== "").join(" · ");
      await Notification.create([{ userId: actorId, type: "info", tradingInvoice, message: `${changes} ${details}` }], { session });
    }
    const receipt = chunkSignature("trading-provisional-receipt", { batchId, commandId: command.commandId, documentId: command.documentId,
      ...(expectedNumber && { expectedNumber }),
      provisionalNumber: numberBefore, number: printed, sequence: current.next, draftHash, effectHash, committedAt: now,
      ...(origin && { reentryOf: originalId, originalReference: origin.receipt.data.provisionalNumber }),
      ...(amendment && { outcome: "amended", amendmentHash: hashPayload(amendment), source: effects.source,
        tenders: effects.payments.map(({ accountId, amount, tender }) => ({ accountId, amount, tender })) }) }, who, signer);
    return recordOutcome(receipt, amendment);
  }
  if (request.action === "verify") {
    if (current.seal?.data?.batchId === batchId && ["verified", "closed"].includes(current.state)) return current.seal;
    if (current.state !== "draining" || current.manifest.length !== (current.total ?? current.manifest.length) ||
        current.next !== current.manifest.length + 1) reject("PROVISIONAL_PENDING", "Pending invoices must be reconciled first.");
    const receipts = await ProvisionalReceipt.find({ tenantId, batchId }).select("receipt").session(session).lean();
    if (receipts.length !== current.manifest.length) reject("PROVISIONAL_PENDING", "Some authoritative receipts could not be verified.");
    const data = { batchId, count: receipts.length, digest: receiptsHash(receipts.map(({ receipt }) => receipt.data)
      .sort((a, b) => a.sequence - b.sequence)) };
    const seal = chunkSignature("trading-provisional-seal", data, who, signer);
    await ProvisionalBatch.updateOne({ _id }, { $set: { state: "verified", seal } }, { session });
    return seal;
  }
  if (request.action === "restore" && ["verified", "closed"].includes(current.state) && request.digest === current.seal?.data?.digest) {
    // The reconciliation barrier on connected writers is released only here, after a verified seal.
    await ProvisionalBatch.updateOne({ _id }, { $set: { state: "closed", closedAt: new Date(now), closure: "restored" } }, { session });
    return chunkSignature("trading-provisional-restored", { batchId, digest: request.digest }, who, signer);
  }
  reject("PROVISIONAL_COMMAND_INVALID", "The provisional writer request is invalid.", 422);
}

module.exports = { tradingProvisionalPosting, allocateFinalNumber };
