import React, { useState } from 'react';
import { FaEye, FaFilePdf, FaPrint } from 'react-icons/fa';
import { t } from '../../../i18n/i18n';
import { getBookingVoucherUrl, getLiveBookingVoucherUrl } from '../../../services/travelMasterService';
import { downloadBackendPdf, openBackendPreviewWindow, openBackendPrintWindow } from '../../../utils/backendPrintDocument';
import { TravelActionButton } from '../master/TravelMasterUI';

export const isVoucherEligible = (status) => ['confirmed', 'processing', 'completed'].includes(status);

export const performVoucherOutput = ({ bookingId, type, targetWindow, kind }) => {
  const url = getBookingVoucherUrl(bookingId, type, undefined, kind);
  const method = 'POST';
  return type === 'print'
    ? openBackendPrintWindow({ url, method, targetWindow, documentLabel: 'voucher' })
    : downloadBackendPdf({ url, method, fileName: kind === 'general' ? 'Travel-Voucher.pdf' : 'Umrah-Travel-Voucher.pdf', validatePdf: true });
};

export default function UmrahVoucherActions({
  bookingId, bookingStatus, getPreviewData, onOutput, canOutput = true, disabled = false, kind,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const eligible = isVoucherEligible(bookingStatus);
  const title = kind === 'general' ? 'Travel Voucher' : t('travel.voucher.title');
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
    ? { url: getLiveBookingVoucherUrl(undefined, kind), method: 'POST', body: getPreviewData() }
    : { url: getLiveBookingVoucherUrl(bookingId, kind) }));
  const output = (type) => run(() => onOutput ? onOutput(type, kind) : performVoucherOutput({ bookingId, type, kind }));

  return (
    <div role="group" aria-label={title} className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-bold text-slate-600 dark:text-slate-300">{title}</span>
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
