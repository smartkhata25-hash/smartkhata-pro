const { getBusinessDateKey, nextBusinessDayStart, extractBusinessTime } = require("../utils/businessDate");
const { roundMoney } = require("../utils/money");

const SALE = new Set(["sale_invoice", "opening_sale_invoice"]);
const REFUND = new Set(["refund_invoice", "opening_refund_invoice"]);
const SUPPLIER = new Set(["purchase_invoice", "opening_purchase_invoice", "purchase_discount", "purchase_return",
  "opening_purchase_return", "purchase_payment", "purchase_return_payment", "pay_bill"]);
const OPENING = new Set(["opening_balance", "opening_sale_invoice"]);
const cents = amount => Math.round(roundMoney(amount) * 100);
const money = amount => amount / 100;
const id = value => String(value || "");
const stamp = value => value == null ? NaN : +new Date(value);
const isReversal = entry => entry.isReversal === true || entry.sourceType === "reversal" || Boolean(entry.reversalOf);
const dateKey = value => getBusinessDateKey(value instanceof Date ? value : new Date(value));
const compare = (a, b) => a.dateKey.localeCompare(b.dateKey) ||
  a.time.localeCompare(b.time) || (stamp(a.date) - stamp(b.date)) ||
  ((stamp(a.createdAt) || 0) - (stamp(b.createdAt) || 0)) || id(a._id).localeCompare(id(b._id));

function getAgingAsOfDate(value) {
  const requested = value || new Date();
  const key = getBusinessDateKey(requested);
  if (typeof requested === "string" &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(requested) || new Date(key + "T00:00:00Z").toISOString().slice(0, 10) !== key)) {
    throw new Error("Invalid as-of date.");
  }
  return key;
}

const documentIds = entry => [...new Set([id(entry.invoiceId), id(entry.referenceId)].filter(Boolean))];
const revisionKey = entry => {
  const ref = entry.referenceId || entry.invoiceId;
  return ref && (SALE.has(entry.sourceType) || REFUND.has(entry.sourceType) ||
    ["receive_payment", "receive_payment_discount", "sale_discount", "refund_payment"].includes(entry.sourceType))
    ? [entry.sourceType, entry.originModule || "", id(ref)].join("|")
    : "";
};

function effectiveEntries(entries, cutoff) {
  const firstRetirementAfterCutoff = new Map();
  for (const entry of entries) {
    const key = revisionKey(entry);
    const retiredAt = stamp(entry.updatedAt);
    if (entry.isDeleted && key && retiredAt >= cutoff && retiredAt >= stamp(entry.createdAt)) {
      firstRetirementAfterCutoff.set(key, Math.min(firstRetirementAfterCutoff.get(key) ?? Infinity, retiredAt));
    }
  }
  return entries.filter(entry => {
    const date = stamp(entry.date);
    if (!Number.isFinite(date) || date >= cutoff) return false;
    const created = stamp(entry.createdAt);
    const retiredAt = stamp(entry.updatedAt);
    if (entry.isDeleted && !(retiredAt >= created && retiredAt >= cutoff)) return false;
    // Replacements use the same source key. Retain the visible version at the requested cutoff.
    return !(created >= cutoff && firstRetirementAfterCutoff.get(revisionKey(entry)) <= created);
  });
}

const calendarDay = key => Date.parse(key + "T00:00:00Z") / 86400000;
const bucket = days => days <= 30 ? "days0to30" : days <= 60 ? "days31to60" : days <= 90 ? "days61to90" : "days90plus";

