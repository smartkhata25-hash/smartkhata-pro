const { syncError } = require("./syncProtocol");
const { oid, stockUnits, journalBalances } = require("./tradingPostingRules");
const { money, checkExpectedVersions } = require("./tradingPayments");
const journalRules = require("../utils/journalRules");
const { buildPurchaseLines, buildSaleLines, money: assetMoney } = require("../utils/businessAssetPurchase");
const accountRules = require("../utils/accountRules");

const manualOrigin = "trading_offline_manual_journal";
const openingOrigin = "account_opening_balance";
const fail = (code, message) => { throw syncError(code, message, 422); };
const journalCategories = new Set(["cash", "bank", "capital", "drawings", "other_income", "rent", "utility", "transport", "marketing", "maintenance", "other_expense"]);
const entryFields = new Set(["account", "type", "amount"]);

function validShape(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((field) => fields.includes(field));
}

function normalizeAccountingOperation(type, payload) {
  if (type === "asset.sell" && validShape(payload, ["assetId", "quantity", "unitAmount", "paymentAccountId", "paymentMethod", "notes"]) &&
      oid(payload.assetId) && oid(payload.paymentAccountId) && ["cash", "bank"].includes(payload.paymentMethod)) {
    const quantity = money(payload.quantity);
    const unitAmount = money(payload.unitAmount);
    return { items: [], assetId: payload.assetId, accountIds: [payload.paymentAccountId], quantity, unitAmount,
      paymentMethod: payload.paymentMethod, net: money(assetMoney(quantity * unitAmount)), notes: notes(payload.notes) };
  }
  if (type === "asset.post" && validShape(payload, ["name", "categoryId", "quantity", "purchaseCost", "currentValue", "paymentAccountId", "paymentMethod", "notes"]) &&
      oid(payload.categoryId) && oid(payload.paymentAccountId) && ["cash", "bank"].includes(payload.paymentMethod) &&
      typeof payload.name === "string" && payload.name.trim().length >= 1 && payload.name.trim().length <= 120) {
    const quantity = money(payload.quantity);
    const purchaseCost = money(payload.purchaseCost);
    const currentValue = money(payload.currentValue, true);
    const net = money(assetMoney(quantity * purchaseCost));
    return { items: [], accountIds: [payload.paymentAccountId], name: payload.name.trim(), categoryId: payload.categoryId, quantity,
      purchaseCost, currentValue, paymentMethod: payload.paymentMethod, net, notes: notes(payload.notes) };
  }
  if (isStockCount(type) && validShape(payload, ["productId", "newQuantity", "notes"]) && oid(payload.productId) &&
      typeof payload.newQuantity === "number" && payload.newQuantity >= 0 && payload.newQuantity <= 100000000 &&
      stockUnits(payload.newQuantity) / 1000000 === payload.newQuantity) {
    return { productId: payload.productId, quantity: stockUnits(payload.newQuantity), items: [{ productId: payload.productId }], notes: notes(payload.notes) };
  }
  if (isOpening(type) && validShape(payload, ["accountId", "amount", "notes"]) && oid(payload.accountId)) {
    return { items: [], accountIds: [payload.accountId], amount: money(payload.amount), notes: notes(payload.notes) };
  }
  if (type === "journal.reverse" && validShape(payload, ["originalId", "notes"]) && oid(payload.originalId)) {
    return { items: [], originalId: payload.originalId, notes: notes(payload.notes) };
  }
  if (type === "journal.create" && validShape(payload, ["lines", "notes"]) && Array.isArray(payload.lines) &&
      payload.lines.length >= 2 && payload.lines.length <= 20) {
    const lines = payload.lines.map((line) => {
      if (!line || Object.keys(line).some((field) => !entryFields.has(field)) || !oid(line.account) ||
          !["debit", "credit"].includes(line.type)) fail("INVALID_ENVELOPE", "Invalid manual journal line.");
      return { account: line.account, type: line.type, amount: money(line.amount) };
    });
    const cents = lines.reduce((total, line) => total + (line.type === "debit" ? 1 : -1) * Math.round(line.amount * 100), 0);
    const accountIds = [...new Set(lines.map(({ account }) => account))];
    if (cents || accountIds.length < 2) fail("FINANCIAL_INVARIANT", "The manual journal must balance across distinct accounts.");
    return { items: [], lines, accountIds, notes: notes(payload.notes) };
  }
  fail("INVALID_ENVELOPE", "Invalid stock, opening balance or journal entry.");
}

function notes(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 500) fail("INVALID_ENVELOPE", "A reason or description is required.");
  return value.trim();
}

function accountingIds(type, input, system, original) {
  if (isOpening(type)) return [...new Set([...input.accountIds, system.opening].filter(Boolean))];
  if (type === "asset.post") return [...new Set([...input.accountIds, system.fixedAssets].filter(Boolean))];
  if (type === "asset.sell") return [...new Set([...input.accountIds, system.fixedAssets, system.assetGain, system.assetLoss, input.assetId].filter(Boolean))];
  if (type === "journal.reverse") return [...new Set((original?.lines ?? []).map(({ account }) => account))];
  return input.accountIds ?? [];
}

