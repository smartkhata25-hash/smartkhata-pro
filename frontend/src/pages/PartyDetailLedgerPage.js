// src/pages/PartyDetailLedgerPage.js

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatMoneyDisplay } from '../utils/money';
import { formatDocumentReference, formatReferenceText } from '../utils/referenceDisplay';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import PageLayout from '../components/PageLayout';
import WhatsAppShareModal from '../components/WhatsAppShareModal';
import CompactDateInput from '../components/CompactDateInput';
import LedgerSummaryFooter from '../components/LedgerSummaryFooter';

import { fetchParties } from '../services/partyService';
import { getPartyDetailedLedger } from '../services/partyDetailLedgerService';

import { sendPdfToWhatsApp } from '../utils/whatsappPdf';
import { t, getCurrentLanguage } from '../i18n/i18n';

import { FaWhatsapp } from 'react-icons/fa';
import useTravelScopedFeedback from '../hooks/useTravelScopedFeedback';
import useTravelLedgerDelete from '../hooks/useTravelLedgerDelete';
import TravelLedgerRowActions from '../components/travel/TravelLedgerRowActions';
import { resolveTravelLedgerEditPath } from '../utils/travelLedgerActionResolver';

import usePageMemory from '../hooks/usePageMemory';

const API = process.env.REACT_APP_API_BASE_URL;

const currentYear = new Date().getFullYear();

const PARTY_DETAIL_LEDGER_DEFAULTS = {
  selectedPartyId: '',
  partyName: '',
  startDate: `${currentYear}-01-01`,
  endDate: `${currentYear}-12-31`,
  searchText: '',
};

