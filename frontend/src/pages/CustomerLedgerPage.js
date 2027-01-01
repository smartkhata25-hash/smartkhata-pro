import useTradingLedger from '../hooks/useTradingLedger';
import { localInvoiceOptions, tradingLocal, useTradingLocal } from '../offline/tradingData';
// 📁 src/pages/CustomerLedgerPage.js

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { formatMoneyDisplay } from '../utils/money';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import axios from 'axios';

import PageLayout from '../components/PageLayout';

import { getLedgerByCustomerId } from '../services/customerLedgerService';

import LedgerTable from '../components/LedgerTable';
import CompactDateInput from '../components/CompactDateInput';
import { t, getCurrentLanguage } from '../i18n/i18n';
import { sendPdfToWhatsApp } from '../utils/whatsappPdf';
import useTravelScopedFeedback from '../hooks/useTravelScopedFeedback';
import WhatsAppShareModal from '../components/WhatsAppShareModal';
import { FaRegClock, FaWhatsapp } from 'react-icons/fa';
import usePageMemory from '../hooks/usePageMemory';
import { fetchTravelCustomers } from '../services/travelMasterService';
import { buildTravelRouteState, isTravelContext } from '../utils/travelContext';
import useTradingLedgerDelete from '../hooks/useTradingLedgerDelete';
import useTravelLedgerDelete from '../hooks/useTravelLedgerDelete';
import { resolveTravelLedgerEditPath } from '../utils/travelLedgerActionResolver';

const CUSTOMER_LEDGER_DEFAULTS = {
  search: '',
  cid: '',
  customerName: '',
  start: `${new Date().getFullYear()}-01-01`,
  end: `${new Date().getFullYear()}-12-31`,
};

const TRAVEL_CUSTOMER_LEDGER_DEFAULTS = {
  ...CUSTOMER_LEDGER_DEFAULTS,
  start: '',
  end: '',
};

