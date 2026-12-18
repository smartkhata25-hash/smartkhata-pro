// Local (Windows) calculation of provisional Trading operations against the signed accounting baseline.
// It mirrors createTradingMongoPosting().calculate with the same pure rule functions, so the server can
// recompute identical effects at reconciliation time.
const { tradingRule, normalizeTrading, tradingEffects } = require("./tradingPostingRules");
const { normalizeSettlement, settlementAccounts, settlementEffects } = require("./tradingPayments");
const { normalizeCashOperation, cashEffects } = require("./tradingCashOperations");
const { normalizeReturn, returnEffects, recordReturned } = require("./tradingReturns");
const { normalizeMaster, masterEffects, nameKey } = require("./tradingMasterRecords");
const { normalizeAccountingOperation, accountingEffects, accountingIds, isStockCount } = require("./tradingAccountingOperations");
const { accountingRules } = require("./tradingCommandCatalogue");
const { syncError } = require("./syncProtocol");

const fail = (code, message) => { throw syncError(code, message, 422); };
const usesAccountVersions = new Set(["cash", "settlement"]);

function inputFor(type, rule, payload) {
  if (rule.kind === "master") return normalizeMaster(rule, payload);
  if (Object.hasOwn(accountingRules, type)) return normalizeAccountingOperation(type, payload);
  if (rule.kind === "cash") return normalizeCashOperation(type, payload);
  if (rule.kind === "return") return normalizeReturn(payload);
  if (rule.kind === "settlement") return normalizeSettlement(payload);
  return normalizeTrading(payload, rule.purchase);
}

const masterEntity = (state, entity) => state.masters?.entities?.[entity];
const partyOf = (state, id) => state.parties.find((party) => party.id === id);
const originalOf = (state, id) => state.originals.find((original) => original.id === id);

// The versions the server checks for this operation (same choice as the authoritative local writer).
function expectedVersions(draft, state) {
  const rule = tradingRule(draft);
  const input = inputFor(draft.type, rule, draft.payload);
  if (rule.kind === "master") {
    if (!input.recordId) return [];
    const record = masterEntity(state, rule.entity)?.records.find(({ id }) => id === input.recordId);
    if (!record) fail("FINANCIAL_STATE_UNAVAILABLE", "The Trading record is unavailable offline.");
    return [{ recordId: input.recordId, version: record.version }];
  }
  // Journals and opening balances are checked against the versions of every account they post to.
  if (Object.hasOwn(accountingRules, draft.type) && !isStockCount(draft.type)) {
    return accountingIds(draft.type, input, state.system ?? {}, null).map((id) => {
      if (!state.accounts[id]) fail("FINANCIAL_STATE_UNAVAILABLE", "An account is unavailable offline.");
      return { recordId: id, version: state.accounts[id].version ?? 0 };
    });
  }
  const accounts = usesAccountVersions.has(rule.kind);
  const ids = rule.kind === "cash" ? input.accountIds :
    rule.kind === "settlement" ? settlementAccounts(input, partyOf(state, input.partyId), state.system, rule.purchase) :
      [...new Set([...(rule.kind === "return" ? [input.originalId] : []), ...input.items.map(({ productId }) => productId)])];
  return ids.map((id) => {
    const row = rule.kind === "return" && id === input.originalId ? originalOf(state, id) : accounts ? state.accounts[id] : state.products[id];
    if (!row) fail("FINANCIAL_STATE_UNAVAILABLE", "An account, product or original invoice is unavailable offline.");
    return { recordId: id, version: row.version ?? 0 };
  });
}

