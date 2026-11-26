import React, { useState, useEffect, useRef } from 'react';
import { FaEdit, FaTrash } from 'react-icons/fa';
import { formatMoneyDisplay } from '../utils/money';
import { t } from '../i18n/i18n';
import './LedgerTable.css';
import { formatBusinessDateForDisplay } from '../utils/localDateTime';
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
const COLUMN_LABELS = {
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
};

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
  visibleColumns = ALL_COLUMNS,
  compactActions = false,
}) => {
  const STORAGE_KEY = 'ledger_visible_columns';

  const tableEndRef = useRef(null);
  const bodyScrollRef = useRef(null);
  const usesCompactRowActions = (entry) =>
    compactActions || Boolean(onDeleteEntry && canDeleteEntry?.(entry));
  const canEditRow = (entry) => Boolean(onEdit && (!canEditEntry || canEditEntry(entry)));
  /* 👁️ Visible Columns State */
  const [columns, setColumns] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : visibleColumns;
  });

  /* 🔍 Filter Ledger */
  const filteredData = ledgerData
    .filter((e) => e.sourceType !== 'opening_balance')
    .filter((e) => {
      const s = search.toLowerCase().trim();
      if (!s) return true;

      return (
        (e.billNo || '').toString().toLowerCase().includes(s) ||
        (e.description || '').toLowerCase().includes(s) ||
        (e.sourceType || '').toLowerCase().includes(s) ||
        (e.paymentType || '').toLowerCase().includes(s) ||
        (e.debit || 0).toString().includes(s) ||
        (e.credit || 0).toString().includes(s) ||
        (e.balance || 0).toString().includes(s)
      );
    });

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
    if (type === 'voice') return <audio controls src={fullUrl} style={{ maxWidth: 100 }} />;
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

  useEffect(() => {
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = bodyScrollRef.current.scrollHeight;
    }
  }, [filteredData.length]);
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
      <div style={{ marginBottom: 8 }}>
        {ALL_COLUMNS.map((col) => {
          if (!COLUMN_CONFIG[col]?.hideable) return null;

          return (
            <label key={col} style={{ marginRight: 12, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={columns.includes(col)}
                onChange={() => {
                  setColumns((prev) => {
                    const updated = prev.includes(col)
                      ? prev.filter((c) => c !== col)
                      : [...prev, col];

                    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
                    return updated;
                  });
                }}
              />{' '}
              {COLUMN_LABELS[col]}
            </label>
          );
        })}
      </div>

      {/* 🔁 TABLE SCROLL CONTAINER */}

      <div
        className="table-wrapper"
        style={{
          flex: 1,
          minHeight: 0,

          overflowX: 'auto',
          overflowY: 'hidden',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        {/* 🔒 HEADER */}
        <table className="table ledger-fixed-layout w-full md:min-w-[900px] mobile-ledger">
          <thead>
            <tr className="bg-white">
              {ALL_COLUMNS.map((col) =>
                columns.includes(col) ? (
                  <th
                    key={col}
                    className={`col-${col} ${
                      ['attachment', 'actions'].includes(col) ? 'no-print' : ''
                    }`}
                  >
                    {COLUMN_LABELS[col]}
                  </th>
                ) : null
              )}
            </tr>
          </thead>
        </table>

        {/* 🔁 BODY */}
        <div
          ref={bodyScrollRef}
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            maxHeight: '100%',
          }}
        >
          <table className="table ledger-fixed-layout w-full md:min-w-[900px] mobile-ledger">
            <tbody>
              {filteredData.map((e, index) => (
                <tr
                  key={`${e._id}-${index}`}
                  className="ledger-row text-xs md:text-sm"
                  onClick={() => !e.isOpening && onRowClick && onRowClick(e)}
                  style={{
                    backgroundColor: e.isOpening ? '#e0f2fe' : getRowColor(e),
                    fontWeight: e.isOpening ? 'bold' : 'normal',
                  }}
                >
                  {ALL_COLUMNS.map((col) => {
                    if (!columns.includes(col)) return null;

                    if (col === 'date') {
                      if (!e.date) {
                        return <td key={col} className="col-date">-</td>;
                      }

                      return <td key={col} className="col-date">{formatBusinessDateForDisplay(e.date)}</td>;
                    }
                    if (col === 'time')
                      return (
                        <td key={col} className="col-time no-print">
                          {e.time || '-'}
                        </td>
                      );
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
                        <td key={col} className="col-balance amount-balance">
                          {formatMoneyDisplay(e.balance)}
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
                          {canEditRow(e) &&
                            (compactActions ||
                              !(
                                e.originModule === 'sale_invoice' &&
                                ['receive_payment', 'sale_discount'].includes(
                                  e.sourceType?.toLowerCase()
                                )
                              )) && (
                            <button
                              className="btn btn-primary"
                              title={usesCompactRowActions(e) ? t('common.edit') : undefined}
                              aria-label={usesCompactRowActions(e) ? t('common.edit') : undefined}
                              onClick={(event) => {
                                event.stopPropagation();

                                console.log('EDIT BUTTON CLICKED', e);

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
                        </td>
                      );
                    return null;
                  })}
                </tr>
              ))}
            </tbody>

          </table>
        </div>

        <table className="table ledger-fixed-layout w-full shrink-0 md:min-w-[900px] mobile-ledger">
          <tfoot>
            <tr className="totals-row">
              {ALL_COLUMNS.map((col) => {
                if (!columns.includes(col)) return null;

                if (columns.indexOf(col) === 0)
                  return (
                    <td key={col} className={`col-${col}`} style={{ textAlign: 'right', fontWeight: 700 }}>
                      {t('ledger.totals')}:
                    </td>
                  );

                if (col === 'debit')
                  return (
                    <td key={col} className="col-debit amount-debit">
                      {formatMoneyDisplay(ledgerData.reduce((s, e) => s + (e.credit || 0), 0))}
                    </td>
                  );

                if (col === 'credit')
                  return (
                    <td key={col} className="col-credit amount-credit">
                      {formatMoneyDisplay(ledgerData.reduce((s, e) => s + (e.debit || 0), 0))}
                    </td>
                  );

                if (col === 'balance')
                  return (
                    <td key={col} className="col-balance amount-balance">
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

        <div ref={tableEndRef} />
      </div>
    </div>
  );
};

export default LedgerTable;
