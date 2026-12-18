const mongoose = require("mongoose");
const Product = require("../models/Product");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Party = require("../models/Party");
const Invoice = require("../models/Invoice");
const Purchase = require("../models/PurchaseInvoice");
const Account = require("../models/Account");
const Journal = require("../models/JournalEntry");
const Expense = require("../models/Expense");
const BusinessAsset = require("../models/BusinessAsset");
const { getMultipleProductsStock } = require("../utils/stockHelper");
const { getBusinessDateKey } = require("../utils/businessDate");
const { roundMoney } = require("../utils/money");
const { day } = require("./offlineReadPolicy");
const { accountingRules } = require("./tradingCommandCatalogue");
const { manualOrigin } = require("./tradingAccountingOperations");
const { applyModuleScopeFilter, MODULE_SCOPES } = require("../utils/moduleScope");

const rowLimit = 2500;
const text = (value) => typeof value === "string" ? value.slice(0, 300) : null;
const number = (value) => Number.isFinite(value) ? value : null;
const date = (value) => value instanceof Date && Number.isFinite(+value) ? value.toISOString() : null;
const id = (value) => value ? String(value) : null;
const trading = { $or: [{ moduleScope: "trading" }, { moduleScope: { $exists: false } }, { moduleScope: null }] };
const partyScope = { $or: [...trading.$or, { moduleScope: "both" }] };
const accountScope = { $or: [...trading.$or, { moduleScope: "shared" }] };
// Trading Parties: the same eligibility and module scope as the online Parties page (active list).
const tradingParties = (owner) => applyModuleScopeFilter({ userId: owner, isDeleted: false, isActive: true, hiddenReason: null },
  MODULE_SCOPES.TRADING);
const unverifiedReversal = { sourceType: "reversal", $nor: [{ moduleScope: "trading", originModule: manualOrigin,
  offlinePostingRule: accountingRules["journal.reverse"].version, isReversal: true, reversalOf: { $type: "objectId" } }] };

async function rows(model, filter, fields, session, sort = { _id: 1 }) {
  const result = await model.find(filter).select(fields).sort(sort).limit(rowLimit + 1).session(session).lean();
  if (result.length > rowLimit) throw Object.assign(new Error("Offline data exceeds the snapshot limit."), { status: 413 });
  return result;
}

function contacts(party) {
  return { phone: text(party.phone), email: text(party.email), address: text(party.address) };
}

function document(row, financial, purchase) {
  return {
    id: id(row._id), reference: text(row.billNo), date: date(row.invoiceDate),
    name: text(purchase ? row.supplierName : row.customerName), status: text(row.status),
    ...(financial ? { total: number(purchase ? row.grandTotal : row.totalAmount), paid: number(row.paidAmount) } : {}),
    items: (row.items || []).map((item) => ({
      productId: id(item.productId), quantity: number(item.quantity),
      ...(financial ? { rate: number(item.price), total: number(item.total) } : {}),
    })),
  };
}

async function blockedLedgerAccounts(owner, accounts, through, session, excluded) {
  if (!accounts.length) return new Set();
  const active = { isDeleted: { $ne: true } };
  const matches = await Journal.aggregate([
    { $match: { ...active, createdBy: owner, date: { $lt: through }, "lines.account": { $in: accounts },
      $and: [trading, { $or: excluded }] } },
    { $unwind: "$lines" }, { $match: { "lines.account": { $in: accounts } } }, { $group: { _id: "$lines.account" } },
  ]).session(session);
  return new Set(matches.map((row) => id(row._id)));
}

async function ledgers(basis, parties, filter, positive, from, through, session, details, blocked) {
  const accounts = parties.map((party) => party.account).filter((account) => account && !blocked.has(id(account)));
  if (!accounts.length) return [];
  const entryFilter = { ...filter, "lines.account": { $in: accounts } };
  const history = await Journal.aggregate([
    { $match: { ...entryFilter, date: { $lt: details ? from : through } } },
    { $unwind: "$lines" },
    { $match: { "lines.account": { $in: accounts } } },
    { $group: { _id: "$lines.account", balance: { $sum: {
      $cond: [{ $eq: ["$lines.type", positive] }, "$lines.amount", { $multiply: ["$lines.amount", -1] }],
    } } } },
  ]).session(session);
  const opening = new Map(history.map((row) => [id(row._id), row.balance]));
  const included = parties.filter((party) => party.account && !blocked.has(id(party.account)));
  const result = included.map((party) => {
    const carried = opening.get(id(party.account)) ?? 0;
    return { id: id(party._id), name: text(party.name), basis, opening: details ? carried : undefined, closing: carried, rows: details ? [] : undefined };
  });
  if (!details) return result;
  const byAccount = new Map();
  for (const [index, party] of included.entries()) {
    const key = id(party.account);
    if (byAccount.has(key)) throw Object.assign(new Error("An offline ledger account has ambiguous ownership."), { status: 409 });
    byAccount.set(key, result[index]);
  }
  const entries = await rows(Journal, { ...entryFilter, date: { $gte: from, $lt: through } },
    "date billNo sourceType lines.account lines.type lines.amount", session, { date: 1, _id: 1 });
  for (const entry of entries) {
    for (const line of entry.lines) {
      const ledger = byAccount.get(id(line.account));
      if (!ledger) continue;
      if (!Number.isFinite(line.amount) || !["debit", "credit"].includes(line.type)) {
        throw Object.assign(new Error("An offline ledger entry is incomplete."), { status: 409 });
      }
      ledger.closing += line.type === positive ? line.amount : -line.amount;
      ledger.rows.push({ id: id(entry._id), date: date(entry.date), reference: text(entry.billNo),
        kind: text(entry.sourceType), side: line.type, amount: line.amount, balance: ledger.closing });
    }
  }
  return result;
}

