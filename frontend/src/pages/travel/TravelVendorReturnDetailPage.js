import { getTravelAccountReturnTo } from '../../utils/travelContext';
import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { formatDocumentReference } from '../../utils/referenceDisplay';
import {
  FaArrowLeft,
  FaEye,
  FaFileInvoiceDollar,
  FaFilePdf,
  FaPrint,
  FaShareAlt,
  FaTrash,
  FaUndoAlt,
} from 'react-icons/fa';

import { t } from '../../i18n/i18n';
import {
  deleteTravelVendorReturn,
  fetchTravelVendorRefundReceiptHistory,
  fetchTravelVendorReturnById,
  getTravelVendorReturnPdfUrl,
  getTravelVendorReturnPreviewUrl,
  getTravelVendorReturnPrintUrl,
} from '../../services/travelMasterService';
import { formatDateWithOptionalTime } from '../../utils/localDateTime';
import { hasPermission } from '../../utils/permissionHelper';
import { sharePdfDocument } from '../../utils/documentShare';
import {
  downloadBackendPdf,
  openBackendPreviewWindow,
  openBackendPrintWindow,
} from '../../utils/backendPrintDocument';
import {
    TravelErrorModal,
TravelActionButton,
  TravelMasterPageFrame,
  buildTravelConfirmMessage,
  formatTravelMoney,
  useTravelModal,
} from '../../components/travel/master/TravelMasterUI';

const DetailLine = ({ labelKey, value }) => (
  <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
    <p className="text-[11px] font-extrabold uppercase tracking-normal text-slate-400">
      {t(labelKey)}
    </p>
    <p className="mt-1 truncate text-sm font-black text-slate-900">{value || '-'}</p>
  </div>
);

