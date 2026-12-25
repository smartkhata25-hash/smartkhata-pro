import React from 'react';
import { FaUndo } from 'react-icons/fa';
import { t } from '../i18n/i18n';

export const validSaleId = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
export const refundPath = id => '/refunds/new?originalInvoiceId=' + encodeURIComponent(id);

export function eligibleSale(invoice) {
  return validSaleId(invoice?._id) && !invoice.isDeleted && !invoice.isOpening &&
    !invoice.isReversed && !invoice.isReversal && !invoice.isQuotation &&
    (!invoice.moduleScope || invoice.moduleScope === 'trading') &&
    Boolean(invoice.customerId || invoice.partyId) &&
    invoice.items?.some(item => item.productId && Number(item.quantity) > 0);
}

export function ledgerSaleId(row) {
  if (row.sourceType !== 'sale_invoice' || !validSaleId(row.invoiceId) ||
      row.isOpening || row.isDeleted || row.isReversed || row.isReversal || row.refundBlocked ||
      row.duplicateDebit || !(row.debit > 0) || row.credit > 0 ||
      (row.moduleScope && row.moduleScope !== 'trading') ||
      (row.invoiceModel && row.invoiceModel !== 'Invoice') ||
      (row.originModule && row.originModule !== 'sale_invoice')) return '';
  return row.invoiceId;
}

export default function SaleRefundButton({ onClick, disabled = false }) {
  const label = t('saleRefund.action');
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={event => {
        event.stopPropagation();
        onClick();
      }}
      className="inline-flex items-center justify-center rounded bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-60"
      style={{ width: 32, height: 32, padding: 0, minWidth: 0, backgroundColor: '#ea580c', color: 'white' }}
    >
      <FaUndo size={14} aria-hidden="true" />
    </button>
  );
}
