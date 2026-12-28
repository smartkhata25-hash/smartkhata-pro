import React, { useEffect, useRef, useState } from 'react';
import { formatMoneyDisplay } from '../../utils/money';
import {
  FaArrowLeft,
  FaDownload,
  FaEdit,
  FaExternalLinkAlt,
  FaPrint,
  FaSpinner,
  FaWhatsapp,
} from 'react-icons/fa';
import { useNavigate } from 'react-router-dom';
import WeavingRecordDetailModal from './WeavingRecordDetailModal';
import { useWeavingFeedback } from './WeavingFeedbackModal';

import {
  downloadCounterpartyLedgerPdf,
  getCounterpartyLedger,
  getCounterpartyLedgerOutputUrl,
  getWeavingJournalById,
  openCounterpartyLedgerPrint,
} from '../../services/weavingCommercialService';

import { hasPermission } from '../../utils/permissionHelper';
import { sendWhatsAppReminder } from '../../utils/whatsapp';
import { formatDocumentReference, formatReferenceText } from '../../utils/referenceDisplay';
import { formatWeavingNumber } from '../../utils/weaving/numberDisplay';
import { sendPdfToWhatsApp } from '../../utils/whatsappPdf';
import CompactDateInput from '../CompactDateInput';
import { t } from '../../i18n/i18n';

const money = (value) =>
  `Rs. ${formatMoneyDisplay(value)}`;

const ledgerAmount = formatMoneyDisplay;

const ledgerDate = (value) => {
  const raw = String(value || '').slice(0, 10);
  const parts = raw.split('-');

  return parts.length === 3 ? `${parts[2]}-${parts[1]}` : raw || '-';
};

const ledgerType = (value) => {
  const type = String(value || '');

  const labels = {
    'weaving.sales': 'Sale',
    'weaving.receive_payment': 'RCV Payment',
    'weaving.pay_bill': 'PAY Payment',
    'weaving.purchase': 'Purchase',
    'weaving.party.opening': 'Opening',
    'weaving.sizing': 'Sizing',
  };

  if (labels[type]) return labels[type];

  return (
    type
      .replace(/^weaving\./i, '')
      .replace(/[._-]+/g, ' ')
      .replace(/\b\w/g, (letter) => letter.toUpperCase()) || '-'
  );
};

const ledgerDescription = (row) => {
  const value = String(row.description || '').trim();

  if (!value) return '-';

  if (row.type === 'weaving.sales' && row.reference && value.includes(row.reference)) {
    return '-';
  }

  return value
    .replace(/^Received against\s+/i, 'Against ')
    .replace(/^Received from\s+/i, 'From ')
    .replace(/^Paid against\s+/i, 'Against ')
    .replace(/^Paid to\s+/i, 'To ');
};

