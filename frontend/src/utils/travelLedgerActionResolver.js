import { hasPermission } from './permissionHelper';

const clean = (value) => String(value || '').trim();

const getSourceType = (entry = {}) => clean(entry.sourceType).toLowerCase();
const getOriginModule = (entry = {}) => clean(entry.originModule).toLowerCase();
const getReferenceId = (entry = {}) => clean(entry.referenceId || entry.invoiceId);
const getInvoiceId = (entry = {}) => clean(entry.invoiceId || entry.referenceId);
const OPENING_ORIGINS = new Set([
  'travel_customer_opening_balance',
  'travel_vendor_opening_balance',
  'travel_party_opening_balance',
]);

const can = (permissionChecker, permission) =>
  typeof permissionChecker === 'function' && permissionChecker(permission);

export const getTravelLedgerEntryAmount = (entry = {}) =>
  Math.max(Math.abs(Number(entry.debit || 0)), Math.abs(Number(entry.credit || 0)));

export const resolveTravelLedgerEditPath = (entry = {}, permissionChecker = hasPermission) => {
  if (!entry) return '';

  const sourceType = getSourceType(entry);
  const originModule = getOriginModule(entry);

  if (entry.isOpening || sourceType === 'opening_balance' || OPENING_ORIGINS.has(originModule)) {
    const id = getReferenceId(entry);
    if (!id) return '';
    if (originModule === 'travel_customer_opening_balance' && can(permissionChecker, 'travel.customers')) {
      return `/travel/customers?editId=${id}`;
    }
    if (originModule === 'travel_vendor_opening_balance' && can(permissionChecker, 'travel.vendors.manage')) {
      return `/travel/vendors?editId=${id}`;
    }
    if (originModule === 'travel_party_opening_balance' && can(permissionChecker, 'travel.parties.manage')) {
      return `/travel/parties?editId=${id}`;
    }
    return '';
  }

  if (
    originModule === 'travel_invoice' &&
    ['travel_booking', 'travel_vendor_cost', 'receive_payment', 'pay_bill'].includes(sourceType) &&
    can(permissionChecker, 'travel.bookings.edit')
  ) {
    const id = getInvoiceId(entry);
    return id ? `/travel/bookings/${id}/edit` : '';
  }

  if (
    originModule === 'travel_receive_payment' &&
    ['receive_payment', 'travel_receive_payment_adjustment'].includes(sourceType) &&
    (can(permissionChecker, 'travel.bookings.edit') || can(permissionChecker, 'travel.payments'))
  ) {
    const id = getReferenceId(entry);
    return id ? `/travel/payments/receive?paymentId=${id}` : '';
  }

  if (
    originModule === 'travel_vendor_payment' &&
    ['pay_bill', 'travel_vendor_payment_adjustment'].includes(sourceType) &&
    (can(permissionChecker, 'travel.vendors.manage') || can(permissionChecker, 'travel.payments'))
  ) {
    const id = getReferenceId(entry);
    return id ? `/travel/vendor-payments/${id}/edit` : '';
  }

  if (
    originModule === 'travel_refund' &&
    sourceType === 'travel_refund' &&
    can(permissionChecker, 'travel.bookings.edit')
  ) {
    const id = getReferenceId(entry);
    return id ? `/travel/refunds/${id}` : '';
  }

  if (
    originModule === 'travel_vendor_return' &&
    sourceType === 'travel_vendor_return' &&
    can(permissionChecker, 'travel.vendors.manage')
  ) {
    const id = getReferenceId(entry);
    return id ? `/travel/vendor-returns/${id}` : '';
  }

  return '';
};

export const resolveTravelLedgerDeleteTarget = (entry = {}, permissionChecker) => {
  if (!entry) return null;

  const sourceType = getSourceType(entry);
  const originModule = getOriginModule(entry);
  const billNo = clean(entry.billNo);
  const amount = getTravelLedgerEntryAmount(entry);
  let action = '';
  let id = '';
  let labelKey = '';
  let allowed = false;

  if (entry.isOpening || sourceType === 'opening_balance' || OPENING_ORIGINS.has(originModule)) {
    id = getReferenceId(entry);
    if (originModule === 'travel_customer_opening_balance') {
      action = 'customerOpening';
      allowed = can(permissionChecker, 'travel.customers');
    } else if (originModule === 'travel_vendor_opening_balance') {
      action = 'vendorOpening';
      allowed = can(permissionChecker, 'travel.vendors.manage');
    } else if (originModule === 'travel_party_opening_balance') {
      action = 'partyOpening';
      allowed = can(permissionChecker, 'travel.parties.manage');
    }
    labelKey = 'travel.ledger.transaction.openingBalance';
  }

  if (!action &&
    originModule === 'travel_invoice' &&
    ['travel_booking', 'travel_vendor_cost'].includes(sourceType)
  ) {
    action = 'booking';
    id = getInvoiceId(entry);
    labelKey = 'travel.ledger.transaction.invoice';
    allowed = can(permissionChecker, 'travel.bookings.edit');
  } else if (!action &&
    originModule === 'travel_invoice' &&
    ['receive_payment', 'pay_bill'].includes(sourceType)
  ) {
    action = 'invoicePayment';
    id = getInvoiceId(entry);
    labelKey = sourceType === 'receive_payment'
      ? 'travel.ledger.transaction.receivePayment'
      : 'travel.ledger.transaction.vendorPayment';
    allowed = can(permissionChecker, 'travel.bookings.edit');
  } else if (!action &&
    originModule === 'travel_receive_payment' &&
    ['receive_payment', 'travel_receive_payment_adjustment'].includes(sourceType)
  ) {
    action = 'receivePayment';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.receivePayment';
    allowed =
      can(permissionChecker, 'travel.bookings.edit') || can(permissionChecker, 'travel.payments');
  } else if (!action &&
    originModule === 'travel_vendor_payment' &&
    ['pay_bill', 'travel_vendor_payment_adjustment'].includes(sourceType)
  ) {
    action = 'vendorPayment';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.vendorPayment';
    allowed =
      can(permissionChecker, 'travel.vendors.manage') || can(permissionChecker, 'travel.payments');
  } else if (!action && originModule === 'travel_refund' && sourceType === 'refund_payment') {
    action = 'customerRefundSettlement';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.receivePayment';
    allowed = can(permissionChecker, 'travel.bookings.edit') || can(permissionChecker, 'travel.payments');
  } else if (!action && ['travel_refund', 'travel_vendor_return'].includes(originModule) && sourceType === 'purchase_return_payment') {
    action = 'vendorRefundSettlement';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.vendorPayment';
    allowed = can(permissionChecker, 'travel.vendors.manage') || can(permissionChecker, 'travel.payments');
  } else if (!action && originModule === 'travel_refund' && sourceType === 'travel_refund') {
    action = 'refund';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.refund';
    allowed = can(permissionChecker, 'travel.bookings.edit');
  } else if (!action &&
    originModule === 'travel_vendor_return' &&
    sourceType === 'travel_vendor_return'
  ) {
    action = 'vendorReturn';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.vendorReturn';
    allowed = can(permissionChecker, 'travel.vendors.manage');
  }

  const journalId = clean(entry.journalEntryId || entry._id);
  if (
    !action ||
    !id ||
    !allowed ||
    (['invoicePayment', 'customerRefundSettlement', 'vendorRefundSettlement'].includes(action) &&
      !journalId)
  ) return null;

  return {
    action,
    id,
    key: `${action}:${id}`,
    labelKey,
    billNo,
    amount,
    journalId,
    sourceType: originModule,
  };
};

