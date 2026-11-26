import React, { useState, useEffect, useRef } from 'react';
import { formatMoneyDisplay } from '../utils/money';
import { formatDocumentReference } from '../utils/referenceDisplay';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import PageLayout from '../components/PageLayout';
import { getCustomerDetailedLedger } from '../services/customerDetailLedgerService';

import { t, getCurrentLanguage } from '../i18n/i18n';
import { sendPdfToWhatsApp } from '../utils/whatsappPdf';
import WhatsAppShareModal from '../components/WhatsAppShareModal';
import { FaWhatsapp } from 'react-icons/fa';
import usePageMemory from '../hooks/usePageMemory';
import { fetchTravelCustomers } from '../services/travelMasterService';
import { buildTravelRouteState, isTravelContext } from '../utils/travelContext';
import useTravelScopedFeedback from '../hooks/useTravelScopedFeedback';
import useTravelLedgerDelete from '../hooks/useTravelLedgerDelete';
import TravelLedgerRowActions from '../components/travel/TravelLedgerRowActions';
import { resolveTravelLedgerEditPath } from '../utils/travelLedgerActionResolver';
const API = process.env.REACT_APP_API_BASE_URL;

const CUSTOMER_DETAIL_LEDGER_DEFAULTS = {
  selectedCustomerId: '',
  customerName: '',
  startDate: '',
  endDate: '',
  searchText: '',
};

