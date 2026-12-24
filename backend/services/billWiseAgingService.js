const mongoose = require("mongoose");
const Account = require("../models/Account");
const Customer = require("../models/Customer");
const Invoice = require("../models/Invoice");
const JournalEntry = require("../models/JournalEntry");
const Party = require("../models/Party");
const RefundInvoice = require("../models/RefundInvoice");
const { MODULE_SCOPES, applyModuleScopeFilter } = require("../utils/moduleScope");
const { nextBusinessDayStart } = require("../utils/businessDate");
const { getCustomerJournalScopeFilter } = require("./customerLedgerCoreService");
const { allocateTradingAging, documentIds, getAgingAsOfDate, SALE, REFUND } = require("./tradingAgingAllocation");

const ENTITY_TYPES = Object.freeze({ CUSTOMER: "customer", PARTY: "party" });
const trading = MODULE_SCOPES.TRADING;
const scope = query => applyModuleScopeFilter(query, trading);
const error = (message, statusCode) => Object.assign(new Error(message), { statusCode });
const objectId = (value, label, statusCode) => {
  if (!mongoose.isValidObjectId(value)) throw error("Invalid " + label + ".", statusCode);
  return new mongoose.Types.ObjectId(value);
};
const asOfKey = value => {
  try { return getAgingAsOfDate(value); } catch { throw error("Invalid as-of date.", 400); }
};

function tradingAgingJournalFilter(owner, accountIds, asOfDate) {
  return scope({
    createdBy: owner,
    date: { $lt: nextBusinessDayStart(asOfDate) },
    "lines.account": { $in: accountIds },
    ...getCustomerJournalScopeFilter(trading),
    originModule: { $not: /^(travel|weaving|installments)[_.]/i },
    sourceType: { $not: /^(travel|weaving|installments)[_.]/i },
    $or: [{ isDeleted: { $ne: true } }, { updatedAt: { $gte: nextBusinessDayStart(asOfDate) } }],
  });
}

async function loadTradingAging({ entities, owner, asOfDate }) {
  const accounts = [...new Set(entities.map(entity => String(entity.account || "")).filter(value => mongoose.isValidObjectId(value)))];
  const owned = accounts.length ? await Account.find(scope({ _id: { $in: accounts }, userId: owner })).select("_id").lean() : [];
  const grouped = new Map(owned.map(account => [String(account._id), []]));
  const saleIds = new Set();
  const refundIds = new Set();

  if (owned.length) {
    const cursor = JournalEntry.find(tradingAgingJournalFilter(owner, owned.map(({ _id }) => _id), asOfDate))
      .select("date time billNo description sourceType originModule createdAt updatedAt isDeleted isReversal reversalOf referenceId invoiceId lines.account lines.type lines.amount")
      .lean().cursor();
    for await (const entry of cursor) {
      const { lines, ...metadata } = entry;
      const balances = new Map();
      for (const line of lines || []) {
        const account = String(line.account);
        if (!grouped.has(account)) continue;
        const sign = line.type === "credit" ? -1 : line.type === "debit" ? 1 : 0;
        balances.set(account, (balances.get(account) || 0) + sign * Number(line.amount || 0));
      }
      for (const [account, net] of balances) {
        if (net) grouped.get(account).push({ ...metadata, net });
      }
      const ids = REFUND.has(entry.sourceType) ? refundIds :
        SALE.has(entry.sourceType) || ["receive_payment", "receive_payment_discount", "sale_discount", "adjustment"].includes(entry.sourceType) ? saleIds : null;
      if (ids) for (const ref of documentIds(entry)) if (mongoose.isValidObjectId(ref)) ids.add(ref);
    }
  }

  const loadDocs = async (Model, ids, fields) => {
    const result = new Map();
    const values = [...ids];
    for (let offset = 0; offset < values.length; offset += 2000) {
      const docs = await Model.find(scope({ _id: { $in: values.slice(offset, offset + 2000) }, createdBy: owner })).select(fields).lean();
      for (const doc of docs) result.set(String(doc._id), doc);
    }
    return result;
  };
  const [invoices, refunds] = await Promise.all([
    loadDocs(Invoice, saleIds, "billNo dueDate updatedAt isDeleted journalEntryId"),
    loadDocs(RefundInvoice, refundIds, "originalInvoiceId"),
  ]);

  return entities.map(entity => {
    const entries = grouped.get(String(entity.account));
    const result = allocateTradingAging({ entries: entries || [], invoices, refunds, asOfDate, role: entity.role });
    return { entity, hasAccount: Boolean(entries), ...result };
  });
}

async function getBillWiseReceivableAging({ entityType, entityId, userId, asOfDate }) {
  const owner = objectId(userId, "user ID", 401);
  const _id = objectId(entityId, "entity ID", 400);
  const asOfDateKey = asOfKey(asOfDate);
  const isParty = entityType === ENTITY_TYPES.PARTY;
  if (!isParty && entityType !== ENTITY_TYPES.CUSTOMER) throw error("Invalid entity type.", 400);
  const entity = await (isParty ? Party : Customer).findOne(scope({
    _id, isActive: true, isDeleted: { $ne: true }, ...(isParty ? { userId: owner } : { createdBy: owner }),
  })).select("name phone role account").lean();
  if (!entity) throw error(isParty ? "Party not found." : "Customer not found.", 404);
  const [result] = await loadTradingAging({ entities: [entity], owner, asOfDate: asOfDateKey });
  if (!result.hasAccount) throw error("The linked Trading account could not be found.", 404);
  return {
    entityType, moduleScope: trading, asOfDate: asOfDateKey,
    entity: { _id: String(entity._id), name: entity.name || "-", phone: entity.phone || "", role: entity.role || "" },
    rows: result.rows, summary: result.summary, issues: result.issues,
  };
}

async function getTradingCustomerAging({ userId, asOfDate, searchName, onlyWithDue }) {
  const owner = objectId(userId, "user ID", 401);
  const asOfDateKey = asOfKey(asOfDate);
  const search = String(searchName || "").toLowerCase();
  const customers = await Customer.find(scope({ createdBy: owner, isActive: true, isDeleted: { $ne: true } }))
    .select("name account").sort({ name: 1, _id: 1 }).lean();
  const entities = customers.filter(customer => String(customer.name || "").toLowerCase().includes(search));
  const results = await loadTradingAging({ entities, owner, asOfDate: asOfDateKey });
  return results.map(({ entity, summary, issues, hasAccount }) => ({
    customerId: entity._id, customerName: entity.name || "-", asOfDate: asOfDateKey,
    aging: { recent: summary.buckets.days0to30, mid1: summary.buckets.days31to60, mid2: summary.buckets.days61to90, oldest: summary.buckets.days90plus },
    total: summary.totalOutstanding,
    unappliedCredit: summary.unappliedCredit,
    authoritativeBalance: hasAccount ? summary.authoritativeBalance : null,
    payableBalance: summary.payableBalance,
    supplierDebitBalance: summary.supplierDebitBalance,
    reconciliationDifference: summary.reconciliationDifference,
    unresolvedBalance: summary.unresolvedBalance,
    issueCount: issues.length + Number(!hasAccount),
    hasAccount,
  })).filter(row => onlyWithDue !== true && onlyWithDue !== "true" || row.total > 0);
}

module.exports = { ENTITY_TYPES, getBillWiseReceivableAging, getTradingCustomerAging, tradingAgingJournalFilter };
