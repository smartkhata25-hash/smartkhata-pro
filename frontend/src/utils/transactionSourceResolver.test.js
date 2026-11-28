import {
  resolveTransactionSource,
  TRANSACTION_SOURCE_REASONS,
} from './transactionSourceResolver';

const allow = () => true;

test('Travel standalone receipt opens Travel edit form and never Trading receive payment', () => {
  const result = resolveTransactionSource({ moduleScope: 'travel', originModule: 'travel_receive_payment', sourceType: 'receive_payment', referenceId: 'payment-1', description: 'Receive payment' }, { currentModule: 'travel', permissionChecker: allow });
  expect(result.route).toBe('/travel/payments/receive?paymentId=payment-1');
  expect(result.route).not.toContain('/receive-payments/edit/');
});

test('Trading receipt remains in Trading', () => {
  const result = resolveTransactionSource({ moduleScope: 'trading', sourceType: 'receive_payment', referenceId: 'payment-2' }, { currentModule: 'trading', permissionChecker: allow });
  expect(result.route).toBe('/receive-payments/edit/payment-2');
});

test('legacy Travel origin overrides incorrect historical Trading scope safely', () => {
  const result = resolveTransactionSource({ moduleScope: 'trading', originModule: 'travel_receive_payment', sourceType: 'receive_payment', referenceId: 'legacy-payment' }, { currentModule: 'travel', permissionChecker: allow });
  expect(result.sourceModule).toBe('travel');
  expect(result.route).toBe('/travel/payments/receive?paymentId=legacy-payment');
});

test('active module is never switched automatically for another-module source', () => {
  const result = resolveTransactionSource({ moduleScope: 'travel', originModule: 'travel_invoice', sourceType: 'travel_booking', invoiceId: 'invoice-1' }, { currentModule: 'trading', permissionChecker: allow });
  expect(result.route).toBe('');
  expect(result.reason).toBe(TRANSACTION_SOURCE_REASONS.OTHER_MODULE);
});

test('manual transfer from either account uses journal identity, never account reference', () => {
  const result = resolveTransactionSource({ _id: 'journal-fallback', journalId: 'journal-1', referenceId: 'account-1', moduleScope: 'travel', sourceType: 'account_transfer' }, { currentModule: 'travel', permissionChecker: allow });
  expect(result.route).toBe('/travel/accounts?manualType=transfer&manualId=journal-1');
  expect(result.manualType).toBe('transfer');
});

test.each([
  ['adjustment', 'adjustment'],
  ['travel_adjustment', 'adjustment'],
  ['owner_money_in', 'owner'],
  ['owner_money_out', 'owner'],
])('%s opens its existing manual workflow', (sourceType, manualType) => {
  const result = resolveTransactionSource({ journalId: 'journal-2', moduleScope: 'travel', sourceType }, { currentModule: 'travel', permissionChecker: allow });
  expect(result.manualType).toBe(manualType);
  expect(result.route).toContain(`manualId=journal-2`);
});

test('invoice-linked split payment preserves component identity and opens its invoice', () => {
  const result = resolveTransactionSource({ moduleScope: 'travel', originModule: 'travel_invoice', sourceType: 'receive_payment', referenceId: 'invoice-2', invoiceId: 'invoice-2', paymentComponentId: 'component-7' }, { currentModule: 'travel', permissionChecker: allow });
  expect(result.route).toBe('/travel/bookings/invoice-2');
  expect(result.paymentComponentId).toBe('component-7');
});

test('asset transaction opens the supported module Business Value asset source', () => {
  const result = resolveTransactionSource({ moduleScope: 'weaving', originModule: 'weaving_business_asset_sale', sourceType: 'business_asset_sale', invoiceId: 'asset-1' }, { currentModule: 'weaving', permissionChecker: allow });
  expect(result.route).toBe('/weaving/business-value?tab=assets');
});

test('missing source, opening balance and permission denial return explicit feedback', () => {
  expect(resolveTransactionSource({ moduleScope: 'trading', sourceType: 'receive_payment' }, { currentModule: 'trading', permissionChecker: allow }).reason).toBe(TRANSACTION_SOURCE_REASONS.MISSING_SOURCE);
  expect(resolveTransactionSource({ moduleScope: 'trading', sourceType: 'opening_balance' }, { currentModule: 'trading', permissionChecker: allow }).reason).toBe(TRANSACTION_SOURCE_REASONS.OPENING_BALANCE);
  expect(resolveTransactionSource({ moduleScope: 'travel', originModule: 'travel_receive_payment', sourceType: 'receive_payment', referenceId: 'p1' }, { currentModule: 'travel', permissionChecker: () => false }).reason).toBe(TRANSACTION_SOURCE_REASONS.PERMISSION);
});