function allocateTradingAging({ entries, invoices = new Map(), refunds = new Map(), asOfDate, role = "" }) {
  const cutoff = +nextBusinessDayStart(asOfDate);
  const effective = effectiveEntries(entries, cutoff);
  const authoritativeBalance = roundMoney(effective.reduce((net, entry) => net + entry.net, 0));
  const byJournal = new Map(effective.map(entry => [id(entry._id), entry]));
  const removed = new Set();
  // Peel off effective inverse pairs in reverse posting order, including reversals of reversals.
  const reversals = effective.filter(isReversal).sort((a, b) =>
    ((stamp(b.createdAt) || stamp(b.date)) - (stamp(a.createdAt) || stamp(a.date))) ||
    id(b._id).localeCompare(id(a._id)));
  for (const entry of reversals) {
    const key = id(entry._id);
    const target = byJournal.get(id(entry.reversalOf));
    if (target && !removed.has(key) && !removed.has(id(target._id)) &&
        cents(entry.net) === -cents(target.net)) {
      removed.add(key);
      removed.add(id(target._id));
    }
  }

  const events = effective.filter(entry => !removed.has(id(entry._id)) && cents(entry.net) !== 0).map(entry => ({
    ...entry,
    dateKey: dateKey(entry.date),
    time: /^\d{1,2}:\d{2}/.test(entry.time || "") ? entry.time.replace(/^(\d):/, "0$1:") : extractBusinessTime(entry.date),
    cents: cents(entry.net),
    refs: documentIds(entry),
  })).sort(compare);

  const issues = [];
  const addIssue = (entry, reason) => {
    issues.push({ journalId: id(entry._id), billNo: entry.billNo || "", date: entry.dateKey, amount: money(entry.cents), reason });
  };
  let supplierBalance = 0;
  let unresolvedBalance = 0;
  const customerEvents = [];
  for (const entry of events) {
    if (isReversal(entry)) {
      unresolvedBalance += entry.cents;
      addIssue(entry, "unmatchedReversal");
    } else if (entry.sourceType === "opening_balance" && entry.cents < 0 && role === "both") {
      // The opening journal establishes a payable, not a general customer receipt.
      supplierBalance += entry.cents;
    } else if (SUPPLIER.has(entry.sourceType) || /^purchase_(invoice|return)$/.test(entry.originModule || "") ||
        (role === "supplier" && ["opening_balance", "opening_refund_invoice"].includes(entry.sourceType) && entry.cents < 0)) {
      supplierBalance += entry.cents;
    } else {
      customerEvents.push(entry);
    }
  }

  // Cash refunded against a documented return reduces the return credit available as of this date.
  const refundCredits = new Map();
  for (const entry of customerEvents) {
    if (entry.cents >= 0 || !REFUND.has(entry.sourceType)) continue;
    for (const ref of entry.refs) {
      const credits = refundCredits.get(ref) || [];
      credits.push(entry);
      refundCredits.set(ref, credits);
    }
  }
  for (const entry of customerEvents) {
    if (entry.cents <= 0 || entry.sourceType !== "refund_payment") continue;
    const credits = entry.refs.map(ref => refundCredits.get(ref)).find(Boolean) || [];
    for (const credit of credits) {
      if (entry.cents <= 0) break;
      const applied = Math.min(entry.cents, -credit.cents);
      entry.cents -= applied;
      credit.cents += applied;
    }
    if (entry.cents > 0) {
      addIssue(entry, "unmatchedRefundPayment");
      unresolvedBalance += entry.cents;
      entry.cents = 0;
    }
  }

  const rowsByInvoice = new Map();
  const rowByJournal = new Map();
  for (const entry of customerEvents) {
    if (entry.cents <= 0) continue;
    const invoiceId = SALE.has(entry.sourceType) ? (entry.refs.find(ref => invoices.has(ref)) || entry.refs[0]) : "";
    const invoice = invoices.get(invoiceId);
    const metadataAsOf = invoice && (!invoice.journalEntryId || id(invoice.journalEntryId) === id(entry._id));
    const dueDateKey = metadataAsOf && invoice.dueDate ? dateKey(invoice.dueDate) : "";
    const days = calendarDay(asOfDate) - calendarDay(entry.dateKey);
    const row = {
      journalId: id(entry._id),
      invoiceId: invoice && !invoice.isDeleted && (!invoice.journalEntryId || id(invoice.journalEntryId) === id(entry._id)) ? invoiceId : null,
      billNo: entry.billNo || (metadataAsOf ? invoice.billNo : "") || "",
      description: entry.description || "",
      sourceType: entry.sourceType || "manual",
      invoiceDate: entry.date,
      invoiceDateKey: entry.dateKey,
      dueDateKey,
      overdueDays: dueDateKey ? Math.max(0, calendarDay(asOfDate) - calendarDay(dueDateKey)) : null,
      days,
      daysType: "age",
      bucket: bucket(days),
      isOpening: OPENING.has(entry.sourceType),
      original: entry.cents,
      remaining: entry.cents,
    };
    rowByJournal.set(row.journalId, row);
    if (invoiceId) {
      const matching = rowsByInvoice.get(invoiceId) || [];
      matching.push(row);
      rowsByInvoice.set(invoiceId, matching);
    }
  }

  let assignedCredit = 0;
  // Reserve authoritative allocations before spending general receipts. This preserves an explicit
  // receipt on its named bill even if an earlier general receipt could also have covered that bill.
  for (const entry of customerEvents) {
    if (entry.cents >= 0) continue;
    const refund = REFUND.has(entry.sourceType) && entry.refs.map(ref => refunds.get(ref)).find(Boolean);
    const explicit = refund?.originalInvoiceId ? id(refund.originalInvoiceId) :
      ["receive_payment", "receive_payment_discount", "sale_discount", "sale_invoice", "opening_sale_invoice", "adjustment"].includes(entry.sourceType)
        ? entry.refs.find(ref => rowsByInvoice.has(ref) || invoices.has(ref)) ||
          (entry.originModule === "sale_invoice" && entry.sourceType !== "adjustment" ? entry.refs[0] : id(entry.invoiceId))
        : "";
    if (!explicit) continue;
    const targets = rowsByInvoice.get(explicit);
    if (targets?.length === 1) {
      const applied = Math.min(-entry.cents, targets[0].remaining);
      targets[0].remaining -= applied;
      entry.cents += applied;
    } else {
      assignedCredit -= entry.cents;
      addIssue(entry, "unavailableInvoiceAllocation");
      entry.cents = 0;
    }
  }

  const open = [];
  let first = 0;
  let advance = 0;
  for (const entry of customerEvents) {
    if (entry.cents < 0) advance -= entry.cents;
    const row = rowByJournal.get(id(entry._id));
    if (row?.remaining > 0) open.push(row);
    while (advance > 0 && first < open.length) {
      const item = open[first];
      const applied = Math.min(advance, item.remaining);
      item.remaining -= applied;
      advance -= applied;
      if (item.remaining === 0) first++;
    }
  }

  const bucketCents = { days0to30: 0, days31to60: 0, days61to90: 0, days90plus: 0 };
  let original = 0;
  let outstanding = 0;
  const rows = [];
  for (const { original: amount, remaining, ...row } of rowByJournal.values()) {
    if (!remaining) continue;
    original += amount;
    outstanding += remaining;
    bucketCents[row.bucket] += remaining;
    rows.push({ ...row, originalAmount: money(amount), paidAdjusted: money(amount - remaining), outstanding: money(remaining) });
  }
  const calculatedBalance = outstanding - advance - assignedCredit + supplierBalance + unresolvedBalance;
  return {
    rows,
    issues,
    summary: {
      originalTotal: money(original),
      paidAdjustedTotal: money(original - outstanding),
      totalOutstanding: money(outstanding),
      buckets: Object.fromEntries(Object.entries(bucketCents).map(([key, value]) => [key, money(value)])),
      billCount: rows.length,
      unappliedCredit: money(advance + assignedCredit),
      assignedCredit: money(assignedCredit),
      payableBalance: money(Math.max(0, -supplierBalance)),
      supplierDebitBalance: money(Math.max(0, supplierBalance)),
      unresolvedBalance: money(unresolvedBalance),
      authoritativeBalance,
      reconciliationDifference: roundMoney(authoritativeBalance - money(calculatedBalance)),
    },
  };
}

module.exports = { allocateTradingAging, documentIds, getAgingAsOfDate, SALE, REFUND };
