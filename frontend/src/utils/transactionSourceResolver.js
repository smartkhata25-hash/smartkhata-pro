const clean = (value) => String(value || '').trim();
const lower = (value) => clean(value).toLowerCase();

export const TRANSACTION_SOURCE_REASONS = Object.freeze({
  MISSING_SOURCE: 'missingSource',
  OPENING_BALANCE: 'openingBalance',
  REVERSED: 'reversed',
  AUTOMATIC: 'automatic',
  PERMISSION: 'permission',
  OTHER_MODULE: 'otherModule',
  UNSUPPORTED: 'unsupported',
});

export const getTransactionSourceModule = (transaction = {}, fallback = 'trading') => {
  const origin = lower(transaction.originModule);
  const sourceType = lower(transaction.sourceType);
  if (origin.startsWith('travel_') || origin.startsWith('travel.')) return 'travel';
  if (origin.startsWith('weaving_') || origin.startsWith('weaving.')) return 'weaving';
  if (origin.startsWith('installments_') || origin.startsWith('installments.')) return 'installments';
  if (sourceType.startsWith('installments_')) return 'installments';
  return lower(transaction.moduleScope) || fallback;
};

const getManualType = (sourceType) => ({
  account_transfer: 'transfer',
  adjustment: 'adjustment',
  travel_adjustment: 'adjustment',
  owner_money_in: 'owner',
  owner_money_out: 'owner',
})[sourceType] || '';

const accountBase = (scope) => scope === 'travel'
  ? '/travel/accounts'
  : scope === 'weaving'
    ? '/weaving/accounts'
    : scope === 'installments'
      ? '/installments/accounts'
      : '/accounts';

const businessValuePath = (scope) => scope === 'travel'
  ? '/travel/business-value?tab=assets'
  : scope === 'weaving'
    ? '/weaving/business-value?tab=assets'
    : '/business-value?tab=assets';

const allowed = (permissionChecker, permissions = []) =>
  permissions.length === 0 || permissions.some((permission) => permissionChecker(permission));

