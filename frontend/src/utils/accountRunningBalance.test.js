import {
  attachAccountRunningBalances,
  compareAccountTransactionsChronologically,
  getAccountOpeningBalance,
} from './accountRunningBalance';

test('running balances use opening history in chronological display order', () => {
  const rows = attachAccountRunningBalances(
    [
      { _id: '1', date: '2026-01-01', time: '09:00', debit: 100, credit: 0 },
      { _id: '2', date: '2026-01-02', time: '10:00', debit: 0, credit: 30 },
      { _id: '3', date: '2026-01-03', time: '11:00', debit: 0, credit: 90 },
    ],
    { closingBalance: -20 }
  );

  expect(rows.map((row) => [row._id, row.runningBalance])).toEqual([
    ['1', 100],
    ['2', 70],
    ['3', -20],
  ]);
  expect(getAccountOpeningBalance(rows)).toBe(0);
});

test('identical dates and times have deterministic created/id ordering', () => {
  const rows = [
    { _id: 'a', date: '2026-01-01', time: '09:00', createdAt: '2026-01-01T09:00:01Z' },
    { _id: 'b', date: '2026-01-01', time: '09:00', createdAt: '2026-01-01T09:00:02Z' },
  ].sort(compareAccountTransactionsChronologically);

  expect(rows.map((row) => row._id)).toEqual(['a', 'b']);
});

test('a filtered slice keeps the precomputed actual balance', () => {
  const rows = attachAccountRunningBalances(
    [
      { _id: '1', date: '2026-01-01', debit: 50, credit: 0 },
      { _id: '2', date: '2026-01-02', debit: 25, credit: 0 },
      { _id: '3', date: '2026-01-03', debit: 0, credit: 10 },
    ],
    { closingBalance: 65 }
  );

  expect(rows.filter((row) => row._id === '2')[0].runningBalance).toBe(75);
  expect(getAccountOpeningBalance(rows.filter((row) => row._id !== '1'))).toBe(50);
});

test('credit-normal accounts use credit minus debit direction', () => {
  const rows = attachAccountRunningBalances(
    [
      { _id: '1', date: '2026-01-01', debit: 0, credit: 100 },
      { _id: '2', date: '2026-01-02', debit: 30, credit: 0 },
    ],
    { closingBalance: 70, normalBalance: 'credit' }
  );

  expect(rows.map((row) => row.runningBalance)).toEqual([100, 70]);
});

test('combined internal bank transfer has zero net closing effect', () => {
  const rows = attachAccountRunningBalances(
    [
      { _id: 'transfer', lineIndex: 0, date: '2026-01-02', debit: 2000, credit: 0 },
      { _id: 'transfer', lineIndex: 1, date: '2026-01-02', debit: 0, credit: 2000 },
    ],
    { closingBalance: 500 }
  );

  expect(getAccountOpeningBalance(rows)).toBe(500);
  expect(rows[rows.length - 1].runningBalance).toBe(500);
});
