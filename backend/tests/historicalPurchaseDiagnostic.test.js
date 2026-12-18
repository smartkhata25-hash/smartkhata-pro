const { test } = require("node:test");
const assert = require("node:assert/strict");
const { diagnoseHistoricalPurchases } = require("../services/historicalPurchaseDiagnostic");
const { PURCHASE_RULE } = require("../utils/purchaseAccounting");

test("historical purchase diagnostic uses exported evidence without mutating sources or mixing tenants and settlements", () => {
  const tenantId = "100000000000000000000001";
  const outsider = "100000000000000000000002";
  const invoice = (id, changes = {}) => ({ _id: id, userId: tenantId, items: [{ quantity: 2, price: 60 }],
    discountAmount: 10, totalAmount: 120, grandTotal: 110, paidAmount: 0, ...changes });
  const entry = (id, invoiceId, sourceType, amount, from, to, changes = {}) => ({ _id: id, createdBy: tenantId, invoiceId, sourceType,
    lines: [{ account: from, type: "debit", amount }, { account: to, type: "credit", amount }], ...changes });
  const input = { tenantId, invoices: [
    invoice("legacy"), invoice("percent", { discountPercent: 10, discountAmount: 0, grandTotal: 108 }),
    invoice("corrected", { accountingRuleVersion: PURCHASE_RULE }), invoice("elsewhere", { userId: outsider }),
  ], journals: [
    entry("legacy-posted", "legacy", "purchase_invoice", 110, "inventory", "supplier"),
    entry("legacy-extra-discount", "legacy", "purchase_discount", 10, "supplier", "discount"),
    entry("legacy-pay-bill", "legacy", "pay_bill", 20, "supplier", "cash"),
    entry("other-tenant", "legacy", "purchase_discount", 75, "supplier", "discount", { createdBy: outsider }),
    entry("percent-posted", "percent", "purchase_invoice", 108, "inventory", "supplier"),
    entry("corrected-posted", "corrected", "purchase_invoice", 120, "inventory", "supplier"),
    entry("corrected-discount", "corrected", "purchase_discount", 10, "supplier", "discount", { originModule: "purchase_invoice" }),
  ] };
  const original = JSON.stringify(input);
  const findings = diagnoseHistoricalPurchases(input);
  assert.equal(JSON.stringify(input), original);
  assert.equal(findings.length, 3);
  assert.deepEqual(findings[0].journalIds, ["legacy-posted", "legacy-extra-discount"]);
  assert.equal(findings[0].observed.net, 10000);
  assert.deepEqual(findings[0].findings, ["net-mismatch", "possible-fixed-double-deduction"]);
  assert.deepEqual(findings[1].findings, ["percentage-display-discrepancy"]);
  assert.deepEqual(findings[2].findings, ["consistent"]);
});
