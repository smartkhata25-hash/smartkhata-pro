import SaleRefundButton, { ledgerSaleId, refundPath } from './SaleRefundButton';
import { hasPermission } from '../utils/permissionHelper';
import React, { useState, useLayoutEffect, useMemo, useRef } from 'react';
import { FaEdit, FaTrash } from 'react-icons/fa';
import { formatMoneyDisplay } from '../utils/money';
import { t } from '../i18n/i18n';
import './LedgerTable.css';
import { getBusinessDateInputValue, formatBusinessDateForDisplay } from '../utils/localDateTime';
import { formatDocumentReference, formatReferenceText } from '../utils/referenceDisplay';

const FILE_BASE_URL = process.env.REACT_APP_API_BASE_URL;

/* 🔒 STEP 1 — COLUMN ORDER LOCK */
const ALL_COLUMNS = [
  'date',
  'time',
  'billNo',
  'source',
  'via',
  'description',
  'debit',
  'credit',
  'balance',
  'attachment',
  'actions',
];

/* 🔤 Column Labels */
const columnLabels = () => ({
  book: t('book.short'),
  days: t('ledger.days'),
  date: t('common.date'),
  time: t('common.time'),
  billNo: t('common.billNo'),
  source: t('ledger.source'),
  via: t('ledger.via'),
  description: t('common.description'),
  debit: t('common.debit'),
  credit: t('common.credit'),
  balance: t('common.balance'),
  attachment: t('common.attachment'),
  actions: t('common.actions'),
});

/* 👁️ STEP 2 — Column Config (Hide / Show) */
const COLUMN_CONFIG = {
  date: { hideable: false },
  time: { hideable: true },
  billNo: { hideable: true },
  source: { hideable: true },
  via: { hideable: true },
  description: { hideable: true },
  debit: { hideable: false },
  credit: { hideable: false },
  balance: { hideable: false },
  attachment: { hideable: true },
  actions: { hideable: false },
};

const columnWidths = {
  date: 110, time: 80, billNo: 130, book: 102, source: 130, via: 110, description: 230,
  debit: 130, credit: 130, balance: 130, days: 52, attachment: 110, actions: 134,
};

const MOBILE_QUERY = '(max-width: 768px)';
const ESSENTIAL_COLUMNS = ['date', 'billNo', 'debit', 'credit', 'balance'];
const mobileWidths = {
  date: 54, time: 60, billNo: 52, book: 66, source: 96, via: 70, description: 150,
  debit: 58, credit: 58, balance: 58, days: 40, attachment: 88, actions: 112,
};

// Approximate width of an 11px bold amount, so that no figure gets clipped.
const amountWidth = value => {
  const text = formatMoneyDisplay(value);
  const punctuation = text.replace(/[^.,]/g, '').length;
  return Math.ceil((text.length - punctuation) * 6.6 + punctuation * 3.2 + 8);
};

// The five essential columns fill the screen; all other columns scroll after them.
const fitMobileWidths = (columns, natural, available) => {
  const sum = list => list.reduce((total, col) => total + natural[col], 0);
  const essential = columns.filter(col => ESSENTIAL_COLUMNS.includes(col));
  const core = sum(essential);
  const extra = sum(columns) - core;
  const target = core + extra <= available ? available - extra : Math.max(core, available);
  const result = { ...natural };
  essential.forEach(col => { result[col] = (natural[col] * target) / core; });
  return result;
};

const isMobileScreen = () => Boolean(window.matchMedia?.(MOBILE_QUERY).matches);

