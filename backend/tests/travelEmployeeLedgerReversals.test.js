const test = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const sift = require("sift").default;
const Employee = require("../models/Employee");
const EmployeeAdvanceLoan = require("../models/EmployeeAdvanceLoan");
const JournalEntry = require("../models/JournalEntry");
const { getEmployeeLedger, getEmployeeFinancialSummary } = require("../services/employee/employeeAccountingService");

const id = () => new Types.ObjectId();
const serialized = (value) => JSON.parse(JSON.stringify(value));
const matches = (filter, row) => sift(serialized(filter))(serialized(row));
const account = id();
const journal = (fields) => ({ _id: id(), isDeleted: false, isReversed: false, isReversal: false, date: new Date("2026-12-10"), time: "10:00",
  originModule: "travel_employee_salary", lines: [], ...fields });
const effect = (type, amount) => [{ account, type, amount }, { account: id(), type: type === "credit" ? "debit" : "credit", amount }];
const reversalOf = (original, fields = {}) => journal({ sourceType: "reversal", isReversal: true, reversalOf: original._id,
  description: "Reversal of travel entry", lines: original.lines.map((line) => ({ ...line, type: line.type === "debit" ? "credit" : "debit" })), ...fields });

// The Travel ledger, print and PDF all read this one function.
const ledgerFor = async (t, rows, moduleScope = "travel", outside = []) => {
  const employee = { _id: id(), userId: id(), moduleScope, account, toObject() { return { _id: this._id, name: "Ali", account }; } };
  t.mock.method(Employee, "findOne", async () => employee);
  t.mock.method(JournalEntry, "find", (filter) => {
    const result = filter._id ? outside.filter((row) => matches({ _id: filter._id }, row)) : rows;
    const chain = { sort: () => chain, select: () => chain, lean: async () => result };
    return chain;
  });
  return getEmployeeLedger({ userId: String(employee.userId), moduleScope, employeeId: String(employee._id) });
};
const noReversal = (ledger) => ledger.rows.every((row) => row.transactionType !== "reversal" && row.sourceType !== "reversal" && !/reversal/i.test(row.description));

test("a fully cancelled original and its reversal disappear while balances stay exact", async (t) => {
  const opening = journal({ description: "Opening", date: new Date("2026-12-01"), lines: effect("credit", 2000) });
  const mistaken = journal({ description: "Mistaken advance", isReversed: true, date: new Date("2026-12-05"), lines: effect("debit", 700) });
  const genuine = journal({ description: "Real salary", date: new Date("2026-12-09"), lines: effect("credit", 3000) });
  const rows = [opening, mistaken, reversalOf(mistaken, { date: new Date("2026-12-06") }), genuine];
  const ledger = await ledgerFor(t, rows);
  assert.deepEqual(ledger.rows.map((row) => row.description), ["Opening", "Real salary"]);
  assert.deepEqual(ledger.rows.map((row) => row.balance), [2000, 5000]);
  assert.equal(ledger.totals.closingBalance, 5000);
  assert.equal(ledger.totals.closingBalance, (await ledgerFor(t, rows, "trading")).totals.closingBalance);
  assert.ok(noReversal(ledger));
});

test("a partially reversed original is shown once at its net amount", async (t) => {
  const partial = journal({ description: "Advance", isReversed: true, lines: effect("debit", 900) });
  const ledger = await ledgerFor(t, [partial, reversalOf(partial, { lines: effect("credit", 400) })]);
  assert.equal(ledger.rows.length, 1);
  assert.equal(ledger.rows[0].description, "Advance");
  assert.equal(ledger.rows[0].debit, 500);
  assert.equal(ledger.totals.closingBalance, -500);
});

test("a reversal whose original is outside the date range never shows as a reversal but keeps its real effect", async (t) => {
  const earlier = journal({ description: "Mistaken advance", isReversed: true, date: new Date("2026-11-20"), sourceType: "travel_advance", lines: effect("debit", 700) });
  const reversal = reversalOf(earlier, { date: new Date("2026-12-06") });
  const genuine = journal({ description: "Real salary", date: new Date("2026-12-09"), lines: effect("credit", 3000) });
  const ledger = await ledgerFor(t, [reversal, genuine], "travel", [earlier]);
  assert.equal(ledger.rows.length, 2);
  assert.equal(ledger.rows[0].description, "Mistaken advance");
  assert.equal(ledger.rows[0].transactionType, "adjustment");
  assert.equal(ledger.rows[0].credit, 700);
  assert.equal(ledger.totals.closingBalance, 3700);
  assert.ok(noReversal(ledger));
});

test("an unmatched reversal keeps its balance effect as a neutral adjustment, never as a reversal", async (t) => {
  const orphan = reversalOf(journal({ lines: effect("debit", 300) }), { reversalOf: id() });
  const ledger = await ledgerFor(t, [orphan]);
  assert.equal(ledger.rows.length, 1);
  assert.equal(ledger.rows[0].description, "Adjustment");
  assert.equal(ledger.rows[0].credit, 300);
  assert.equal(ledger.totals.closingBalance, 300);
  assert.ok(noReversal(ledger));
});

test("an inactive Travel employee keeps its outstanding balance in the unfiltered company summary", async (t) => {
  const tenant = id();
  const active = { _id: id(), userId: tenant, moduleScope: "travel", account: id(), status: "active", isDeleted: false };
  const inactive = { _id: id(), userId: tenant, moduleScope: "travel", account: id(), status: "inactive", isDeleted: true };
  const credit = new Map([[String(active._id), 1000], [String(inactive._id), 4500]]);
  t.mock.method(Employee, "find", (filter) => ({ select: async () => [active, inactive].filter((row) => matches(filter, row)) }));
  t.mock.method(JournalEntry, "aggregate", async () => [active, inactive].map((row) => ({ _id: row._id, totalDebit: 0, totalCredit: credit.get(String(row._id)) })));
  t.mock.method(EmployeeAdvanceLoan, "aggregate", async () => []);
  const summary = await getEmployeeFinancialSummary({ userId: tenant, moduleScope: "travel" });
  assert.equal(summary.employeeCount, 2);
  assert.equal(summary.totalPayable, 5500);
});
