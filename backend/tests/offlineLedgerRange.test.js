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

// Downloaded history rows: [id, date, time, billNo, description, sourceType, originModule, label, debitCents, creditCents, payment, invoiceId, model, referenceId]
const row = (id, date, bill, debit, credit) => [id, date, "10:00", bill, "Historic " + bill, "sale_invoice", "", "Sale Invoice", debit, credit, "-", null, null, null];
const history = { rows: [row("h1", "2026-11-02T07:00:00.000Z", "1001", 6000, 0), row("h2", "2026-11-20T07:00:00.000Z", "RCV-1650", 0, 1000),
  row("h3", "2026-12-05T07:00:00.000Z", "1002", 5000, 0)], debit: 11000, credit: 1000 };

test("complete downloaded history shows old entries and new offline entries together with running balances", () => {
  const result = journalLedger(batch, ACCOUNT, debitAccount, carried, { from: "", through: "" }, history);
  assert.equal(result.historyComplete, true);
  assert.equal(result.openingBalance, 0);
  assert.deepEqual(result.ledger.map(({ billNo, balance }) => [billNo, balance]),
    [["1001", 60], ["RCV-1650", 50], ["1002", 100], ["P-1", 130], ["P-2", 120], ["P-3", 125]]);
  assert.equal(result.ledger[0].description, "Historic 1001");
  assert.equal(new Set(result.ledger.map(({ _id }) => _id)).size, result.ledger.length);
});

test("history allows ranges before the offline copy and folds earlier rows into the opening balance", () => {
  const result = journalLedger(batch, ACCOUNT, debitAccount, carried, { from: "2026-11-15", through: "2026-12-06" }, history);
  assert.equal(result.openingBalance, 60);
  assert.deepEqual(result.ledger.map(({ billNo, balance }) => [billNo, balance]), [["RCV-1650", 50], ["1002", 100]]);
  assert.equal(journalLedger(batch, ACCOUNT, { normalBalance: "credit", balance: 75 }, carried, { from: "", through: "" }, history).historyComplete, false);
});

test("history that does not reconcile with the verified balance is not used and is never presented as complete", () => {
  const stale = { ...history, rows: [row("h1", "2026-11-02T07:00:00.000Z", "1001", 6100, 0), ...history.rows.slice(1)] };
  const result = journalLedger(batch, ACCOUNT, debitAccount, carried, { from: "", through: "" }, stale);
  assert.equal(result.historyComplete, false);
  assert.equal(result.coverageFrom, copyDay);
  assert.deepEqual(result.ledger.map(({ balance }) => balance), [130, 120, 125]);
  assert.throws(() => journalLedger(batch, ACCOUNT, debitAccount, carried, { from: "2026-11-01", through: "" }, stale), { code: "LEDGER_BEFORE_OFFLINE_COPY" });
});

// A reversal entry: hidden by the online party ledger, counted by the account balance.
const reversal = () => { const r = row("h4", "2026-12-06T07:00:00.000Z", "REV-1", 0, 700); r[5] = "reversal"; return r; };
const withReversal = { rows: [...history.rows, reversal()], debit: 11000, credit: 1700 };

test("reversal entries: the presentation that adds up to the verified balance is shown, otherwise the history is incomplete", () => {
  // The verified balance counts the reversal (100 - 7 = 93): a party ledger must then show it rather than a list that does not add up.
  const shown = journalLedger(batch, ACCOUNT, { normalBalance: "debit", balance: 118 }, { balance: 93 }, { from: "", through: "" }, withReversal);
  assert.equal(shown.historyComplete, true);
  assert.ok(shown.ledger.some(({ billNo }) => billNo === "REV-1"));
  assert.equal(shown.ledger.at(-1).balance, 118);
  // The verified balance excludes the reversal (the online party presentation): it stays hidden and the ledger still closes.
  const hidden = journalLedger(batch, ACCOUNT, debitAccount, carried, { from: "", through: "" }, withReversal);
  assert.equal(hidden.historyComplete, true);
  assert.ok(!hidden.ledger.some(({ billNo }) => billNo === "REV-1"));
  // Cash and bank ledgers show every posted entry when that is what adds up.
  const account = journalLedger(batch, ACCOUNT, { normalBalance: "debit", balance: 118 }, { balance: 93 }, { from: "", through: "" }, withReversal, true);
  assert.ok(account.ledger.some(({ billNo }) => billNo === "REV-1"));
  // Neither presentation adds up: never presented as complete.
  assert.equal(journalLedger(batch, ACCOUNT, { normalBalance: "debit", balance: 75 }, { balance: 50 }, { from: "", through: "" }, withReversal).historyComplete, false);
});

test("an account opened on this computer shows exactly its local entries for any date range", () => {
  const fresh = { baselineAsOf: copyAt, entries: [entry(1, "2026-12-10", "debit", 30), entry(2, "2026-12-12", "credit", 10)] };
  const created = journalLedger(fresh, ACCOUNT, { normalBalance: "debit", balance: 20 }, undefined, { from: "2026-01-01", through: "" }, undefined);
  assert.equal(created.historyComplete, true);
  assert.equal(created.coverageFrom, null);
  assert.equal(created.openingBalance, 0);
  assert.deepEqual(created.ledger.map(({ billNo, balance }) => [billNo, balance]), [["P-1", 30], ["P-2", 20]]);
  assert.throws(() => journalLedger(fresh, ACCOUNT, { normalBalance: "debit", balance: 99 }, undefined, { from: "", through: "" }),
    { code: "FINANCIAL_STATE_UNAVAILABLE" });
});