function makeSource(command, number, input, extra) {
  return { id: command.documentId, number, type: command.type, ruleVersion: command.ruleVersion, businessDate: command.businessDate,
    supplierReference: "", notes: input.notes, paid: 0, outstanding: 0, discount: 0, lines: [], ...extra };
}

function eligibleManualAccount(account, system) {
  return account?.manualEligible && account.currency === "PKR" && account.moduleScope === "trading" &&
    !Object.values(system).includes(account.id) && journalCategories.has(account.category);
}

const isOpening = (type) => type === "opening.post" || type === "opening.account";
const isStockCount = (type) => type === "stock.adjust" || type === "stock.opening";
const openingCategories = { Asset: ["online", "cheque", "prepaid", "other"], Liability: ["other"], Equity: ["capital", "other"] };

function eligibleOpeningAccount(type, account, system) {
  if (!account || account.hasPosting !== false || account.hasOpening !== false || account.balance !== 0) return false;
  if (type === "opening.post") return eligibleManualAccount(account, system) && ["cash", "bank"].includes(account.category) &&
    account.type === "Asset" && account.normalBalance === "debit";
  return account.manualEligible && account.currency === "PKR" && account.moduleScope === "trading" &&
    !Object.values(system).includes(account.id) && Object.hasOwn(openingCategories, account.type) &&
    openingCategories[account.type].includes(account.category) && account.normalBalance === accountRules.getNormalBalance(account.type, account.category);
}

function disposalEffects(command, number, input, state, ids) {
  const { accounts, system, asset } = state;
  const proceeds = accounts[input.accountIds[0]];
  const fixed = accounts[system.fixedAssets];
  const gain = accounts[system.assetGain];
  const loss = accounts[system.assetLoss];
  if (!asset || asset.quantity < input.quantity || asset.businessDate > command.businessDate || ids.length !== 5 ||
      proceeds?.moduleScope !== "trading" || proceeds.currency !== "PKR" || !proceeds.tender?.includes(input.paymentMethod) ||
      fixed?.moduleScope !== "trading" || fixed.normalBalance !== "debit" || fixed.category !== "fixed" ||
      gain?.moduleScope !== "trading" || gain.normalBalance !== "credit" || loss?.moduleScope !== "trading" || loss.normalBalance !== "debit") {
    fail("ASSET_DISPOSAL_REQUIRES_REVIEW", "The original acquisition, quantity or Trading disposal accounts are unavailable.");
  }
  const carryingValue = assetMoney(input.quantity * asset.purchaseCost);
  if (!carryingValue || carryingValue > fixed.balance || assetMoney(asset.disposedValue + carryingValue) > asset.originalValue) {
    fail("ASSET_DISPOSAL_REQUIRES_REVIEW", "The original gross carrying value cannot support this disposal.");
  }
  const next = { ...asset, quantity: assetMoney(asset.quantity - input.quantity), disposedValue: assetMoney(asset.disposedValue + carryingValue),
    version: asset.version + 1 };
  // Earlier rounding may leave a residual. Resolve that case under an approved policy.
  if (!next.quantity && next.disposedValue !== asset.originalValue) fail("ASSET_DISPOSAL_REQUIRES_REVIEW", "The residual asset carrying value needs review.");
  const { lines, gainLoss } = buildSaleLines({ assetAccountId: fixed.id, proceedsAccountId: proceeds.id, gainAccountId: gain.id,
    lossAccountId: loss.id, saleAmount: input.net, carryingValue });
  const source = makeSource(command, number, input, { partyName: asset.name, gross: input.net, net: input.net, paid: input.net,
    originalId: asset.id, originalNumber: asset.number, quantity: input.quantity, unitAmount: input.unitAmount, carryingValue, gainLoss,
    paymentType: input.paymentMethod, journalLines: lines.map((line) => ({ ...line, name: accounts[line.account].name })) });
  const account = journalBalances([{ lines }], accounts).map((row) => ({ ...row, version: accounts[row.id].version + 1 }));
  return { source, asset: next, journal: [{ kind: "business_asset_sale", lines }], stock: [], products: [], account, party: [],
    payments: [{ documentId: command.documentId, accountId: proceeds.id, amount: input.net, tender: input.paymentMethod }] };
}

