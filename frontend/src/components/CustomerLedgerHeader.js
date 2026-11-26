import React from 'react';
import { formatMoneyDisplay } from '../utils/money';
import { t, getCurrentLanguage } from '../i18n/i18n';
import { sendPdfToWhatsApp } from '../utils/whatsappPdf';
import WhatsAppShareModal from '../components/WhatsAppShareModal';
import { FaRegClock, FaWhatsapp } from 'react-icons/fa';
import useTravelScopedFeedback from '../hooks/useTravelScopedFeedback';
const API = process.env.REACT_APP_API_BASE_URL;

const CustomerLedgerHeader = ({
  customers,
  cid,
  setCid,
  print,
  start,
  end,
  setStart,
  setEnd,
  load,
  setSearch,
  navigate,
  totalDebit,
  totalCredit,
  closingBalance,
  balanceStatus,
  balanceColor,
  isMobile,
  onBack,
  customerName,
  setCustomerName,
  showSuggestions,
  setShowSuggestions,
  printSize,
  showAgingLedger = true,
  moduleScope = '',
}) => {
  const showLedgerError = useTravelScopedFeedback(moduleScope);
  const totalMoneyIn = moduleScope === 'travel' ? totalCredit : totalDebit;
  const totalMoneyOut = moduleScope === 'travel' ? totalDebit : totalCredit;
  const [showShareModal, setShowShareModal] = React.useState(false);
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
            {/* Customer */}
            <input
              placeholder={t('customer.search')}
              value={customerName}
              onChange={(e) => {
                setCustomerName(e.target.value);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              style={{
                height: 32,
                width: 90,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: '0 6px',
                fontSize: 12,
              }}
            />

            {showSuggestions && customerName && (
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
                        setCustomerName(c.name);
                        setCid(c._id);
                        setShowSuggestions(false);

                        load(c._id);
                      }}
                      style={{
                        padding: '6px',
                        cursor: 'pointer',
                      }}
                    >
                      {c.name}
                    </div>
                  ))}
              </div>
            )}

            {/* Print */}
            <button
              className="btn btn-primary"
              style={{ height: 32, padding: '0 6px', fontSize: 11 }}
              onClick={async () => {
                if (!cid) return;

                const token = localStorage.getItem('token');

                const query = new URLSearchParams({
                  startDate: start || '',
                  endDate: end || '',
                  size: printSize || 'A5',
                  lang: getCurrentLanguage(),
                }).toString();

                try {
                  const response = await fetch(
                    `${API}/api/print/customer-ledger/${cid}/html?${query}`,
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
                  showLedgerError('Print failed');
                }
              }}
            >
              🖨️
            </button>

            {/* PDF */}
            <button
              className={`btn ${pdfLoading ? 'bg-gray-400 cursor-not-allowed' : 'btn-primary'}`}
              style={{ height: 32, padding: '0 6px', fontSize: 11 }}
              disabled={!cid || pdfLoading}
              onClick={async () => {
                if (!cid) return;

                const token = localStorage.getItem('token');

                const query = new URLSearchParams({
                  startDate: start || '',
                  endDate: end || '',
                  size: printSize || 'A5',
                  lang: getCurrentLanguage(),
                }).toString();

                try {
                  setPdfLoading(true);

                  const response = await fetch(
                    `${API}/api/print/customer-ledger/${cid}/pdf?${query}`,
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
                  showLedgerError('PDF generate failed');
                } finally {
                  setPdfLoading(false);
                }
              }}
            >
              {pdfLoading ? `⏳ ${t('pdf.preparing')}` : t('pdf')}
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
              disabled={!cid}
              onClick={() => navigate(`/customer-ledger/${cid}/detail`)}
            >
              📊
            </button>
            {showAgingLedger && (
              <button
                title={t('agingLedger.title')}
                aria-label={t('agingLedger.title')}
                style={{
                  height: 32,
                  width: 34,
                  borderRadius: 8,
                  background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                  border: 'none',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                disabled={!cid}
                onClick={() => navigate(`/customer-aging-ledger/${cid}`)}
              >
                <FaRegClock size={13} />
              </button>
            )}
            <button
              disabled={!cid}
              onClick={() => setShowShareModal(true)}
              style={{
                height: 32,
                width: 36,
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
                if (!cid) return;
                load(cid, start, end);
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
                const currentYear = new Date().getFullYear();

                const startDate = `${currentYear}-01-01`;
                const endDate = `${currentYear}-12-31`;

                setSearch('');
                setStart(startDate);
                setEnd(endDate);

                if (cid) {
                  load(cid, startDate, endDate);
                }
              }}
            >
              ✖
            </button>
          </div>
        )}

        {/* 💻 DESKTOP (UNCHANGED) */}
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
                if (!cid) return;

                const token = localStorage.getItem('token');

                const query = new URLSearchParams({
                  startDate: start || '',
                  endDate: end || '',
                  size: printSize || 'A5',
                  lang: getCurrentLanguage(),
                }).toString();

                try {
                  const response = await fetch(
                    `${API}/api/print/customer-ledger/${cid}/html?${query}`,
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
                  showLedgerError('Print failed');
                }
              }}
            >
              {t('print')}
            </button>

            <button
              className={`btn ${pdfLoading ? 'bg-gray-400 cursor-not-allowed' : 'btn-primary'}`}
              style={{ height: 36 }}
              disabled={!cid || pdfLoading}
              onClick={async () => {
                if (!cid) return;

                const token = localStorage.getItem('token');

                const query = new URLSearchParams({
                  startDate: start || '',
                  endDate: end || '',
                  size: printSize || 'A5',
                  lang: getCurrentLanguage(),
                }).toString();

                try {
                  setPdfLoading(true);

                  const response = await fetch(
                    `${API}/api/print/customer-ledger/${cid}/pdf?${query}`,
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
                  showLedgerError('PDF generate failed');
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
                width: 260,
                borderRadius: 8,
                border: '1px solid #93c5fd',
                padding: '0 12px',
                fontSize: 14,
              }}
            />

            {/* Dates */}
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

            {/* Load */}
            <button
              style={{
                height: 36,
                padding: '0 10px',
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
                load(cid, start, end);
              }}
            >
              {t('load')}
            </button>

            {/* Clear */}
            <button
              style={{
                height: 36,
                padding: '0 10px',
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
                const currentYear = new Date().getFullYear();

                const startDate = `${currentYear}-01-01`;
                const endDate = `${currentYear}-12-31`;

                setSearch('');
                setStart(startDate);
                setEnd(endDate);

                localStorage.removeItem('app_state_customers_page_state');

                if (cid) {
                  load(cid, startDate, endDate);
                }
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
              disabled={!cid}
              onClick={() => navigate(`/customer-ledger/${cid}/detail`)}
            >
              {t('ledger.detailLedger')}
            </button>
            {showAgingLedger && (
              <button
                style={{
                  height: 36,
                  padding: '0 10px',
                  borderRadius: 10,
                  background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                  border: 'none',
                  color: '#ffffff',
                  fontWeight: 600,
                }}
                disabled={!cid}
                onClick={() => navigate(`/customer-aging-ledger/${cid}`)}
              >
                {t('agingLedger.title')}
              </button>
            )}
            <button
              disabled={!cid}
              onClick={() => setShowShareModal(true)}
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
          {/* SAME CARDS — untouched */}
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
              {formatMoneyDisplay(totalMoneyIn)}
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
              {formatMoneyDisplay(totalMoneyOut)}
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
      <WhatsAppShareModal
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        onSelect={(type) => {
          setShowShareModal(false);

          if (!cid) return;

          const selectedCustomer = customers.find((c) => c._id === cid);

          const query = new URLSearchParams({
            startDate: start || '',
            endDate: end || '',
            size: printSize || 'A5',
            lang: getCurrentLanguage(),
          }).toString();

          const pdfUrl = `${API}/api/print/customer-ledger/${cid}/pdf?${query}`;

          const token = localStorage.getItem('token');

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
    </>
  );
};

export default CustomerLedgerHeader;
