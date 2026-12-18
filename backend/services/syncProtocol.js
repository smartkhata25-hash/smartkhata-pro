const { bindCommand, createExecutionContext, canonicalJson, hashPayload } = require("./accountingCommand");
const { DOMAIN } = require("./financialCoverage");

const protocol = 1;
const writerBootstrapLimits = Object.freeze({ rows: 10000, pageBytes: 256 * 1024, pages: 96, ttl: 5 * 60000 });
const rules = Object.freeze({
  "trading:purchase.create": { version: "fixture-trading-v1", permission: "purchases.create", view: "purchases.view", series: "purchase-internal" },
  "travel:booking.create": { version: "fixture-travel-v1", permission: "travel.bookings.create", view: "travel.bookings.view", series: "booking" },
  "weaving:purchase.create": { version: "fixture-weaving-v1", permission: "weaving.purchases.create", view: "weaving.purchases.view", series: "purchase" },
  "installments:invoice.post": { version: "fixture-installments-v1", permission: "installments.invoices.post", view: "installments.invoices.view", series: "invoice" },
});
const id = (value) => typeof value === "string" && /^[a-z0-9_-]{1,100}$/i.test(value);
const digest = (value) => typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value);
const syncError = (code, message, status = 409) => Object.assign(new Error(message), { code, statusCode: status });
const stop = (code, message, status) => { throw syncError(code, message, status); };
const key = (...parts) => hashPayload(parts).slice(7);

function businessDuplicateKeys(source) {
  if (!["sale.create", "purchase.create"].includes(source?.type) || !Array.isArray(source.lines)) return [];
  const lines = source.lines.map(({ productId, quantity, price }) => JSON.stringify([productId, quantity, price])).sort();
  const keys = [`possible-${key(source.type, source.businessDate, source.partyId, source.net, lines)}`];
  if (source.type === "purchase.create" && source.supplierReference) {
    keys.push(`possible-ref-${key(source.partyId, source.supplierReference.trim().toLowerCase())}`);
  }
  return keys;
}

function fixtureRule(draft) {
  const rule = rules[`${draft.module}:${draft.type}`];
  if (!rule || draft.ruleVersion !== rule.version) stop("UNSUPPORTED_RULE", "This fixture or accounting rule version cannot execute.", 422);
  return rule;
}

function bindDraft(draft, identity) {
  return bindCommand(draft, createExecutionContext({ tenantId: identity.tenantId, actorId: identity.actorId,
    clientDeviceId: identity.clientDeviceId, authorityHolderId: identity.holderId, authorityEpoch: identity.epoch,
    accountingDomainId: DOMAIN, environment: identity.environment || "desktop", mode: "offline" }));
}

function canonicalEnvelope(value, identity) {
  if (!value || Object.keys(value).sort().join() !== "allocation,draft,effectsHash,grant,printedNumber" ||
      !digest(value.effectsHash) || typeof value.grant !== "string" || typeof value.allocation !== "string" ||
      typeof value.printedNumber !== "string" || value.printedNumber.length > 120 || canonicalJson(value).length > 32768) {
    stop("INVALID_ENVELOPE", "The financial command envelope is invalid.", 400);
  }
  const command = bindDraft(value.draft, identity);
  if (command.localSequence > 10000 || command.dependencies.length > 50 || !digest(value.draft.payloadHash)) {
    stop("INVALID_ENVELOPE", "The canonical hash, local sequence or dependency count is invalid.", 422);
  }
  const number = command.numberAllocation;
  if (!number || !/^[a-f0-9]{64}$/.test(number.seriesId) || !id(number.allocationId) ||
      !/^[1-9][0-9]*$/.test(number.number) || !Number.isSafeInteger(Number(number.number))) {
    stop("INVALID_NUMBER", "A valid reserved document number is required.", 422);
  }
  const { grant, allocation, ...body } = value;
  return { command, identityHash: hashPayload(body), value: JSON.parse(canonicalJson(value)) };
}

function syntheticEffects(command, printedNumber) {
  fixtureRule(command);
  const { stockId, quantity, amount, paid, voidProjection = false } = command.payload;
  const max = 100000000;
  if (!id(stockId) || !Number.isInteger(quantity) || quantity === 0 || Math.abs(quantity) > max ||
      !Number.isInteger(amount) || amount < 1 || amount > max || !Number.isInteger(paid) || paid < 0 || paid > amount ||
      typeof voidProjection !== "boolean" || Object.keys(command.payload).some((field) => !["stockId", "quantity", "amount", "paid", "voidProjection"].includes(field))) {
    stop("FINANCIAL_INVARIANT", "The fixture violates stock or payment invariants.", 422);
  }
  const journal = [{ account: "inventory", debit: amount, credit: 0 }, { account: "party", debit: 0, credit: amount }];
  if (paid) journal.push({ account: "party", debit: paid, credit: 0 }, { account: "cash", debit: 0, credit: paid });
  return {
    source: { id: command.documentId, number: printedNumber, module: command.module },
    journal, stock: [{ id: stockId, delta: quantity }], payments: paid ? [{ amount: paid, allocation: command.documentId }] : [],
    account: [{ id: "inventory", delta: amount }, { id: "cash", delta: -paid }],
    party: [{ id: "party", delta: amount - paid }], projection: { tombstone: voidProjection },
  };
}

function chunkSignature(kind, data, binding, signer) {
  return { data, token: signer.issue({ type: kind, v: protocol, ...binding, digest: hashPayload(data) }) };
}

function validateChunk(bundle, verifier, kind, scope) {
  const claims = verifier.read(bundle?.token);
  if (!claims || claims.type !== kind || claims.v !== protocol || claims.tenantId !== scope.tenantId ||
      claims.actorId !== scope.actorId || claims.deviceId !== scope.clientDeviceId ||
      claims.installationId !== scope.installationId || claims.generation !== scope.installationGeneration ||
      hashPayload(bundle.data) !== claims.digest) stop("SYNC_INTEGRITY", "The signed synchronization response is invalid.");
  return claims;
}

const receiptHash = (rows) => hashPayload(rows.map(({ sequence, commandId, effectsHash, identityHash }) =>
  [sequence, commandId, effectsHash, identityHash]));

module.exports = { protocol, rules, id, key, syncError, fixtureRule, bindDraft, canonicalEnvelope, syntheticEffects, chunkSignature,
  validateChunk, receiptHash, businessDuplicateKeys, writerBootstrapLimits };
