import React, { useState, useEffect } from 'react';
import { searchPurchaseInvoices } from '../services/purchaseInvoiceService';
import purchaseInvoiceService from '../services/purchaseInvoiceService';
import { getCurrentLanguage, t } from '../i18n/i18n';
import { useTradingLocal, tradingLocal } from '../offline/tradingData';
import { formatBusinessDateForDisplay } from '../utils/localDateTime';

const PurchaseInvoiceSearchModal = ({ onSelect, onClose, retainedOnly = false }) => {
  const [query, setQuery] = useState({
    billNo: '',
    supplierName: '',
    supplierPhone: '',
    startDate: '',
    endDate: '',
  });

  const local = useTradingLocal();
  const [results, setResults] = useState([]);
  const [next, setNext] = useState(null);
  const [allSuppliers, setAllSuppliers] = useState([]);
  const [supplierSuggestions, setSupplierSuggestions] = useState([]);
  const [selectedSupplierIndex, setSelectedSupplierIndex] = useState(-1);

  useEffect(() => {
    if (local) return undefined;
    let cancelled = false;

    const loadSuppliers = async () => {
      const cachedOptions = purchaseInvoiceService.getCachedPurchaseInvoiceFormOptions();

      if (cachedOptions?.suppliers?.length && !cancelled) {
        setAllSuppliers(cachedOptions.suppliers);
      }

      try {
        const options = await purchaseInvoiceService.fetchPurchaseInvoiceFormOptions();

        if (!cancelled) {
          setAllSuppliers(Array.isArray(options.suppliers) ? options.suppliers : []);
        }
      } catch (error) {
        console.error('Purchase invoice search suppliers load failed:', error);
      }
    };

    loadSuppliers();

    return () => {
      cancelled = true;
    };
  }, [local]);

  // 🧠 Generic change
  const handleChange = (e) => {
    setQuery({ ...query, [e.target.name]: e.target.value });
  };

  // 🔎 Supplier Auto Suggest
  const handleSupplierInput = (e) => {
    const value = e.target.value;
    handleChange(e);

    if (!value.trim()) {
      setSupplierSuggestions([]);
      setSelectedSupplierIndex(-1);
    } else {
      const searchValue = value.toLowerCase();

      const filtered = allSuppliers
        .filter((supplier) => {
          const name = String(supplier?.name || '').toLowerCase();

          const phone = String(supplier?.phone || '');

          return name.includes(searchValue) || phone.includes(value);
        })
        .slice(0, 50);
      setSupplierSuggestions(filtered);
      setSelectedSupplierIndex(-1);
    }
  };

  // ⌨️ Keyboard Navigation
  const handleSupplierKeyDown = (e) => {
    if (supplierSuggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedSupplierIndex((prev) => (prev < supplierSuggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedSupplierIndex((prev) => (prev > 0 ? prev - 1 : supplierSuggestions.length - 1));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const selected = supplierSuggestions[selectedSupplierIndex];
      if (selected) {
        setQuery((q) => ({
          ...q,
          supplierName: selected.name,
          supplierPhone: selected.phone || '',
        }));
        setSupplierSuggestions([]);
      }
    }
  };

  // 🔍 Search
  const searchLocal = async (filter, page) => {
    const result = await tradingLocal('searchInvoices', 'purchase.create', filter, page);
    setNext(result.more ? { filter, page: page + 1 } : null);
    const candidates = result.rows.filter((row) => !retainedOnly || row.retained).map((row) => ({ ...row, _id: row.id, invoiceDate: row.date, supplierName: row.partyName }));
    setResults((previous) => page ? [...previous, ...candidates] : candidates);
  };

  const handleSearch = async () => {
    try {
      const searchString = Object.entries(query)
        .filter(([_, v]) => v.trim())
        .map(([k, v]) => `${k}:${v.trim()}`)
        .join(' ');

      if (!searchString) return alert(t('alerts.searchFieldRequired'));

      if (local) {
        await searchLocal({ number: query.billNo, party: query.supplierName, phone: query.supplierPhone,
          from: query.startDate, through: query.endDate }, 0);
        return;
      }
      const data = await searchPurchaseInvoices(searchString, 25);
      setResults(data);
    } catch (err) {
      console.error('Search error:', err);
      alert(t('alerts.searchFailed'));
    }
  };

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black bg-opacity-40 z-50">
      <div className="bg-white rounded p-6 w-full max-w-md relative">
        <h3 className="text-lg font-semibold mb-4">🔍 {t('purchase.findInvoice')}</h3>

        <div className="grid grid-cols-1 gap-3 mb-4 relative">
          <input
            type="text"
            name="billNo"
            placeholder={t('billNo')}
            value={query.billNo}
            onChange={handleChange}
            className="border p-2 rounded"
          />

          <div className="relative">
            <input
              type="text"
              name="supplierName"
              placeholder={t('supplier.supplier')}
              value={query.supplierName}
              onChange={handleSupplierInput}
              onKeyDown={handleSupplierKeyDown}
              className="border p-2 rounded w-full"
              autoComplete="off"
            />

            {supplierSuggestions.length > 0 && (
              <ul className="absolute z-10 bg-white border mt-1 w-full max-h-40 overflow-auto rounded shadow">
                {supplierSuggestions.map((s, i) => (
                  <li
                    key={s._id || i}
                    onClick={() => {
                      setQuery((q) => ({
                        ...q,
                        supplierName: s.name,
                        supplierPhone: s.phone || '',
                      }));
                      setSupplierSuggestions([]);
                    }}
                    style={{
                      backgroundColor: selectedSupplierIndex === i ? '#e0f2fe' : 'white',
                      fontWeight: selectedSupplierIndex === i ? 'bold' : 'normal',
                      padding: '8px',
                      cursor: 'pointer',
                    }}
                  >
                    {s.name} – {s.phone}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <input
            type="text"
            name="supplierPhone"
            placeholder={t('phone')}
            value={query.supplierPhone}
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
                supplierName: '',
                supplierPhone: '',
                startDate: '',
                endDate: '',
              });
              setResults([]);
              setSupplierSuggestions([]);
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
                {inv.billNo} - {inv.supplierName} {local && inv.amount != null ? ' · ' + inv.amount : ''}
                {local && inv.status === 'queued' ? (getCurrentLanguage() === 'ur' ? ' · زیرِ التوا' : ' · Pending') : ''}
                {local && inv.status === 'rejected' ? (getCurrentLanguage() === 'ur' ? ' · مسترد' : ' · Rejected') : ''} ({t('date')}:{' '}
                {inv.invoiceDate || inv.date
                  ? formatBusinessDateForDisplay(inv.invoiceDate || inv.date, { fallback: '' })
                  : ''}
                )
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

export default PurchaseInvoiceSearchModal;