export default function CustomerLedgerPage() {
  const { customerId } = useParams();
  const token = localStorage.getItem('token');
  const navigate = useNavigate();
  const location = useLocation();
  const isTravelLedger = isTravelContext(location);
  const offlineWriter = useTradingLocal();
  const local = offlineWriter && !isTravelLedger;
  const [localLedgerState, setLocalLedgerState] = useState(null);
  const showLedgerError = useTravelScopedFeedback(isTravelLedger ? 'travel' : '');

  const [customers, setCustomers] = useState([]);

  const [showSuggestions, setShowSuggestions] = useState(false);
  const [legacyLedger, setLedger] = useState([]);

  const [legacyOpening, setOpening] = useState(0);

  const currentYear = new Date().getFullYear();

  const [legacyLoading, setLoading] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [pdfLoading, setPdfLoading] = React.useState(false);

  const handledRouteCustomerRef = useRef('');
  const ledgerRequestRef = useRef({ sequence: 0, inFlightKey: '', entityId: '', hasData: false });

  const { state: pageMemory, updateField: updatePageField } = usePageMemory(
    isTravelLedger ? 'travel_customer_ledger_page_state' : 'customer_ledger_page_state',
    isTravelLedger ? TRAVEL_CUSTOMER_LEDGER_DEFAULTS : CUSTOMER_LEDGER_DEFAULTS,
    {
      expiryHours: 24,
      delay: 350,
    }
  );

  const { search, cid, customerName, start, end } = pageMemory;

  const online = !isTravelLedger && !local;
  const activeCustomer = customerId && String(customerId) !== String(cid) ? '' : cid;
  const trading = useTradingLedger('customer', activeCustomer, start, end, online);
  const { reload } = trading;
  const ledger = online ? trading.ledger : legacyLedger;
  const loading = online ? trading.loading : legacyLoading;
  const opening = online ? trading.opening : legacyOpening;


  const setSearch = useCallback((value) => updatePageField('search', value), [updatePageField]);

  const setCid = useCallback((value) => updatePageField('cid', value || ''), [updatePageField]);

  const setCustomerName = useCallback(
    (value) => updatePageField('customerName', value || ''),
    [updatePageField]
  );

  const setStart = useCallback((value) => updatePageField('start', value), [updatePageField]);

  const setEnd = useCallback((value) => updatePageField('end', value), [updatePageField]);

  const [printSize, setPrintSize] = useState(localStorage.getItem('ledgerPrintSize') || 'A5');

  const buildPrintQuery = useCallback(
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
    localStorage.setItem('ledgerPrintSize', printSize);
  }, [printSize]);

  const dateFilteredLedger = online ? ledger : ledger.filter((e) => {
    if (local || (!start && !end)) return true;

    const d = new Date(e.date);
    const s = start ? new Date(start) : null;
    const en = end ? new Date(end) : null;

    if (s && d < s) return false;
    if (en && d > en) return false;

    return true;
  });

  const totalDebit = online ? trading.debit : dateFilteredLedger.reduce((sum, e) => sum + (e.debit || 0), 0);
  const totalCredit = online ? trading.credit : dateFilteredLedger.reduce((sum, e) => sum + (e.credit || 0), 0);
  const totalMoneyIn = isTravelLedger ? totalCredit : totalDebit;
  const totalMoneyOut = isTravelLedger ? totalDebit : totalCredit;
  const closingBalance =
    dateFilteredLedger.length > 0
      ? dateFilteredLedger[dateFilteredLedger.length - 1].balance || 0
      : opening;

  let balanceStatus = t('ledger.settled');
  let balanceColor = '#6b7280';

  if (closingBalance > 0) {
    balanceStatus = t('ledger.receivable');
    balanceColor = '#16a34a';
  } else if (closingBalance < 0) {
    balanceStatus = t('ledger.advance');
    balanceColor = '#2563eb';
  }

  useEffect(() => {
    if (local) {
      let alive = true;
      localInvoiceOptions().then(({ customers }) => {
        if (alive) setCustomers(customers);
      }).catch(() => { if (alive) setCustomers([]); });
      return () => { alive = false; };
    }
    if (isTravelLedger) {
      fetchTravelCustomers({ includeBalance: 'true' }, { forceRefresh: true })
        .then((data) => setCustomers(Array.isArray(data) ? data : []))
        .catch((error) => {
          console.error(error);
          setCustomers([]);
        });

      return;
    }

    axios
      .get(`${process.env.REACT_APP_API_BASE_URL}/api/customers`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      .then((res) => setCustomers(res.data))
      .catch(console.error);
  }, [isTravelLedger, token, local]);

  const load = useCallback(
    async (id, s = '', e = '') => {
      if (!id) {
        setLedger([]);
        setOpening(0);
        return;
      }

      const customer = customers.find((item) => String(item._id) === String(id));

      if (!customer) {
        setLedger([]);
        setOpening(0);
        return;
      }

      const requestKey = `${id}|${s || ''}|${e || ''}|${isTravelLedger ? 'travel' : 'trading'}`;
      if (ledgerRequestRef.current.inFlightKey === requestKey) return;

      const requestId = ledgerRequestRef.current.sequence + 1;
      const changedEntity = ledgerRequestRef.current.entityId !== String(id);
      ledgerRequestRef.current = {
        ...ledgerRequestRef.current,
        sequence: requestId,
        inFlightKey: requestKey,
        entityId: String(id),
        hasData: changedEntity ? false : ledgerRequestRef.current.hasData,
      };

      if (changedEntity) {
        setLedger([]);
        setOpening(0);
      }
      setLoading(!ledgerRequestRef.current.hasData);

      try {
        if (local) setLocalLedgerState(null);
        const data = local ? await tradingLocal('partyLedger', 'customer', String(id), { from: s || '', through: e || '' }) : await getLedgerByCustomerId(id, s || '', e || '', {
          moduleScope: isTravelLedger ? 'travel' : '',
        });

        const ledgerRows = Array.isArray(data?.ledger) ? data.ledger : [];

        if (ledgerRequestRef.current.sequence !== requestId) return;

        setCid(customer._id);
        setCustomerName(customer.name || '');

        if (local) setLocalLedgerState({ asOf: data.asOf, complete: data.historyComplete === true });
        setOpening(Number(data?.openingBalance || 0));
        setLedger(ledgerRows);
        ledgerRequestRef.current.hasData = true;
      } catch (err) {
        if (ledgerRequestRef.current.sequence !== requestId) return;
        console.error('LEDGER LOAD ERROR:', err);
      } finally {
        if (ledgerRequestRef.current.sequence === requestId) {
          ledgerRequestRef.current.inFlightKey = '';
          setLoading(false);
        }
      }
    },
    [customers, isTravelLedger, setCid, setCustomerName, local]
  );

  const handleLedgerDeleted = useCallback(async () => {
    await Promise.all([
      online ? reload() : load(cid, start, end),
      axios
        .get(`${process.env.REACT_APP_API_BASE_URL}/api/customers`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        .then((response) => setCustomers(Array.isArray(response.data) ? response.data : [])),
    ]);
  }, [online, reload, cid, start, end, load, token]);
  const tradingLedgerDelete = useTradingLedgerDelete({
    enabled: !isTravelLedger,
    onDeleted: handleLedgerDeleted,
  });
  const travelLedgerDelete = useTravelLedgerDelete({
    enabled: isTravelLedger,
    onDeleted: handleLedgerDeleted,
  });
  const ledgerDelete = isTravelLedger ? travelLedgerDelete : tradingLedgerDelete;

  useEffect(() => {
    if (!customerId) return;
    if (customers.length === 0) return;

    if (handledRouteCustomerRef.current === String(customerId)) {
      return;
    }

    const selectedCustomer = customers.find(
      (customer) => String(customer._id) === String(customerId)
    );

    if (!selectedCustomer) return;

    handledRouteCustomerRef.current = String(customerId);

    setCid(selectedCustomer._id);
    setCustomerName(selectedCustomer.name || '');
  }, [customerId, customers, setCid, setCustomerName]);

  useEffect(() => {
    if (customerId && String(cid) !== String(customerId)) return;
    if (!cid) {
      setLedger([]);
      setOpening(0);
      return;
    }

    if (customers.length === 0) return;

    const selectedCustomer = customers.find((customer) => String(customer._id) === String(cid));

    if (!selectedCustomer) {
      setLedger([]);
      setOpening(0);
      return;
    }

    if (!online) load(cid, start, end);
  }, [online, customerId, cid, customers, start, end, load]);

  const print = async () => {
    if (!cid) return;

    const query = buildPrintQuery({
      startDate: start || '',
      endDate: end || '',
      ...(trading.book ? { book: 1 } : {}),
      ...(trading.days ? { days: 1 } : {}),
      size: printSize,
      lang: getCurrentLanguage(),
    });
    try {
      const response = await fetch(
        `${process.env.REACT_APP_API_BASE_URL}/api/print/customer-ledger/${cid}/html?${query}`,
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

        // ✅ Print dialog open
        newWindow.print();

        // ✅ Print ke baad close
        newWindow.onafterprint = function () {
          newWindow.close();
        };

        // ✅ Fallback for browsers jahan onafterprint work nahi karta
        setTimeout(() => {
          if (!newWindow.closed) {
            newWindow.close();
          }
        }, 1000);
      };
    } catch (error) {
      showLedgerError(t('alerts.printFailed'));
    }
  };
  const handleRowClick = (entry) => {
    if (!entry || entry.isOpening) return;

    const type = entry.sourceType?.toLowerCase();

    if (type === 'travel_booking' && (entry.invoiceId || entry.referenceId)) {
      navigate(`/travel/bookings/${entry.invoiceId || entry.referenceId}/edit`);

      return;
    }

    if (type === 'travel_refund' && entry.referenceId) {
      navigate(`/travel/refunds/${entry.referenceId}`);

      return;
    }

    if (type === 'receive_payment' && entry.originModule === 'travel_invoice' && entry.referenceId) {
      navigate(`/travel/bookings/${entry.invoiceId || entry.referenceId}/edit`);

      return;
    }

    if (
      ['receive_payment', 'travel_receive_payment_adjustment'].includes(type) &&
      entry.originModule === 'travel_receive_payment' &&
      entry.referenceId
    ) {
      navigate(`/travel/payments/receive?paymentId=${entry.referenceId}`);

      return;
    }

    if (type === 'refund_payment' && entry.originModule === 'travel_refund' && entry.referenceId) {
      navigate(`/travel/refunds/${entry.referenceId}`);

      return;
    }

    if (
      ['sale_invoice', 'invoice', 'opening_sale_invoice'].includes(entry.sourceType) &&
      entry.invoiceId
    ) {
      navigate(`/create-sale?invoiceId=${entry.invoiceId}`);
    }
  };

  return (
    <PageLayout
      headerCards={
        <>
          <div
            className="card ledger-summary-card"
            style={{
              minWidth: window.innerWidth < 768 ? 92 : 150,
              minHeight: window.innerWidth < 768 ? 44 : 90,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                color: '#16a34a',
                fontWeight: 600,
                fontSize: window.innerWidth < 768 ? 12 : 14,
              }}
            >
              {t('ledger.totalIn')}
            </div>
            <div style={{ fontSize: window.innerWidth < 768 ? 14 : 18, fontWeight: 800 }}>
              {(online && (loading || trading.status)) || (local && !localLedgerState) ? '—' : formatMoneyDisplay(totalMoneyIn)}
            </div>
          </div>

          <div
            className="card ledger-summary-card"
            style={{
              minWidth: window.innerWidth < 768 ? 92 : 150,
              minHeight: window.innerWidth < 768 ? 44 : 90,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                color: '#dc2626',
                fontWeight: 600,
                fontSize: window.innerWidth < 768 ? 12 : 14,
              }}
            >
              {t('ledger.totalOut')}
            </div>
            <div style={{ fontSize: window.innerWidth < 768 ? 14 : 18, fontWeight: 800 }}>
              {(online && (loading || trading.status)) || (local && !localLedgerState) ? '—' : formatMoneyDisplay(totalMoneyOut)}
            </div>
          </div>

          <div
            className="card ledger-summary-card"
            style={{
              minWidth: window.innerWidth < 768 ? 96 : 160,
              minHeight: window.innerWidth < 768 ? 44 : 90,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                color: '#2563eb',
                fontWeight: 600,
                fontSize: window.innerWidth < 768 ? 12 : 14,
              }}
            >
              {t('ledger.closing')}
            </div>
            <div style={{ fontSize: window.innerWidth < 768 ? 14 : 18, fontWeight: 800 }}>
              {(online && (loading || trading.status)) || (local && !localLedgerState) ? '—' : formatMoneyDisplay(closingBalance)}
              {local && !localLedgerState?.complete && <span className="block text-xs font-normal">{getCurrentLanguage() === 'ur'
                ? (localLedgerState ? 'محفوظ ابتدائی بیلنس اور مقامی اندراجات' : 'تصدیق شدہ مقامی کھاتہ دستیاب نہیں')
                : (localLedgerState ? 'Opening snapshot and local entries only' : 'Verified offline ledger unavailable')}</span>}
            </div>
            <div
              style={{
                marginTop: 4,
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: 11,
                background: `${balanceColor}20`,
                color: balanceColor,
                width: 'fit-content',
              }}
            >
              {online && (loading || trading.status) ? '' : balanceStatus}
            </div>
          </div>
        </>
      }
      headerContent={
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            background: '#eef2ff',
            borderRadius: 14,
            padding: window.innerWidth < 768 ? '4px 6px' : '8px 14px',
            minHeight: window.innerWidth < 768 ? 0 : 90,
            gap: window.innerWidth < 768 ? 4 : 6,
            border: '1px solid #c7d2fe',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: window.innerWidth < 768 ? 4 : 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ position: 'relative' }}>
              {/* Mobile icon */}
              <span
                style={{
                  position: 'absolute',
                  left: 6,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  display: window.innerWidth < 768 ? 'block' : 'none',
                  fontSize: 14,
                }}
              >
                👤
              </span>

              <input
                placeholder={t('customer.search')}
                value={customerName}
                onChange={(e) => {
                  const value = e.target.value;

                  setCustomerName(value);
                  setShowSuggestions(true);

                  if (cid) {
                    setCid('');
                    setLedger([]);
                    setOpening(0);
                  }
                }}
                onFocus={() => setShowSuggestions(true)}
                style={{
                  height: window.innerWidth < 768 ? 32 : 36,
                  width: window.innerWidth < 768 ? 120 : 220,
                  borderRadius: 8,
                  border: '1px solid #93c5fd',
                  padding: '0 10px',
                  fontWeight: 600,
                  background: '#ffffff',
                }}
              />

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
                          setCid(c._id);
                          setShowSuggestions(false);

                          navigate(
                            `/customer-ledger/${c._id}${isTravelLedger ? '?moduleScope=travel' : ''}`,
                            {
                              replace: true,
                              state: isTravelLedger
                                ? buildTravelRouteState('/travel/customers')
                                : undefined,
                            }
                          );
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

            <select
              value={printSize}
              onChange={(e) => setPrintSize(e.target.value)}
              style={{
                height: window.innerWidth < 768 ? 32 : 36,
                width: window.innerWidth < 768 ? 46 : 'auto',
                minWidth: window.innerWidth < 768 ? 46 : 'auto',
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: window.innerWidth < 768 ? '0 4px' : '0 10px',
                background: '#ffffff',
                fontWeight: 600,
              }}
            >
              <option value="A5">A5</option>
              <option value="A4">A4</option>
            </select>
            <button
              className="btn btn-primary text-xs md:text-sm"
              style={{ height: window.innerWidth < 768 ? 32 : 36 }}
              disabled={local || !cid}
              onClick={print}
            >
              {t('print')}
            </button>
            <button
              className={`btn text-xs md:text-sm ${
                pdfLoading ? 'bg-gray-400 cursor-not-allowed' : 'btn-primary'
              }`}
              style={{ height: window.innerWidth < 768 ? 32 : 36 }}
              disabled={local || !cid || pdfLoading}
              onClick={async () => {
                if (!cid) return;

                const query = buildPrintQuery({
                  startDate: start || '',
                  endDate: end || '',
                  ...(trading.book ? { book: 1 } : {}),
                  ...(trading.days ? { days: 1 } : {}),
                  size: printSize,
                  lang: getCurrentLanguage(),
                });

                try {
                  setPdfLoading(true);

                  const response = await fetch(
                    `${process.env.REACT_APP_API_BASE_URL}/api/print/customer-ledger/${cid}/pdf?${query}`,
                    {
                      headers: {
                        Authorization: `Bearer ${token}`,
                      },
                    }
                  );

                  const blob = await response.blob();
                  const url = window.URL.createObjectURL(blob);

                  const link = document.createElement('a');

                  const selectedCustomer = customers.find((c) => c._id === cid);
                  const customerName = selectedCustomer?.name || 'Customer';

                  link.href = url;
                  link.download = `${customerName.replace(/\s+/g, '-')}-Ledger.pdf`;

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
            >
              {pdfLoading ? `⏳ ${t('pdf.preparing')}` : t('pdf')}
            </button>

            <button
              style={{
                height: window.innerWidth < 768 ? 32 : 36,
                padding: window.innerWidth < 768 ? '0 10px' : '0 18px',
                borderRadius: 10,
                background: 'linear-gradient(135deg, #0ea5e9, #6366f1)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
                transition: 'all 0.2s ease',
              }}
              disabled={local || !cid}
              onClick={() =>
                navigate(
                  `/customer-ledger/${cid}/detail${isTravelLedger ? '?moduleScope=travel' : ''}`,
                  {
                    state: isTravelLedger
                      ? buildTravelRouteState('/travel/customers')
                      : undefined,
                  }
                )
              }
            >
              {t('ledger.detailLedger')}
            </button>
            {!isTravelLedger && (
              <button
                title={t('agingLedger.title')}
                aria-label={t('agingLedger.title')}
                style={{
                  height: window.innerWidth < 768 ? 32 : 36,
                  width: window.innerWidth < 768 ? 36 : 'auto',
                  padding: window.innerWidth < 768 ? 0 : '0 18px',
                  borderRadius: 10,
                  background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                  border: 'none',
                  color: '#ffffff',
                  fontWeight: 600,
                  cursor: cid ? 'pointer' : 'not-allowed',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
                  transition: 'all 0.2s ease',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                disabled={local || !cid}
                onClick={() => navigate(`/customer-aging-ledger/${cid}`)}
              >
                {window.innerWidth < 768 ? <FaRegClock size={14} /> : t('agingLedger.title')}
              </button>
            )}
            <button
              disabled={local || !cid}
              onClick={() => setShowShareModal(true)}
              style={{
                height: window.innerWidth < 768 ? 32 : 36,
                width: 40,
                borderRadius: 10,
                border: 'none',
                background: 'linear-gradient(135deg,#25D366,#128C7E)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <FaWhatsapp size={18} color="#fff" />
            </button>
          </div>

          <div className="flex items-center gap-1 md:gap-3 flex-wrap">
            <input
              placeholder={t('ledger.searchLedger')}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
              className="w-[110px] md:w-[260px]"
              style={{
                height: window.innerWidth < 768 ? 32 : 36,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: '0 12px',
              }}
            />

            <CompactDateInput
              value={start}
              onChange={setStart}
              label={t('date.from')}
              variant="from"
              max={end || undefined}
            />

            <CompactDateInput
              value={end}
              onChange={setEnd}
              label={t('date.to')}
              variant="to"
              min={start || undefined}
            />

            <button
              style={{
                height: window.innerWidth < 768 ? 32 : 36,
                padding: window.innerWidth < 768 ? '0 10px' : '0 18px',
                borderRadius: 10,
                background: 'linear-gradient(135deg, #6366f1, #3b82f6)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
                transition: 'all 0.2s ease',
              }}
              onClick={() => {
                if (!cid) return;
                if (online) reload();
                else load(cid, start, end);
              }}
            >
              {t('load')}
            </button>

            <button
              style={{
                height: window.innerWidth < 768 ? 32 : 36,
                padding: window.innerWidth < 768 ? '0 10px' : '0 18px',
                borderRadius: 10,
                background: 'linear-gradient(135deg, #ef4444, #f97316)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
                transition: 'all 0.2s ease',
              }}
              onClick={() => {
                const defaultStart = `${currentYear}-01-01`;
                const defaultEnd = `${currentYear}-12-31`;

                setSearch('');
                setStart(defaultStart);
                setEnd(defaultEnd);

                if (cid && !online) load(cid, defaultStart, defaultEnd);
              }}
            >
              {t('common.clear')}
            </button>
          </div>
        </div>
      }
    >
      <>
        <div
          className="screen-only"
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minHeight: 0,
          }}
        >
          <LedgerTable
            tradingColumns={trading.columns}
            onSaleRefund={local || offlineWriter ? undefined : navigate}
            ledgerData={dateFilteredLedger}
            search={search}
            openingBalance={opening}
            onDeleteEntry={local ? undefined : ledgerDelete.deleteEntry}
            canDeleteEntry={ledgerDelete.canDeleteEntry}
            deletingEntryId={ledgerDelete.deletingEntryId}
            compactActions={isTravelLedger}
            canEditEntry={isTravelLedger ? (entry) => Boolean(resolveTravelLedgerEditPath(entry)) : undefined}
            onEdit={(entry) => {
              const type = entry.sourceType?.toLowerCase();

              if (type === 'receive_payment' && entry.originModule === 'travel_receive_payment' && entry.referenceId) {
                navigate(`/travel/payments/receive?paymentId=${entry.referenceId}`);
                return;
              }

              if (type === 'travel_receive_payment_adjustment' && entry.referenceId) {
                navigate(`/travel/payments/receive?paymentId=${entry.referenceId}`);
                return;
              }

              if (type === 'travel_booking' && (entry.invoiceId || entry.referenceId)) {
                navigate(`/travel/bookings/${entry.invoiceId || entry.referenceId}/edit`);

                return;
              }

              if (type === 'travel_refund' && entry.referenceId) {
                navigate(`/travel/refunds/${entry.referenceId}`);

                return;
              }

              if (type === 'receive_payment' && entry.originModule === 'travel_invoice' && entry.referenceId) {
                navigate(`/travel/bookings/${entry.invoiceId || entry.referenceId}/edit`);

                return;
              }

              if (type === 'refund_payment' && entry.originModule === 'travel_refund' && entry.referenceId) {
                navigate(`/travel/refunds/${entry.referenceId}`);

                return;
              }

              // ✅ Sale Invoice + Opening Sale Invoice
              if (
                ['sale_invoice', 'invoice', 'opening_sale_invoice'].includes(type) &&
                entry.invoiceId
              ) {
                navigate(`/create-sale?invoiceId=${entry.invoiceId}`);
              }

              // ✅ Refund Invoice + Opening Refund Invoice
              else if (
                ['refund_invoice', 'opening_refund_invoice'].includes(type) &&
                entry.invoiceId
              ) {
                navigate(`/refunds/edit/${entry.invoiceId}`);
              }

              // ✅ Receive Payment
              else if (type === 'receive_payment') {
                // ✅ Invoice se aayi payment
                if (entry.originModule === 'sale_invoice') {
                  navigate(`/create-sale?invoiceId=${entry.referenceId}`);

                  return;
                }

                // ✅ Standalone Receive Payment
                if (entry.originModule === 'receive_payment_form') {
                  navigate(`/receive-payments/edit/${entry.referenceId || entry._id}`);

                  return;
                }

                // ❌ Unknown
                showLedgerError(t('alerts.entryNotEditable'));
              }

              // ❌ Unknown
              else {
                showLedgerError(t('alerts.entryNotEditable'));
              }
            }}
            onRowClick={handleRowClick}
          />
        </div>

        {online && loading && <p role="status">{t('common.loading')}</p>}
        {trading.status && <p role="alert">{t(trading.status)}</p>}
        {!trading.status && !loading && cid && ledger.length === 0 && <p>{t('ledger.noTransactions')}</p>}
      </>
      <WhatsAppShareModal
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        onSelect={(type) => {
          setShowShareModal(false);

          if (!cid) return;

          const selectedCustomer = customers.find((c) => c._id === cid);

          const query = buildPrintQuery({
            startDate: start || '',
            endDate: end || '',
            ...(trading.book ? { book: 1 } : {}),
            ...(trading.days ? { days: 1 } : {}),
            size: printSize,
            lang: getCurrentLanguage(),
          });

          const pdfUrl = `${process.env.REACT_APP_API_BASE_URL}/api/print/customer-ledger/${cid}/pdf?${query}`;

          sendPdfToWhatsApp({
            phone: selectedCustomer?.phone || selectedCustomer?.mobile,
            customerName: selectedCustomer?.name,
            balance: closingBalance,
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
