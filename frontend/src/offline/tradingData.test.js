import { localInvoicePayload, localNextNumber, saveLocalInvoice, saveLocalSettlement } from './tradingData';

jest.mock('react-router-dom', () => ({ useLocation: () => ({ search: '' }), useNavigate: () => () => {} }), { virtual: true });
const day = '2026-12-13';
function invoice(fields = {}) {
  const form = new FormData();
  Object.entries({ invoiceDate: day, customerId: 'customer', discountPercent: '10', discountAmount: '3',
    paidAmount: '5', paymentType: 'cash', accountId: 'cash', items: JSON.stringify([{ productId: 'product', quantity: 3,
      price: 10, total: 30 }]), ...fields }).forEach(([key, value]) => form.set(key, value));
  return form;
}
test('the normal sale form contract sends one discount and preserves the payment account', () => {
  expect(localInvoicePayload(invoice(), false, day)).toEqual({
    partyId: 'customer', items: [{ productId: 'product', quantity: 3, price: 10 }],
    discountPercent: 10, paidAmount: 5, paymentType: 'cash', paymentAccountId: 'cash',
  });
});
test('a trading party sale keeps the party identity instead of a customer', () => {
  const form = invoice({ partyId: 'trading-party' });
  form.delete('customerId');
  expect(localInvoicePayload(form, false, day).partyId).toBe('trading-party');
});
test('attachments, unsupported fields and other business dates fail before posting', () => {
  for (const fields of [{ attachments: 'attachment' }, { by: 'Unsupported' },
    { invoiceDate: '2026-12-12' }, { isOpening: 'true' }]) {
    expect(() => localInvoicePayload(invoice(fields), false, day)).toThrow();
  }
});
test('lost local acknowledgement preserves the immutable draft for retry', async () => {
  const identity = { commandId: 'stable', documentId: 'stable', businessDate: day };
  const bridge = {
    draft: jest.fn(async () => ({ value: identity })),
    save: jest.fn().mockRejectedValueOnce(new Error('lost reply')).mockResolvedValue({ value: { id: 'same-transaction' } }),
  };
  window.smartKhataTradingProvisional = bridge;
  try {
    const ticket = { current: null };
    await expect(saveLocalInvoice(ticket, invoice(), false)).rejects.toThrow('lost reply');
    await expect(saveLocalInvoice(ticket, invoice(), false)).resolves.toEqual({ id: 'same-transaction' });
    expect(bridge.draft).toHaveBeenCalledTimes(1);
    expect(bridge.save.mock.calls[0]).toEqual(bridge.save.mock.calls[1]);
  } finally { delete window.smartKhataTradingProvisional; }
});

test('the receipt form maps multiple tenders and keeps unsupported cheque entries off the outbox', async () => {
  const stable = { commandId: 'receipt', businessDate: day };
  const bridge = { draft: jest.fn(async () => ({ value: stable })), save: jest.fn(async () => ({ value: {} })) };
  window.smartKhataTradingProvisional = bridge;
  try {
    const form = new FormData();
    form.set('date', day);
    form.set('customer', 'buyer');
    form.set('description', 'Receipt notes');
    form.set('paymentEntries', JSON.stringify([{ account: 'cash', amount: 5, paymentType: 'Cash' },
      { account: 'bank', amount: 10, paymentType: 'Online' }]));
    const ticket = { current: null };
    await saveLocalSettlement(ticket, form, false);
    expect(bridge.save).toHaveBeenCalledWith('receipt.create', stable, {
      partyId: 'buyer', entries: [{ accountId: 'cash', amount: 5, tender: 'cash' }, { accountId: 'bank', amount: 10, tender: 'online' }],
      advance: false, discountAmount: 0, notes: 'Receipt notes',
    });
    form.set('paymentEntries', JSON.stringify([{ account: 'bank', amount: 10, paymentType: 'Cheque' }]));
    await expect(saveLocalSettlement(ticket, form, false)).rejects.toThrow();
    expect(bridge.save).toHaveBeenCalledTimes(1);
  } finally { delete window.smartKhataTradingProvisional; }
});

test('the next offline number is read without reserving it and is never invented', async () => {
  const bridge = { nextNumbers: jest.fn(async () => ({ value: { 'sale.create': '1002', 'purchase.create': 'PUR-7' } })) };
  window.smartKhataTradingProvisional = bridge;
  try {
    expect(await localNextNumber('sale.create')).toBe('1002');
    expect(await localNextNumber('purchase.create')).toBe('PUR-7');
    expect(await localNextNumber('receipt.create')).toBe('');
    expect(await localNextNumber('sale.create')).toBe('1002');
    expect(bridge.nextNumbers).toHaveBeenCalledTimes(4);
    bridge.nextNumbers = jest.fn(async () => ({ error: 'OFFLINE_NOT_READY' }));
    await expect(localNextNumber('sale.create')).rejects.toThrow();
  } finally { delete window.smartKhataTradingProvisional; }
});
