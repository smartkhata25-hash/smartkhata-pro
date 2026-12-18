const { roundMoney } = require("../utils/money");
const { calculatePurchaseTotals, PURCHASE_RULE } = require("../utils/purchaseAccounting");

const id = (value) => String(value ?? "");
const minor = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isSafeInteger(Math.round(value * 100))) {
    throw new TypeError("The export has an invalid monetary value.");
  }
  return Math.round(roundMoney(value) * 100);
};
const applicable = new Set(["purchase_invoice", "purchase_discount", "purchase_payment"]);

function assess(row, entries, relatedReturns) {
  const invoiceId = id(row._id);
  const journalIds = entries.map(({ _id }) => id(_id));
  const result = { invoiceId, ruleVersion: row.accountingRuleVersion ?? "legacy", journalIds,
    linkedReturnIds: relatedReturns.map(({ _id }) => id(_id)) };
  if (row.isDeleted || row.isOpening) return { ...result, findings: [row.isDeleted ? "deleted" : "opening"] };
  try {
    const totals = calculatePurchaseTotals({ ...row, items: row.items.map(({ quantity, price }) => ({ quantity, price })) }, { verifySubmitted: false });
    const expected = { gross: minor(totals.totalAmount), discount: minor(totals.discountAmount), net: minor(totals.grandTotal), paid: minor(totals.paidAmount) };
    const active = entries.filter((journal) => !journal.isDeleted && !journal.isReversed && !journal.isReversal);
    const findings = [];
    if (active.length !== entries.length) findings.push("retired-or-reversed-journals");
    if (relatedReturns.length) findings.push("linked-returns");
    if (expected.paid) findings.push("initial-payment");
    const sources = active.filter(({ sourceType }) => sourceType === "purchase_invoice");
    const sourceLines = sources.length === 1 ? sources[0].lines : [];
    const supplierLines = sourceLines.filter(({ type }) => type === "credit");
    if (sourceLines.length !== 2 || supplierLines.length !== 1 || !supplierLines[0].account ||
        active.some(({ lines }) => lines.reduce((sum, line) => sum + minor(line.amount) *
          (line.type === "debit" ? 1 : line.type === "credit" ? -1 : NaN), 0) !== 0)) {
      return { ...result, expected, findings: [...findings, "ambiguous-or-unbalanced-journal"] };
    }
    const account = id(supplierLines[0].account);
    const matching = (type) => active.filter(({ sourceType }) => sourceType === type);
    const discount = matching("purchase_discount");
    const paid = matching("purchase_payment");
    const debits = (journals) => journals.flatMap(({ lines }) => lines).filter((line) => id(line.account) === account && line.type === "debit")
      .reduce((sum, { amount }) => sum + minor(amount), 0);
    const sourceCredit = minor(supplierLines[0].amount);
    const observed = { sourceCredit, discountDebit: debits(discount), paid: debits(paid) };
    observed.net = observed.sourceCredit - observed.discountDebit;
    if (discount.length > 1 || discount.length && !observed.discountDebit || paid.length && !observed.paid) findings.push("ambiguous-settlement-or-discount");
    if (observed.net !== expected.net || minor(row.grandTotal) !== expected.net || minor(row.totalAmount) !== expected.gross) findings.push("net-mismatch");
    if (observed.paid !== expected.paid) findings.push("initial-payment-mismatch");
    if (!row.discountPercent && expected.discount > 0 && sourceCredit === expected.net && observed.discountDebit === expected.discount) {
      findings.push("possible-fixed-double-deduction");
    }
    if (row.discountPercent > 0 && expected.discount > 0 && !row.discountAmount && minor(row.grandTotal) === expected.net) {
      findings.push("percentage-display-discrepancy");
    }
    if (row.accountingRuleVersion === PURCHASE_RULE && observed.sourceCredit !== expected.gross) findings.push("v2-gross-mismatch");
    if (!findings.length) findings.push("consistent");
    return { ...result, expected, observed, findings };
  } catch {
    return { ...result, findings: ["invalid-or-incomplete-export"] };
  }
}

// This diagnostic takes only an explicitly scoped export. It has no database or write access.
function diagnoseHistoricalPurchases({ tenantId, invoices, journals, returns = [] }) {
  const tenant = id(tenantId);
  if (!/^[a-f0-9]{24}$/.test(tenant) || ![invoices, journals, returns].every(Array.isArray)) throw new TypeError("A tenant-scoped export is required.");
  const linked = (rows, owner, reference, include) => {
    const index = new Map();
    for (const row of rows) {
      if (id(row[owner]) !== tenant || !include(row)) continue;
      for (const invoiceId of new Set(reference.map((key) => id(row[key])).filter(Boolean))) {
        const records = index.get(invoiceId) ?? [];
        records.push(row);
        index.set(invoiceId, records);
      }
    }
    return index;
  };
  const journalIndex = linked(journals, "createdBy", ["invoiceId", "referenceId"], ({ sourceType, originModule }) =>
    applicable.has(sourceType) && (sourceType !== "purchase_discount" || !originModule || originModule === "purchase_invoice"));
  const returnIndex = linked(returns, "createdBy", ["originalInvoiceId"], () => true);
  return invoices.filter(({ userId }) => id(userId) === tenant).map((row) =>
    assess(row, journalIndex.get(id(row._id)) ?? [], returnIndex.get(id(row._id)) ?? []));
}

module.exports = { diagnoseHistoricalPurchases };
