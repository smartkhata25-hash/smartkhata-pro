const test = require("node:test");
const assert = require("node:assert/strict");
const { allocateTradingAging } = require("../services/tradingAgingAllocation");

const asOfDate = "2026-12-24";
const entry = (_id, date, net, sourceType = "sale_invoice", referenceId = _id) =>
  ({ _id, date, net, sourceType, referenceId, billNo: _id });
const run = (entries, options = {}) => {
  const data = allocateTradingAging({ entries, asOfDate, ...options });
  assert.equal(data.summary.reconciliationDifference, 0);
  assert.equal(Object.values(data.summary.buckets).reduce((a, b) => a + b, 0), data.summary.totalOutstanding);
  return data;
};
const bills = [
  entry("opening", "2025-01-01", 10000, "opening_balance"),
  entry("101", "2025-12-24", 15000),
  entry("102", "2026-08-02", 10000),
  entry("103", "2026-09-01", 10000),
  entry("104", "2026-12-24", 5000),
];
const receipt = entry("receipt", "2026-12-24", -30000, "receive_payment");

test("opening and invoices share FIFO and retain actual Karachi calendar ages", () => {
  const { rows, summary } = run([receipt, ...bills].reverse());
  assert.deepEqual(rows.map(r => [r.billNo, r.invoiceDateKey, r.days, r.outstanding]), [
    ["102", "2026-08-02", 144, 5000],
    ["103", "2026-09-01", 114, 10000],
    ["104", "2026-12-24", 0, 5000],
  ]);
  assert.equal(rows[0].paidAdjusted, 5000);
  assert.equal(summary.authoritativeBalance, 20000);
  assert.equal(summary.totalOutstanding, 20000);
  assert.equal(run(bills).rows[1].days, 365);
  assert.equal(run([entry("a", "2026-12-24T19:00:00Z", 9)]).rows.length, 0);
});

test("linked receipt, discount and net refund stay on the named invoice", () => {
  const data = run([...bills, entry("p", asOfDate, -500, "receive_payment", "104"),
    entry("d", asOfDate, -100, "receive_payment_discount", "104"),
    entry("r", asOfDate, -1000, "refund_invoice"),
    entry("cash", asOfDate, 400, "refund_payment", "r")],
    { refunds: new Map([["r", { originalInvoiceId: "104" }]]) });
  assert.equal(data.rows[0].outstanding, 10000);
  assert.equal(data.rows.at(-1).outstanding, 3800);
});

test("advance carries forward and supplier payable remains separate", () => {
  const { summary } = run([entry("advance", "2026-01-01", -18000, "receive_payment"),
    bills[1], entry("purchase", asOfDate, -800, "purchase_invoice")], { role: "both" });
  assert.equal(summary.unappliedCredit, 3000);
  assert.equal(summary.payableBalance, 800);
  assert.equal(summary.authoritativeBalance, -3800);
});

test("dated reversal restores the original bills only when effective", () => {
  const entries = [...bills, receipt, { ...entry("void", "2026-12-25", 30000, "reversal"), reversalOf: "receipt" }];
  assert.equal(run(entries).summary.totalOutstanding, 20000);
  assert.equal(run(entries, { asOfDate: "2026-12-25" }).summary.totalOutstanding, 50000);
});

test("historical report retains the correct invoice revision", () => {
  const dates = { updatedAt: "2026-12-26", createdAt: "2026-12-01" };
  const entries = [{ ...bills[1], ...dates, isDeleted: true },
    { ...entry("edit", bills[1].date, 123, "sale_invoice", "101"), createdAt: dates.updatedAt }];
  assert.equal(run(entries).summary.totalOutstanding, 15000);
  assert.equal(run(entries, { asOfDate: "2026-12-27" }).summary.totalOutstanding, 123);
});

