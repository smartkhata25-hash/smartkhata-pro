import { getTravelAccountReturnTo } from '../../utils/travelContext';
import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { formatDocumentReference } from '../../utils/referenceDisplay';
import {
  FaArrowLeft,
  FaEye,
  FaFilePdf,
  FaPlus,
  FaPrint,
  FaShareAlt,
  FaTrash,
  FaUndoAlt,
} from 'react-icons/fa';

import { t } from '../../i18n/i18n';
import {
  deleteTravelRefund,
  fetchTravelCustomerRefundPaymentHistory,
  fetchTravelRefundById,
  fetchTravelVendorRefundReceiptHistory,
  getTravelRefundPdfUrl,
  getTravelRefundPreviewUrl,
  getTravelRefundPrintUrl,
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
  useTravelModal,
} from '../../components/travel/master/TravelMasterUI';
import {
  formatBookingMoney,
  getCustomerName,
  getVendorName,
} from '../../components/travel/bookings/travelBookingConfig';

const Section = ({ children }) => (
  <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
    {children}
  </section>
);

const DetailLine = ({ labelKey, value }) => (
  <div className="min-w-0">
    <p className="text-[11px] font-extrabold uppercase tracking-normal text-slate-400">
      {t(labelKey)}
    </p>
    <p className="mt-1 break-words text-sm font-bold text-slate-800">
      {value === undefined || value === null || value === '' ? '-' : value}
    </p>
  </div>
);

const getInvoiceNumber = (refund) =>
  refund?.originalInvoiceNumber ||
  refund?.originalInvoiceId?.invoiceNumber ||
  refund?.originalInvoiceId?.bookingNumber ||
  '-';

const getId = (value) => (typeof value === 'object' ? value?._id : value) || '';

const getRefundCustomerName = (refund) =>
  getCustomerName(refund?.customer || refund?.customerPartyId || refund?.customerId);

const getRefundItemVendorName = (item) =>
  getVendorName(item?.vendor || item?.vendorPartyId || item?.vendorId);