const TravelVendorReturnDetailPage = () => {
  const { confirm: confirmTravel } = useTravelModal();
  const navigate = useNavigate();
  const accountReturnLocation = useLocation();
  const returnPath = getTravelAccountReturnTo(accountReturnLocation, '/travel/vendor-returns');
  const { id } = useParams();
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [pageError, setPageError] = useState('');
  const [receiptHistory, setReceiptHistory] = useState([]);
  const canDelete = hasPermission('travel.vendors.manage');
  const canReceiveRefund = canDelete || hasPermission('travel.payments');

  const loadRecord = useCallback(async () => {
    if (!id) return;

    try {
      setLoading(true);
      setPageError('');

      const data = await fetchTravelVendorReturnById(id);
      setRecord(data || null);
      if (data) {
        const isParty = data.vendorType === 'party' || Boolean(data.vendorPartyId);
        const target = isParty ? data.vendorPartyId : data.vendorId;
        const vendorId = typeof target === 'object' ? target?._id : target;
        setReceiptHistory(await fetchTravelVendorRefundReceiptHistory(
          'travel_vendor_return',
          id,
          isParty ? { vendorType: 'party', vendorPartyId: vendorId } : { vendorType: 'vendor', vendorId }
        ));
      }
    } catch (error) {
      console.error('Travel vendor return detail load failed:', error);
      setPageError(t('travel.vendorReturns.loadOneFailed'));
      setRecord(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadRecord();
  }, [loadRecord]);

  const vendorName =
    record?.vendor?.name ||
    (typeof record?.vendorPartyId === 'object' ? record.vendorPartyId?.name : '') ||
    (typeof record?.vendorId === 'object' ? record.vendorId?.name : '');
  const invoiceId =
    typeof record?.originalInvoiceId === 'object'
      ? record.originalInvoiceId?._id
      : record?.originalInvoiceId;

  const handleDeleteVendorReturn = async () => {
    if (!record || !canDelete) return;

    const label = record.returnNumber || t('travel.common.thisRecord');

    if (!(await confirmTravel(buildTravelConfirmMessage('travel.vendorReturns.deleteConfirm', label)))) {
      return;
    }

    try {
      setActionLoading(true);
      setPageError('');
      await deleteTravelVendorReturn(id, {
        reason: 'Travel vendor return reversed and archived by user',
      });
      navigate(returnPath);
    } catch (error) {
      console.error('Travel vendor return delete failed:', error);
      setPageError(error?.response?.data?.message || t('travel.vendorReturns.deleteFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenPrint = async () => {
    if (!record?._id) return;

    try {
      await openBackendPrintWindow({ url: getTravelVendorReturnPrintUrl(record._id) });
    } catch (error) {
      setPageError(error.message || t('alerts.printWindowBlocked'));
    }
  };

  const handleOpenPreview = async () => {
    if (!record?._id) return;

    try {
      await openBackendPreviewWindow({ url: getTravelVendorReturnPreviewUrl(record._id) });
    } catch (error) {
      setPageError(error.message || t('alerts.printWindowBlocked'));
    }
  };

  const handleOpenPdf = async () => {
    if (!record?._id) return;

    try {
      await downloadBackendPdf({
        url: getTravelVendorReturnPdfUrl(record._id),
        fileName: `TravelVendorReturn-${record.returnNumber || record._id}.pdf`,
      });
    } catch (error) {
      setPageError(error.message || t('pdf.shareFailed'));
    }
  };

  const handleSharePdf = async () => {
    if (!record?._id) return;

    const fileName = `TravelVendorReturn-${record.returnNumber || record._id}.pdf`;

    try {
      setShareLoading(true);
      setPageError('');

      await sharePdfDocument({
        pdfUrl: getTravelVendorReturnPdfUrl(record._id),
        token: localStorage.getItem('token'),
        fileName,
        title: fileName,
        text: fileName,
      });
    } catch (error) {
      console.error('Travel vendor return PDF share failed:', error);

      setPageError(t('pdf.shareFailed'));
    } finally {
      setShareLoading(false);
    }
  };

  return (
    <TravelMasterPageFrame
      titleKey="travel.vendorReturns.detailTitle"
      subtitleKey="travel.vendorReturns.detailSubtitle"
      actions={
        <div className="flex flex-wrap gap-2">
          <TravelActionButton
            icon={FaArrowLeft}
            variant="secondary"
            onClick={() => navigate(returnPath)}
          >
            {t('travel.vendorReturns.backToList')}
          </TravelActionButton>
          {invoiceId && (
            <TravelActionButton
              icon={FaFileInvoiceDollar}
              variant="soft"
              onClick={() => navigate(`/travel/bookings/${invoiceId}`)}
            >
              {t('travel.vendorReturns.openInvoice')}
            </TravelActionButton>
          )}
          {record && (
            <>
              {canReceiveRefund && Number(record.vendorReturnAmount || 0) > Number(record.amountReceivedNow || 0) && (
                <TravelActionButton
                  icon={FaUndoAlt}
                  variant="success"
                  onClick={() => {
                    const isParty = record.vendorType === 'party' || Boolean(record.vendorPartyId);
                    const target = isParty ? record.vendorPartyId : record.vendorId;
                    const vendorId = typeof target === 'object' ? target?._id : target;
                    navigate(`/travel/payments?mode=vendor-refund&vendorType=${isParty ? 'party' : 'vendor'}&${isParty ? 'vendorPartyId' : 'vendorId'}=${vendorId}&sourceType=travel_vendor_return&sourceId=${record._id}`);
                  }}
                >
                  Receive refund
                </TravelActionButton>
              )}
              <TravelActionButton icon={FaEye} variant="secondary" onClick={handleOpenPreview}>
                {t('common.preview')}
              </TravelActionButton>
              <TravelActionButton icon={FaPrint} variant="secondary" onClick={handleOpenPrint}>
                {t('common.print')}
              </TravelActionButton>
              <TravelActionButton icon={FaFilePdf} variant="soft" onClick={handleOpenPdf}>
                {t('pdf.download')}
              </TravelActionButton>
              <TravelActionButton
                icon={FaShareAlt}
                variant="success"
                disabled={shareLoading}
                onClick={handleSharePdf}
              >
                {shareLoading ? t('pdf.preparing') : t('pdf.share')}
              </TravelActionButton>
            </>
          )}
          {record && canDelete && (
            <TravelActionButton
              icon={FaTrash}
              variant="danger"
              disabled={actionLoading}
              onClick={handleDeleteVendorReturn}
            >
              {actionLoading ? t('travel.common.deleting') : t('travel.common.delete')}
            </TravelActionButton>
          )}
        </div>
      }
    >
      <TravelErrorModal
        open={Boolean(pageError)}
        message={pageError}
        onClose={() => setPageError('')}
      />

      {loading ? (
        <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm font-semibold text-slate-500">
          {t('travel.common.loading')}
        </div>
      ) : record ? (
        <div className="space-y-4">
        <section className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-2 xl:grid-cols-3">
          <DetailLine
            labelKey="travel.vendorReturns.fields.returnNumber"
            value={formatDocumentReference(record.returnNumber)}
          />
          <DetailLine
            labelKey="travel.vendorReturns.fields.returnDate"
            value={formatDateWithOptionalTime(record.returnDate, record.returnTime)}
          />
          <DetailLine labelKey="travel.fields.vendor" value={vendorName} />
          <DetailLine
            labelKey="travel.vendorReturns.fields.originalInvoice"
            value={record.originalInvoiceNumber}
          />
          <DetailLine
            labelKey="travel.vendorReturns.fields.serviceLabel"
            value={record.serviceLabel}
          />
          <DetailLine
            labelKey="travel.vendorReturns.fields.originalCost"
            value={formatTravelMoney(record.originalCost)}
          />
          <DetailLine
            labelKey="travel.vendorReturns.fields.vendorReturnAmount"
            value={formatTravelMoney(record.vendorReturnAmount)}
          />
          <DetailLine
            labelKey="travel.vendorReturns.fields.vendorPenaltyAmount"
            value={formatTravelMoney(record.vendorPenaltyAmount)}
          />
          <DetailLine
            labelKey="travel.vendorReturns.fields.amountReceivedNow"
            value={formatTravelMoney(record.amountReceivedNow)}
          />
          <DetailLine
            labelKey="Outstanding vendor refund"
            value={formatTravelMoney(Math.max(Number(record.vendorReturnAmount || 0) - Number(record.amountReceivedNow || 0), 0))}
          />
          <DetailLine
            labelKey="travel.fields.paymentType"
            value={
              record.paymentType ? t(`travel.payments.paymentTypes.${record.paymentType}`) : '-'
            }
          />
          <DetailLine
            labelKey="travel.fields.paymentAccount"
            value={
              typeof record.accountId === 'object'
                ? [record.accountId?.name, record.accountId?.code].filter(Boolean).join(' - ')
                : ''
            }
          />
          <DetailLine labelKey="travel.fields.notes" value={record.notes} />
        </section>
        <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-black text-slate-900">Vendor refund receipt history</h2>
          {!receiptHistory.length ? (
            <p className="text-sm font-semibold text-slate-500">No vendor refund receipts recorded.</p>
          ) : receiptHistory.map((entry) => (
            <div key={entry._id} className="flex items-center justify-between border-b border-slate-100 py-2 last:border-0">
              <span className="text-sm font-bold text-slate-700">{formatDateWithOptionalTime(entry.date, entry.time)}{entry.isReversed ? ' · Reversed' : ''}</span>
              <span className="text-sm font-black text-slate-900">{formatTravelMoney(entry.amount)}</span>
            </div>
          ))}
        </section>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm font-semibold text-slate-500">
          {t('travel.vendorReturns.notFound')}
        </div>
      )}
    </TravelMasterPageFrame>
  );
};

export default TravelVendorReturnDetailPage;
