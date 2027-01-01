const test = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const sift = require("sift").default;
const Employee = require("../models/Employee");
const EmployeePayroll = require("../models/EmployeePayroll");
const EmployeeAdvanceLoan = require("../models/EmployeeAdvanceLoan");
const JournalEntry = require("../models/JournalEntry");
const Account = require("../models/Account");
const Expense = require("../models/Expense");
const WeavingSalesInvoice = require("../models/WeavingSalesInvoice");
const WeavingPurchaseInvoice = require("../models/WeavingPurchaseInvoice");
const accountController = require("../controllers/accountController");
const report = require("../services/weaving/weavingOperationalReportService");
const costing = require("../services/weaving/weavingCostingService");
const { getEmployeeFinancialSummary } = require("../services/employee/employeeAccountingService");

const id = () => new Types.ObjectId();
const serialized = (value) => JSON.parse(JSON.stringify(value));
const matches = (filter, row) => sift(serialized(filter))(serialized(row));
const findFixture = (rows) => {
  const query = { select: () => query, populate: () => query, sort: () => query, lean: async () => rows };
  return query;
};

test("Weaving finance uses net employee ledger position and outstanding salary from every posted cycle", async (t) => {
  const tenant = id();
  const otherTenant = id();
  const employee = { _id: id(), userId: tenant, moduleScope: "weaving", account: id() };
  const recoverableEmployee = { _id: id(), userId: tenant, moduleScope: "weaving", account: id() };
  const employees = [employee, recoverableEmployee,
    { _id: id(), userId: otherTenant, moduleScope: "weaving", account: id() },
    { _id: id(), userId: tenant, moduleScope: "trading", account: id() }];
  const journalEntries = [
    { employeeId: recoverableEmployee._id, originModule: "weaving_employee_loan", lines: [{ account: recoverableEmployee.account, type: "debit", amount: 350 }] },
    { employeeId: recoverableEmployee._id, originModule: "weaving_employee_advance", lines: [{ account: recoverableEmployee.account, type: "debit", amount: 100 }] },
    { employeeId: recoverableEmployee._id, originModule: "weaving_employee_loan_recovery", lines: [{ account: recoverableEmployee.account, type: "credit", amount: 120 }] },
    { employeeId: employee._id, originModule: "weaving_employee_salary", lines: [{ account: employee.account, type: "credit", amount: 650 }] },
    { employeeId: recoverableEmployee._id, createdBy: otherTenant, lines: [{ account: recoverableEmployee.account, type: "debit", amount: 900 }] },
  ].map((row) => ({ createdBy: tenant, originModule: "weaving_employee_advance", isDeleted: false, ...row }));

  t.mock.method(Employee, "find", (filter) => ({ select: async () => employees.filter((row) => matches(filter, row)) }));
  t.mock.method(JournalEntry, "aggregate", async (stages) => {
    const eligible = journalEntries.filter((row) => matches(stages[0].$match, row));
    return employees.map((row) => {
      const lines = eligible.filter((entry) => entry.employeeId.equals(row._id)).flatMap((entry) => entry.lines);
      return {
        _id: row._id,
        totalDebit: lines.filter((line) => line.type === "debit").reduce((sum, line) => sum + line.amount, 0),
        totalCredit: lines.filter((line) => line.type === "credit").reduce((sum, line) => sum + line.amount, 0),
      };
    });
  });
  t.mock.method(EmployeeAdvanceLoan, "aggregate", async (stages) => {
    assert.equal(String(stages[0].$match.userId), String(tenant));
    assert.equal(stages[0].$match.moduleScope, "weaving");
    return [{ _id: "loan", outstanding: 230 }, { _id: "advance", outstanding: 100 }];
  });

  function payroll(periodKey, remainingDue, changes = {}, journalChanges = {}) {
    const row = {
      _id: id(), journalEntryId: id(), userId: tenant, employeeId: employee._id,
      moduleScope: "weaving", periodKey, status: "posted", remainingDue, ...changes,
    };
    const journal = {
      _id: row.journalEntryId, createdBy: row.userId, moduleScope: row.moduleScope,
      referenceId: row._id, employeeId: row.employeeId,
      originModule: "weaving_employee_salary", ...journalChanges,
    };
    return { row, journal };
  }
  const payrollFixtures = [
    payroll("2026-10-H1", 250, { status: "partially_paid" }),
    payroll("2026-11-H2", 400, { status: "finalized" }),
    payroll("2026-12-H1", 500, { status: "draft" }),
    payroll("2026-12-H1", 600, { status: "void" }),
    payroll("2026-12-H1", 700, { isDeleted: true }),
    payroll("2026-12-H1", 800, {}, { isReversed: true }),
    payroll("2026-12-H1", 900, {}, { isReversal: true }),
    payroll("2026-12-H1", 1000, { journalEntryId: null }),
    payroll("2026-12-H1", 1100, { userId: otherTenant }),
    payroll("2026-12-H1", 1200, { moduleScope: "travel" }),
    payroll("2026-12-H1", 1300, {}, { createdBy: otherTenant }),
    payroll("2026-12-H1", 1400, {}, { referenceId: id() }),
  ];
  t.mock.method(EmployeePayroll, "aggregate", async (stages) => {
    assert.equal(stages[0].$match.salaryDate, undefined);
    const join = stages[1].$lookup;
    assert.equal(join.from, JournalEntry.collection.name);
    assert.equal(join.localField, "journalEntryId");
    assert.equal(join.foreignField, "_id");
    const { $expr, ...journalFilter } = join.pipeline[0].$match;
    assert.deepEqual($expr, {
      $and: [{ $eq: ["$referenceId", "$$payrollId"] }, { $eq: ["$employeeId", "$$employeeId"] }],
    });
    const eligible = payrollFixtures.filter(({ row, journal }) =>
      matches(stages[0].$match, row) && matches(journalFilter, journal) &&
      journal.referenceId.equals(row._id) && journal.employeeId.equals(row.employeeId));
    assert.deepEqual(stages.at(-1).$group.outstanding, { $sum: "$remainingDue" });
    return [{ outstanding: eligible.reduce((sum, { row }) => sum + row.remainingDue, 0) }];
  });

  const result = await getEmployeeFinancialSummary({ userId: tenant, moduleScope: "weaving", includeSalaryDue: true });
  assert.deepEqual(result, {
    employeeCount: 2, totalPayable: 650, totalRecoverable: 330, netPosition: 320,
    advanceOutstanding: 100, loanOutstanding: 230, salaryDue: 650,
  });
  assert.equal((await getEmployeeFinancialSummary({ userId: tenant, moduleScope: "weaving" })).salaryDue, undefined);
  assert.equal(EmployeePayroll.aggregate.mock.callCount(), 1);
});