export default function WeavingPartyLedgerPanel({ party, onBack, onEdit, fullPage = false }) {
  const navigate = useNavigate();

  const [dates, setDates] = useState({
    from: '',
    to: '',
  });

  const [applied, setApplied] = useState({
    from: '',
    to: '',
  });

  const [ledger, setLedger] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const ledgerScrollRef = useRef(null);
  const loadedPartyIdRef = useRef('');
  const autoScrolledPartyIdRef = useRef('');
  useWeavingFeedback(error, setError, { type: 'error' });
  const [journalDetail, setJournalDetail] = useState(null);

  const openLedgerSource = async (row) => {
    const source = row.source || { kind: 'journal', id: row._id, journalId: row._id };
    const deny = (permission) => {
      if (hasPermission(permission)) return false;
      setError('You do not have permission to view this source record.');
      return true;
    };

    if (source.kind === 'opening') {
      if (deny('weaving.counterparties.edit')) return;
      if (onEdit) {
        onEdit({ focus: 'opening' });
        return;
      }
      const partyTab = party.serviceTypes?.includes('sizing') ? 'sizing' : party.role || 'both';
      navigate(`/weaving/parties?tab=${partyTab}&edit=${party._id}&focus=opening`);
      return;
    }
    if (source.kind === 'purchase') {
      if (deny('weaving.purchases.view')) return;
      const purchaseTab =
        source.purchaseType === 'yarn' || source.purchaseType === 'fabric'
          ? source.purchaseType
          : 'general';
      navigate(`/weaving/purchase?tab=${purchaseTab}&purchaseId=${source.id}`);
      return;
    }
    if (source.kind === 'payment') {
      if (deny('weaving.payments.view')) return;
      navigate(`/weaving/payments?tab=history&transactionId=${source.id}`);
      return;
    }
    if (source.kind === 'sale_invoice') {
      if (deny('weaving.sales.view')) return;
      navigate(`/weaving/sales-settlement?tab=invoices&invoiceId=${source.id}`);
      return;
    }
    if (source.kind === 'sizing_bill') {
      if (deny('weaving.sizing.view')) return;
      navigate(`/weaving/sizing?tab=receiving&billId=${source.id}`);
      return;
    }

    try {
      setError('');
      setJournalDetail(await getWeavingJournalById(source.journalId || row._id));
    } catch (reason) {
      setError(
        reason.response?.status === 404
          ? 'Source record is no longer available.'
          : reason.response?.data?.message || 'Could not open source record.'
      );
    }
  };

  useEffect(() => {
    if (!party?._id) {
      setLedger(null);
      loadedPartyIdRef.current = '';
      return;
    }

    let current = true;

    setLoading(true);
    setError('');

    getCounterpartyLedger(party._id, applied)
      .then((data) => {
        if (current) {
          loadedPartyIdRef.current = String(party._id);
          setLedger(data);
        }
      })
      .catch((reason) => {
        if (current) {
          setError(reason.response?.data?.message || 'Could not load ledger');
        }
      })
      .finally(() => {
        if (current) {
          setLoading(false);
        }
      });

    return () => {
      current = false;
    };
  }, [party?._id, applied]);

  useEffect(() => {
    const partyId = String(party?._id || '');
    if (
      !partyId ||
      loading ||
      loadedPartyIdRef.current !== partyId ||
      autoScrolledPartyIdRef.current === partyId ||
      !ledger?.rows?.length
    ) {
      return undefined;
    }

    const frame = window.requestAnimationFrame(() => {
      const scrollArea = ledgerScrollRef.current;
      if (!scrollArea) return;
      scrollArea.scrollTop = scrollArea.scrollHeight;
      autoScrolledPartyIdRef.current = partyId;
    });

    return () => window.cancelAnimationFrame(frame);
  }, [party?._id, loading, ledger]);

  if (!party) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center rounded-md border bg-white text-slate-400">
        Select a party to open its ledger
      </div>
    );
  }

  const params = applied;

  const shareBalance = () =>
    party.phone
      ? sendWhatsAppReminder({
          phone: party.phone,
          customerName: party.name,
          balance: formatWeavingNumber(Math.abs(ledger?.summary?.closing || 0)),
          businessName: 'Smart Khata',
          lang: 'en',
        })
      : setError('Add a phone number before using WhatsApp');

  const sharePdf = () =>
    party.phone
      ? sendPdfToWhatsApp({
          phone: party.phone,
          customerName: party.name,
          balance: formatWeavingNumber(Math.abs(ledger?.summary?.closing || 0)),
          businessName: 'Smart Khata',
          lang: 'en',
          pdfUrl: getCounterpartyLedgerOutputUrl(party._id, 'pdf', params),
          token: localStorage.getItem('token'),
        })
      : setError('Add a phone number before using WhatsApp');

  const summaryItems = ledger
    ? [
        ['Opening', ledger.summary.opening],
        ['Debit', ledger.summary.debit],
        ['Credit', ledger.summary.credit],
        ['Closing', ledger.summary.closing],
      ]
    : [];

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-slate-200 bg-white shadow-sm">
      {/* NAME + SUMMARY + ACTIONS */}
      <div className="flex min-h-[48px] shrink-0 flex-wrap items-center gap-2 border-b bg-gradient-to-r from-teal-50 via-emerald-50 to-blue-50 px-3 py-1.5">
        {onBack && (
          <button
            type="button"
            title="Back to Parties"
            aria-label="Back to Parties"
            onClick={onBack}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-white"
          >
            <FaArrowLeft />
          </button>
        )}

        {/* PARTY NAME ONLY */}
        <div className="min-w-[120px] max-w-[220px] shrink-0">
          <h2 className="truncate text-base font-bold text-slate-900" title={party.name}>
            {party.name}
          </h2>
        </div>

        {/* COMPACT SUMMARY */}
        {loading ? (
          <div className="flex h-8 flex-1 items-center justify-center">
            <FaSpinner className="animate-spin text-lg text-teal-700" />
          </div>
        ) : ledger ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 max-sm:basis-full">
            {summaryItems.map(([label, value]) => (
              <div
                key={label}
                className="flex h-9 min-w-[100px] flex-1 items-center gap-2 rounded-md border border-slate-200 bg-white/90 px-2.5 sm:min-w-[112px] sm:flex-none"
              >
                <span className="text-[10px] font-semibold uppercase text-slate-500">{label}</span>

                <span className="ml-auto whitespace-nowrap text-xs font-bold text-slate-900">
                  {money(value)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {/* ACTIONS */}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {onEdit && (
            <button
              type="button"
              title="Edit"
              aria-label="Edit"
              onClick={onEdit}
              className="flex h-8 w-8 items-center justify-center rounded-md text-blue-700 hover:bg-white"
            >
              <FaEdit />
            </button>
          )}

          <button
            type="button"
            title="WhatsApp balance"
            aria-label="WhatsApp balance"
            onClick={shareBalance}
            disabled={!party.phone}
            className="flex h-8 w-8 items-center justify-center rounded-md text-emerald-700 hover:bg-white disabled:opacity-35"
          >
            <FaWhatsapp />
          </button>

          {!fullPage && (
            <button
              type="button"
              title="Open Full Ledger"
              aria-label="Open Full Ledger"
              onClick={() => navigate(`/weaving/party-ledger?partyId=${party._id}`)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-teal-700 hover:bg-white"
            >
              <FaExternalLinkAlt />
            </button>
          )}
        </div>
      </div>

      {/* DATE FILTER + PRINT / PDF */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
        <CompactDateInput
          value={dates.from}
          onChange={(value) => setDates({ ...dates, from: value })}
          label={t('date.from')}
          variant="from"
          max={dates.to || undefined}
        />

        <CompactDateInput
          value={dates.to}
          onChange={(value) => setDates({ ...dates, to: value })}
          label={t('date.to')}
          variant="to"
          min={dates.from || undefined}
        />

        <button
          type="button"
          onClick={() => setApplied(dates)}
          className="h-9 rounded-md bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
        >
          Load
        </button>

        <button
          type="button"
          onClick={() => {
            setDates({
              from: '',
              to: '',
            });

            setApplied({
              from: '',
              to: '',
            });
          }}
          className="h-9 rounded-md border px-3 text-sm text-slate-700 hover:bg-slate-50"
        >
          Clear
        </button>

        <div className="ml-auto flex gap-1">
          <button
            type="button"
            title="Print"
            aria-label="Print"
            onClick={() => openCounterpartyLedgerPrint(party._id, params)}
            className="flex h-9 w-9 items-center justify-center rounded-md border text-slate-700 hover:bg-slate-50"
          >
            <FaPrint />
          </button>

          <button
            type="button"
            title="Download PDF"
            aria-label="Download PDF"
            onClick={() => downloadCounterpartyLedgerPdf(party._id, params)}
            className="flex h-9 w-9 items-center justify-center rounded-md border text-blue-700 hover:bg-blue-50"
          >
            <FaDownload />
          </button>

          <button
            type="button"
            title="Share Ledger PDF"
            aria-label="Share Ledger PDF"
            disabled={!party.phone}
            onClick={sharePdf}
            className="flex h-9 w-9 items-center justify-center rounded-md border text-emerald-700 hover:bg-emerald-50 disabled:opacity-35"
          >
            <FaWhatsapp />
          </button>
        </div>
      </div>

      {/* ERROR */}

      {/* LEDGER TABLE */}
      {loading && !ledger ? (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <FaSpinner className="animate-spin text-2xl text-teal-700" />
        </div>
      ) : ledger ? (
        <div ref={ledgerScrollRef} className="min-h-0 flex-1 overflow-auto">
          <table data-wv-grid="ledger" className="w-full min-w-[760px] border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-slate-900 text-[11px] font-bold uppercase text-white">
              <tr>
                {['Date', 'Ref', 'Type', 'Description', 'Debit', 'Credit', 'Balance'].map(
                  (heading) => (
                    <th
                      key={heading}
                      className={`border-r border-slate-700 px-3 py-2.5 last:border-r-0 ${
                        ['Debit', 'Credit', 'Balance'].includes(heading)
                          ? 'text-center'
                          : 'text-left'
                      }`}
                    >
                      {heading}
                    </th>
                  )
                )}
              </tr>
            </thead>

            <tbody>
              {ledger.rows.length ? (
                ledger.rows.map((row, index) => (
                  <tr
                    key={row._id}
                    tabIndex={0}
                    role="button"
                    aria-label={`Open source for ${row.description || row.type || 'ledger transaction'}`}
                    onClick={() => openLedgerSource(row)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        openLedgerSource(row);
                      }
                    }}
                    className={`cursor-pointer border-b border-slate-200 transition hover:bg-teal-50 focus:bg-teal-50 focus:outline-none ${
                      index % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
                    }`}
                  >
                    <td className="whitespace-nowrap border-r border-slate-200 px-3 py-2 text-center">
                      {ledgerDate(row.date)}
                    </td>

                    <td className="whitespace-nowrap border-r border-slate-200 px-3 py-2 font-semibold text-slate-800">
                      {formatDocumentReference(row.reference) || '-'}
                    </td>

                    <td className="whitespace-nowrap border-r border-slate-200 px-3 py-2">
                      <span className="inline-flex rounded-full border border-teal-200 bg-teal-50 px-2 py-1 text-[11px] font-bold text-teal-700">
                        {ledgerType(row.type)}
                      </span>
                    </td>

                    <td className="border-r border-slate-200 px-3 py-2 text-slate-600">
                      {formatReferenceText(ledgerDescription(row))}
                    </td>

                    <td className="whitespace-nowrap border-r border-slate-200 px-3 py-2 text-center font-semibold text-slate-800">
                      {row.debit ? ledgerAmount(row.debit) : '-'}
                    </td>

                    <td className="whitespace-nowrap border-r border-slate-200 px-3 py-2 text-center font-semibold text-emerald-700">
                      {row.credit ? ledgerAmount(row.credit) : '-'}
                    </td>

                    <td className="whitespace-nowrap px-3 py-2 text-center font-bold text-slate-900">
                      {ledgerAmount(row.runningBalance)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="7" className="px-4 py-10 text-center text-slate-400">
                    No ledger entries in this period
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-gradient-to-r from-slate-100 via-teal-50 to-slate-100 text-xs font-bold">
              <tr>
                <td colSpan="4" className="border-t-2 border-slate-300 px-3 py-2 text-right text-slate-700">
                  {t('ledger.totals')}
                </td>
                <td className="whitespace-nowrap border-t-2 border-slate-300 px-3 py-2 text-center text-slate-800">
                  {ledgerAmount(ledger.summary.debit)}
                </td>
                <td className="whitespace-nowrap border-t-2 border-slate-300 px-3 py-2 text-center text-emerald-700">
                  {ledgerAmount(ledger.summary.credit)}
                </td>
                <td className="whitespace-nowrap border-t-2 border-slate-300 px-3 py-2 text-center text-blue-700">
                  {ledgerAmount(ledger.summary.closing)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <div className="min-h-0 flex-1" />
      )}
      {journalDetail && (
        <WeavingRecordDetailModal
          title="Journal Entry Details"
          fields={[
            ['Date', String(journalDetail.date || '').slice(0, 10)],
            ['Description', formatReferenceText(journalDetail.description)],
            ['Source', journalDetail.originModule || journalDetail.sourceType],
            ['Reference', formatDocumentReference(journalDetail.billNo || journalDetail.referenceId)],
            [
              'Reversal',
              journalDetail.isReversal ? 'Yes' : journalDetail.isReversed ? 'Reversed' : 'No',
            ],
          ]}
          lines={journalDetail.lines || []}
          columns={[
            {
              key: 'account',
              label: 'Account',
              render: (line) => line.account?.name || line.account?.code,
            },
            { key: 'type', label: 'Debit / Credit' },
            { key: 'amount', label: 'Amount', render: (line) => money(line.amount) },
          ]}
          onClose={() => setJournalDetail(null)}
        />
      )}
    </section>
  );
}
