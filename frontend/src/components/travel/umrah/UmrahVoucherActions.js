import React, { useState } from 'react';
import { FaEye, FaFilePdf, FaPrint } from 'react-icons/fa';
import { t } from '../../../i18n/i18n';
import { getBookingVoucherUrl, getLiveBookingVoucherUrl } from '../../../services/travelMasterService';
import { downloadBackendPdf, openBackendPreviewWindow, openBackendPrintWindow } from '../../../utils/backendPrintDocument';
import { TravelActionButton } from '../master/TravelMasterUI';

export const isVoucherEligible = (status) => ['confirmed', 'processing', 'completed'].includes(status);

export const performVoucherOutput = ({ bookingId, type, targetWindow }) => {
  const url = getBookingVoucherUrl(bookingId, type);
  const method = 'POST';
  return type === 'print'
    ? openBackendPrintWindow({ url, method, targetWindow, documentLabel: 'voucher' })
    : downloadBackendPdf({ url, method, fileName: 'Umrah-Travel-Voucher.pdf', validatePdf: true });
};

export default function UmrahVoucherActions({
  bookingId, bookingStatus, getPreviewData, onOutput, canOutput = true, disabled = false,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const eligible = isVoucherEligible(bookingStatus);
  const outputDisabled = disabled || busy || !canOutput || (!eligible && !onOutput);
  const run = async (action) => {
    if (disabled || busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure.message || t('travel.voucher.loadFailed'));
    } finally {
      setBusy(false);
    }
  };
  const preview = () => run(() => openBackendPreviewWindow(getPreviewData
    ? { url: getLiveBookingVoucherUrl(), method: 'POST', body: getPreviewData() }
    : { url: getLiveBookingVoucherUrl(bookingId) }));
  const output = (type) => run(() => onOutput ? onOutput(type) : performVoucherOutput({ bookingId, type }));

  return (
    <div role="group" aria-label={t('travel.voucher.title')} className="flex flex-wrap items-center gap-2">
      <TravelActionButton icon={FaEye} variant="soft" disabled={disabled || busy || (!getPreviewData && !bookingId)} onClick={preview}>
        {t('travel.voucher.preview')}
      </TravelActionButton>
      <TravelActionButton icon={FaFilePdf} variant="secondary" disabled={outputDisabled} onClick={() => output('pdf')}>
        {t('travel.voucher.pdf')}
      </TravelActionButton>
      <TravelActionButton icon={FaPrint} variant="secondary" disabled={outputDisabled} onClick={() => output('print')}>
        {t('travel.voucher.print')}
      </TravelActionButton>
      {!eligible && !onOutput && <p className="text-xs text-slate-600">{t('travel.voucher.issueAfterConfirmation')}</p>}
      {error && <p role="alert" className="basis-full text-xs text-rose-700 dark:text-rose-300">{error}</p>}
    </div>
  );
}