test("Weaving account API returns cumulative opening and movement balances in tenant scope", async (t) => {
  const tenant = id();
  const otherTenant = id();
  const cash = { _id: id(), userId: tenant, moduleScope: "weaving", category: "cash", normalBalance: "debit" };
  const bank = { _id: id(), userId: tenant, moduleScope: "shared", category: "bank", normalBalance: "debit" };
  const accounts = [cash, bank, { ...cash, _id: id(), userId: otherTenant }, { ...cash, _id: id(), moduleScope: "travel" }];
  t.mock.method(Account, "find", (filter) => ({
    sort: async () => accounts.filter((account) => matches(filter, account)),
  }));
  const journal = (account, amount, changes = {}) => ({
    createdBy: tenant, moduleScope: "weaving", isDeleted: false, date: "2026-12-02",
    lines: [{ account: account._id, amount, type: "debit" }], ...changes,
  });
  const journals = [
    journal(cash, 800, { date: "2026-07-01", referenceId: cash._id, originModule: "weaving_account_opening_balance", sourceType: "opening_balance" }),
    journal(cash, 65),
    journal(bank, 900, { date: "2026-09-05" }),
    journal(bank, 100),
    journal(bank, 700, { moduleScope: "travel" }),
    journal(cash, 300, { createdBy: otherTenant }),
  ];
  t.mock.method(JournalEntry, "find", (filter) => findFixture(journals.filter((row) => matches(filter, row))));
  t.mock.method(JournalEntry, "aggregate", async (stages) => {
    assert.equal(stages[0].$match.date, undefined);
    const totals = (scopeFilter) => {
      const lines = journals.filter((row) => matches(stages[0].$match, row) && matches(scopeFilter, row))
        .flatMap((row) => row.lines);
      return [cash, bank].map((account) => ({
        _id: account._id,
        debit: lines.filter((line) => line.account.equals(account._id)).reduce((sum, line) => sum + line.amount, 0),
        credit: 0,
      }));
    };
    return [{ scoped: totals(stages.at(-1).$facet.scoped[0].$match), company: totals({}) }];
  });
  const response = { status: (status) => { response.code = status; return response; },
    json: (rows) => { response.rows = rows; } };
  await accountController.getAccounts({
    user: { id: tenant, enabledModules: { weaving: true } },
    query: { moduleScope: "weaving" },
  }, response);
  assert.equal(response.code, 200);
  assert.deepEqual(response.rows.map((row) => row.category), ["cash", "bank"]);
  assert.equal(response.rows[0].balance, 865);
  assert.equal(response.rows[0].manualOpeningBalance, 800);
  assert.equal(response.rows[1].balance, 1000);
  assert.equal(response.rows[1].actualBalance, 1700);
});