function accountingEffects(command, number, input, state) {
  const { type } = command;
  const { accounts, system, original } = state;
  if (!oid(command.documentId)) fail("INVALID_ENVELOPE", "Invalid accounting document identity.");
  if (state.locked) fail("ACCOUNTING_PERIOD_LOCKED", "This business date is in a locked accounting period.");
  if (isStockCount(type)) {
    const product = state.products[input.productId];
    if (!product) fail("FINANCIAL_STATE_UNAVAILABLE", "The stock record is unavailable.");
    checkExpectedVersions(command, [product.id], state.products);
    const openingStock = type === "stock.opening";
    if (openingStock && (product.hasMovement !== false || product.quantity !== 0 || input.quantity <= 0)) {
      fail("OPENING_BALANCE_POLICY_REQUIRED", "Opening stock requires a new Trading product with no stock activity.");
    }
    const change = input.quantity - product.quantity;
    if (!change || product.quantity < 0 || product.unitCost !== 0 || product.hasValuedStock !== false) {
      fail("STOCK_VALUATION_POLICY_REQUIRED", "Only adjustments to stock with verified zero cost and no valued movements are available.");
    }
    const quantity = Math.abs(change) / 1000000;
    const movement = { productId: product.id, direction: openingStock ? "IN" : change > 0 ? "ADJUST_IN" : "ADJUST_OUT", quantity, rate: 0 };
    const source = makeSource(command, number, input, { partyName: product.name, gross: 0, net: 0, quantityBefore: product.quantity / 1000000,
      quantityAfter: input.quantity / 1000000, direction: movement.direction, lines: [{ productId: product.id, quantity, price: 0, total: 0 }] });
    return { source, journal: [], stock: [movement], products: [{ id: product.id, version: product.version + 1, quantity: input.quantity }],
      payments: [], account: [], party: [] };
  }
  const ids = accountingIds(type, input, system, original);
  checkExpectedVersions(command, ids, type === "asset.sell" && state.asset ? { ...accounts, [state.asset.id]: state.asset } : accounts);
  if (type === "asset.sell") return disposalEffects(command, number, input, state, ids);
  if (type === "asset.post") {
    const asset = accounts[system.fixedAssets];
    const payment = accounts[input.accountIds[0]];
    if (!state.assetCategory || asset?.normalBalance !== "debit" || asset.category !== "fixed" || asset.moduleScope !== "trading" ||
        !payment?.tender?.includes(input.paymentMethod) || payment.currency !== "PKR" || payment.moduleScope !== "trading" || ids.length !== 2) {
      fail("FINANCIAL_STATE_UNAVAILABLE", "A Trading asset category, fixed asset account and PKR tender account are required.");
    }
    const lines = buildPurchaseLines({ assetAccountId: asset.id, settlementAccountId: payment.id, totalAmount: input.net });
    const journal = [{ kind: "business_asset_purchase", lines }];
    const account = journalBalances(journal, accounts).map((row) => ({ ...row, version: accounts[row.id].version + 1 }));
    const source = makeSource(command, number, input, { partyName: input.name, gross: input.net, net: input.net, paid: input.net,
      asset: { name: input.name, categoryId: input.categoryId, quantity: input.quantity, purchaseCost: input.purchaseCost, currentValue: input.currentValue },
      paymentType: input.paymentMethod, journalLines: lines.map((line) => ({ ...line, name: accounts[line.account].name })) });
    return { source, journal, stock: [], products: [], account, party: [],
      payments: [{ documentId: command.documentId, accountId: payment.id, amount: input.net, tender: input.paymentMethod }] };
  }
  let lines = input.lines;
  let partyName = input.notes;
  let kind = "manual";
  const opening = isOpening(type);
  const reversal = type === "journal.reverse";
  if (opening) {
    const target = accounts[input.accountIds[0]];
    if (!eligibleOpeningAccount(type, target, system) ||
        accounts[system.opening]?.normalBalance !== "credit" || ids.length !== 2) {
      fail("OPENING_BALANCE_POLICY_REQUIRED", "Only a first opening balance on an eligible unused Trading account is available.");
    }
    kind = "opening_balance";
    partyName = target.name;
    const side = target.type === "Asset" ? "debit" : "credit";
    lines = [{ account: target.id, type: side, amount: input.amount }, { account: system.opening, type: side === "debit" ? "credit" : "debit", amount: input.amount }];
  } else {
    if (reversal) {
      if (!original || original.reversed || original.businessDate !== command.businessDate || original.id === command.documentId) {
        fail("REVERSAL_POLICY_REQUIRED", "Only an unreversed offline manual journal with the same business date can be reversed.");
      }
      kind = "reversal";
      lines = original.lines.map((line) => ({ ...line, type: line.type === "debit" ? "credit" : "debit" }));
    }
    if (lines.some(({ account, type: side }) => !eligibleManualAccount(accounts[account], system) ||
        !Object.hasOwn(journalRules, accounts[account].type) || !journalRules[accounts[account].type].allowed.includes(side))) {
      fail("FORBIDDEN", "A selected account is outside the Trading manual-journal scope.");
    }
  }
  const journal = [{ kind, lines }];
  const account = journalBalances(journal, accounts).map((row) => ({ ...row, version: accounts[row.id].version + 1 }));
  const net = lines.reduce((total, line) => total + (line.type === "debit" ? Math.round(line.amount * 100) : 0), 0) / 100;
  const source = makeSource(command, number, input, { partyName, gross: net, net,
    ...(opening ? { accountId: input.accountIds[0] } : {}), ...(reversal ? { originalId: original.id, originalNumber: original.number } : {}),
    journalLines: lines.map((line) => ({ ...line, name: accounts[line.account].name })) });
  return { source, journal, stock: [], products: [], payments: [], account, party: [] };
}

module.exports = { manualOrigin, openingOrigin, normalizeAccountingOperation, accountingEffects, accountingIds, eligibleManualAccount, isOpening,
  eligibleOpeningAccount, isStockCount };
