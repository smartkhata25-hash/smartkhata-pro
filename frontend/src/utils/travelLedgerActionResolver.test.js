import {
  resolveTravelLedgerDeleteTarget,
  resolveTravelLedgerEditPath,
} from './travelLedgerActionResolver';

const ids = {
  invoice: '64a000000000000000000001',
  receivePayment: '64a000000000000000000002',
  vendorPayment: '64a000000000000000000003',
  refund: '64a000000000000000000004',
  vendorReturn: '64a000000000000000000005',
};
const allowAll = () => true;

test('Travel invoice rows target the original invoice, never the journal row', () => {
  for (const sourceType of ['travel_booking', 'travel_vendor_cost']) {
    expect(
      resolveTravelLedgerDeleteTarget(
        {
          _id: 'journal-row',
          sourceType,
          originModule: 'travel_invoice',
          invoiceId: ids.invoice,
        },
        allowAll
      )
    ).toMatchObject({ action: 'booking', id: ids.invoice });
  }
});

test('standalone customer and vendor payments use their source payment documents', () => {
  expect(
    resolveTravelLedgerDeleteTarget(
      {
        sourceType: 'receive_payment',
        originModule: 'travel_receive_payment',
        referenceId: ids.receivePayment,
      },
      allowAll
    )
  ).toMatchObject({ action: 'receivePayment', id: ids.receivePayment });

  expect(
    resolveTravelLedgerDeleteTarget(
      {
        sourceType: 'pay_bill',
        originModule: 'travel_vendor_payment',
        referenceId: ids.vendorPayment,
      },
      allowAll
    )
  ).toMatchObject({ action: 'vendorPayment', id: ids.vendorPayment });
});

test('refunds and vendor returns use their original workflows', () => {
  expect(
    resolveTravelLedgerDeleteTarget(
      {
        sourceType: 'travel_refund',
        originModule: 'travel_refund',
        referenceId: ids.refund,
      },
      allowAll
    )
  ).toMatchObject({ action: 'refund', id: ids.refund });

  expect(
    resolveTravelLedgerDeleteTarget(
      {
        sourceType: 'travel_vendor_return',
        originModule: 'travel_vendor_return',
        referenceId: ids.vendorReturn,
      },
      allowAll
    )
  ).toMatchObject({ action: 'vendorReturn', id: ids.vendorReturn });
});

test('linked settlements, unsupported rows and denied actions do not expose Delete', () => {
  expect(
    resolveTravelLedgerDeleteTarget(
      {
        sourceType: 'receive_payment',
        originModule: 'travel_invoice',
        referenceId: ids.invoice,
      },
      allowAll
    )
  ).toBeNull();
  expect(
    resolveTravelLedgerDeleteTarget(
      {
        sourceType: 'refund_payment',
        originModule: 'travel_refund',
        referenceId: ids.refund,
      },
      allowAll
    )
  ).toBeNull();
  expect(
    resolveTravelLedgerDeleteTarget(
      {
        sourceType: 'travel_booking',
        originModule: 'travel_invoice',
        referenceId: ids.invoice,
      },
      () => false
    )
  ).toBeNull();
});

test('Edit paths exist only for supported, permitted Travel source records', () => {
  expect(
    resolveTravelLedgerEditPath(
      {
        sourceType: 'travel_booking',
        originModule: 'travel_invoice',
        invoiceId: ids.invoice,
      },
      allowAll
    )
  ).toBe(`/travel/bookings/${ids.invoice}/edit`);
  expect(
    resolveTravelLedgerEditPath(
      {
        sourceType: 'receive_payment',
        originModule: 'travel_receive_payment',
        referenceId: ids.receivePayment,
      },
      allowAll
    )
  ).toBe(`/travel/payments/receive?paymentId=${ids.receivePayment}`);
  expect(
    resolveTravelLedgerEditPath(
      {
        sourceType: 'pay_bill',
        originModule: 'travel_vendor_payment',
        referenceId: ids.vendorPayment,
      },
      allowAll
    )
  ).toBe(`/travel/vendor-payments/${ids.vendorPayment}/edit`);
});

test('invoice payment deletion targets the exact invoice and journal component', () => {
  expect(
    resolveTravelLedgerDeleteTarget(
      {
        _id: '64a000000000000000000009',
        sourceType: 'receive_payment',
        originModule: 'travel_invoice',
        referenceId: ids.invoice,
      },
      allowAll
    )
  ).toMatchObject({
    action: 'invoicePayment',
    id: ids.invoice,
    journalId: '64a000000000000000000009',
  });
});

test('Travel opening balances resolve to source editors and safe reset actions', () => {
  const entry = {
    _id: '64a000000000000000000010',
    sourceType: 'travel_adjustment',
    originModule: 'travel_customer_opening_balance',
    referenceId: '64a000000000000000000011',
    isOpening: true,
  };
  expect(resolveTravelLedgerEditPath(entry, allowAll)).toBe(
    '/travel/customers?editId=64a000000000000000000011'
  );
  expect(resolveTravelLedgerDeleteTarget(entry, allowAll)).toMatchObject({
    action: 'customerOpening',
    id: '64a000000000000000000011',
  });
});

test('refund settlement deletion preserves its source and exact journal identity', () => {
  expect(
    resolveTravelLedgerDeleteTarget(
      {
        _id: '64a000000000000000000012',
        sourceType: 'purchase_return_payment',
        originModule: 'travel_vendor_return',
        referenceId: ids.vendorReturn,
      },
      allowAll
    )
  ).toMatchObject({
    action: 'vendorRefundSettlement',
    id: ids.vendorReturn,
    sourceType: 'travel_vendor_return',
    journalId: '64a000000000000000000012',
  });
});
