import { createWeavingOverviewStore, weavingMutationSources } from './weavingOverviewData';
import { formatOverviewYarnWeight, getDashboardMetrics, getRightPanelMetrics } from './weavingOverviewMetrics';

const flush = async () => {
  jest.advanceTimersByTime(60);
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

test('shares reads, discards a superseded response, and refreshes both subscribers together', async () => {
  jest.useFakeTimers();
  try {
    let finishOldEmployeeRead;
    const employee = jest.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { finishOldEmployeeRead = resolve; }))
      .mockResolvedValue({ totalRecoverable: 900, salaryDue: 1800 });
    const operations = jest.fn().mockResolvedValue({ salesRevenue: 4000 });
    const accounts = jest.fn().mockResolvedValue([]);
    const sizing = jest.fn().mockRejectedValue(new Error('Unavailable'));
    const store = createWeavingOverviewStore({ employee, operations, accounts, sizing });
    const closeDashboard = store.observe(['employee', 'operations']);
    const closePanel = store.observe(['employee', 'operations', 'accounts', 'sizing']);
    await flush();
    expect(employee).toHaveBeenCalledTimes(1);
    expect(operations).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().sizing).toBeNull();

    store.invalidate(['employee', 'employee']);
    finishOldEmployeeRead({ totalRecoverable: 12 });
    await flush();
    await flush();
    expect(employee).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().employee.totalRecoverable).toBe(900);
    expect(accounts).toHaveBeenCalledTimes(1);
    expect(operations).toHaveBeenCalledTimes(1);

    store.invalidate();
    await flush();
    expect(operations).toHaveBeenCalledTimes(2);
    expect(accounts).toHaveBeenCalledTimes(2);
    expect(employee).toHaveBeenCalledTimes(3);
    closeDashboard();
    closePanel();
  } finally {
    jest.useRealTimers();
  }
});

test.each([
  ['/api/weaving/commercial/purchases/id/void', 'yarn'],
  ['/api/weaving/sales/invoices/id/post', 'operations'],
  ['/api/weaving/commercial/payments/id', 'outstanding'],
  ['/api/weaving/employees/advances/id/recover', 'employee'],
  ['/api/weaving/employees/payroll/id/finalize', 'employee'],
  ['/api/weaving/employees/payroll/id/pay', 'accounts'],
  ['/api/weaving/commercial/sizing/receipts', 'sizing'],
  ['/api/weaving/yarn-stock/weft-consumption', 'yarn'],
  ['/api/weaving/folding/aggregate', 'operations'],
  ['/api/weaving/folding/entries', 'fabric'],
  ['/api/expense/id', 'operations'],
  ['/api/accounts/transfer', 'accounts'],
])('invalidates the affected Weaving metrics for %s', (url, key) => {
  expect(weavingMutationSources({ url, method: 'post', params: { moduleScope: 'weaving' } })).toContain(key);
});

test('read-only, precheck and other module calls leave Weaving data alone', () => {
  expect(weavingMutationSources({ url: '/api/accounts/transfer', method: 'post', data: '{"moduleScope":"travel"}' })).toEqual([]);
  expect(weavingMutationSources({ url: '/api/travel/employees/payroll/id/pay', method: 'post' })).toEqual([]);
  expect(weavingMutationSources({ url: '/api/weaving/employees/payroll/range/precheck', method: 'post' })).toEqual([]);
  expect(weavingMutationSources({ url: '/api/weaving/reports/dashboard', method: 'get' })).toEqual([]);
});

test('reconciles balance totals once and keeps genuine zero separate from unavailable sources', () => {
  const permissions = { useParties: true, useEmployees: true };
  const worker = { totalRecoverable: 120, totalPayable: 400, salaryDue: 500, loanOutstanding: 120 };
  const outstanding = { receivables: [{ _id: 'party-1', balance: 60 }], payables: [{ _id: 'party-2', balance: 200 }] };
  const data = {
    employee: worker, outstanding,
    accounts: [{ category: 'cash', balance: 865, actualBalance: 9999, manualOpeningBalance: 800 },
      { category: 'bank', balance: 2000, manualOpeningBalance: 2000 }],
    sizing: [{ balanceKg: 0.1112 }, { balanceKg: 1.546 }],
    fabric: { totals: { meter: 70, than: 3, kg: 0, hasRecordedKg: false } },
  };
  const panel = getRightPanelMetrics(data, permissions);
  expect(panel).toMatchObject({ receivable: 180, payable: 600, salaryDue: 500,
    cashInHand: 865, bankBalance: 2000, fabricStockMeter: { meter: 70, than: 3, kg: null } });
  expect(panel.sizingStockKg).toBeCloseTo(1.6572, 8);
  expect(panel.receivableDetails).toHaveLength(2);
  expect(getRightPanelMetrics({ ...data, employee: null }, permissions).receivable).toBeNull();
  expect(getRightPanelMetrics({ accounts: [] }, permissions).cashInHand).toBe(0);
  expect(getRightPanelMetrics({ accounts: [{ category: 'bank' }] }, permissions).bankBalance).toBeNull();
  expect(getDashboardMetrics({ employee: worker }).employeeFinanceOutstanding).toBe(120);
  expect(getDashboardMetrics({ operations: { salesRevenue: 0, profitStatus: 'partial' } }))
    .toMatchObject({ salesRevenue: 0, purchaseTotal: null, netProfit: { status: 'partial', amount: null } });
});

test('converts the authoritative total without rounding the source quantity', () => {
  expect(formatOverviewYarnWeight(45.359237)).toEqual({ primary: '100 LBS', secondary: '45.36 KG' });
  expect(formatOverviewYarnWeight(0)).toEqual({ primary: '0 LBS', secondary: '0 KG' });
  expect(formatOverviewYarnWeight(undefined)).toBeNull();
});