export const resolveTransactionSource = (
  transaction = {},
  { currentModule = 'trading', permissionChecker = () => true } = {}
) => {
  const sourceType = lower(transaction.sourceType);
  const origin = lower(transaction.originModule);
  const invoiceModel = lower(transaction.invoiceModel);
  const sourceModule = getTransactionSourceModule(transaction, currentModule);
  const journalId = clean(transaction.journalId || transaction._id);
  const referenceId = clean(transaction.referenceId);
  const invoiceId = clean(transaction.invoiceId);
  const paymentComponentId = clean(transaction.paymentComponentId || transaction.componentId);
  const result = { route: '', reason: '', sourceModule, journalId, referenceId, invoiceId, paymentComponentId, manualType: '' };

  if (transaction.isReversed || transaction.isReversal || sourceType === 'reversal') {
    return { ...result, reason: TRANSACTION_SOURCE_REASONS.REVERSED };
  }
  if (sourceType === 'opening_balance' || origin.includes('opening_balance')) {
    return { ...result, reason: TRANSACTION_SOURCE_REASONS.OPENING_BALANCE };
  }
  if (sourceModule !== currentModule) {
    return { ...result, reason: TRANSACTION_SOURCE_REASONS.OTHER_MODULE };
  }

  if (currentModule === 'travel') {
    const employeeOrigins = ['travel_employee_loan', 'travel_employee_advance', 'travel_employee_salary', 'travel_employee_salary_payment', 'travel_employee_loan_recovery', 'travel_employee_advance_recovery', 'travel_employee_adjustment'];
    if (employeeOrigins.includes(origin)) {
      if (!allowed(permissionChecker, ['payroll.view'])) return { ...result, reason: TRANSACTION_SOURCE_REASONS.PERMISSION };
      if (!journalId) return { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
      const query = new URLSearchParams({ sourceOrigin: origin, referenceId: referenceId || invoiceId, journalId });
      if (transaction.accountId) query.set('sourceAccountId', transaction.accountId);
      if (['travel_employee_loan', 'travel_employee_advance', 'travel_employee_loan_recovery', 'travel_employee_advance_recovery'].includes(origin)) query.set('tab', 'advance');
      return { ...result, route: '/travel/payroll?' + query };
    }
    const businessSources = {
      travel_business_liability_payment: { tab: 'liabilities', permission: 'business_liabilities.view' },
      travel_business_receivable_loan: { tab: 'receivable-loans', permission: 'business_receivable_loans.view' },
      travel_business_receivable_loan_payment: { tab: 'receivable-loans', permission: 'business_receivable_loans.view' },
    };
    const businessSource = businessSources[origin];
    if (businessSource) {
      if (!allowed(permissionChecker, ['business_value.view']) || !allowed(permissionChecker, [businessSource.permission])) return { ...result, reason: TRANSACTION_SOURCE_REASONS.PERMISSION };
      if (!referenceId || !journalId) return { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
      return { ...result, route: '/travel/business-value?' + new URLSearchParams({ tab: businessSource.tab, businessSourceOrigin: origin, sourceId: referenceId, sourceJournalId: journalId }) };
    }
    if (['travel_business_asset_purchase', 'travel_business_asset_sale'].includes(origin) || ['business_asset_purchase', 'business_asset_sale'].includes(sourceType)) {
      if (!allowed(permissionChecker, ['business_assets.view']) || !allowed(permissionChecker, ['business_value.view'])) return { ...result, reason: TRANSACTION_SOURCE_REASONS.PERMISSION };
      if (!journalId) return { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
      const query = new URLSearchParams({ tab: 'assets', assetJournalId: journalId });
      return { ...result, route: '/travel/business-value?' + query };
    }
  }

  const manualType = getManualType(sourceType);
  if (manualType) {
    const permissions = currentModule === 'installments'
      ? ['installments.accounts.edit', 'installments.accounts.manage', 'installments.accounts.transfer', 'installments.accounts.adjust']
      : ['accounts.edit'];
    if (!allowed(permissionChecker, permissions)) return { ...result, reason: TRANSACTION_SOURCE_REASONS.PERMISSION };
    if (!journalId) return { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    const query = new URLSearchParams({ manualType, manualId: journalId });
    return { ...result, manualType, route: `${accountBase(currentModule)}?${query}` };
  }

  if (origin.includes('business_asset_') || ['business_asset_purchase', 'business_asset_sale'].includes(sourceType)) {
    return { ...result, route: businessValuePath(currentModule) };
  }

  if (currentModule === 'travel') {
    if (origin === 'travel_receive_payment') {
      if (!allowed(permissionChecker, ['travel.payments', 'travel.bookings.edit'])) return { ...result, reason: TRANSACTION_SOURCE_REASONS.PERMISSION };
      return referenceId ? { ...result, route: `/travel/payments/receive?paymentId=${referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    }
    if (origin === 'travel_vendor_payment') {
      if (!allowed(permissionChecker, ['travel.payments', 'travel.vendors.manage'])) return { ...result, reason: TRANSACTION_SOURCE_REASONS.PERMISSION };
      return referenceId ? { ...result, route: `/travel/vendor-payments/${referenceId}/edit` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    }
    if (origin === 'travel_invoice' || ['travel_booking', 'travel_vendor_cost'].includes(sourceType)) {
      const id = invoiceId || referenceId;
      const component = paymentComponentId ? `?paymentComponentId=${encodeURIComponent(paymentComponentId)}` : '';
      return id ? { ...result, route: `/travel/bookings/${id}${component}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    }
    if (origin === 'travel_refund') return referenceId ? { ...result, route: `/travel/refunds/${referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (origin === 'travel_vendor_return') return referenceId ? { ...result, route: `/travel/vendor-returns/${referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (origin === 'travel_expense' || sourceType === 'expense') return referenceId ? { ...result, route: `/travel/expenses/${referenceId}/edit` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
  }

  if (currentModule === 'weaving') {
    if (origin === 'weaving.sales') return (invoiceId || referenceId) ? { ...result, route: `/weaving/sales-settlement?invoiceId=${invoiceId || referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (origin === 'weaving.purchase') return (invoiceId || referenceId) ? { ...result, route: `/weaving/purchase?invoiceId=${invoiceId || referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (['weaving.receive_payment', 'weaving.pay_bill'].includes(origin)) return referenceId ? { ...result, route: `/weaving/payments?transactionId=${referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (origin === 'weaving_expense' || sourceType === 'expense') return referenceId ? { ...result, route: `/weaving/expenses/${referenceId}/edit` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
  }

  if (currentModule === 'installments') {
    if (invoiceModel.includes('installmentsinvoice') || sourceType.includes('invoice')) return (invoiceId || referenceId) ? { ...result, route: `/installments/invoices/${invoiceId || referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (origin === 'installments_expense' || sourceType === 'expense') return referenceId ? { ...result, route: `/installments/expenses/${referenceId}/edit` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (sourceType.startsWith('installments_')) return referenceId ? { ...result, route: `/installments/payments/history?transactionId=${referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
  }

  if (currentModule === 'trading') {
    if (['sale_invoice', 'opening_sale_invoice'].includes(sourceType)) return (invoiceId || referenceId) ? { ...result, route: `/create-sale?invoiceId=${invoiceId || referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (['purchase_invoice', 'opening_purchase_invoice', 'purchase_discount'].includes(sourceType)) return (invoiceId || referenceId) ? { ...result, route: `/purchase-invoice/${invoiceId || referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (['purchase_return', 'opening_purchase_return', 'purchase_return_payment'].includes(sourceType)) return (invoiceId || referenceId) ? { ...result, route: `/purchase-returns/edit/${invoiceId || referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (['refund_invoice', 'opening_refund_invoice', 'refund_payment'].includes(sourceType)) return (invoiceId || referenceId) ? { ...result, route: `/refunds/edit/${invoiceId || referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (['receive_payment', 'receive_payment_discount'].includes(sourceType)) return referenceId ? { ...result, route: `/receive-payments/edit/${referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (['pay_bill', 'purchase_payment'].includes(sourceType)) return referenceId ? { ...result, route: `/pay-bills/edit/${referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
    if (sourceType === 'expense') return referenceId ? { ...result, route: `/edit-expense/${referenceId}` } : { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
  }

  if (!referenceId && !invoiceId) return { ...result, reason: TRANSACTION_SOURCE_REASONS.MISSING_SOURCE };
  return { ...result, reason: TRANSACTION_SOURCE_REASONS.AUTOMATIC };
};
