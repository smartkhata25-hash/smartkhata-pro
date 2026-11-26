import { getTradingDashboardAccountBalances } from './tradingDashboardAccountBalances';

test('Trading dashboard uses current cash and all eligible bank account balances', () => {
  expect(
    getTradingDashboardAccountBalances(
      { balance: 1250 },
      [
        { category: 'bank', balance: 2000 },
        { category: 'online', balance: 500 },
        { category: 'cheque', balance: -100 },
        { category: 'wallet', balance: 50 },
        { category: 'cash', balance: 9999 },
        { category: 'customer', balance: 800 },
      ]
    )
  ).toEqual({ totalCash: 1250, totalBank: 2450 });
});