test("owner-scoped journal lines feed customer, party, report and both print sizes", async t => {
  const { Types } = require("mongoose");
  const owner = new Types.ObjectId();
  const account = new Types.ObjectId();
  const entity = { _id: new Types.ObjectId(), name: "Fixture", account, role: "both" };
  const service = require("../services/billWiseAgingService");
  const query = values => ({
    select() { return this; },
    sort() { return this; },
    lean() { return values; },
  });
  for (const [model, method, ownerKey, value] of [
    ["Customer", "findOne", "createdBy", entity],
    ["Customer", "find", "createdBy", [entity]],
    ["Party", "findOne", "userId", entity],
    ["Account", "find", "userId", [{ _id: account }]],
    ["Invoice", "find", "createdBy", []],
  ]) {
    t.mock.method(require("../models/" + model), method, filter => {
      assert.equal(String(filter[ownerKey]), String(owner));
      assert.ok(filter.$and.some(part => part.$or.some(condition => condition.moduleScope?.$in?.includes("trading"))));
      return query(String(filter[ownerKey]) === String(owner) ? value : null);
    });
  }
  t.mock.method(require("../models/JournalEntry"), "find", filter => {
    assert.equal(String(filter.createdBy), String(owner));
    assert.deepEqual(filter["lines.account"].$in, [account]);
    assert.ok(filter.$nor.length);
    assert.ok(filter.$and.length);
    const entries = [...bills, receipt].map(item => ({
      ...item, referenceId: new Types.ObjectId(),
      lines: [{ account, type: item.net > 0 ? "debit" : "credit", amount: Math.abs(item.net) },
        { account: new Types.ObjectId(), type: "debit", amount: 99999 }],
    }));
    return query({ cursor: () => entries });
  });
  const options = { userId: owner, entityId: entity._id, asOfDate };
  const aging = await service.getTradingCustomerAging(options);
  assert.equal(aging[0].total, 20000);
  assert.equal(aging[0].aging.oldest, 15000);
  const header = { companyName: "Test & Co" };
  for (const entityType of ["customer", "party"]) {
    const agingData = await service.getBillWiseReceivableAging({ ...options, entityType });
    assert.equal(agingData.summary.totalOutstanding, aging[0].total);
    assert.equal(agingData.summary.authoritativeBalance, 20000);
    for (const size of ["A4", "A5"]) {
      const detail = require("../templates/billWiseAgingLedgerTemplate")(
        require("../services/billWiseAgingPrintBuilder")({ agingData, header, lang: "ur" }), size);
      const overall = require("../templates/agingReportTemplate")(
        require("../services/agingPrintBuilder")({ aging, asOfDate, header, lang: "en" }), size);
      for (const html of [detail, overall]) {
        assert.ok(html.includes("Test &amp; Co"));
        assert.ok(html.includes("Fixture"));
        assert.ok(html.includes("20,000"));
        assert.ok(html.includes("24/12/2026"));
        assert.ok(html.includes(size));
        assert.doesNotMatch(html, /undefined|NaN/);
      }
      assert.ok(detail.includes("144"));
      assert.ok(detail.includes("02/08/2026"));
      assert.ok(detail.includes('dir="rtl"'));
    }
  }
  await assert.rejects(service.getBillWiseReceivableAging({ ...options, entityType: "customer", userId: "invalid" }),
    { statusCode: 401 });
});

test("missing linked bill and unmatched reversal remain traceable without reducing another bill", () => {
  const receipt = { ...entry("payment", asOfDate, -700, "receive_payment"), invoiceId: "absent" };
  const reversal = { ...entry("inverse", asOfDate, -200, "reversal"), reversalOf: "missing" };
  const { rows, issues, summary } = run([bills[0], receipt, reversal]);
  assert.equal(rows[0].outstanding, 10000);
  assert.equal(summary.unappliedCredit, 700);
  assert.equal(summary.unresolvedBalance, -200);
  assert.equal(summary.authoritativeBalance, 9100);
  assert.equal(issues.length, 2);
});

test("supplier opening, sales and bucket boundaries reconcile separately", () => {
  const entries = [0, 30, 31, 60, 61, 90, 91].map(days =>
    entry(String(days), new Date(Date.parse(asOfDate) - days * 86400000), 10));
  const { summary } = run([...entries, entry("supplier", asOfDate, -40, "opening_refund_invoice")],
    { role: "supplier" });
  assert.deepEqual(Object.values(summary.buckets), [20, 20, 20, 10]);
  assert.equal(summary.payableBalance, 40);
  assert.equal(summary.authoritativeBalance, 30);
});