const LedgerTable = ({
  ledgerData = [],
  search = '',
  openingBalance = 0,
  onEdit,
  onDelete,
  onDeleteEntry,
  canDeleteEntry,
  canEditEntry,
  deletingEntryId = '',
  onRowClick,
  tradingColumns,
  onSaleRefund,
  visibleColumns = ALL_COLUMNS,
  compactActions = false,
}) => {
  const STORAGE_KEY = 'ledger_visible_columns';

  const bodyScrollRef = useRef(null);
  const usesCompactRowActions = (entry) =>
    compactActions || Boolean(tradingColumns) || Boolean(onDeleteEntry && canDeleteEntry?.(entry));
  const canEditRow = (entry) => Boolean(onEdit && (!canEditEntry || canEditEntry(entry)));
  /* 👁️ Visible Columns State */
  const [columns, setColumns] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : visibleColumns;
  });

  const [isMobile, setIsMobile] = useState(isMobileScreen);
  const [bodyWidth, setBodyWidth] = useState(0);

  /* 🔍 Filter Ledger */
  const labels = columnLabels();
  const order = tradingColumns ? [...ALL_COLUMNS] : ALL_COLUMNS;
  if (tradingColumns) order.splice(order.indexOf('balance') + 1, 0, 'days');
  const bookEnabled = Boolean(tradingColumns?.bookEnabled);
  if (bookEnabled) order.splice(order.indexOf('billNo') + 1, 0, 'book');
  const shown = col => col === 'book' ? tradingColumns.book : col === 'days' ? tradingColumns?.days : columns.includes(col);
  const isTrading = Boolean(tradingColumns);
  const allowRefund = isTrading && onSaleRefund && hasPermission('refunds.create') && hasPermission('sales.view');
  const activeColumns = order.filter(shown);
  const filteredData = useMemo(() => {
    const s = search.toLowerCase().trim();
    if (!s && isTrading) return ledgerData;
    return ledgerData.filter((e) => {
      if (!isTrading && e.sourceType === 'opening_balance') return false;
      if (!s) return true;

      return (
        (bookEnabled && e.billBookNo?.toLowerCase().includes(s)) ||
        (e.billNo || '').toString().toLowerCase().includes(s) ||
        (e.description || '').toLowerCase().includes(s) ||
        (e.sourceType || '').toLowerCase().includes(s) ||
        (e.paymentType || '').toLowerCase().includes(s) ||
        (e.debit || 0).toString().includes(s) ||
        (e.credit || 0).toString().includes(s) ||
        (e.balance || 0).toString().includes(s)
      );
    });
  }, [ledgerData, search, isTrading, bookEnabled]);

  /* 📎 Attachment */
  const detectFileType = (url) => {
    const ext = url.split('.').pop().toLowerCase();
    if (['jpg', 'jpeg', 'png', 'gif'].includes(ext)) return 'image';
    if (ext === 'pdf') return 'pdf';
    if (['mp3', 'wav'].includes(ext)) return 'voice';
    return 'other';
  };

  const renderAttachment = (entry) => {
    let fileUrl = entry.attachmentUrl || entry.fileUrl;
    if (!fileUrl) return '-';

    fileUrl = fileUrl.replace(/^\/?uploads\//, '');
    const fullUrl = `${FILE_BASE_URL}/uploads/${fileUrl}`;
    const type = entry.attachmentType || detectFileType(fileUrl);

    if (type === 'image')
      return (
        <a href={fullUrl} target="_blank" rel="noreferrer">
          📷 {t('common.preview')}
        </a>
      );
    if (type === 'pdf')
      return (
        <a href={fullUrl} target="_blank" rel="noreferrer">
          📄 {t('common.pdf')}
        </a>
      );
    if (type === 'voice') return <audio controls preload={isTrading ? 'none' : undefined} src={fullUrl} style={{ maxWidth: 100 }} />;
    return (
      <a href={fullUrl} target="_blank" rel="noreferrer">
        📁 {t('common.file')}
      </a>
    );
  };

  /* 🎨 Row Color */
  const getRowColor = (e) => {
    const t = (e.sourceType || '').toLowerCase();
    if (t === 'receive_payment') return '#f0fdfd';

    if (t === 'sale_invoice' && e.description?.includes('Discount')) return '#fef3c7';

    if (t === 'sale_invoice' && e.description?.includes('Payment')) return '#dcfce7';

    if (t === 'sale_invoice') return '#fffbeb';
    if (t === 'refund_invoice') return '#fef2f2';
    if (e.runningBalance < 0) return '#f0fdf4';
    return 'transparent';
  };

  // Overscan at both ends keeps scroll events local to the loaded history.
  const [offset, setOffset] = useState(Number.MAX_SAFE_INTEGER);
  const [count, setCount] = useState(50);
  const windowed = isTrading && filteredData.length > count;
  const first = windowed ? Math.min(offset, filteredData.length - count) : 0;
  const visible = windowed ? filteredData.slice(first, first + count) : filteredData;
  const totals = useMemo(() => ledgerData.reduce((sum, row) => {
    sum.debit += row.debit || 0;
    sum.credit += row.credit || 0;
    return sum;
  }, { debit: 0, credit: 0 }), [ledgerData]);

  let widths = { ...columnWidths, date: isTrading ? 94 : 110 };
  if (isMobile) {
    labels.debit = t('ledger.in');
    labels.credit = t('ledger.out');
    const natural = { ...mobileWidths };
    const widen = (col, value) => { natural[col] = Math.max(natural[col], amountWidth(value)); };
    ledgerData.forEach(row => {
      widen('debit', row.credit);
      widen('credit', row.debit);
      widen('balance', row.balance);
    });
    widen('debit', totals.credit);
    widen('credit', totals.debit);
    widen('balance', openingBalance);
    widths = fitMobileWidths(activeColumns, natural, bodyWidth || window.innerWidth - 16);
  }
  const tableWidth = Math.floor(activeColumns.reduce((sum, col) => sum + widths[col], 0));

  useLayoutEffect(() => {
    const query = window.matchMedia?.(MOBILE_QUERY);
    const body = bodyScrollRef.current;
    const measure = () => {
      setIsMobile(isMobileScreen());
      if (body) setBodyWidth(body.clientWidth);
    };
    measure();
    query?.addEventListener?.('change', measure);
    const observer = body && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(body);
    return () => {
      query?.removeEventListener?.('change', measure);
      observer?.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const body = bodyScrollRef.current;
    if (!body) return undefined;
    const resize = () => {
      if (isTrading) setCount(Math.max(50, Math.ceil(body.clientHeight / 42) + 24));
    };
    resize();
    body.scrollTop = body.scrollHeight;
    if (isTrading) setOffset(Math.max(0, filteredData.length - count));
    if (!isTrading || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(resize);
    observer.observe(body);
    return () => observer.disconnect();
  }, [filteredData.length, count, isTrading]);

  const spacer = height => height > 0 && (
    <tr aria-hidden="true" className="ledger-spacer">
      <td colSpan={activeColumns.length} style={{ height, padding: 0, border: 0 }} />
    </tr>
  );
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
      }}
    >
      {/* 👁️ TEMP COLUMN TOGGLE (TESTING) */}
      <div className="ledger-column-toggles" style={{ marginBottom: 8 }}>
        {tradingColumns?.message && <span role="status">{t(tradingColumns.message)} </span>}
        {order.map((col) => {
          if (col !== 'book' && col !== 'days' && !COLUMN_CONFIG[col]?.hideable) return null;

          return (
            <label key={col} style={{ marginRight: 12, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={shown(col)}
                title={col === 'days' ? t('ledger.ageHint') : undefined}
                onChange={() => {
                  if (col === 'book') return tradingColumns.toggleBook();
                  if (col === 'days') return tradingColumns.toggle();
                  setColumns((prev) => {
                    const updated = prev.includes(col)
                      ? prev.filter((c) => c !== col)
                      : [...prev, col];

                    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
                    return updated;
                  });
                }}
              />{' '}
              {labels[col]}
            </label>
          );
        })}
      </div>


      <div
        className="table-wrapper ledger-scroll"
        ref={bodyScrollRef}
        onScroll={windowed ? event => {
          const top = Math.floor(event.currentTarget.scrollTop / 42);
          if (top < first + 6 || top > first + count - 18) {
            setOffset(Math.max(0, top - 12));
          }
        } : undefined}
        style={{ overflowAnchor: windowed ? 'none' : undefined }}
      >
        <table
          className={`table ledger-fixed-layout ledger-unified w-full${isMobile ? ' ledger-mobile' : ''}`}
          style={isMobile ? { width: tableWidth, minWidth: tableWidth } : { minWidth: tableWidth }}
        >
          <colgroup>
            {activeColumns.map(col => <col key={col} style={{ width: widths[col] }} />)}
          </colgroup>
          <thead>
            <tr className="bg-white">
              {order.map((col) =>
                shown(col) ? (
                  <th
                    key={col}
                    className={`col-${col} ${
                      ['attachment', 'actions'].includes(col) ? 'no-print' : ''
                    }`}
                  >
                    {labels[col]}
                  </th>
                ) : null
              )}
            </tr>
          </thead>
            <tbody>
              {windowed && spacer(first * 42)}
              {visible.map((e, index) => (
                <tr
                  key={e.rowKey || `${e._id}-${index}`}
                  className={windowed ? 'ledger-row trading-window-row text-xs md:text-sm' : 'ledger-row text-xs md:text-sm'}
                  onClick={() => !e.isOpening && onRowClick && onRowClick(e)}
                  style={{
                    backgroundColor: e.isOpening ? '#e0f2fe' : getRowColor(e),
                    fontWeight: e.isOpening ? 'bold' : 'normal',
                  }}
                >
                  {order.map((col) => {
                    if (!shown(col)) return null;

                    if (col === 'date') {
                      if (!e.date) {
                        return <td key={col} className="col-date">-</td>;
                      }

                      const fullDate = formatBusinessDateForDisplay(e.date);
                      const day = (isTrading || isMobile) && fullDate !== '-' ? e.dateKey || getBusinessDateInputValue(e.date) : '';
                      return (
                        <td key={col} className="col-date" title={isTrading ? fullDate : undefined}>
                          {day
                            ? <bdi dir="ltr">{day.slice(8)}/{day.slice(5, 7)}/{day.slice(2, 4)}</bdi>
                            : fullDate}
                        </td>
                      );
                    }
                    if (col === 'time')
                      return (
                        <td key={col} className="col-time no-print">
                          {e.time || '-'}
                        </td>
                      );
                    if (col === 'book') return <td key={col} dir="ltr" style={{ overflowWrap: 'anywhere' }}>{e.billBookNo || ''}</td>;
                    if (col === 'billNo') return <td key={col} className="col-billNo">{formatDocumentReference(e.billNo) || '-'}</td>;
                    if (col === 'source')
                      return (
                        <td key={col} className="col-source">
                          {e.isOpening ? t('ledger.openingBalance') : e.sourceLabel || e.sourceType}
                        </td>
                      );
                    if (col === 'via')
                      return (
                        <td key={col} className="col-via no-print">
                          {e.paymentType || '-'}
                        </td>
                      );
                    if (col === 'description')
                      return (
                        <td
                          key={col}
                          className="col-description no-print max-w-[220px]"
                          title={formatReferenceText(e.description) || '-'}
                        >
                          <div
                            className="overflow-x-auto whitespace-nowrap"
                            style={{
                              scrollbarWidth: 'none',
                              msOverflowStyle: 'none',
                            }}
                          >
                            {formatReferenceText(e.description) || '-'}
                          </div>
                        </td>
                      );
                    if (col === 'debit')
                      return (
                        <td key={col} className="col-debit amount-debit">
                          {formatMoneyDisplay(e.credit)}
                        </td>
                      );
                    if (col === 'credit')
                      return (
                        <td key={col} className="col-credit amount-credit">
                          {formatMoneyDisplay(e.debit)}
                        </td>
                      );
                    if (col === 'balance')
                      return (
                        <td key={col} className="col-balance amount-balance" style={isTrading ? { textAlign: "center" } : undefined}>
                          {formatMoneyDisplay(e.balance)}
                        </td>
                      );
                    if (col === 'days')
                      return (
                        <td key={col} className="col-days" dir="ltr">
                          {e.debit > 0 && !e.duplicateDebit ? tradingColumns.ages?.get(String(e._id)) ?? '' : ''}
                        </td>
                      );
                    if (col === 'attachment')
                      return (
                        <td key={col} className="col-attachment no-print">
                          {renderAttachment(e)}
                        </td>
                      );
                    if (col === 'actions')
                      return (
                        <td key={col} className="col-actions no-print">
                          <div className="ledger-actions">
                          {canEditRow(e) &&
                            (compactActions ||
                              !(
                                e.originModule === 'sale_invoice' &&
                                ['receive_payment', 'sale_discount'].includes(
                                  e.sourceType?.toLowerCase()
                                )
                              )) && (
                            <button
                              type="button"
                              className="btn btn-primary"
                              title={usesCompactRowActions(e) ? t('common.edit') : undefined}
                              aria-label={usesCompactRowActions(e) ? t('common.edit') : undefined}
                              onClick={(event) => {
                                event.stopPropagation();



                                if (onEdit) {
                                  onEdit(e);
                                }
                              }}
                              style={
                                usesCompactRowActions(e)
                                  ? { padding: '6px 8px', minWidth: 0 }
                                  : undefined
                              }
                            >
                              {usesCompactRowActions(e) ? (
                                <FaEdit aria-hidden="true" />
                              ) : (
                                <>✏️ {t('common.edit')}</>
                              )}
                            </button>
                          )}{' '}
                          {onDeleteEntry && canDeleteEntry?.(e) && (
                            <button
                              type="button"
                              className="btn btn-danger"
                              title={t('common.delete')}
                              aria-label={`${t('common.delete')} ${e.billNo || e.sourceLabel || ''}`}
                              disabled={String(deletingEntryId) === String(e._id)}
                              onClick={(event) => {
                                event.stopPropagation();
                                onDeleteEntry(e);
                              }}
                              style={{ padding: '6px 8px', minWidth: 0 }}
                            >
                              <FaTrash aria-hidden="true" />
                            </button>
                          )}{' '}
                          {onDelete && !onDeleteEntry && (
                            <button className="btn btn-danger" onClick={() => onDelete(e._id)}>
                              🗑 {t('common.delete')}
                            </button>
                          )}
                          {allowRefund && ledgerSaleId(e) && (
                            <SaleRefundButton
                              disabled={String(deletingEntryId) === String(e._id)}
                              onClick={() => onSaleRefund(refundPath(e.invoiceId))}
                            />
                          )}
                          </div>
                        </td>
                      );
                    return null;
                  })}
                </tr>
              ))}
              {windowed && spacer((filteredData.length - first - count) * 42)}
            </tbody>
          <tfoot>
            <tr className="totals-row">
              {order.map((col) => {
                if (!shown(col)) return null;

                if (activeColumns[0] === col)
                  return (
                    <td key={col} className={`col-${col}`} style={{ textAlign: 'right', fontWeight: 700 }}>
                      {t('ledger.totals')}:
                    </td>
                  );

                if (col === 'debit')
                  return (
                    <td key={col} className="col-debit amount-debit">
                      {formatMoneyDisplay(totals.credit)}
                    </td>
                  );

                if (col === 'credit')
                  return (
                    <td key={col} className="col-credit amount-credit">
                      {formatMoneyDisplay(totals.debit)}
                    </td>
                  );

                if (col === 'balance')
                  return (
                    <td key={col} className="col-balance amount-balance" style={isTrading ? { textAlign: "center" } : undefined}>
                      {formatMoneyDisplay(
                        ledgerData.length > 0
                          ? ledgerData[ledgerData.length - 1].balance || 0
                          : openingBalance
                      )}
                    </td>
                  );

                return <td key={col} className={`col-${col}`}></td>;
              })}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};

export default LedgerTable;
