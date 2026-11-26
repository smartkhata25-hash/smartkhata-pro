import React from 'react';
import { formatMoneyDisplay } from '../utils/money';
import { t, getCurrentLanguage } from '../i18n/i18n';
import { FaWhatsapp } from 'react-icons/fa';
import useTravelScopedFeedback from '../hooks/useTravelScopedFeedback';

const SupplierLedgerHeader = ({
  suppliers,
  sid,
  setSid,

  print,
  name,
  token,
  printSize,
  start,
  end,
  setStart,
  setEnd,
  load,
  setSearch,

  navigate,
  opening,
  dateilteredLedger,
  totalDebit,
  totalCredit,
  closingBalance,
  balanceStatus,
  balanceColor,
  isMobile,
  onBack,
  supplierName,
  setSupplierName,
  showSuggestions,
  setShowSuggestions,
  onShareClick,
  moduleScope = '',
}) => {
  const showLedgerError = useTravelScopedFeedback(moduleScope);
  const [pdfLoading, setPdfLoading] = React.useState(false);
  return (
    <>
      <div
        style={{
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          alignItems: isMobile ? 'stretch' : 'center',
          gap: isMobile ? 8 : 16,
          background: '#eef2ff',
          borderRadius: 14,
          padding: isMobile ? '6px 8px' : '8px 14px',
          border: '1px solid #c7d2fe',
        }}
      >
        {/* ================= LEFT SIDE ================= */}

        {/* 📱 MOBILE: ROW 1 */}
        {isMobile && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {/* Back */}
            <button
              onClick={onBack}
              style={{
                padding: '4px 8px',
                borderRadius: 6,
                border: '1px solid #d1d5db',
                background: '#ffffff',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              ←
            </button>

            {/* Supplier Search */}
            <input
              placeholder={t('supplier.search')}
              value={supplierName || ''}
              onChange={(e) => {
                setSupplierName(e.target.value);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              style={{
                height: 32,
                width: 100,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: '0 6px',
                fontSize: 12,
              }}
            />

            {showSuggestions && supplierName && (
              <div
                style={{
                  position: 'absolute',
                  top: 34,
                  left: 0,
                  right: 0,
                  background: '#ffffff',
                  border: '1px solid #e5e7eb',
                  borderRadius: 8,
                  maxHeight: 150,
                  overflowY: 'auto',
                  zIndex: 999,
                }}
              >
                {suppliers
                  .filter((s) => s.name.toLowerCase().includes(supplierName.toLowerCase()))
                  .slice(0, 10)
                  .map((s) => (
                    <div
                      key={s._id}
                      onClick={() => {
                        setSupplierName(s.name);
                        setSid(s._id);
                        setShowSuggestions(false);

                        load(s._id);
                      }}
                      style={{
                        padding: '6px',
                        cursor: 'pointer',
                      }}
                    >
                      {s.name}
                    </div>
                  ))}
              </div>
            )}

            {/* Print */}
            <button
              className="btn btn-primary"
              style={{ height: 32, padding: '0 6px', fontSize: 11 }}
              onClick={async () => {
                if (!sid) return;

                const query = new URLSearchParams({
                  startDate: start || '',
                  endDate: end || '',
                  size: printSize || 'A5',
                  lang: getCurrentLanguage(),
                }).toString();

                try {
                  const response = await fetch(
                    `${process.env.REACT_APP_API_BASE_URL}/api/print/supplier-ledger/${sid}/html?${query}`,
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
                    newWindow.print();
                  };
                } catch (error) {
                  showLedgerError(t('alerts.printFailed'));
                }
              }}
            >
              🖨️
            </button>

            {/* PDF */}
            <button
              className=""
              style={{
                height: 32,
                padding: '0 6px',
                fontSize: 11,
                borderRadius: 6,
                border: 'none',
                cursor: pdfLoading ? 'not-allowed' : 'pointer',
                opacity: pdfLoading ? 0.7 : 1,
                background: pdfLoading ? '#9ca3af' : 'linear-gradient(135deg,#2563eb,#1d4ed8)',
              }}
              disabled={!sid || pdfLoading}
              onClick={async () => {
                if (!sid) return;

                const query = new URLSearchParams({
                  startDate: start || '',
                  endDate: end || '',
                  size: printSize || 'A5',
                  lang: getCurrentLanguage(),
                }).toString();

                try {
                  setPdfLoading(true);

                  const response = await fetch(
                    `${process.env.REACT_APP_API_BASE_URL}/api/print/supplier-ledger/${sid}/pdf?${query}`,
                    {
                      headers: {
                        Authorization: `Bearer ${token}`,
                      },
                    }
                  );

                  const blob = await response.blob();
                  const url = window.URL.createObjectURL(blob);

                  const link = document.createElement('a');

                  const selectedSupplier = suppliers.find((s) => s._id === sid);
                  const supplierName = selectedSupplier?.name || 'Supplier';

                  link.href = url;
                  link.download = `${supplierName.replace(/\s+/g, '-')}-Ledger.pdf`;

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
              {pdfLoading ? '⏳' : 'PDF'}
            </button>

            {/* Detail */}
            <button
              style={{
                height: 32,
                padding: '0 6px',
                borderRadius: 8,
                background: 'linear-gradient(135deg, #0ea5e9, #6366f1)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: 11,
              }}
              disabled={!sid}
              onClick={() => navigate(`/supplier-ledger/${sid}/detail`)}
            >
              📊
            </button>
            <button
              disabled={!sid}
              onClick={onShareClick}
              style={{
                height: 32,
                width: 34,
                borderRadius: 8,
                border: 'none',
                background: 'linear-gradient(135deg,#25D366,#128C7E)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <FaWhatsapp size={14} color="#fff" />
            </button>
          </div>
        )}

        {/* 📱 MOBILE: ROW 2 */}
        {isMobile && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {/* Search */}
            <input
              placeholder="Search..."
              onChange={(e) => {
                setSearch(e.target.value);
              }}
              style={{
                height: 32,
                width: 110,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: '0 6px',
                fontSize: 12,
              }}
            />

            {/* Dates */}
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              style={{
                height: 30,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                background: '#ffffff',
              }}
            />

            <input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              style={{
                height: 30,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                background: '#ffffff',
              }}
            />

            {/* Load */}
            <button
              style={{
                height: 32,
                padding: '0 8px',
                borderRadius: 8,
                background: 'linear-gradient(135deg, #6366f1, #3b82f6)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: 11,
              }}
              onClick={() => {
                if (!sid) return;
                load(sid, start, end);
              }}
            >
              Load
            </button>

            {/* Clear */}
            <button
              style={{
                height: 32,
                padding: '0 8px',
                borderRadius: 8,
                background: 'linear-gradient(135deg, #ef4444, #f97316)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: 11,
              }}
              onClick={() => {
                setSearch('');

                const currentYear = new Date().getFullYear();
                setStart(`${currentYear}-01-01`);
                setEnd(`${currentYear}-12-31`);
                load(sid, `${currentYear}-01-01`, `${currentYear}-12-31`);
              }}
            >
              ✖
            </button>
          </div>
        )}

        {/* 💻 DESKTOP */}
        {!isMobile && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              flex: 1,
            }}
          >
            <button
              className="btn btn-primary"
              style={{ height: 36 }}
              onClick={async () => {
                if (!sid) return;

                const query = new URLSearchParams({
                  startDate: start || '',
                  endDate: end || '',
                  size: printSize || 'A5',
                  lang: getCurrentLanguage(),
                }).toString();

                try {
                  const response = await fetch(
                    `${process.env.REACT_APP_API_BASE_URL}/api/print/supplier-ledger/${sid}/html?${query}`,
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
                    newWindow.print();
                  };
                } catch (error) {
                  showLedgerError(t('alerts.printFailed'));
                }
              }}
            >
              {t('print')}
            </button>

            <button
              className=""
              style={{
                height: 36,
                borderRadius: 8,
                border: 'none',
                cursor: pdfLoading ? 'not-allowed' : 'pointer',
                opacity: pdfLoading ? 0.7 : 1,
                background: pdfLoading ? '#9ca3af' : 'linear-gradient(135deg,#2563eb,#1d4ed8)',
              }}
              disabled={!sid || pdfLoading}
              onClick={async () => {
                if (!sid) return;

                const query = new URLSearchParams({
                  startDate: start || '',
                  endDate: end || '',
                  size: printSize || 'A5',
                  lang: getCurrentLanguage(),
                }).toString();

                try {
                  setPdfLoading(true);

                  const response = await fetch(
                    `${process.env.REACT_APP_API_BASE_URL}/api/print/supplier-ledger/${sid}/pdf?${query}`,
                    {
                      headers: {
                        Authorization: `Bearer ${token}`,
                      },
                    }
                  );

                  const blob = await response.blob();
                  const url = window.URL.createObjectURL(blob);

                  const link = document.createElement('a');

                  const selectedSupplier = suppliers.find((s) => s._id === sid);
                  const supplierName = selectedSupplier?.name || 'Supplier';

                  link.href = url;
                  link.download = `${supplierName.replace(/\s+/g, '-')}-Ledger.pdf`;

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

            <input
              placeholder={t('ledger.searchLedger')}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
              style={{
                height: 36,
                width: isMobile ? 110 : 180,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: '0 12px',
                fontSize: 14,
              }}
            />

            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              style={{
                height: 36,
                width: 120,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: '0 10px',
                background: '#ffffff',
              }}
            />

            <input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              style={{
                height: 36,
                width: 120,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: '0 10px',
                background: '#ffffff',
              }}
            />

            <button
              style={{
                height: 36,
                padding: '0 10px',
                borderRadius: 10,
                background: 'linear-gradient(135deg, #6366f1, #3b82f6)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
              }}
              onClick={() => {
                if (!sid) return;
                load(sid, start, end);
              }}
            >
              {t('load')}
            </button>

            <button
              style={{
                height: 36,
                padding: '0 10px',
                borderRadius: 10,
                background: 'linear-gradient(135deg, #ef4444, #f97316)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
              }}
              onClick={() => {
                const currentYear = new Date().getFullYear();
                setSearch('');
                localStorage.removeItem('app_state_suppliers_page_state');
                setStart(`${currentYear}-01-01`);
                setEnd(`${currentYear}-12-31`);
                load(sid, `${currentYear}-01-01`, `${currentYear}-12-31`);
              }}
            >
              {t('common.clear')}
            </button>

            <button
              style={{
                height: 36,
                padding: '0 10px',
                borderRadius: 10,
                background: 'linear-gradient(135deg, #0ea5e9, #6366f1)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 600,
              }}
              disabled={!sid}
              onClick={() => navigate(`/supplier-ledger/${sid}/detail`)}
            >
              {t('ledger.detailLedger')}
            </button>
            <button
              disabled={!sid}
              onClick={onShareClick}
              style={{
                height: 36,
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
        )}

        {/* ================= RIGHT SIDE ================= */}
        <div
          style={{
            display: 'flex',
            gap: isMobile ? 6 : 12,
            flexShrink: 0,
            width: isMobile ? '100%' : 'auto',
            justifyContent: isMobile ? 'space-between' : 'flex-start',
            flexWrap: isMobile ? 'wrap' : 'nowrap',
          }}
        >
          <div
            className="card"
            style={{
              minWidth: isMobile ? '30%' : 130,
              flex: isMobile ? '1 1 30%' : 'none',
              padding: isMobile ? '6px 8px' : undefined,
            }}
          >
            <div style={{ color: '#16a34a', fontWeight: 600, fontSize: isMobile ? 11 : 14 }}>
              {t('ledger.totalDebit')}
            </div>
            <div style={{ fontWeight: 800, fontSize: isMobile ? 13 : 16 }}>
              {formatMoneyDisplay(totalCredit)}
            </div>
          </div>

          <div
            className="card"
            style={{
              minWidth: isMobile ? '30%' : 130,
              flex: isMobile ? '1 1 30%' : 'none',
              padding: isMobile ? '6px 8px' : undefined,
            }}
          >
            <div style={{ color: '#dc2626', fontWeight: 600 }}>{t('ledger.totalCredit')}</div>
            <div style={{ fontWeight: 800, fontSize: isMobile ? 13 : 16 }}>
              {formatMoneyDisplay(totalDebit)}
            </div>
          </div>

          <div
            className="card"
            style={{
              minWidth: isMobile ? '30%' : 140,
              flex: isMobile ? '1 1 30%' : 'none',
              padding: isMobile ? '6px 8px' : undefined,
            }}
          >
            <div style={{ color: '#2563eb', fontWeight: 600 }}>
              {isMobile ? 'Balance' : t('ledger.closingBalance')}
            </div>
            <div style={{ fontWeight: 800, fontSize: isMobile ? 13 : 16 }}>
              {formatMoneyDisplay(closingBalance)}
            </div>
            {!isMobile && (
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
                {balanceStatus}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
};

export default SupplierLedgerHeader;