function calculate(command, number, state) {
  const rule = tradingRule(command);
  const locked = state.lockedPeriods.includes(command.businessDate.slice(0, 7));
  const input = inputFor(command.type, rule, command.payload);
  if (rule.kind === "master") {
    const entity = masterEntity(state, rule.entity);
    if (!entity) fail("FINANCIAL_STATE_UNAVAILABLE", "Trading records are unavailable offline.");
    const id = input.recordId ?? command.documentId;
    const previous = entity.records.find((record) => record.id === id) ?? null;
    const wanted = nameKey(rule.entity, input.profile.name ?? previous?.name ?? "");
    const names = entity.names.filter(([name]) => nameKey(rule.entity, name) === wanted).flatMap(([, ids]) => ids);
    const category = input.profile.categoryId && state.masters.categories.some(({ id: c }) => c === input.profile.categoryId);
    const quantity = rule.entity === "product" ? state.products[id]?.quantity ?? 0 : 0;
    const missingHistory = state.masters.missingHistory?.includes(id) ?? false;
    return masterEffects(command, number, rule, input, { previous, names, category, quantity, missingHistory });
  }
  if (Object.hasOwn(accountingRules, command.type)) return accountingEffects(command, number, input, { ...state, original: null, locked });
  if (locked) fail("ACCOUNTING_PERIOD_LOCKED", "This business date is in a locked accounting period.");
  let original = null;
  if (rule.kind === "return") {
    original = originalOf(state, input.originalId);
    if (!original) fail("FINANCIAL_STATE_UNAVAILABLE", "The original invoice is unavailable offline.");
    input.partyId = original.partyId;
  }
  const context = { ...state, original, party: partyOf(state, input.partyId), locked };
  if (rule.kind === "cash") return cashEffects(command, number, context, input);
  if (rule.kind === "return") return returnEffects(command, number, context, input, rule.purchase);
  if (rule.kind === "settlement") return settlementEffects(command, number, context, input, rule.purchase);
  return tradingEffects(command, number, context);
}

// The local changes one saved entry makes, so later entries see them (stored with the entry).
function changesOf(command, effects, state) {
  const rule = tradingRule(command);
  const changes = { products: effects.products, account: effects.account };
  if (effects.master) changes.master = { entity: rule.entity, create: rule.action === "create", ...effects.master };
  if (rule.kind === "return") changes.original = recordReturned(originalOf(state, effects.source.originalId ?? command.payload.originalId), effects.source);
  return changes;
}

// A product has one server version (tradingPostingVersion) shared by stock postings and record edits, so the local
// stock row and the local master record must move together.
function apply(state, { products = [], account = [], master, original }) {
  const productRecords = masterEntity(state, "product");
  for (const product of products) {
    state.products[product.id] = { ...state.products[product.id], ...product };
    const record = product.version !== undefined && productRecords?.records.find(({ id }) => id === product.id);
    if (record) productRecords.records = productRecords.records.map((row) => row === record ? { ...row, version: product.version } : row);
  }
  for (const change of account) {
    if (!state.accounts[change.id]) continue;
    state.accounts[change.id] = { ...state.accounts[change.id], balance: change.balance,
      ...(change.version !== undefined && { version: change.version }) };
  }
  if (original) state.originals = state.originals.map((row) => row.id === original.id ? original : row);
  if (master) {
    const { entity, create, record, account: linked } = master;
    const target = masterEntity(state, entity);
    if (target) {
      const previous = target.records.find(({ id }) => id === record.id);
      target.records = previous ? target.records.map((row) => row.id === record.id ? record : row) : [...target.records, record];
      target.names = target.names.map(([name, ids]) => [name, ids.filter((id) => id !== record.id)]).filter(([, ids]) => ids.length);
      target.names.push([record.name, [record.id]]);
    }
    if (entity === "product") {
      state.products[record.id] = { ...(state.products[record.id] ?? { quantity: 0, version: 0, hasValuedStock: false, hasMovement: false }),
        id: record.id, name: record.name, unit: record.unit, unitCost: record.unitCost, salePrice: record.salePrice,
        ...(record.version !== undefined && { version: record.version }) };
    } else {
      if (linked) state.accounts[linked.id] = { ...linked };
      const party = { id: record.id, kind: entity, name: record.name, phone: record.phone || "", account: record.account, creditLimit: 0,
        ...(entity === "party" && { role: record.role }) };
      state.parties = create ? [...state.parties, party] : state.parties.map((row) => row.id === record.id ? { ...row, ...party } : row);
    }
  }
  return state;
}

module.exports = { expectedVersions, calculate, changesOf, apply, inputFor };
