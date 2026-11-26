import { useCallback, useRef, useState } from 'react';

import { useTravelModal } from '../components/travel/master/TravelMasterUI';
import { t } from '../i18n/i18n';
import {
  deleteTravelBooking,
  deleteTravelInvoicePayment,
  deleteTravelReceivePayment,
  deleteTravelRefund,
  deleteTravelVendorPayment,
  deleteTravelVendorReturn,
  fetchTravelPartyById,
  reverseTravelCustomerRefundPayment,
  reverseTravelVendorRefundReceipt,
  updateTravelCustomer,
  updateTravelParty,
  updateTravelVendor,
} from '../services/travelMasterService';
import { formatMoneyDisplay } from '../utils/money';
import { hasPermission } from '../utils/permissionHelper';
import { resolveTravelLedgerDeleteTarget } from '../utils/travelLedgerActionResolver';

const getErrorMessage = (error) =>
  error?.response?.data?.message ||
  error?.response?.data?.error ||
  error?.message ||
  t('travel.ledger.deleteFailed');

const executeDelete = async (target) => {
  const options = { reason: 'Travel transaction reversed and archived from ledger' };

  switch (target.action) {
    case 'booking':
      return deleteTravelBooking(target.id, options);
    case 'invoicePayment':
      return deleteTravelInvoicePayment(target.id, target.journalId);
    case 'receivePayment':
      return deleteTravelReceivePayment(target.id, options);
    case 'vendorPayment':
      return deleteTravelVendorPayment(target.id, options);
    case 'refund':
      return deleteTravelRefund(target.id, options);
    case 'vendorReturn':
      return deleteTravelVendorReturn(target.id, options);
    case 'customerRefundSettlement':
      return reverseTravelCustomerRefundPayment(target.id, target.journalId);
    case 'vendorRefundSettlement':
      return reverseTravelVendorRefundReceipt(target.sourceType, target.id, target.journalId);
    case 'customerOpening':
      return updateTravelCustomer(target.id, {
        openingBalanceAmount: 0,
        openingBalanceDirection: 'receivable',
        moduleScope: 'travel',
        openingBalanceResetTravelOnly: true,
      });
    case 'vendorOpening':
      return updateTravelVendor(target.id, {
        openingBalanceAmount: 0,
        openingBalanceDirection: 'payable',
        moduleScope: 'travel',
        openingBalanceResetTravelOnly: true,
      });
    case 'partyOpening': {
      const party = await fetchTravelPartyById(target.id);
      return updateTravelParty(target.id, {
        name: party.name,
        phone: party.phone || '',
        email: party.email || '',
        address: party.address || '',
        notes: party.notes || '',
        role: party.role || 'both',
        isActive: party.isActive !== false,
        openingBalance: 0,
        moduleScope: 'travel',
        openingBalanceResetTravelOnly: true,
      });
    }
    default:
      throw new Error(t('travel.ledger.unsupportedDelete'));
  }
};

const useTravelLedgerDelete = ({ enabled = true, onDeleted } = {}) => {
  const { confirm, showError, showSuccess } = useTravelModal();
  const inFlightRef = useRef('');
  const [deletingEntryId, setDeletingEntryId] = useState('');

  const resolveTarget = useCallback(
    (entry) => (enabled ? resolveTravelLedgerDeleteTarget(entry, hasPermission) : null),
    [enabled]
  );

  const canDeleteEntry = useCallback((entry) => Boolean(resolveTarget(entry)), [resolveTarget]);

  const deleteEntry = useCallback(
    async (entry) => {
      const target = resolveTarget(entry);
      if (!target || inFlightRef.current) return false;

      const message = [
        t('travel.ledger.deleteConfirm'),
        `${t('travel.fields.reference')}: ${target.billNo || '-'}`,
        `${t('common.type')}: ${t(target.labelKey)}`,
        `${t('amount')}: ${formatMoneyDisplay(target.amount)}`,
      ].join('\n');

      if (!(await confirm(message))) return false;
      if (inFlightRef.current) return false;

      inFlightRef.current = target.key;
      setDeletingEntryId(String(entry?._id || entry?.key || ''));

      try {
        await executeDelete(target);
        await onDeleted?.(target, entry);
        showSuccess(t('travel.ledger.deleteSuccess'));
        return true;
      } catch (error) {
        showError(getErrorMessage(error));
        return false;
      } finally {
        inFlightRef.current = '';
        setDeletingEntryId('');
      }
    },
    [confirm, onDeleted, resolveTarget, showError, showSuccess]
  );

  return { canDeleteEntry, deleteEntry, deletingEntryId, resolveTarget };
};

export default useTravelLedgerDelete;