export default function CustomerDetailLedgerPage() {
  const { customerId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const token = localStorage.getItem('token');
  const isTravelLedger = isTravelContext(location);
  const showLedgerError = useTravelScopedFeedback(isTravelLedger ? 'travel' : '');

  const [blocks, setBlocks] = useState([]);

  const [summary, setSummary] = useState({
    opening: 0,
    debit: 0,
    credit: 0,
    closing: 0,
  });
  const summaryMoneyIn = isTravelLedger ? summary.credit : summary.debit;
  const summaryMoneyOut = isTravelLedger ? summary.debit : summary.credit;

  const [loading, setLoading] = useState(false);

  const [customers, setCustomers] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [showShareModal, setShowShareModal] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const handledRouteCustomerRef = useRef('');
  const ledgerRequestRef = useRef({ sequence: 0, inFlightKey: '', entityId: '', hasData: false });

  const { state: pageMemory, updateField: updatePageField } = usePageMemory(
    isTravelLedger
      ? 'travel_customer_detail_ledger_page_state'
      : 'customer_detail_ledger_page_state',
    CUSTOMER_DETAIL_LEDGER_DEFAULTS,
    {
      expiryHours: 24,
      delay: 350,
    }
  );

  const { selectedCustomerId, customerName, startDate, endDate, searchText } = pageMemory;

  const setSelectedCustomerId = React.useCallback(
    (value) => updatePageField('selectedCustomerId', value || ''),
    [updatePageField]
  );

  const setCustomerName = React.useCallback(
    (value) => updatePageField('customerName', value || ''),
    [updatePageField]
  );

  const setStartDate = React.useCallback(
    (value) => updatePageField('startDate', value),
    [updatePageField]
  );

  const setEndDate = React.useCallback(
    (value) => updatePageField('endDate', value),
    [updatePageField]
  );

  const setSearchText = React.useCallback(
    (value) => updatePageField('searchText', value),
    [updatePageField]
  );

  // ✅ Print Size (Default A5, Remembered)
  const [printSize, setPrintSize] = useState(localStorage.getItem('detailLedgerPrintSize') || 'A5');

  const buildPrintQuery = React.useCallback(
    (params = {}) => {
      const query = new URLSearchParams(params);

      if (isTravelLedger) {
        query.set('moduleScope', 'travel');
      }

      return query.toString();
    },
    [isTravelLedger]
  );

  useEffect(() => {
    localStorage.setItem('detailLedgerPrintSize', printSize);
  }, [printSize]);

  // 🔢 PRINT SUMMARY CALCULATION (SAFE)

  const loadData = React.useCallback(
    async (cid, s = '', e = '') => {
      if (!cid) {
        setBlocks([]);
        setSummary({ opening: 0, debit: 0, credit: 0, closing: 0 });

        return;
      }

      const customer = customers.find((item) => String(item._id) === String(cid));

      if (!customer) {
        return;
      }

      const requestKey = `${cid}|${s || ''}|${e || ''}|${isTravelLedger ? 'travel' : 'trading'}`;
      if (ledgerRequestRef.current.inFlightKey === requestKey) return;
      const requestId = ledgerRequestRef.current.sequence + 1;
      const changedEntity = ledgerRequestRef.current.entityId !== String(cid);
      ledgerRequestRef.current = {
        ...ledgerRequestRef.current,
        sequence: requestId,
        inFlightKey: requestKey,
        entityId: String(cid),
        hasData: changedEntity ? false : ledgerRequestRef.current.hasData,
      };
      if (changedEntity) {
        setBlocks([]);
        setSummary({ opening: 0, debit: 0, credit: 0, closing: 0 });
      }
      setLoading(!ledgerRequestRef.current.hasData);

      try {
        const detail = await getCustomerDetailedLedger(cid, s || '', e || '', {
          moduleScope: isTravelLedger ? 'travel' : '',
        });

        const detailRows = Array.isArray(detail?.ledger) ? detail.ledger : [];

        if (ledgerRequestRef.current.sequence !== requestId) return;

        setSelectedCustomerId(cid);

        setCustomerName(detail?.customerName || customer.name || '');

        setSummary({
          opening: Number(detail?.openingBalance || 0),
          debit: Number(detail?.totalDebit || 0),
          credit: Number(detail?.totalCredit || 0),
          closing: Number(detail?.closingBalance || 0),
        });

        setBlocks(buildBlocks(detailRows));
        ledgerRequestRef.current.hasData = true;
      } catch (err) {
        if (ledgerRequestRef.current.sequence !== requestId) return;
        if (ledgerRequestRef.current.hasData) return;
        console.error(`❌ ${t('alerts.detailLedgerLoadFailed')}`, err);

        if (!ledgerRequestRef.current.hasData) {
          setBlocks([]);
          setSummary({ opening: 0, debit: 0, credit: 0, closing: 0 });
        }
      } finally {
        if (ledgerRequestRef.current.sequence === requestId) {
          ledgerRequestRef.current.inFlightKey = '';
          setLoading(false);
        }
      }
    },
    [customers, isTravelLedger, setSelectedCustomerId, setCustomerName]
  );
  useEffect(() => {
    if (!customerId) return;
    if (customers.length === 0) return;

    if (handledRouteCustomerRef.current === String(customerId)) {
      return;
    }

    const customer = customers.find((item) => String(item._id) === String(customerId));

    if (!customer) return;

    handledRouteCustomerRef.current = String(customerId);

    setSelectedCustomerId(customer._id);
    setCustomerName(customer.name || '');

    loadData(customer._id, startDate, endDate);
  }, [customerId, customers, startDate, endDate, loadData, setSelectedCustomerId, setCustomerName]);

  useEffect(() => {
    if (customerId) return;
    if (!selectedCustomerId) return;
    if (customers.length === 0) return;

    const customer = customers.find((item) => String(item._id) === String(selectedCustomerId));

    if (!customer) return;

    loadData(selectedCustomerId, startDate, endDate);
  }, [customerId, selectedCustomerId, customers, startDate, endDate, loadData]);
  useEffect(() => {
    if (isTravelLedger) {
      fetchTravelCustomers({ includeBalance: 'true' }, { forceRefresh: true })
        .then((data) => {
          setCustomers(Array.isArray(data) ? data : []);
        })
        .catch(() => {
          setCustomers([]);
        });

      return;
    }

    fetch(`${API}/api/customers`, {
      headers: {
        Authorization: `Bearer ${localStorage.getItem('token')}`,
      },
    })
      .then((res) => res.json())
      .then((data) => {
        setCustomers(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        setCustomers([]);
      });
  }, [isTravelLedger]);

  // 🔹 Journal rows → Invoice-style blocks (WITH ITEMS)
  const buildBlocks = (ledger = []) => {
    const map = new Map();

    for (const row of ledger) {
      const key = row.referenceId || row._id;

      if (!map.has(key)) {
        map.set(key, {
          key,
          _id: row._id,
          referenceId: row.referenceId,
          invoiceId: row.invoiceId,
          originModule: row.originModule,
          moduleScope: row.moduleScope,
          billNo: row.billNo || '-',
          date: row.date,
          sourceType: row.sourceType,
          sourceLabel:
            row.sourceLabel ||
            (row.sourceType === 'opening_sale_invoice'
              ? 'Opening Sale Invoice'
              : row.sourceType === 'sale_invoice'
                ? t('saleInvoice')
                : row.sourceType === 'refund_invoice'
                  ? t('refund.sale')
                  : row.sourceType === 'receive_payment'
                    ? t('receivePayment')
                    : '-'),
          items: [],
          debit: 0,
          credit: 0,
          balance: row.balance,
        });
      }

      const block = map.get(key);

      block.debit += row.debit || 0;
      block.credit += row.credit || 0;

      if (Array.isArray(row.items) && row.items.length > 0) {
        block.items.push(...row.items);
      }
    }

    return Array.from(map.values());
  };

  const handleLedgerDeleted = React.useCallback(
    () => loadData(selectedCustomerId, startDate, endDate),
    [endDate, loadData, selectedCustomerId, startDate]
  );
  const ledgerDelete = useTravelLedgerDelete({
    enabled: isTravelLedger,
    onDeleted: handleLedgerDeleted,
  });
  const filteredBlocks = blocks.filter((blk) => {
    if (!searchText) return true;

    const text = searchText.toLowerCase();

    const matchBill = (blk.billNo || '').toLowerCase().includes(text);

    const matchSource = (blk.sourceLabel || '').toLowerCase().includes(text);

    const matchItems =
      Array.isArray(blk.items) &&
      blk.items.some((it) => (it.productName || '').toLowerCase().includes(text));

    return matchBill || matchSource || matchItems;
  });
  const applyQuickRange = (type) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let start = '';
    let end = '';

    switch (type) {
      case 'today':
        start = end = today;
        break;

      case 'yesterday': {
        const y = new Date(today);
        y.setDate(y.getDate() - 1);
        start = end = y;
        break;
      }

      case 'this_week': {
        const d = new Date(today);
        const day = d.getDay() || 7;
        d.setDate(d.getDate() - day + 1);
        start = d;
        end = today;
        break;
      }

      case 'last_week': {
        const d = new Date(today);
        const day = d.getDay() || 7;
        d.setDate(d.getDate() - day - 6);
        start = new Date(d);
        end = new Date(d);
        end.setDate(start.getDate() + 6);
        break;
      }

      case 'this_month':
        start = new Date(today.getFullYear(), today.getMonth(), 1);
        end = today;
        break;

      case 'last_month':
        start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
        end = new Date(today.getFullYear(), today.getMonth(), 0);
        break;

      case 'last_3_months':
        start = new Date(today.getFullYear(), today.getMonth() - 3, today.getDate());
        end = today;
        break;

      case 'last_6_months':
        start = new Date(today.getFullYear(), today.getMonth() - 6, today.getDate());
        end = today;
        break;

      case 'last_year':
        start = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
        end = today;
        break;

      default:
        return;
    }

    const toYMD = (d) => d.toISOString().split('T')[0];

    const s = toYMD(start);
    const e = toYMD(end);

    setStartDate(s);
    setEndDate(e);

    loadData(selectedCustomerId, s, e);
  };

  return (
    <PageLayout
      title={<span className="no-print">{t('ledger.customerDetailed')}</span>}
      headerContent={
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            background: '#eef2ff',
            borderRadius: 12,
            padding: '8px 12px',
            border: '1px solid #c7d2fe',
          }}
        >
          {/* 🔍 Customer Search */}
          <div style={{ position: 'relative' }}>
            <input
              placeholder={t('customer.search')}
              value={customerName}
              onChange={(e) => {
                const value = e.target.value;

                setCustomerName(value);
                setShowSuggestions(true);

                if (selectedCustomerId) {
                  setSelectedCustomerId('');
                  setBlocks([]);

                  setSummary({
                    opening: 0,
                    debit: 0,
                    credit: 0,
                    closing: 0,
                  });
                }
              }}
              onFocus={() => setShowSuggestions(true)}
              style={{
                height: window.innerWidth < 768 ? 32 : 36,
                width: window.innerWidth < 768 ? 120 : 220,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: window.innerWidth < 768 ? '0 4px' : '0 10px',
                fontWeight: 600,
                background: '#ffffff',
              }}
            />

            {/* 🔽 Suggestions List */}
            {showSuggestions && customerName && (
              <div
                style={{
                  position: 'absolute',
                  top: 40,
                  left: 0,
                  right: 0,
                  background: '#ffffff',
                  border: '1px solid #e5e7eb',
                  borderRadius: 8,
                  maxHeight: 200,
                  overflowY: 'auto',
                  zIndex: 50,
                }}
              >
                {customers
                  .filter((c) => c.name.toLowerCase().includes(customerName.toLowerCase()))
                  .slice(0, 10)
                  .map((c) => (
                    <div
                      key={c._id}
                      onClick={() => {
                        handledRouteCustomerRef.current = String(c._id);

                        setCustomerName(c.name);
                        setSelectedCustomerId(c._id);
                        setShowSuggestions(false);

                        navigate(
                          `/customer-ledger/${c._id}/detail${isTravelLedger ? '?moduleScope=travel' : ''}`,
                          {
                            replace: true,
                            state: isTravelLedger
                              ? buildTravelRouteState('/travel/customers')
                              : undefined,
                          }
                        );

                        loadData(c._id, startDate, endDate);
                      }}
                      style={{
                        padding: '8px 10px',
                        cursor: 'pointer',
                        borderBottom: '1px solid #f1f5f9',
                      }}
                    >
                      {c.name}
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* 🔹 Manual Date (Custom) */}
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              borderRadius: 8,
              border: '1px solid #93c5fd',
              padding: '0 10px',
              background: '#ffffff',
            }}
          />

          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              borderRadius: 8,
              border: '1px solid #93c5fd',
              padding: '0 10px',
              background: '#ffffff',
            }}
          />

          <button
            className="btn btn-primary"
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              padding: window.innerWidth < 768 ? '0 10px' : '0 18px',
            }}
            onClick={() => loadData(selectedCustomerId, startDate, endDate)}
          >
            {t('load')}
          </button>

          <select
            value={printSize}
            onChange={(e) => setPrintSize(e.target.value)}
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              borderRadius: 8,
              border: '1px solid #93c5fd',
              padding: '0 10px',
              background: '#ffffff',
              fontWeight: 600,
            }}
          >
            <option value="A5">A5</option>
            <option value="A4">A4</option>
          </select>

          <button
            disabled={!selectedCustomerId}
            onClick={async () => {
              if (!selectedCustomerId) return;

              const query = buildPrintQuery({
                startDate: startDate || '',
                endDate: endDate || '',
                size: printSize,
                lang: getCurrentLanguage(),
              });

              try {
                const response = await fetch(
                  `${process.env.REACT_APP_API_BASE_URL}/api/print/customer-detail-ledger/${selectedCustomerId}/html?${query}`,
                  {
                    headers: {
                      Authorization: `Bearer ${token}`,
                    },
                  }
                );

                const html = await response.text();

                const newWindow = window.open('', '_blank');

                newWindow.document.write(html);
                newWindow.document.close();

                newWindow.onload = function () {
                  newWindow.focus();

                  // ✅ Open print dialog
                  newWindow.print();

                  // ✅ Close after print
                  newWindow.onafterprint = function () {
                    newWindow.close();
                  };

                  // ✅ Fallback for Edge/other browsers
                  setTimeout(() => {
                    if (!newWindow.closed) {
                      newWindow.close();
                    }
                  }, 1000);
                };
              } catch (error) {
                showLedgerError(t('alerts.printFailed'));
              }
            }}
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              width: window.innerWidth < 768 ? 36 : 'auto',
              padding: window.innerWidth < 768 ? '0' : '0 16px',
              borderRadius: 8,
              border: 'none',
              fontWeight: 700,
              color: '#fff',
              cursor: 'pointer',
              background: 'linear-gradient(135deg,#6366f1,#4338ca)',
              boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
            }}
          >
            {window.innerWidth < 768 ? '🖨️' : `🖨 ${t('common.print')}`}
          </button>
          <button
            disabled={!selectedCustomerId || pdfLoading}
            onClick={async () => {
              if (!selectedCustomerId) return;

              const query = buildPrintQuery({
                startDate: startDate || '',
                endDate: endDate || '',
                size: printSize,
                lang: getCurrentLanguage(),
              });

              try {
                setPdfLoading(true);

                const response = await fetch(
                  `${process.env.REACT_APP_API_BASE_URL}/api/print/customer-detail-ledger/${selectedCustomerId}/pdf?${query}`,
                  {
                    headers: {
                      Authorization: `Bearer ${token}`,
                    },
                  }
                );

                const blob = await response.blob();
                const url = window.URL.createObjectURL(blob);

                const link = document.createElement('a');
                link.href = url;

                const safeName = (customerName || 'Customer').replace(/\s+/g, '-');
                link.download = `${safeName}-Detail-Ledger.pdf`;

                document.body.appendChild(link);
                link.click();
                link.remove();

                window.URL.revokeObjectURL(url);
              } catch (error) {
                showLedgerError(t('alerts.pdfFailed'));
              } finally {
                setPdfLoading(false);
              }
            }}
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              width: window.innerWidth < 768 ? 36 : 'auto',
              padding: window.innerWidth < 768 ? '0' : '0 16px',
              borderRadius: 8,
              border: 'none',
              fontWeight: 700,
              color: '#fff',
              cursor: pdfLoading ? 'not-allowed' : 'pointer',
              opacity: pdfLoading ? 0.7 : 1,
              transition: 'all 0.2s ease',
              background: pdfLoading ? '#9ca3af' : 'linear-gradient(135deg,#f59e0b,#d97706)',
              boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
            }}
          >
            {pdfLoading
              ? `⏳ ${t('pdf.preparing')}`
              : window.innerWidth < 768
                ? '📄'
                : `📄 ${t('common.pdf')}`}
          </button>
          <button
            disabled={!selectedCustomerId}
            onClick={() => {
              setShowShareModal(true);
            }}
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              width: window.innerWidth < 768 ? 34 : 40,
              borderRadius: 8,
              border: 'none',
              cursor: 'pointer',
              background: 'linear-gradient(135deg,#25D366,#128C7E)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <FaWhatsapp size={18} color="#fff" />
          </button>

          {/* 🔹 Date Range Dropdown */}
          <select
            onChange={(e) => {
              if (e.target.value) {
                applyQuickRange(e.target.value);
                e.target.value = '';
              }
            }}
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              borderRadius: 8,
              border: '1px solid #93c5fd',
              padding: '0 10px',
              background: '#ffffff',
              fontWeight: 600,
              minWidth: window.innerWidth < 768 ? 120 : 180,
            }}
          >
            <option value="">{t('ledger.quickRange')}</option>
            <option value="today">{t('date.today')}</option>
            <option value="yesterday">{t('date.yesterday')}</option>
            <option value="this_week">{t('date.thisWeek')}</option>
            <option value="last_week">{t('date.lastWeek')}</option>
            <option value="this_month">{t('date.thisMonth')}</option>
            <option value="last_month">{t('date.lastMonth')}</option>
            <option value="last_3_months">{t('date.last3Months')}</option>
            <option value="last_6_months">{t('date.last6Months')}</option>
            <option value="last_year">{t('date.lastYear')}</option>
          </select>
          <input
            placeholder="Search bill, product, description..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{
              height: window.innerWidth < 768 ? 32 : 36,
              width: window.innerWidth < 768 ? 110 : 260,
              borderRadius: 8,
              border: '1px solid #93c5fd',
              padding: '0 12px',
            }}
          />
        </div>
      }
      headerCards={
        <>
          <div className="card">
            <div style={{ fontSize: 12, color: '#6b7280' }}>{t('ledger.opening')}</div>
            <div style={{ fontWeight: 800 }}>{formatMoneyDisplay(summary.opening)}</div>
          </div>

          <div className="card">
            <div style={{ fontSize: 12, color: '#16a34a' }}>{t('credit')}</div>
            <div style={{ fontWeight: 800 }}>{formatMoneyDisplay(summary.debit)}</div>
          </div>

          <div className="card">
            <div style={{ fontSize: 12, color: '#dc2626' }}>{t('debit')}</div>
            <div style={{ fontWeight: 800 }}>{formatMoneyDisplay(summary.credit)}</div>
          </div>

          <div className="card">
            <div style={{ fontSize: 12, color: '#2563eb' }}>{t('ledger.closing')}</div>
            <div style={{ fontWeight: 800 }}>{formatMoneyDisplay(summary.closing)}</div>
          </div>
        </>
      }
    >
      {/* 🔽 PRINT + PDF SECTION */}
      {loading && blocks.length === 0 ? (
        <p>{t('common.loading')}</p>
      ) : blocks.length === 0 ? (
        <p>{t('common.noRecords')}</p>
      ) : (
        /* 🔽 SCROLLABLE DETAIL LEDGER AREA */
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            overflowX: 'hidden',
            minHeight: 0,
          }}
        >
          <div id="print-section">
            {/* 🧾 PRINT HEADER — FIRST PAGE ONLY */}
            <table className="table print-ledger-table">
              <thead>
                <tr>
                  <th colSpan={4} style={{ textAlign: 'center', fontWeight: 700 }}>
                    {t('ledger.customerLedger')}
                  </th>
                  <th colSpan={4} style={{ textAlign: 'center' }}>
                    {customerName || '-'}
                  </th>
                  <th colSpan={4} style={{ textAlign: 'right' }}>
                    {startDate && endDate
                      ? `${startDate} ${t('common.to')} ${endDate}`
                      : t('ledger.allDates')}
                  </th>
                </tr>

                <tr>
                  <th colSpan={12} style={{ textAlign: 'center', fontSize: 12 }}>
                    {t('debit')}: {formatMoneyDisplay(summaryMoneyIn)} &nbsp; | &nbsp; {t('credit')}:{' '}
                    {formatMoneyDisplay(summaryMoneyOut)} &nbsp; | &nbsp; {t('ledger.closing')}:{' '}
                    {formatMoneyDisplay(summary.closing)}
                  </th>
                </tr>
              </thead>
            </table>

            {/* 📄 LEDGER BLOCKS */}
            {(searchText ? filteredBlocks : blocks).map((blk) => (
              <div
                key={blk.key}
                className={`ledger-block ${blk.sourceType}`}
                style={{
                  border: '1px solid #e5e7eb',
                  borderRadius: 8,
                  padding: 8,
                  marginBottom: 6,
                }}
              >
                {/* 🔹 Block Header */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                    fontWeight: 700,
                    marginBottom: 6,
                  }}
                >
                  <span>
                    {blk.sourceLabel} #{formatDocumentReference(blk.billNo)} — {new Date(blk.date).toLocaleDateString()}
                  </span>
                  {isTravelLedger && (
                    <TravelLedgerRowActions
                      entry={blk}
                      editPath={resolveTravelLedgerEditPath(blk)}
                      canDelete={ledgerDelete.canDeleteEntry(blk)}
                      deleting={String(ledgerDelete.deletingEntryId) === String(blk._id || blk.key)}
                      onEdit={(_entry, path) => navigate(path)}
                      onDelete={ledgerDelete.deleteEntry}
                    />
                  )}
                </div>

                {/* 🔹 PRODUCT TABLE */}
                {blk.items.length > 0 && (
                  <table className="table" style={{ marginBottom: 4 }}>
                    <thead>
                      <tr>
                        <th style={{ width: '55%' }}>{t('inventory.product')}</th>

                        <th style={{ width: '10%' }}>{t('qty')}</th>

                        <th style={{ width: '15%' }}>{t('rate')}</th>

                        <th style={{ width: '20%' }}>{t('total')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {blk.items.map((it, idx) => (
                        <tr key={idx}>
                          <td style={{ width: '55%' }}>{it.productName}</td>

                          <td style={{ width: '10%' }}>{it.quantity}</td>

                          <td style={{ width: '15%' }}>{formatMoneyDisplay(it.rate)}</td>

                          <td style={{ width: '20%' }}>{formatMoneyDisplay(it.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {/* 🔹 TOTALS */}
                <table className="table">
                  <tbody>
                    <tr>
                      <td align="right">{t('credit')}:</td>
                      <td align="right" className="amount-debit">
                        {blk.debit ? formatMoneyDisplay(blk.debit) : '—'}
                      </td>
                    </tr>

                    <tr>
                      <td align="right">{t('debit')}:</td>
                      <td align="right" className="amount-credit">
                        {blk.credit ? formatMoneyDisplay(blk.credit) : '—'}
                      </td>
                    </tr>

                    <tr>
                      <td align="right">{t('balance')}:</td>
                      <td align="right" className="amount-balance">
                        {formatMoneyDisplay(blk.balance)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      )}
      <WhatsAppShareModal
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        onSelect={(type) => {
          setShowShareModal(false);

          const selectedCustomer = customers.find((c) => c._id === selectedCustomerId);

          const query = buildPrintQuery({
            startDate: startDate || '',
            endDate: endDate || '',
            size: printSize,
            lang: getCurrentLanguage(),
          });

          const pdfUrl = `${process.env.REACT_APP_API_BASE_URL}/api/print/customer-detail-ledger/${selectedCustomerId}/pdf?${query}`;

          sendPdfToWhatsApp({
            phone: selectedCustomer?.phone || selectedCustomer?.mobile,
            customerName: selectedCustomer?.name,
            balance: summary.closing,
            businessName: 'Your Business',
            mobile: '',
            lang: getCurrentLanguage(),
            pdfUrl,
            token,
            preferredApp: type,
          });
        }}
      />
    </PageLayout>
  );
}
