import useBillBook from '../hooks/useBillBook';
import React, { useState, useEffect } from 'react';
import { searchInvoices } from '../services/salesService';
import {
  fetchInvoiceFormOptions,
  getCachedInvoiceFormOptions,
} from '../services/invoiceFormOptionsService';
import { getCurrentLanguage, t } from '../i18n/i18n';
import { useTradingLocal, tradingLocal } from '../offline/tradingData';
import { formatBusinessDateForDisplay } from '../utils/localDateTime';

const InvoiceSearchModal = ({ onSelect, onClose, retainedOnly = false }) => {
  const [query, setQuery] = useState({
    billNo: '',
    customerName: '',
    customerPhone: '',
    startDate: '',
    endDate: '',
  });

  const local = useTradingLocal();
  const bookAccess = useBillBook(!local);
  const [results, setResults] = useState([]);
  const [next, setNext] = useState(null);
  const [allCustomers, setAllCustomers] = useState([]);
  const [customerSuggestions, setCustomerSuggestions] = useState([]);
  const [selectedCustomerIndex, setSelectedCustomerIndex] = useState(-1);

  useEffect(() => {
    if (local) return undefined;
    let mounted = true;

    const loadCustomers = async () => {
      const cachedOptions = getCachedInvoiceFormOptions();

      if (cachedOptions?.customers?.length && mounted) {
        setAllCustomers(cachedOptions.customers);
      }

      try {
        const options = await fetchInvoiceFormOptions();

        if (mounted) {
          setAllCustomers(options.customers || []);
        }
      } catch (error) {
        console.error('Invoice search customers load failed:', error);
      }
    };

    loadCustomers();

    return () => {
      mounted = false;
    };
  }, [local]);

  const handleChange = (e) => {
    setQuery({ ...query, [e.target.name]: e.target.value });
  };

  const handleCustomerInput = (e) => {
    const value = e.target.value;
    handleChange(e); // maintain form state

    if (value.trim() === '') {
      setCustomerSuggestions([]);
      setSelectedCustomerIndex(-1);
    } else {
      const searchValue = value.toLowerCase();

      const filtered = allCustomers.filter((c) => {
        const name = String(c?.name || '').toLowerCase();
        const phone = String(c?.phone || '');

        return name.includes(searchValue) || phone.includes(value);
      });
      setCustomerSuggestions(filtered);
      setSelectedCustomerIndex(-1);
    }
  };

  const handleCustomerKeyDown = (e) => {
    if (customerSuggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedCustomerIndex((prev) => (prev < customerSuggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedCustomerIndex((prev) => (prev > 0 ? prev - 1 : customerSuggestions.length - 1));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const selected = customerSuggestions[selectedCustomerIndex];
      if (selected) {
        setQuery((q) => ({
          ...q,
          customerName: selected.name,
          customerPhone: selected.phone,
        }));
        setCustomerSuggestions([]);
      }
    }
  };

  const searchLocal = async (filter, page) => {
    const result = await tradingLocal('searchInvoices', 'sale.create', filter, page);
    setNext(result.more ? { filter, page: page + 1 } : null);
    const candidates = result.rows.filter((row) => !retainedOnly || row.retained).map((row) => ({ ...row, _id: row.id, invoiceDate: row.date, customerName: row.partyName }));
    setResults((previous) => page ? [...previous, ...candidates] : candidates);
  };

  const handleSearch = async () => {
    try {
      const searchString = Object.entries(query)
        .filter(([_, value]) => String(value || '').trim())
        .map(([key, value]) => `${key}:${String(value).trim()}`)
        .join(' ');

      if (!searchString) {
        alert(t('alerts.searchFieldRequired'));
        return;
      }

      if (local) {
        await searchLocal({ number: query.billNo, party: query.customerName, phone: query.customerPhone,
          from: query.startDate, through: query.endDate }, 0);
        return;
      }
      const data = await searchInvoices(searchString, 50);

      setResults(Array.isArray(data) ? data : []);
      setCustomerSuggestions([]);
      setSelectedCustomerIndex(-1);
    } catch (err) {
      console.error('Search error:', err);
      alert(t('alerts.searchFailed'));
    }
  };

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black bg-opacity-40 z-50">
      <div className="bg-white rounded p-6 w-full max-w-md relative">
        <h3 className="text-lg font-semibold mb-4">🔍 {t('findInvoice')}</h3>

        <div className="grid grid-cols-1 gap-3 mb-4 relative">
          <input
            type="text"
            name="billNo"
            placeholder={bookAccess?.value ? t('book.systemLabel') + ' / ' + t('book.label') : t('billNo')}
            value={query.billNo}
            onChange={handleChange}
            className="border p-2 rounded"
          />

          <div className="relative">
            <input
              type="text"
              name="customerName"
              placeholder={t('customerName')}
              value={query.customerName}
              onChange={handleCustomerInput}
              onKeyDown={handleCustomerKeyDown}
              className="border p-2 rounded w-full"
              autoComplete="off"
            />

            {customerSuggestions.length > 0 && (
              <ul className="absolute z-10 bg-white border mt-1 w-full max-h-40 overflow-auto rounded shadow">
                {customerSuggestions.map((c, i) => (
                  <li
                    key={i}
                    onClick={() => {
                      setQuery((q) => ({
                        ...q,
                        customerName: c.name,
                        customerPhone: c.phone,
                      }));
                      setCustomerSuggestions([]);
                    }}
                    style={{
                      backgroundColor: selectedCustomerIndex === i ? '#e0f2fe' : 'white',
                      fontWeight: selectedCustomerIndex === i ? 'bold' : 'normal',
                      padding: '8px',
                      cursor: 'pointer',
                    }}
                  >
                    {c.name} – {c.phone}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <input
            type="text"
            name="customerPhone"
            placeholder={t('phone')}
            value={query.customerPhone}
            onChange={handleChange}
            className="border p-2 rounded"
          />

          <input
            type="date"
            name="startDate"
            value={query.startDate}
            onChange={handleChange}
            className="border p-2 rounded"
          />

          <input
            type="date"
            name="endDate"
            value={query.endDate}
            onChange={handleChange}
            className="border p-2 rounded"
          />
        </div>

        <div className="flex justify-between mb-4">
          <button type="button" onClick={handleSearch} className="btn btn-primary">
            🔍 {t('search')}
          </button>

          <button
            type="button"
            onClick={() => {
              setQuery({
                billNo: '',
                customerName: '',
                customerPhone: '',
                startDate: '',
                endDate: '',
              });
              setResults([]);
              setCustomerSuggestions([]);
            }}
            className="btn btn-warning text-black"
          >
            🧹 {t('clear')}
          </button>

          <button type="button" onClick={onClose} className="btn btn-secondary">
            ❌ {t('close')}
          </button>
        </div>

        {local && <p className="text-sm">{getCurrentLanguage() === 'ur'
          ? 'نتائج صرف اس کمپیوٹر پر موجود ریکارڈ تک محدود ہیں۔'
          : 'Results cover the invoices retained on this computer.'}</p>}
        {results.length > 0 && (
          <ul className="max-h-64 overflow-y-auto border rounded">
            {results.map((inv) => (
              <li
                key={inv._id}
                onClick={() => { if (!local || (retainedOnly ? inv.retained : inv.printable)) onSelect(inv); }}
                className="p-2 hover:bg-blue-100 cursor-pointer border-b"
              >
                {bookAccess?.value && inv.billBookNo ? (
                  <span>{t('book.systemLabel')}: <bdi>{inv.billNo}</bdi> · {t('book.label')}: <bdi dir="ltr">{inv.billBookNo}</bdi> · {inv.customerPhone} · {inv.totalAmount}</span>
                ) : inv.billNo} - {inv.customerName} {local && inv.amount != null ? ' · ' + inv.amount : ''}
                {local && inv.status === 'queued' ? (getCurrentLanguage() === 'ur' ? ' · زیرِ التوا' : ' · Pending') : ''}
                {local && inv.status === 'rejected' ? (getCurrentLanguage() === 'ur' ? ' · مسترد' : ' · Rejected') : ''} (
                {inv.invoiceDate ? formatBusinessDateForDisplay(inv.invoiceDate, { fallback: '' }) : ''})
              </li>
            ))}
          </ul>
        )}
        {local && next && <button type="button" className="btn" onClick={() => searchLocal(next.filter, next.page)
          .catch(() => alert(t('alerts.searchFailed')))}>{getCurrentLanguage() === 'ur' ? 'مزید نتائج' : 'More results'}</button>}
      </div>
    </div>
  );
};

export default InvoiceSearchModal;
