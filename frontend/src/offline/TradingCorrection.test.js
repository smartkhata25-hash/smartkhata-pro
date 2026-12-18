import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import TradingDevelopmentPanel from './TradingDevelopmentPanel';
import { correctionPath, resolveTradingExecution } from './tradingExecution';

// CRA's Jest resolver cannot load the router's exports map. Keep this a component test.
let mockQuery = '?correct=frozen-id';
jest.mock('react-router-dom', () => ({
  useLocation: () => ({ search: mockQuery }),
  Link: ({ children }) => children,
}), { virtual: true });
jest.mock('../i18n/i18n', () => ({ getCurrentLanguage: () => 'en' }));

const items = [{ productId: 'product', quantity: 1, price: 12 }];
const entries = [{ accountId: 'cash', amount: 4, tender: 'cash' }];
const catalogue = {
  products: [{ id: 'product', name: 'Rice', quantity: 6000000, unit: 'kg', unitCost: 0, hasValuedStock: false }],
  parties: [{ id: 'buyer', kind: 'customer', name: 'Buyer' }, { id: 'vendor', kind: 'supplier', name: 'Vendor' }],
  paymentAccounts: [{ id: 'cash', name: 'Drawer', tender: ['cash'] }, { id: 'bank', name: 'Bank', tender: ['bank'] }],
  expenseCategories: [{ id: 'rent', name: 'Rent' }],
  originals: ['sale', 'purchase'].map((kind) => ({ id: kind, number: kind, type: kind + '.create',
    partyId: kind === 'sale' ? 'buyer' : 'vendor', remaining: [{ productId: 'product', name: 'Rice', quantity: 2 }] })),
  masterOptions: {}, categories: [],
};
const cases = [
  ['sale.create', { partyId: 'buyer', items, discountAmount: 1 }],
  ['purchase.create', { partyId: 'vendor', items, supplierReference: 'Vendor-17', discountAmount: 1 }],
  ['receipt.create', { partyId: 'buyer', entries, notes: 'Receipt', advance: false, discountAmount: 0 }],
  ['pay-bill.create', { partyId: 'vendor', entries, notes: 'Payment', advance: false, discountAmount: 0 }],
  ['sale-return.create', { originalId: 'sale', items: [{ productId: 'product', quantity: 1 }], notes: 'Return' }],
  ['purchase-return.create', { originalId: 'purchase', items: [{ productId: 'product', quantity: 1 }], notes: 'Return' }],
  ['expense.post', { categoryId: 'rent', entries, notes: 'Rent' }],
  ['transfer.create', { fromAccountId: 'cash', toAccountId: 'bank', amount: 4, notes: 'Deposit' }],
  ['stock.adjust', { productId: 'product', newQuantity: 3, notes: 'Recount' }],
  ...['customer', 'supplier', 'product'].flatMap((entity) => [
    [entity + '.create', { name: 'Sample', ...(entity === 'product' && { unit: 'kg', unitCost: 4 }) }],
    [entity + '.update', { recordId: entity, name: 'Amended' }],
  ]),
];

test.each(cases)('%s preloads its existing form and saves only as a bound amendment', async (type, payload) => {
  const path = correctionPath(type);
  const conflict = { type, commandId: 'frozen-id', number: 'PROVISIONAL-TEST-1', code: 'VERSION_CONFLICT' };
  const api = {
    status: async () => ({ value: { available: true, provisional: true, manualMode: true, conflict,
      operations: { [type]: { payment: true } }, operationalState: 'frozen' } }),
    reviewEntry: async () => ({ value: { ...conflict, payload, catalogue, revision: 'verified-review' } }),
    invoices: async () => ({ value: [] }), save: jest.fn(), resolveEntry: jest.fn(async () => ({ value: { resolved: true } })),
  };
  const { container } = render(
    <TradingDevelopmentPanel api={api} routeOperations={resolveTradingExecution(path, { writer: true }).operations} />
  );
  fireEvent.change(await screen.findByLabelText(/Reason for correction/), { target: { value: 'Reviewed' } });
  const form = container.querySelector('form');
  expect(form.checkValidity()).toBe(true);
  fireEvent.submit(form);
  await waitFor(() => expect(api.resolveEntry).toHaveBeenCalledWith('frozen-id',
    expect.objectContaining({ action: 'amend', payload, revision: 'verified-review', reason: 'Reviewed' })));
  expect(api.save).not.toHaveBeenCalled();
});

test('re-entry opens the existing Sale form with the original payload and linked identity', async () => {
  mockQuery = '';
  const payload = { partyId: 'buyer', items, discountAmount: 1 };
  const source = { id: 'original', number: 'PROVISIONAL-TEST-1', type: 'sale.create' };
  const api = {
    status: async () => ({ value: { available: true, manualMode: true, provisional: true, writable: true,
      operations: { 'sale.create': {} }, numberRanges: { 'sale.create': 10 } } }),
    catalogue: async () => ({ value: catalogue }),
    invoices: async () => ({ value: [{ source }] }),
    open: async () => ({ value: { source, warnings: [], state: 'rejected', type: 'sale.create' } }),
    reentry: async () => ({ value: { type: 'sale.create', payload, number: source.number, reentryOf: 'frozen-id' } }),
    draft: async () => ({ value: { commandId: 'new' } }),
    save: jest.fn(async () => ({ value: null })),
  };
  const { container } = render(<TradingDevelopmentPanel api={api} routeOperations={['sale.create']} />);
  fireEvent.click(await screen.findByRole('button', { name: source.number }));
  fireEvent.click(await screen.findByRole('button', { name: 'Re-enter transaction' }));
  await screen.findByText(/Replacement for/);
  await waitFor(() => expect(container.querySelector('form')).toBeTruthy());
  fireEvent.submit(container.querySelector('form'));
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('sale.create', { commandId: 'new', reentryOf: 'frozen-id' }, payload));
});