const TravelRefundDetailPage = () => {
  const { confirm: confirmTravel } = useTravelModal();
  const { id } = useParams();
  const navigate = useNavigate();
  const accountReturnLocation = useLocation();
  const returnPath = getTravelAccountReturnTo(accountReturnLocation, '/travel/refunds');
  const [refund, setRefund] = useState(null);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [pageError, setPageError] = useState('');
  const [paymentHistory, setPaymentHistory] = useState([]);
  const [vendorPaymentHistory, setVendorPaymentHistory] = useState([]);
  const canDelete = hasPermission('travel.bookings.edit');
  const canPayRefund = canDelete || hasPermission('travel.payments');
  const canReceiveVendorRefund = hasPermission('travel.vendors.manage') || hasPermission('travel.payments');

  const loadRefund = useCallback(async () => {
    try {
      setLoading(true);
      setPageError('');

      const data = await fetchTravelRefundById(id);
      setRefund(data);
      const [customerHistory, vendorHistory] = await Promise.all([
        fetchTravelCustomerRefundPaymentHistory(id),
        fetchTravelVendorRefundReceiptHistory('travel_refund', id).catch(() => []),
      ]);
      setPaymentHistory(customerHistory);
      setVendorPaymentHistory(vendorHistory);
    } catch (error) {
      console.error('Travel refund detail load failed:', error);
      setPageError(t('travel.refund.alerts.loadOneFailed'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadRefund();
  }, [loadRefund]);

  const handleDeleteRefund = async () => {
    if (!refund || !canDelete) return;

    const label = refund.refundNumber || t('travel.common.thisRecord');

    if (!(await confirmTravel(buildTravelConfirmMessage('travel.refund.actions.deleteConfirm', label)))) {
      return;
    }

    try {
      setActionLoading(true);
      setPageError('');
      await deleteTravelRefund(id, {
        reason: 'Travel refund reversed and archived by user',
      });
      navigate(returnPath);
    } catch (error) {
      console.error('Travel refund delete failed:', error);
      setPageError(error?.response?.data?.message || t('travel.refund.alerts.deleteFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenPrint = async () => {
    if (!refund?._id) return;

    try {
      await openBackendPrintWindow({ url: getTravelRefundPrintUrl(refund._id) });
    } catch (error) {
      setPageError(error.message || t('alerts.printWindowBlocked'));
    }
  };

  const handleOpenPreview = async () => {
    if (!refund?._id) return;

    try {
      await openBackendPreviewWindow({ url: getTravelRefundPreviewUrl(refund._id) });
    } catch (error) {
      setPageError(error.message || t('alerts.printWindowBlocked'));
    }
  };

  const handleOpenPdf = async () => {
    if (!refund?._id) return;

    try {
      await downloadBackendPdf({
        url: getTravelRefundPdfUrl(refund._id),
        fileName: `TravelRefund-${refund.refundNumber || refund._id}.pdf`,
      });
    } catch (error) {
      setPageError(error.message || t('pdf.shareFailed'));
    }
  };

  const handleSharePdf = async () => {
    if (!refund?._id) return;

    const fileName = `TravelRefund-${refund.refundNumber || refund._id}.pdf`;

    try {
      setShareLoading(true);
      setPageError('');

      await sharePdfDocument({
        pdfUrl: getTravelRefundPdfUrl(refund._id),
        token: localStorage.getItem('token'),
        fileName,
        title: fileName,
        text: fileName,
      });
    } catch (error) {
      console.error('Travel refund PDF share failed:', error);

      setPageError(t('pdf.shareFailed'));
    } finally {
      setShareLoading(false);
    }
  };

  return (
    <TravelMasterPageFrame
      titleKey="travel.refund.detail.title"
      subtitleKey="travel.refund.detail.subtitle"
      actions={
        <div className="flex flex-wrap gap-2">
          <TravelActionButton
            icon={FaArrowLeft}
            variant="secondary"
            onClick={() => navigate(returnPath)}
          >
            {t('travel.refund.actions.backToList')}
          </TravelActionButton>
          <TravelActionButton
            icon={FaPlus}
            variant="soft"
            onClick={() => navigate('/travel/refunds/new')}
          >
            {t('travel.refund.actions.new')}
          </TravelActionButton>
          {refund && (
            <>
              {canPayRefund && Number(refund.customerRefundAmount || 0) > Number(refund.paidBackAmount || 0) && (
                <TravelActionButton
                  icon={FaUndoAlt}
                  variant="danger"
                  onClick={() => {
                    const isParty = refund.customerType === 'party' || Boolean(refund.customerPartyId);
                    const customerId = getId(isParty ? refund.customerPartyId : refund.customerId);
                    navigate(`/travel/payments?mode=customer-refund&customerType=${isParty ? 'party' : 'customer'}&${isParty ? 'customerPartyId' : 'customerId'}=${customerId}&refundId=${refund._id}`);
                  }}
                >
                  Pay refund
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
          {refund && canDelete && (
            <TravelActionButton
              icon={FaTrash}
              variant="danger"
              disabled={actionLoading}
              onClick={handleDeleteRefund}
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

      {loading && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-8 text-center text-sm font-bold text-slate-500">
          {t('travel.common.loading')}
        </div>
      )}

      {!loading && refund && (
        <div className="space-y-4">
          <Section>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailLine
                labelKey="travel.refund.fields.refundNumber"
                value={formatDocumentReference(refund.refundNumber)}
              />
              <DetailLine
                labelKey="travel.refund.fields.originalInvoice"
                value={getInvoiceNumber(refund)}
              />
              <DetailLine
                labelKey="travel.refund.fields.refundDate"
                value={formatDateWithOptionalTime(refund.refundDate, refund.refundTime)}
              />
              <DetailLine
                labelKey="travel.booking.fields.customer"
                value={getRefundCustomerName(refund)}
              />
              <DetailLine
                labelKey="travel.refund.fields.refundMode"
                value={t(`travel.refund.modes.${refund.refundMode || 'partial'}`)}
              />
              <DetailLine
                labelKey="travel.refund.fields.grossRefundAmount"
                value={formatBookingMoney(refund.grossRefundAmount)}
              />
              <DetailLine
                labelKey="travel.refund.fields.penaltyAmount"
                value={formatBookingMoney(refund.penaltyAmount)}
              />
              <DetailLine
                labelKey="travel.refund.fields.customerRefundAmount"
                value={formatBookingMoney(refund.customerRefundAmount)}
              />
              <DetailLine
                labelKey="travel.refund.fields.vendorRecoveryAmount"
                value={formatBookingMoney(refund.vendorRecoveryAmount)}
              />
              <DetailLine
                labelKey="travel.refund.fields.paidBackAmount"
                value={formatBookingMoney(refund.paidBackAmount)}
              />
              <DetailLine
                labelKey="Outstanding customer refund"
                value={formatBookingMoney(Math.max(Number(refund.customerRefundAmount || 0) - Number(refund.paidBackAmount || 0), 0))}
              />
              <DetailLine
                labelKey="travel.booking.fields.paymentAccount"
                value={refund.accountId?.name || '-'}
              />
              <DetailLine labelKey="travel.fields.notes" value={refund.notes} />
            </div>
          </Section>

          <Section>
            <h2 className="mb-3 text-sm font-black text-slate-900">Customer refund settlement history</h2>
            {!paymentHistory.length ? (
              <p className="text-sm font-semibold text-slate-500">No customer refund payments recorded.</p>
            ) : paymentHistory.map((entry) => (
              <div key={entry._id} className="flex items-center justify-between border-b border-slate-100 py-2 last:border-0">
                <span className="text-sm font-bold text-slate-700">{formatDateWithOptionalTime(entry.date, entry.time)}{entry.isReversed ? ' · Reversed' : ''}</span>
                <span className="text-sm font-black text-slate-900">{formatBookingMoney(entry.amount)}</span>
              </div>
            ))}
          </Section>

          <Section>
            <h2 className="mb-3 text-sm font-black text-slate-900">
              {t('travel.refund.sections.items')}
            </h2>
            <div className="space-y-2">
              {(refund.refundItems || []).map((item, index) => (
                <div
                  key={item._id || item.bookingItemId || index}
                  className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 lg:grid-cols-5"
                >
                  <DetailLine labelKey="travel.booking.fields.itemTitle" value={item.title} />
                  <DetailLine
                    labelKey="travel.booking.fields.bookingItem"
                    value={t(`travel.booking.itemTypes.${item.itemType || 'service'}`)}
                  />
                  <DetailLine
                    labelKey="travel.refund.fields.refundAmount"
                    value={formatBookingMoney(item.refundAmount)}
                  />
                  <DetailLine
                    labelKey="travel.booking.fields.vendor"
                    value={getRefundItemVendorName(item)}
                  />
                  <DetailLine
                    labelKey="travel.refund.fields.vendorRecoveryAmount"
                    value={formatBookingMoney(item.vendorRecoveryAmount)}
                  />
                  {canReceiveVendorRefund && Number(item.vendorRecoveryAmount || 0) > 0 && (
                    <TravelActionButton
                      icon={FaUndoAlt}
                      variant="success"
                      onClick={() => {
                        const isParty = item.vendorType === 'party' || Boolean(item.vendorPartyId);
                        const vendorId = getId(isParty ? item.vendorPartyId : item.vendorId);
                        navigate(`/travel/payments?mode=vendor-refund&vendorType=${isParty ? 'party' : 'vendor'}&${isParty ? 'vendorPartyId' : 'vendorId'}=${vendorId}&sourceType=travel_refund&sourceId=${refund._id}`);
                      }}
                    >
                      Receive vendor recovery
                    </TravelActionButton>
                  )}
                </div>
              ))}
              {(refund.refundItems || []).length === 0 && (
                <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-sm font-semibold text-slate-500">
                  {t('travel.refund.empty.items')}
                </p>
              )}
            </div>
          </Section>

          <Section>
            <h2 className="mb-3 text-sm font-black text-slate-900">Vendor recovery settlement history</h2>
            {!vendorPaymentHistory.length ? (
              <p className="text-sm font-semibold text-slate-500">No vendor recovery receipts recorded.</p>
            ) : vendorPaymentHistory.map((entry) => (
              <div key={entry._id} className="flex items-center justify-between border-b border-slate-100 py-2 last:border-0">
                <span className="text-sm font-bold text-slate-700">{formatDateWithOptionalTime(entry.date, entry.time)}{entry.isReversed ? ' · Reversed' : ''}</span>
                <span className="text-sm font-black text-slate-900">{formatBookingMoney(entry.amount)}</span>
              </div>
            ))}
          </Section>

          <Section>
            <h2 className="mb-3 text-sm font-black text-slate-900">
              {t('travel.booking.fields.attachments')}
            </h2>
            <div className="space-y-2">
              {(refund.attachments || []).map((attachment) => (
                <a
                  key={attachment.key || attachment.url}
                  href={attachment.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold text-cyan-700 hover:bg-cyan-50"
                >
                  {attachment.originalName || attachment.key}
                </a>
              ))}
              {(refund.attachments || []).length === 0 && (
                <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-sm font-semibold text-slate-500">
                  {t('travel.booking.empty.attachments')}
                </p>
              )}
            </div>
          </Section>
        </div>
      )}
    </TravelMasterPageFrame>
  );
};

export default TravelRefundDetailPage;