test("dashboard uses the Profit report period and keeps sales and purchases monthly", async (t) => {
  const tenant = id();
  const { from } = report._test.resolveRange({ preset: "this_month" });
  const sale = {
    _id: id(), userId: tenant, invoiceDate: from, status: "posted", saleNature: "fabric",
    grandTotal: 900, subtotal: 900, paidAmount: 0, balanceDue: 900,
  };
  const sales = [sale, { ...sale, _id: id(), invoiceDate: "2000-01-01" },
    { ...sale, _id: id(), userId: id() }, { ...sale, _id: id(), status: "draft" }];
  const purchase = { userId: tenant, purchaseDate: from, grandTotal: 500, status: "posted", purchaseType: "yarn", yarnSource: "own" };
  const purchases = [purchase, { ...purchase, purchaseDate: "2000-01-01" }, { ...purchase, yarnSource: "party" }];
  t.mock.method(WeavingSalesInvoice, "find", (filter) => findFixture(sales.filter((row) => matches(filter, row))));
  t.mock.method(WeavingPurchaseInvoice, "find", (filter) => findFixture(purchases.filter((row) => matches(filter, row))));
  t.mock.method(JournalEntry, "find", () => findFixture([]));
  t.mock.method(Expense, "find", (filter) => {
    assert.equal(filter.moduleScope, "weaving");
    return findFixture([{ amount: 100 }]);
  });
  let costStatus = "complete";
  t.mock.method(costing, "getSalesCosting", async (userId, range) => {
    assert.equal(String(userId), String(tenant));
    assert.equal(range.from, from);
    return { run: {}, rows: [{ entityId: sale._id, costStatus, components: { material: 350, total: 350 } }] };
  });

  const options = { canViewProduction: false, canViewReady: false, canViewRejection: false };
  const dashboard = await report.getDashboard(tenant, options);
  const profit = await report.getProfit(tenant, { preset: "this_month", scope: "combined" });
  assert.equal(dashboard.salesRevenue, 900);
  assert.equal(dashboard.purchaseTotal, 500);
  assert.equal(dashboard.netProfit, profit.netProfit);
  assert.equal(dashboard.netProfit, 450);
  costStatus = "partial";
  const partial = await report.getDashboard(tenant, options);
  assert.equal(partial.profitStatus, "partial");
  assert.equal(partial.netProfit, null);
});