async function tradingOfflineSnapshot(tenantId, scope, asOf, session) {
  const allow = (key) => scope.includes(key);
  const owner = new mongoose.Types.ObjectId(tenantId);
  // Start of the business day in Pakistan, 89 calendar days before today's date.
  const offset = 5 * 3600000;
  const from = new Date(Math.floor((asOf + offset) / day) * day - offset - 89 * day);
  const through = new Date(asOf + 1);
  const projections = {};
  const active = { isDeleted: { $ne: true } };
  const employeeFlows = [
    { employeeId: { $exists: true, $ne: null } },
    { originModule: { $regex: /(?:payroll|salary|employee)/i } },
    { sourceType: { $regex: /(?:payroll|salary|employee)/i } },
  ];
  const journal = { ...trading, ...active, createdBy: owner, $nor: [
    { originModule: { $regex: /^(travel|weaving|installments)/i } },
    { sourceType: { $regex: /^(travel|weaving|installments)/i } },
    unverifiedReversal,
    ...employeeFlows,
  ] };

  if (allow("catalog") || allow("stock") || allow("purchaseRates")) {
    const products = await rows(Product, { userId: owner, ...active },
      `name unit${allow("catalog") ? " salePrice" : ""}${allow("purchaseRates") ? " unitCost" : ""}`, session);
    const stocks = allow("stock") ? await getMultipleProductsStock(products.map((row) => row._id), tenantId, { session }) : {};
    projections.products = products.map((p) => ({ id: id(p._id), name: text(p.name), unit: text(p.unit),
      ...(allow("catalog") ? { sellingRate: number(p.salePrice) } : {}),
      ...(allow("purchaseRates") ? { purchaseRate: number(p.unitCost) } : {}),
      ...(allow("stock") ? { quantity: number(stocks[id(p._id)] ?? 0) } : {}),
    }));
  }

  for (const config of [
    { key: "customers", model: Customer, match: { createdBy: owner, isActive: { $ne: false }, hiddenReason: null }, ledger: "customerLedger", balance: "receivables", contact: "customerContacts", positive: "debit" },
    { key: "suppliers", model: Supplier, match: { userId: owner, ...active, hiddenReason: null }, ledger: "supplierLedger", balance: "payables", contact: "supplierContacts", positive: "credit" },
    // A Party balance is debit minus credit whatever its role (positive receivable, negative payable), like the online
    // Parties page. Its own projections keep it out of receivables and payables, so nothing is counted twice.
    { key: "parties", model: Party, filter: tradingParties(owner), ledger: "partyLedger", balance: "partyBalances", contact: "partyContacts", positive: "debit", role: true },
  ]) {
    if (![config.key, config.ledger, config.balance].some(allow)) continue;
    const parties = await rows(config.model, config.filter ?? { ...partyScope, ...config.match },
      `name account${config.role ? " role" : ""}${allow(config.contact) ? " phone email address" : ""}`, session);
    const role = (party) => config.role ? { role: text(party.role) } : {};
    if (allow(config.key)) projections[config.key] = parties.map((party) => ({
      id: id(party._id), name: text(party.name), ...role(party), ...(allow(config.contact) ? contacts(party) : {}),
    }));
    if (!allow(config.ledger) && !allow(config.balance)) continue;
    const blocked = await blockedLedgerAccounts(owner, parties.map((party) => party.account).filter(Boolean), through, session,
      [unverifiedReversal, ...employeeFlows]);
    const all = await ledgers("trading-journal", parties, journal, config.positive, from, through, session, allow(config.ledger), blocked);
    all.push(...parties.filter((party) => blocked.has(id(party.account))).map((party) => ({ id: id(party._id), name: text(party.name),
      basis: "restricted", closing: null })));
    const roles = new Map(parties.map((party) => [id(party._id), role(party)]));
    if (allow(config.ledger)) projections[config.ledger] = all.map((row) => ({ ...row, ...roles.get(row.id) }));
    if (allow(config.balance)) projections[config.balance] = all.map(({ id, name, closing }) => ({ id, name, ...roles.get(id), balance: closing }));
  }

  const within = { $gte: from, $lt: through };
  if (allow("sales")) {
    const invoices = await rows(Invoice, { ...trading, ...active, createdBy: owner, invoiceDate: within },
      "billNo customerName invoiceDate status totalAmount paidAmount items.productId items.quantity items.price items.total", session, { invoiceDate: -1, _id: 1 });
    projections.sales = invoices.map((row) => document(row, true, false));
  }
  if (allow("purchases")) {
    const amounts = allow("purchaseRates");
    const purchases = await rows(Purchase, { ...active, userId: owner, invoiceDate: within },
      `billNo supplierName invoiceDate status items.productId items.quantity${amounts ? " grandTotal paidAmount items.price items.total" : ""}`,
      session, { invoiceDate: -1, _id: 1 });
    projections.purchases = purchases.map((row) => document(row, amounts, true));
  }

  for (const [feature, source, field, model, ownership] of [
    ["receipts", "receive_payment", "customerId", Customer, "createdBy"],
    ["payments", "pay_bill", "supplierId", Supplier, "userId"],
  ]) {
    if (!allow(feature)) continue;
    const parties = await rows(model, { ...partyScope, [ownership]: owner, ...active, hiddenReason: null,
      ...(model === Customer ? { isActive: { $ne: false } } : {}) }, "name account", session);
    // Receipts and bill payments of Trading Parties are stored with partyId (no customer or supplier).
    const side = feature === "receipts" ? "customer" : "supplier";
    const tradingRows = await rows(Party, { ...tradingParties(owner), role: { $in: [side, "both"] } }, "name account", session);
    const lookup = new Map([...parties, ...tradingRows].map((item) => [id(item._id), item]));
    const entries = await rows(Journal, { ...journal, sourceType: source, date: within, $and: [{ $or: [
      { [field]: { $in: parties.map((p) => p._id) } }, { partyId: { $in: tradingRows.map((p) => p._id) } }] }] },
    `${field} partyId date billNo lines.account lines.type lines.amount`, session, { date: -1, _id: 1 });
    projections[feature] = entries.map((entry) => {
      const party = lookup.get(id(entry[field])) ?? lookup.get(id(entry.partyId));
      const side = feature === "receipts" ? "credit" : "debit";
      const matched = entry.lines.filter((line) => id(line.account) === id(party.account) && line.type === side);
      return { id: id(entry._id), date: date(entry.date), name: text(party.name), reference: text(entry.billNo),
        amount: matched.length ? matched.reduce((sum, line) => sum + line.amount, 0) : null };
    });
  }

  for (const feature of ["cash", "bank"]) {
    if (!allow(feature)) continue;
    const accounts = await rows(Account, { ...accountScope, isActive: { $ne: false }, userId: owner, type: "Asset", category: feature }, "name", session);
    const blocked = await blockedLedgerAccounts(owner, accounts.map((account) => account._id), through, session, [unverifiedReversal, ...employeeFlows]);
    const byAccount = accounts.map((account) => ({ ...account, account: account._id }));
    const observed = await ledgers("trading-journal", byAccount, journal, "debit", from, through, session, allow("accountLedger"), blocked);
    projections[feature] = observed.concat(accounts.filter((account) => blocked.has(id(account._id))).map((account) => ({
      id: id(account._id), name: text(account.name), basis: "restricted", closing: null,
    })));
  }
  if (allow("expenses")) {
    const expenses = await rows(Expense, { ...trading, ...active, userId: owner, isReversed: { $ne: true },
      date: { $gte: getBusinessDateKey(from), $lte: getBusinessDateKey(asOf) } }, "title billNo date amount", session, { date: -1, _id: 1 });
    projections.expenses = expenses.map((expense) => ({ id: id(expense._id), name: text(expense.title), reference: text(expense.billNo),
      date: text(expense.date), amount: number(expense.amount) }));
  }
  if (allow("assets")) {
    const assets = await rows(BusinessAsset, { ...trading, ...active, userId: owner, status: "active", isActive: true },
      "name quantity currentValue purchaseDate", session, { name: 1, _id: 1 });
    projections.assets = assets.map((asset) => {
      const value = number(asset.quantity) * number(asset.currentValue);
      return { id: id(asset._id), name: text(asset.name), quantity: number(asset.quantity), date: date(asset.purchaseDate),
        registeredValue: Number.isFinite(asset.quantity) && Number.isFinite(asset.currentValue) && Number.isFinite(value) ? roundMoney(value) : null };
    });
  }
  if (allow("summaries")) {
    projections.summaries = Object.fromEntries(Object.entries(projections)
      .filter(([key]) => ["products", "customers", "suppliers", "parties", "sales", "purchases"].includes(key))
      .map(([key, value]) => [key, value.length]));
  }
  return { module: "trading", from: from.toISOString(), asOf: new Date(asOf).toISOString(), projections };
}

module.exports = { tradingOfflineSnapshot };