const PartyDetailLedgerPage = () => {
  const { partyId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const moduleScope = searchParams.get('moduleScope') === 'travel' ? 'travel' : '';
  const isTravelLedger = moduleScope === 'travel';
  const showLedgerError = useTravelScopedFeedback(moduleScope);

  const token = localStorage.getItem('token');

  const [parties, setParties] = useState([]);
  const [partyPhone, setPartyPhone] = useState('');

  const [blocks, setBlocks] = useState([]);

  const [summary, setSummary] = useState({
    opening: 0,
    debit: 0,
    credit: 0,
    closing: 0,
  });
  const summaryMoneyIn = isTravelLedger ? summary.credit : summary.debit;
  const summaryMoneyOut = isTravelLedger ? summary.debit : summary.credit;

  const [showSuggestions, setShowSuggestions] = useState(false);

  const [loading, setLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);

  const handledRoutePartyRef = useRef('');
  const ledgerRequestRef = useRef({ sequence: 0, inFlightKey: '', entityId: '', hasData: false });

  const { state: pageMemory, updateField: updatePageField } = usePageMemory(
    `party_detail_ledger_page_state${moduleScope ? `_${moduleScope}` : ''}`,
    PARTY_DETAIL_LEDGER_DEFAULTS,
    {
      expiryHours: 24,
      delay: 350,
    }
  );

  const { selectedPartyId, partyName, startDate, endDate, searchText } = pageMemory;

  const setSelectedPartyId = useCallback(
    (value) => updatePageField('selectedPartyId', value || ''),
    [updatePageField]
  );

  const setPartyName = useCallback(
    (value) => updatePageField('partyName', value || ''),
    [updatePageField]
  );

  const setStartDate = useCallback(
    (value) => updatePageField('startDate', value || ''),
    [updatePageField]
  );

  const setEndDate = useCallback(
    (value) => updatePageField('endDate', value || ''),
    [updatePageField]
  );

  const setSearchText = useCallback(
    (value) => updatePageField('searchText', value || ''),
    [updatePageField]
  );

  const [printSize, setPrintSize] = useState(
    localStorage.getItem('partyDetailLedgerPrintSize') || 'A5'
  );

  useEffect(() => {
    localStorage.setItem('partyDetailLedgerPrintSize', printSize);
  }, [printSize]);

  const selectedParty = useMemo(
    () => parties.find((p) => String(p._id) === String(selectedPartyId)),
    [parties, selectedPartyId]
  );

  const filteredParties = useMemo(() => {
    const q = String(partyName || '')
      .toLowerCase()
      .trim();

    return parties
      .filter((p) => {
        if (p.isActive === false || p.isDeleted === true) return false;

        if (!q) return true;

        return (
          String(p.name || '')
            .toLowerCase()
            .includes(q) ||
          String(p.phone || '').includes(q) ||
          String(p.email || '')
            .toLowerCase()
            .includes(q)
        );
      })
      .slice(0, 10);
  }, [parties, partyName]);

  const buildBlocks = useCallback((ledger = []) => {
    if (!Array.isArray(ledger)) return [];

    return ledger.map((row, index) => ({
      key: row.key || `${row._id || row.referenceId || index}-${index}`,
      _id: row._id,
      referenceId: row.referenceId,
      invoiceId: row.invoiceId,
      originModule: row.originModule,
      moduleScope: row.moduleScope,

      sourceType: row.sourceType || '',
      sourceLabel: row.sourceLabel || row.sourceType || '-',

      billNo: row.billNo || '-',

      date: row.date,
      time: row.time || '',

      items: Array.isArray(row.items) ? row.items : [],

      debit: Number(row.debit || 0),
      credit: Number(row.credit || 0),
      balance: Number(row.balance || 0),

      description: row.description || '',
      paymentType: row.paymentType || '',

      documentTotal: Number(row.documentTotal || 0),
    }));
  }, []);

  const loadData = useCallback(
    async (id, start = '', end = '') => {
      if (!id) {
        setBlocks([]);

        setSummary({
          opening: 0,
          debit: 0,
          credit: 0,
          closing: 0,
        });

        return;
      }

      const requestKey = `${id}|${start || ''}|${end || ''}|${moduleScope}`;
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
        setBlocks([]);
        setSummary({ opening: 0, debit: 0, credit: 0, closing: 0 });
      }
      setLoading(!ledgerRequestRef.current.hasData);

      try {
        const data = await getPartyDetailedLedger(id, start || '', end || '', {
          moduleScope,
        });

        if (ledgerRequestRef.current.sequence !== requestId) return;

        setSelectedPartyId(data?.partyId || id);
        setPartyName(data?.partyName || '');
        setPartyPhone(data?.partyPhone || '');

        setSummary({
          opening: Number(data?.partyOpeningBalance ?? data?.openingBalance ?? 0),
          debit: Number(data?.totalDebit || 0),
          credit: Number(data?.totalCredit || 0),
          closing: Number(data?.closingBalance || 0),
        });

        setBlocks(buildBlocks(Array.isArray(data?.ledger) ? data.ledger : []));
        ledgerRequestRef.current.hasData = true;
      } catch (err) {
        if (ledgerRequestRef.current.sequence !== requestId) return;
        if (ledgerRequestRef.current.hasData) return;
        console.error('Party detail ledger load failed:', err);

        if (!ledgerRequestRef.current.hasData) {
          setBlocks([]);
          setSummary({ opening: 0, debit: 0, credit: 0, closing: 0 });
        }

        showLedgerError(t('alerts.partyDetailLedgerLoadFailed'));
      } finally {
        if (ledgerRequestRef.current.sequence === requestId) {
          ledgerRequestRef.current.inFlightKey = '';
          setLoading(false);
        }
      }
    },
    [buildBlocks, moduleScope, setSelectedPartyId, setPartyName, showLedgerError]
  );
  const handleLedgerDeleted = useCallback(
    () => loadData(selectedPartyId, startDate, endDate),
    [endDate, loadData, selectedPartyId, startDate]
  );
  const ledgerDelete = useTravelLedgerDelete({
    enabled: isTravelLedger,
    onDeleted: handleLedgerDeleted,
  });
  useEffect(() => {
    fetchParties({
      status: 'active',
      includeBalance: 'false',
      moduleScope,
    })
      .then((data) => {
        setParties(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        console.error('Party list load failed:', err);

        setParties([]);
      });
  }, [moduleScope]);

  useEffect(() => {
    if (!partyId) return;
    if (parties.length === 0) return;

    if (handledRoutePartyRef.current === String(partyId)) {
      return;
    }

    const party = parties.find((item) => String(item._id) === String(partyId));

    if (!party) return;

    handledRoutePartyRef.current = String(partyId);

    setSelectedPartyId(party._id);
    setPartyName(party.name || '');
    setPartyPhone(party.phone || '');

    loadData(party._id, startDate, endDate);
  }, [partyId, parties, startDate, endDate, loadData, setSelectedPartyId, setPartyName]);

  useEffect(() => {
    if (partyId) return;
    if (!selectedPartyId) return;
    if (parties.length === 0) return;

    const party = parties.find((item) => String(item._id) === String(selectedPartyId));

    if (!party) return;

    setPartyPhone(party.phone || '');

    loadData(selectedPartyId, startDate, endDate);
  }, [partyId, selectedPartyId, parties, startDate, endDate, loadData]);

  const filteredBlocks = useMemo(() => {
    const q = String(searchText || '')
      .toLowerCase()
      .trim();

    if (!q) return blocks;

    return blocks.filter((block) => {
      const matchBill = String(block.billNo || '')
        .toLowerCase()
        .includes(q);

      const matchSource = String(block.sourceLabel || '')
        .toLowerCase()
        .includes(q);

      const matchDescription = String(block.description || '')
        .toLowerCase()
        .includes(q);

      const matchPayment = String(block.paymentType || '')
        .toLowerCase()
        .includes(q);

      const matchItems =
        Array.isArray(block.items) &&
        block.items.some((item) =>
          String(item.productName || '')
            .toLowerCase()
            .includes(q)
        );

      return matchBill || matchSource || matchDescription || matchPayment || matchItems;
    });
  }, [blocks, searchText]);

  const buildPrintQuery = () =>
    new URLSearchParams({
      startDate: startDate || '',
      endDate: endDate || '',
      size: printSize || 'A5',
      lang: getCurrentLanguage(),
      ...(moduleScope ? { moduleScope } : {}),
    }).toString();

  const handleSelectParty = (party) => {
    if (!party?._id) return;

    handledRoutePartyRef.current = String(party._id);

    setSelectedPartyId(party._id);
    setPartyName(party.name || '');
    setPartyPhone(party.phone || '');
    setShowSuggestions(false);

    navigate(
      `/party-ledger/${party._id}/detail${moduleScope ? '?moduleScope=travel' : ''}`,
      {
      replace: true,
      }
    );

    loadData(party._id, startDate, endDate);
  };

  const handlePrint = async () => {
    if (!selectedPartyId) return;

    try {
      const query = buildPrintQuery();

      const response = await fetch(
        `${API}/api/print/party-detail-ledger/${selectedPartyId}/html?${query}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!response.ok) {
        throw new Error('Print request failed');
      }

      const html = await response.text();

      const newWindow = window.open('', '_blank');

      if (!newWindow) {
        showLedgerError(t('alerts.printWindowBlocked'));
        return;
      }

      newWindow.document.write(html);
      newWindow.document.close();

      newWindow.onload = function () {
        newWindow.focus();
        newWindow.print();

        newWindow.onafterprint = function () {
          newWindow.close();
        };
      };
    } catch (error) {
      console.error('Print failed:', error);

      showLedgerError(t('alerts.printFailed'));
    }
  };

  const handlePdf = async () => {
    if (!selectedPartyId || pdfLoading) return;

    try {
      setPdfLoading(true);

      const query = buildPrintQuery();

      const response = await fetch(
        `${API}/api/print/party-detail-ledger/${selectedPartyId}/pdf?${query}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!response.ok) {
        throw new Error(t('alerts.pdfFailed'));
      }

      const blob = await response.blob();

      const url = window.URL.createObjectURL(blob);

      const link = document.createElement('a');

      const safeName = String(partyName || 'Party')
        .replace(/[^\w\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-');

      link.href = url;
      link.download = `${safeName || 'Party'}-Detail-Ledger.pdf`;

      document.body.appendChild(link);

      link.click();
      link.remove();

      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('PDF failed:', error);

      showLedgerError(t('alerts.pdfFailed'));
    } finally {
      setPdfLoading(false);
    }
  };

  const handleClear = () => {
    const defaultStart = `${currentYear}-01-01`;
    const defaultEnd = `${currentYear}-12-31`;

    setStartDate(defaultStart);
    setEndDate(defaultEnd);
    setSearchText('');

    if (selectedPartyId) {
      loadData(selectedPartyId, defaultStart, defaultEnd);
    }
  };

  const applyQuickRange = (type) => {
    const today = new Date();

    today.setHours(0, 0, 0, 0);

    let start = null;
    let end = null;

    if (type === 'today') {
      start = new Date(today);
      end = new Date(today);
    }

    if (type === 'yesterday') {
      start = new Date(today);
      start.setDate(start.getDate() - 1);

      end = new Date(start);
    }

    if (type === 'this_month') {
      start = new Date(today.getFullYear(), today.getMonth(), 1);

      end = new Date(today);
    }

    if (type === 'last_month') {
      start = new Date(today.getFullYear(), today.getMonth() - 1, 1);

      end = new Date(today.getFullYear(), today.getMonth(), 0);
    }

    if (type === 'this_year') {
      start = new Date(today.getFullYear(), 0, 1);

      end = new Date(today);
    }

    if (!start || !end) return;

    const toYMD = (date) => {
      const year = date.getFullYear();

      const month = String(date.getMonth() + 1).padStart(2, '0');

      const day = String(date.getDate()).padStart(2, '0');

      return `${year}-${month}-${day}`;
    };

    const startValue = toYMD(start);
    const endValue = toYMD(end);

    setStartDate(startValue);
    setEndDate(endValue);

    if (selectedPartyId) {
      loadData(selectedPartyId, startValue, endValue);
    }
  };

  const renderAmount = (value) => {
    const num = Number(value);

    return Number.isFinite(num) ? formatMoneyDisplay(num) : '0';
  };

  return (
    <PageLayout
      title={<span className="no-print">{t('party.detailLedger')}</span>}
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
          <button onClick={() => navigate('/party-ledger')} style={grayButton}>
            ← {t('common.back')}
          </button>

          <div
            style={{
              position: 'relative',
            }}
          >
            <input
              placeholder={t('party.searchParty')}
              value={partyName}
              onChange={(e) => {
                const value = e.target.value;

                setPartyName(value);
                setShowSuggestions(true);

                if (selectedPartyId) {
                  setSelectedPartyId('');
                  setPartyPhone('');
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
              style={inputStyle}
            />

            {showSuggestions && partyName && (
              <div style={suggestionBox}>
                {filteredParties.map((party) => (
                  <div
                    key={party._id}
                    onClick={() => handleSelectParty(party)}
                    style={suggestionItem}
                  >
                    <div
                      style={{
                        fontWeight: 700,
                      }}
                    >
                      {party.name}
                    </div>

                    {party.phone && (
                      <div
                        style={{
                          fontSize: 11,
                          color: '#6b7280',
                        }}
                      >
                        {party.phone}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <CompactDateInput value={startDate} onChange={setStartDate} label={t('date.from')} variant="from" max={endDate || undefined} />

          <CompactDateInput value={endDate} onChange={setEndDate} label={t('date.to')} variant="to" min={startDate || undefined} />

          <button
            style={blueButton}
            disabled={!selectedPartyId}
            onClick={() => loadData(selectedPartyId, startDate, endDate)}
          >
            {t('common.load')}
          </button>

          <button style={redButton} onClick={handleClear}>
            {t('common.clear')}
          </button>

          <select
            value={printSize}
            onChange={(e) => setPrintSize(e.target.value)}
            style={smallSelect}
          >
            <option value="A5">A5</option>

            <option value="A4">A4</option>
          </select>

          <button style={purpleButton} disabled={!selectedPartyId} onClick={handlePrint}>
            🖨 {t('common.print')}
          </button>

          <button
            style={orangeButton}
            disabled={!selectedPartyId || pdfLoading}
            onClick={handlePdf}
          >
            {pdfLoading ? `⏳ ${t('common.pdf')}` : `📄 ${t('common.pdf')}`}
          </button>

          <button
            disabled={!selectedPartyId}
            onClick={() => setShowShareModal(true)}
            style={whatsappButton}
          >
            <FaWhatsapp size={18} color="#fff" />
          </button>

          <select
            onChange={(e) => {
              if (e.target.value) {
                applyQuickRange(e.target.value);

                e.target.value = '';
              }
            }}
            style={smallSelect}
          >
            <option value="">{t('ledger.quickRange')}</option>

            <option value="today">{t('date.today')}</option>

            <option value="yesterday">{t('date.yesterday')}</option>

            <option value="this_month">{t('date.thisMonth')}</option>

            <option value="last_month">{t('date.lastMonth')}</option>

            <option value="this_year">{t('date.thisYear')}</option>
          </select>

          <input
            placeholder={t('party.searchBillItemSource')}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{
              ...inputStyle,

              width: window.innerWidth < 768 ? 140 : 260,
            }}
          />
        </div>
      }
      headerCards={
        <>
          <div className="card">
            <div
              style={{
                fontSize: 12,
                color: '#6b7280',
              }}
            >
              {t('ledger.opening')}
            </div>

            <div
              style={{
                fontWeight: 800,
              }}
            >
              {renderAmount(summary.opening)}
            </div>
          </div>

          <div className="card">
            <div
              style={{
                fontSize: 12,
                color: '#16a34a',
              }}
            >
              {t('common.debit')}
            </div>

            <div
              style={{
                fontWeight: 800,
              }}
            >
              {renderAmount(summaryMoneyIn)}
            </div>
          </div>

          <div className="card">
            <div
              style={{
                fontSize: 12,
                color: '#dc2626',
              }}
            >
              {t('common.credit')}
            </div>

            <div
              style={{
                fontWeight: 800,
              }}
            >
              {renderAmount(summaryMoneyOut)}
            </div>
          </div>

          <div className="card">
            <div
              style={{
                fontSize: 12,
                color: '#2563eb',
              }}
            >
              {t('ledger.closing')}
            </div>

            <div
              style={{
                fontWeight: 800,
              }}
            >
              {renderAmount(summary.closing)}
            </div>

            <div
              style={{
                marginTop: 6,
                fontSize: 12,
                fontWeight: 700,

                color:
                  summary.closing < 0 ? '#dc2626' : summary.closing > 0 ? '#16a34a' : '#6b7280',
              }}
            >
              {summary.closing < 0
                ? t('ledger.payable')
                : summary.closing > 0
                  ? t('ledger.receivable')
                  : t('ledger.settled')}
            </div>
          </div>
        </>
      }
    >
      {loading && blocks.length === 0 ? (
        <div
          style={{
            padding: 24,
            textAlign: 'center',
          }}
        >
          {t('common.loading')}
        </div>
      ) : !selectedPartyId ? (
        <div
          style={{
            padding: 30,
            textAlign: 'center',
            color: '#6b7280',
          }}
        >
          {t('party.selectToViewDetailLedger')}
        </div>
      ) : filteredBlocks.length === 0 ? (
        <div
          style={{
            padding: 30,
            textAlign: 'center',
            color: '#6b7280',
          }}
        >
          {t('party.noDetailLedgerEntries')}
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
          }}
        >
          {filteredBlocks.map((block) => (
            <div
              key={block.key}
              style={{
                border: '1px solid #e5e7eb',
                borderRadius: 10,
                padding: 10,
                marginBottom: 8,

                background: [
                  'opening_balance',
                  'opening_sale_invoice',
                  'opening_refund_invoice',
                  'opening_purchase_invoice',
                  'opening_purchase_return',
                ].includes(block.sourceType)
                  ? '#f3f4f6'
                  : block.items?.length
                    ? '#ffffff'
                    : '#f8fafc',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                  fontWeight: 800,
                  marginBottom: 6,
                }}
              >
                <div>
                  {block.sourceLabel || '-'} #{formatDocumentReference(block.billNo) || '-'}
                </div>

                <div
                  style={{
                    color: '#475569',
                  }}
                >
                  {block.date ? new Date(block.date).toLocaleDateString() : '-'}

                  {block.time ? ` | ${block.time}` : ''}
                </div>

                {isTravelLedger && (
                  <TravelLedgerRowActions
                    entry={block}
                    editPath={resolveTravelLedgerEditPath(block)}
                    canDelete={ledgerDelete.canDeleteEntry(block)}
                    deleting={String(ledgerDelete.deletingEntryId) === String(block._id || block.key)}
                    onEdit={(_entry, path) => navigate(path)}
                    onDelete={ledgerDelete.deleteEntry}
                  />
                )}
              </div>

              {block.description && (
                <div
                  style={{
                    fontSize: 12,
                    color: '#475569',
                    marginBottom: 6,
                  }}
                >
                  {formatReferenceText(block.description)}
                </div>
              )}

              {Array.isArray(block.items) && block.items.length > 0 && (
                <div
                  style={{
                    overflowX: 'auto',
                    marginBottom: 6,
                  }}
                >
                  <table className="table w-full">
                    <thead>
                      <tr>
                        <th
                          style={{
                            width: '45%',
                          }}
                        >
                          {t('inventory.product')}
                        </th>

                        <th
                          style={{
                            width: '12%',
                          }}
                        >
                          {t('inventory.unit')}
                        </th>

                        <th
                          style={{
                            width: '12%',
                          }}
                        >
                          {t('common.qty')}
                        </th>

                        <th
                          style={{
                            width: '15%',
                          }}
                        >
                          {t('rate')}
                        </th>

                        <th
                          style={{
                            width: '16%',
                          }}
                        >
                          {t('common.total')}
                        </th>
                      </tr>
                    </thead>

                    <tbody>
                      {block.items.map((item, index) => (
                        <tr key={index}>
                          <td>{item.productName || t('inventory.product')}</td>

                          <td>{item.unit || '-'}</td>

                          <td>{Number(item.quantity || 0)}</td>

                          <td>{renderAmount(item.rate)}</td>

                          <td>{renderAmount(item.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <table className="table w-full">
                <tbody>
                  <tr>
                    <td
                      align="right"
                      style={{
                        fontWeight: 700,
                      }}
                    >
                      {t('common.debit')}
                    </td>

                    <td align="right">
                      {(isTravelLedger ? block.credit : block.debit)
                        ? renderAmount(isTravelLedger ? block.credit : block.debit)
                        : '-'}
                    </td>
                  </tr>

                  <tr>
                    <td
                      align="right"
                      style={{
                        fontWeight: 700,
                      }}
                    >
                      {t('common.credit')}
                    </td>

                    <td align="right">
                      {(isTravelLedger ? block.debit : block.credit)
                        ? renderAmount(isTravelLedger ? block.debit : block.credit)
                        : '-'}
                    </td>
                  </tr>

                  <tr>
                    <td
                      align="right"
                      style={{
                        fontWeight: 800,
                      }}
                    >
                      {t('common.balance')}
                    </td>

                    <td
                      align="right"
                      style={{
                        fontWeight: 800,
                      }}
                    >
                      {renderAmount(block.balance)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {filteredBlocks.length > 0 && (
        <LedgerSummaryFooter
          moneyIn={summaryMoneyIn}
          moneyOut={summaryMoneyOut}
          closing={summary.closing}
        />
      )}

      <WhatsAppShareModal
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        onSelect={(type) => {
          setShowShareModal(false);

          if (!selectedPartyId) {
            return;
          }

          const query = buildPrintQuery();

          const pdfUrl = `${API}/api/print/party-detail-ledger/${selectedPartyId}/pdf?${query}`;

          sendPdfToWhatsApp({
            phone: selectedParty?.phone || partyPhone,

            customerName: selectedParty?.name || partyName,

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
};

const inputStyle = {
  height: window.innerWidth < 768 ? 32 : 36,

  width: window.innerWidth < 768 ? 130 : 220,

  borderRadius: 8,
  border: '1px solid #93c5fd',
  padding: '0 10px',
  background: '#ffffff',
  fontWeight: 600,
};

const smallSelect = {
  height: window.innerWidth < 768 ? 32 : 36,

  borderRadius: 8,
  border: '1px solid #93c5fd',
  padding: '0 10px',
  background: '#ffffff',
  fontWeight: 600,
};

const blueButton = {
  height: window.innerWidth < 768 ? 32 : 36,

  padding: '0 14px',
  borderRadius: 8,
  border: 'none',
  color: '#ffffff',
  fontWeight: 700,
  cursor: 'pointer',

  background: 'linear-gradient(135deg,#2563eb,#4f46e5)',
};

const purpleButton = {
  ...blueButton,

  background: 'linear-gradient(135deg,#6366f1,#4338ca)',
};

const orangeButton = {
  ...blueButton,

  background: 'linear-gradient(135deg,#f59e0b,#d97706)',
};

const redButton = {
  ...blueButton,

  background: 'linear-gradient(135deg,#ef4444,#f97316)',
};

const grayButton = {
  ...blueButton,
  background: '#6b7280',
};

const whatsappButton = {
  height: window.innerWidth < 768 ? 32 : 36,

  width: window.innerWidth < 768 ? 34 : 40,

  borderRadius: 8,
  border: 'none',
  cursor: 'pointer',

  background: 'linear-gradient(135deg,#25D366,#128C7E)',

  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const suggestionBox = {
  position: 'absolute',
  top: 40,
  left: 0,
  right: 0,

  background: '#ffffff',

  border: '1px solid #e5e7eb',

  borderRadius: 8,

  maxHeight: 220,
  overflowY: 'auto',

  zIndex: 100,

  boxShadow: '0 8px 20px rgba(0,0,0,0.12)',
};

const suggestionItem = {
  padding: '8px 10px',
  cursor: 'pointer',

  borderBottom: '1px solid #f1f5f9',
};

export default PartyDetailLedgerPage;
