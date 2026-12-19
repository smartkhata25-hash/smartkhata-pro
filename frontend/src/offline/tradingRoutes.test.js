import { correctionPath, resolveTradingExecution, worksOffline } from './tradingExecution';

test('both Sale Invoice routes (Dashboard /sales and /create-sale) resolve to the same offline Sale form', () => {
  for (const path of ['/sales', '/create-sale']) {
    expect(worksOffline(path)).toBe(true);
    expect(resolveTradingExecution(path, { online: false, writer: true })).toEqual({ mode: 'windows-writer', operations: ['sale.create'] });
    expect(resolveTradingExecution(path, { online: true, writer: false })).toEqual({ mode: 'cloud' });
  }
  expect(correctionPath('sale.create')).toBe('/create-sale');
  expect(worksOffline('/sales-invoices')).toBe(false);
});

test('every Trading route the menus and the Dashboard open offline is recognised', () => {
  for (const path of ['/receive-payments/new', '/pay-bills/new', '/refunds/new', '/purchase-returns/new', '/purchase-invoice',
    '/inventory', '/inventory-adjust', '/accounts/cash', '/accounts/bank', '/add-expense', '/journal-entries']) expect(worksOffline(path)).toBe(true);
});
