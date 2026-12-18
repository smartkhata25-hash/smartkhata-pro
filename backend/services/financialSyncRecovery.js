const { inspectProtectedBackup } = require("./protectedDatabase");
const { offlineVerifier, nonce } = require("./offlineReadTokens");
const { hashPayload } = require("./accountingCommand");
const { protocol, syncError, validateChunk } = require("./syncProtocol");

async function inspectFinancialRecovery({ directory, scope, recoveryKey, identity, publicKey, transport, signal, start = 1 }) {
  if (!Number.isSafeInteger(start) || start < 1) throw new TypeError("Invalid recovery page.");
  const options = { scope, recoveryKey };
  const info = inspectProtectedBackup(directory, { ...options, recordId: "sync-head" });
  const header = info.content && JSON.parse(info.content);
  if (!header || header.schema !== protocol || !Number.isSafeInteger(header.sequence) || header.sequence < 0 || header.sequence > 10000) {
    throw syncError("SYNC_MIGRATION_REQUIRED", "Preserve this recovery image until its synchronization format can be verified.");
  }
  const length = Math.max(0, Math.min(50, header.sequence - start + 1));
  const recordIds = Array.from({ length }, (_, index) => `sync-q-${start + index}`);
  const page = inspectProtectedBackup(directory, { ...options, recordIds: ["sync-head", ...recordIds] });
  const fields = ["tenantId", "actorId", "clientDeviceId", "installationId", "installationGeneration", "epoch", "holderId", "domain"];
  const matches = (previous) => previous && fields.every((field) => previous[field] === identity[field]);
  if (!page.records["sync-head"]?.equals(info.content) || page.revision !== info.revision || page.storeId !== info.storeId ||
      (header.identity && !matches(header.identity))) throw syncError("SYNC_INTEGRITY", "The recovery image scope or metadata changed.");
  const entries = recordIds.map((key, index) => {
    const entry = page.records[key] && JSON.parse(page.records[key]);
    if (!entry || entry.sequence !== start + index || !matches(entry.context)) throw syncError("SYNC_QUEUE_DAMAGED", "A preserved queue entry cannot be verified.");
    return entry;
  });
  const commandIds = entries.map((entry) => entry.commandId);
  const request = { epoch: identity.epoch, commandIds, requestId: nonce() };
  const result = await transport.recovery(request, signal);
  const verifier = offlineVerifier(publicKey);
  validateChunk(result, verifier, "financial-recovery", identity);
  const { data } = result;
  if (data.requestId !== request.requestId || data.epoch !== request.epoch ||
      data.installationId !== identity.installationId || data.generation !== identity.installationGeneration ||
      hashPayload(data.commandIds) !== hashPayload(commandIds)) throw syncError("SYNC_INTEGRITY", "The cloud recovery scope does not match.");
  const byId = new Map(data.receipts.map((receipt) => {
    validateChunk(receipt, verifier, "financial-receipt", identity);
    return [receipt.data.commandId, receipt.data];
  }));
  return { mode: "recovery-only", revision: info.revision, currentEpoch: data.currentEpoch, currentHolder: data.currentHolder,
    active: data.active, checkpoint: header.checkpoint?.position ?? null, next: start + length <= header.sequence ? start + length : null,
    entries: entries.map((entry) => {
      const receipt = byId.get(entry.commandId);
      const matching = receipt && receipt.identityHash === entry.identityHash && receipt.sequence === entry.sequence &&
        receipt.epoch === identity.epoch && receipt.effectsHash === hashPayload(entry.effects) && receipt.number === entry.envelope.printedNumber;
      return { commandId: entry.commandId, state: entry.state, result: matching ? "receipt-verified" :
        receipt || entry.receipt ? "review-required" : "unconfirmed" };
    }) };
}

module.exports = { inspectFinancialRecovery };
