import { hasPermission } from './permissionHelper';

const clean = (value) => String(value || '').trim();

const getSourceType = (entry = {}) => clean(entry.sourceType).toLowerCase();
const getOriginModule = (entry = {}) => clean(entry.originModule).toLowerCase();
const getReferenceId = (entry = {}) => clean(entry.referenceId || entry.invoiceId);
const getInvoiceId = (entry = {}) => clean(entry.invoiceId || entry.referenceId);

const can = (permissionChecker, permission) =>
  typeof permissionChecker === 'function' && permissionChecker(permission);

export const getTravelLedgerEntryAmount = (entry = {}) =>
  Math.max(Math.abs(Number(entry.debit || 0)), Math.abs(Number(entry.credit || 0)));

export const resolveTravelLedgerEditPath = (entry = {}, permissionChecker = hasPermission) => {
  if (!entry || entry.isOpening) return '';

  const sourceType = getSourceType(entry);
  const originModule = getOriginModule(entry);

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
    originModule === 'travel_refund' &&
    ['travel_refund', 'refund_payment', 'purchase_return_payment'].includes(sourceType) &&
    can(permissionChecker, 'travel.bookings.edit')
  ) {
    const id = getReferenceId(entry);
    return id ? `/travel/refunds/${id}` : '';
  }

  if (
    originModule === 'travel_vendor_return' &&
    ['travel_vendor_return', 'purchase_return_payment'].includes(sourceType) &&
    can(permissionChecker, 'travel.vendors.manage')
  ) {
    const id = getReferenceId(entry);
    return id ? `/travel/vendor-returns/${id}` : '';
  }

  return '';
};

export const resolveTravelLedgerDeleteTarget = (entry = {}, permissionChecker) => {
  if (!entry || entry.isOpening) return null;

  const sourceType = getSourceType(entry);
  const originModule = getOriginModule(entry);
  const billNo = clean(entry.billNo);
  const amount = getTravelLedgerEntryAmount(entry);
  let action = '';
  let id = '';
  let labelKey = '';
  let allowed = false;

  if (
    originModule === 'travel_invoice' &&
    ['travel_booking', 'travel_vendor_cost'].includes(sourceType)
  ) {
    action = 'booking';
    id = getInvoiceId(entry);
    labelKey = 'travel.ledger.transaction.invoice';
    allowed = can(permissionChecker, 'travel.bookings.edit');
  } else if (
    originModule === 'travel_receive_payment' &&
    ['receive_payment', 'travel_receive_payment_adjustment'].includes(sourceType)
  ) {
    action = 'receivePayment';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.receivePayment';
    allowed =
      can(permissionChecker, 'travel.bookings.edit') || can(permissionChecker, 'travel.payments');
  } else if (
    originModule === 'travel_vendor_payment' &&
    ['pay_bill', 'travel_vendor_payment_adjustment'].includes(sourceType)
  ) {
    action = 'vendorPayment';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.vendorPayment';
    allowed =
      can(permissionChecker, 'travel.vendors.manage') || can(permissionChecker, 'travel.payments');
  } else if (originModule === 'travel_refund' && sourceType === 'travel_refund') {
    action = 'refund';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.refund';
    allowed = can(permissionChecker, 'travel.bookings.edit');
  } else if (
    originModule === 'travel_vendor_return' &&
    sourceType === 'travel_vendor_return'
  ) {
    action = 'vendorReturn';
    id = getReferenceId(entry);
    labelKey = 'travel.ledger.transaction.vendorReturn';
    allowed = can(permissionChecker, 'travel.vendors.manage');
  }

  if (!action || !id || !allowed) return null;

  return {
    action,
    id,
    key: `${action}:${id}`,
    labelKey,
    billNo,
    amount,
  };
};

