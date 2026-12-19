const { hashPayload } = require("./accountingCommand");
const { bindDraft, syncError } = require("./syncProtocol");
const { SALE_RULE, PURCHASE_RULE, extendedRules, oid } = require("./tradingPostingRules");
const { additionalTradingRules } = require("./tradingCommandCatalogue");

// Operations a prepared Windows writer may record offline. Each uses the existing posting rule.
const offlineTypes = ["sale.create", "purchase.create", "receipt.create", "pay-bill.create", "sale-return.create", "purchase-return.create",
  "expense.post", "transfer.create", "stock.adjust", "customer.create", "customer.update", "supplier.create", "supplier.update",
  "product.create", "product.update", "journal.create", "opening.post", "opening.account", "party.create", "party.update"];
const versions = { "sale.create": SALE_RULE, "purchase.create": PURCHASE_RULE,
  ...Object.fromEntries(Object.entries({ ...extendedRules, ...additionalTradingRules }).map(([type, rule]) => [type, rule.version])) };
const operations = Object.freeze(Object.fromEntries(offlineTypes.map((type) => [type, versions[type]])));
const masterTypes = new Set(offlineTypes.filter((type) => /^(customer|supplier|product|party)\./.test(type)));
// Final printed prefix for documents that have no existing online counter. Invoices keep their counters.
// RCV, PB and sale returns (R) continue the online series; the other prefixes are offline-only series (no online counterpart).
const finalPrefix = Object.freeze({ "receipt.create": "RCV", "pay-bill.create": "PB", "sale-return.create": "R", "purchase-return.create": "PR",
  "expense.post": "EXP", "transfer.create": "TRF", "stock.adjust": "ADJ", "journal.create": "JV", "opening.post": "OB", "opening.account": "OB" });
const reviewable = new Set(["EXPIRED_ENTRY_REVIEW_REQUIRED", "VERSION_CONFLICT", "PROVISIONAL_EFFECTS_CONFLICT", "FINANCIAL_INVARIANT",
  "FINANCIAL_STATE_UNAVAILABLE", "DUPLICATE_MASTER_RECORD", "HISTORICAL_PRODUCT_DETAILS_REQUIRED",
  "RETURN_POLICY_REQUIRED", "STOCK_VALUATION_POLICY_REQUIRED", "ACCOUNTING_PERIOD_LOCKED"]);
const maxPosts = 6;
const maxCommands = 250; // one bounded upload segment
const maxQueue = 5000; // bounded local queue for one offline period
const commandId = (value) => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const digest = (value) => typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value);
const reject = (code, message, status) => { throw syncError(code, message, status); };
const finalNumber = (type, value) => masterTypes.has(type) ? value === "" :
  type === "purchase.create" ? /^PUR-[1-9]\d*$/.test(value) : type === "sale.create" ? /^[1-9]\d*$/.test(value) :
    // Entries saved before sale returns joined the online R- series still carry an SR- expected number; they stay valid.
    type === "sale-return.create" ? /^(?:R|SR)-[1-9]\d*$/.test(value) :
      new RegExp(`^${finalPrefix[type]}-[1-9]\\d*$`).test(value);

function provisionalCommand(draft, scope, sequence) {
  if (!commandId(draft?.commandId) || !oid(draft.documentId) || !Object.hasOwn(operations, draft.type) ||
      draft.ruleVersion !== operations[draft.type] || draft.module !== "trading" || draft.numberAllocation ||
      draft.idempotencyKey !== draft.commandId || draft.dependencies?.length || draft.localSequence !== sequence ||
      sequence < 1 || sequence > maxQueue) reject("PROVISIONAL_COMMAND_INVALID", "The provisional entry identity is invalid.", 422);
  const { reentryOf, expectedDisplayNumber, ...original } = draft;
  if (reentryOf !== undefined && (!commandId(reentryOf) || reentryOf === draft.commandId)) {
    reject("PROVISIONAL_COMMAND_INVALID", "Invalid rejected entry reference.", 422);
  }
  if (expectedDisplayNumber !== undefined && (!["sale.create", "purchase.create", ...Object.keys(finalPrefix)].includes(draft.type) ||
      typeof expectedDisplayNumber !== "string" || expectedDisplayNumber.length > 20 || !finalNumber(draft.type, expectedDisplayNumber))) {
    reject("PROVISIONAL_COMMAND_INVALID", "Invalid expected invoice number.", 422);
  }
  return bindDraft(original, { ...scope, holderId: scope.batchId });
}

function reconciliationHash({ source, journal, stock, payments, master }) {
  const { number, ...invoice } = source;
  return hashPayload({ invoice, journal, stock, payments, ...(master && { master }) });
}

function provisionalNumber(batchId, sequence) {
  return `PROVISIONAL-${batchId.slice(0, 8).toUpperCase()}-${sequence}`;
}

const receiptsHash = (receipts) => hashPayload(receipts.map(({ commandId, number, effectHash }) => [commandId, number, effectHash]));

module.exports = { reviewable, maxPosts, operations, offlineTypes, masterTypes, finalPrefix, finalNumber, maxCommands, maxQueue, commandId, digest, provisionalCommand,
  reconciliationHash, provisionalNumber, receiptsHash, reject };
