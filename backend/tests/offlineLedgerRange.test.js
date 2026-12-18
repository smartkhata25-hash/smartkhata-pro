// Offline ledgers (customers, suppliers, parties, accounts): date boundaries never present partial history as complete.
const test = require("node:test");
const assert = require("node:assert/strict");
const { journalLedger } = require("../../electron/tradingProvisionalClient");
const { getBusinessDateKey } = require("../utils/businessDate");

const copyAt = Date.parse("2026-12-10T06:00:00Z");
const copyDay = getBusinessDateKey(new Date(copyAt));
const ACCOUNT = "a".repeat(24);
const entry = (n, date, type, amount) => ({ draft: { commandId: "c" + n, businessDate: date, localSequence: n, type: "sale.create" },
  invoice: { source: { number: "P-" + n } }, journal: [{ kind: "sale_invoice", lines: [{ account: ACCOUNT, type, amount }] }] });
const batch = { baselineAsOf: copyAt, entries: [entry(1, "2026-12-10", "debit", 30), entry(2, "2026-12-12", "credit", 10), entry(3, "2026-12-14", "debit", 5)] };
const debitAccount = { normalBalance: "debit", balance: 125 };
const carried = { balance: 100 };

test("the verified carried balance opens the full offline ledger and running balances reconcile", () => {
  const result = journalLedger(batch, ACCOUNT, debitAccount, carried, { from: "", through: "" });
  assert.equal(result.openingBalance, 100);
  assert.equal(result.coverageFrom, copyDay);
  assert.deepEqual(result.ledger.map(({ balance }) => balance), [130, 120, 125]);
});

test("a start date inside the offline period carries earlier local entries into the opening balance", () => {
  const result = journalLedger(batch, ACCOUNT, debitAccount, carried, { from: "2026-12-12", through: "2026-12-12" });
  assert.equal(result.openingBalance, 130);
  assert.deepEqual(result.ledger.map(({ billNo, balance }) => [billNo, balance]), [["P-2", 120]]);
});

test("ranges that start or end before the verified copy are refused, not shown as complete", () => {
  for (const range of [{ from: "2026-12-01", through: "" }, { from: "2026-12-01", through: "2026-12-14" }, { from: "", through: "2026-12-09" }]) {
    assert.throws(() => journalLedger(batch, ACCOUNT, debitAccount, carried, range), { code: "LEDGER_BEFORE_OFFLINE_COPY" });
  }
});

test("a reversed date range is refused", () => {
  assert.throws(() => journalLedger(batch, ACCOUNT, debitAccount, carried, { from: "2026-12-14", through: "2026-12-12" }), { code: "INVALID_DATE_RANGE" });
});

test("credit-normal ledgers (suppliers) keep their direction and an unreconciled ledger is refused", () => {
  const supplier = journalLedger(batch, ACCOUNT, { normalBalance: "credit", balance: 75 }, carried, { from: "", through: "" });
  assert.deepEqual(supplier.ledger.map(({ balance }) => balance), [70, 80, 75]);
  assert.throws(() => journalLedger(batch, ACCOUNT, { normalBalance: "debit", balance: 126 }, carried, { from: "", through: "" }),
    { code: "FINANCIAL_STATE_UNAVAILABLE" });
});
