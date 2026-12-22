import { getTravelAccountReturnTo } from '../utils/travelContext';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { formatMoneyDisplay } from '../utils/money';

import { getAccounts } from '../services/accountService';
import { createExpense, updateExpense, getExpenseById } from '../services/expenseService';
import { getExpenseTitles, createExpenseTitle } from '../services/expenseTitleService';
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import jsPDF from 'jspdf';
import { t } from '../i18n/i18n';
import { hasPermission } from '../utils/permissionHelper';
import { getBusinessDateInputValue, getBusinessTimeInputValue } from '../utils/localDateTime';
import { hasKnownExactExpenseTitle } from '../utils/expenseTitleUi';
import InstallmentsDialog from './installments/InstallmentsDialog';
import { InvoiceCorrectionNotice, localInvoiceOptions, submitEntryCorrection, tradingLocal, useEntryCorrection,
  useTradingLocal } from '../offline/tradingData';

// The default payment account of a new expense, as in Receive Payment and Pay Bill: HANDCASH, otherwise the first cash account.
// It is chosen only from the accounts this user may already pay from (the list the form loaded), so nothing unauthorized is picked.
const pickDefaultCashAccount = (payable) =>
  payable.find((account) => account.category === 'cash' && (String(account.code || '').toUpperCase() === 'HANDCASH' || String(account.name || '').replace(/\s+/g, '').toLowerCase() === 'handcash')) ||
  payable.find((account) => account.category === 'cash') ||
  null;

const ExpenseForm = () => {
  const [requestKey, setRequestKey] = useState(() => window.crypto?.randomUUID?.() || `expense-${Date.now()}`);
  const [accounts, setAccounts] = useState([]);
  const [allTitles, setAllTitles] = useState([]);
  const [titles, setTitles] = useState([]);
  const [search, setSearch] = useState('');
  const dropdownRef = useRef(null);

  const titleSearchTimerRef = useRef(null);
  const titleSearchRequestRef = useRef(0);
  const [isSearchingTitles, setIsSearchingTitles] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [newAccount, setNewAccount] = useState({ name: '', category: '' });
  const [titleSaveError, setTitleSaveError] = useState('');
  const [isSavingTitle, setIsSavingTitle] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [installmentsAlert, setInstallmentsAlert] = useState('');

  const [formData, setFormData] = useState({
    title: '',
    titleId: null,
    date: getBusinessDateInputValue(),
    time: getBusinessTimeInputValue(),
    paymentType: 'Cash',
    category: '',
    description: '',
    attachment: null,
    moduleScope: 'trading',
  });

  const [creditEntries, setCreditEntries] = useState([
    { account: '', amount: '', paymentType: 'Cash' },
  ]);

  const navigate = useNavigate();
  const location = useLocation();
  const offlineWriter = useTradingLocal();
  const local = offlineWriter && location.pathname === '/add-expense';
  const offlineTicket = useRef(null);
  const onlineUncertain = useRef(false);
  // Offline conflict correction opens the saved expense in this same form.
  const correction = useEntryCorrection('expense.post');
  useEffect(() => {
    if (!correction.draft) return;
    const { payload, businessDate, options } = correction.draft;
    const category = options.expenseCategories.find(({ _id }) => _id === payload.categoryId);
    setAccounts([...options.paymentAccounts, ...options.expenseCategories]);
    setFormData((previous) => ({ ...previous, title: category?.name || '', category: payload.categoryId, date: businessDate,
      description: payload.notes || '', attachment: null }));
    setCreditEntries(payload.entries.map(({ accountId, amount, tender }) => ({ account: accountId, amount, paymentType: tender })));
  }, [correction.draft]);
  const outletContext = useOutletContext() || {};
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isTravelExpenseRoute = location.pathname.startsWith('/travel/expenses');
  const isWeavingExpenseRoute = location.pathname.startsWith('/weaving/expenses');
  const isInstallmentsExpenseRoute = location.pathname.startsWith('/installments/expenses');
  const queryModuleScope = String(searchParams.get('moduleScope') || '').toLowerCase();
  const requestedModuleScope =
    isInstallmentsExpenseRoute || queryModuleScope === 'installments'
      ? 'installments'
      : isWeavingExpenseRoute || queryModuleScope === 'weaving'
      ? 'weaving'
      : isTravelExpenseRoute || queryModuleScope === 'travel'
        ? 'travel'
        : 'trading';
  const isTravelExpenseView = requestedModuleScope === 'travel';
  const isWeavingExpenseView = requestedModuleScope === 'weaving';
  const isInstallmentsExpenseView = requestedModuleScope === 'installments';
  const notify = (message) => { if (isInstallmentsExpenseView) setInstallmentsAlert(message); else alert(message); };
  const canViewExpenses = hasPermission(isInstallmentsExpenseView ? 'installments.expenses.view' : 'expenses.view');
  const canCreateExpenses = hasPermission(isInstallmentsExpenseView ? 'installments.expenses.create' : 'expenses.create');
  const canEditExpenses = hasPermission(isInstallmentsExpenseView ? 'installments.expenses.edit' : 'expenses.edit');
  const closePath = isInstallmentsExpenseView
    ? '/installments/expenses'
    : isWeavingExpenseView
    ? '/weaving/expenses'
    : isTravelExpenseView
      ? getTravelAccountReturnTo(location, '/travel/expenses')
      : '/dashboard';
  const listPath = isInstallmentsExpenseView
    ? '/installments/expenses'
    : isWeavingExpenseView
    ? '/weaving/expenses'
    : isTravelExpenseView
      ? getTravelAccountReturnTo(location, '/travel/expenses')
      : '/expenses';
  const scopedExpenseOptions = useMemo(
    () => (requestedModuleScope === 'trading' ? {} : { moduleScope: requestedModuleScope }),
    [requestedModuleScope]
  );

  const canManageExpenseTitles = hasPermission(isInstallmentsExpenseView ? 'installments.expenses.manage_titles' : 'expenses.manage_titles');

  const expenseAccounts = accounts.filter((a) => a.type === 'Expense');
  const creditableAccounts = accounts.filter(
    (a) =>
      a.type === 'Asset' &&
      ['cash', 'bank', 'online', 'cheque'].includes(a.category) &&
      a.isActive !== false
  );

  const defaultCashAccount = useMemo(() => pickDefaultCashAccount(creditableAccounts), [accounts]); // eslint-disable-line react-hooks/exhaustive-deps
  const defaultCashType = isInstallmentsExpenseView ? 'cash' : 'Cash';
  const newCreditEntry = () => ({ account: defaultCashAccount?._id || '', amount: '', paymentType: defaultCashType });

  // New expenses start with HANDCASH and Cash. An entry the user already touched, a saved expense and an offline correction are never replaced.
  useEffect(() => {
    if (id || correction.draft || !defaultCashAccount) return;
    setCreditEntries((previous) =>
      previous.length === 1 && !previous[0].account && !previous[0].amount
        ? [{ ...previous[0], account: defaultCashAccount._id, paymentType: defaultCashType }]
        : previous
    );
  }, [id, correction.draft, defaultCashAccount, defaultCashType]);

  useEffect(() => {
    let cancelled = false;

    async function fetchData() {
      if (id && (!canViewExpenses || !canEditExpenses)) {
        if (isInstallmentsExpenseView) setInstallmentsAlert('You do not have permission to edit expenses');
        else alert('You do not have permission to edit expenses');
        navigate(listPath);
        return;
      }

      if (!id && !canCreateExpenses) {
        if (isInstallmentsExpenseView) setInstallmentsAlert('You do not have permission to create expenses');
        else alert('You do not have permission to create expenses');
        navigate(closePath);
        return;
      }

      try {
        if (local) {
          const { paymentAccounts, expenseCategories } = await localInvoiceOptions();
          if (cancelled) return;
          setAccounts([...paymentAccounts, ...expenseCategories]);
          setAllTitles(expenseCategories.map((category) => ({ ...category, categoryId: category._id })));
          setTitles([]);
          return;
        }
        const [aData, titleData, existing] = await Promise.all([
          getAccounts(true, { moduleScope: requestedModuleScope }),

          canViewExpenses ? getExpenseTitles('', scopedExpenseOptions) : Promise.resolve([]),

          id ? getExpenseById(id, scopedExpenseOptions) : Promise.resolve(null),
        ]);

        if (cancelled) return;

        setAccounts(Array.isArray(aData) ? aData : []);

        if (!id && requestedModuleScope === 'installments') {
          const defaultCash = (Array.isArray(aData) ? aData : []).find((account) => account.isActive !== false && account.type === 'Asset' && account.category === 'cash' && String(account.code || '').toUpperCase() === 'HANDCASH')
            || (Array.isArray(aData) ? aData : []).find((account) => account.isActive !== false && account.type === 'Asset' && account.category === 'cash');
          if (defaultCash) setCreditEntries([{ account: defaultCash._id, amount: '', paymentType: 'cash' }]);
        }

        const safeTitles = Array.isArray(titleData) ? titleData : [];

        setAllTitles(safeTitles);
        setTitles([]);

        if (existing) {
          const fixedCategoryId = existing.category?._id || existing.category || '';

          const fixedCreditEntries =
            existing.creditEntries?.map((entry) => ({
              account: entry.account?._id || entry.account || '',
              amount: entry.amount || '',
              paymentType: entry.paymentType || 'Cash',
            })) || [];

          setFormData({
            title: existing.title || '',
            titleId: existing.titleId?._id || existing.titleId || null,
            date: getBusinessDateInputValue(existing.date) || '',
            time: existing.time || '',
            description: existing.description || '',
            attachment: null,
            paymentType: existing.paymentType || 'Cash',
            category: fixedCategoryId,
            moduleScope: existing.moduleScope || requestedModuleScope,
          });

          setSearch(existing.title || '');
          setCreditEntries(fixedCreditEntries);
        }
      } catch (error) {
        console.error('Expense form load failed:', error);
      }
    }

    fetchData();

    return () => {
      cancelled = true;
    };
  }, [
    id,
    canViewExpenses,
    canCreateExpenses,
    canEditExpenses,
    local,
    navigate,
    isInstallmentsExpenseView,
    requestedModuleScope,
    scopedExpenseOptions,
    closePath,
    listPath,
  ]);

  useEffect(() => {
    if (!id) {
      setFormData((prev) => ({
        ...prev,
        moduleScope: requestedModuleScope,
      }));
    }
  }, [id, requestedModuleScope]);
  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    setFormData((prev) => ({ ...prev, attachment: file }));
    setShowPreview(false);
  };
  const searchExpenseTitles = (value = '') => {
    if (!canViewExpenses) {
      setTitles([]);
      setIsSearchingTitles(false);
      return;
    }

    const query = String(value || '').trim();

    if (titleSearchTimerRef.current) {
      clearTimeout(titleSearchTimerRef.current);
    }

    const requestId = ++titleSearchRequestRef.current;

    if (!query) {
      setTitles(allTitles.slice(0, 50));
      setIsSearchingTitles(false);
      return;
    }

    if (local) {
      setTitles(allTitles.filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())).slice(0, 50));
      setIsSearchingTitles(false);
      return;
    }
    setTitles([]);
    setIsSearchingTitles(true);

    titleSearchTimerRef.current = setTimeout(async () => {
      try {
        const result = await getExpenseTitles(query, scopedExpenseOptions);

        if (requestId !== titleSearchRequestRef.current) {
          return;
        }

        setTitles(Array.isArray(result) ? result : []);
      } catch (error) {
        if (requestId !== titleSearchRequestRef.current) {
          return;
        }

        console.error('Expense title search failed:', error);
        setTitles([]);
      } finally {
        if (requestId === titleSearchRequestRef.current) {
          setIsSearchingTitles(false);
        }
      }
    }, 250);
  };

  const hasExactTitleMatch = hasKnownExactExpenseTitle({ selectedTitleId: formData.titleId, search, searchResults: titles, knownTitles: allTitles });
  const resetForm = () => {
    setFormData({
      title: '',
      titleId: null,
      date: getBusinessDateInputValue(),
      time: getBusinessTimeInputValue(),
      paymentType: 'Cash',
      category: '',
      description: '',
      attachment: null,
      moduleScope: requestedModuleScope,
    });

    setCreditEntries([newCreditEntry()]);

    setShowPreview(false);

    setSearch('');

    setTitles([]);
  };

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setTitles([]);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handleSubmit = async (e, type = 'close') => {
    e.preventDefault();

    if (id && !canEditExpenses) {
      notify('You do not have permission to edit expenses');
      return;
    }

    if (!id && !canCreateExpenses) {
      notify('You do not have permission to create expenses');
      return;
    }

    if (!formData.title && !formData.titleId) {
      notify(t('alerts.fillRequiredFields'));
      return;
    }

    const creditTotal = calculateCreditTotal();
    if (creditTotal <= 0 || !formData.category) {
      notify(t('alerts.invalidCreditEntries'));
      return;
    }

    const journalEntries = [];

    // ✅ Debit: category (Expense Head)
    journalEntries.push({
      type: 'debit',
      accountId: formData.category,
      amount: creditTotal,
      narration: `Expense: ${formData.description || t('common.noDescription')}`,
    });

    // ✅ Credit: All selected accounts
    creditEntries.forEach((entry) => {
      if (entry.account && entry.amount) {
        journalEntries.push({
          type: 'credit',
          accountId: entry.account,
          amount: parseFloat(entry.amount),
          narration: `Paid via ${entry.paymentType || t('common.unknown')}`,
        });
      }
    });
    const expensePayload = {
      ...formData,
      moduleScope: requestedModuleScope,
      amount: creditTotal.toFixed(2),
      ...(!id && requestedModuleScope === 'installments' ? { idempotencyKey: requestKey } : {}),
    };

    const data = new FormData();

    Object.entries(expensePayload).forEach(([key, value]) => {
      if (value !== null) {
        data.append(key, value);
      }
    });

    data.append('createJournal', 'true');
    data.append('creditEntries', JSON.stringify(creditEntries));

    try {
      setLoading(true);
      if (local) {
        if (id || onlineUncertain.current || formData.attachment) throw new Error('Editing, attachments and unresolved online saves are unavailable offline.');
        const category = accounts.find(({ _id, type }) => _id === formData.category && type === 'Expense');
        if (!category || formData.title !== category.name) throw new Error('Select the matching existing expense account by its name.');
        const entries = creditEntries.map(({ account, amount, paymentType }) => ({
          accountId: account, amount: Number(amount), tender: String(paymentType).toLowerCase(),
        }));
        const payload = { categoryId: category._id, notes: formData.description, entries };
        if (correction.id) {
          if (formData.date !== correction.draft?.businessDate) throw new Error('Keep the original business date.');
          await submitEntryCorrection(correction, payload);
          navigate('/offline', { replace: true });
          return;
        }
        offlineTicket.current ??= await tradingLocal('draft');
        if (formData.date !== offlineTicket.current.businessDate) throw new Error('Use today’s business date.');
        await tradingLocal('save', 'expense.post', offlineTicket.current, payload);
        offlineTicket.current = null;
        notify(t('expense.saved'));
      } else if (id) {
        await updateExpense(id, data, scopedExpenseOptions);
        notify(t('expense.updated'));
      } else {
        onlineUncertain.current = true;
        await createExpense(data, scopedExpenseOptions);
        onlineUncertain.current = false;
        notify(t('expense.saved'));
        setRequestKey(window.crypto?.randomUUID?.() || `expense-${Date.now()}`);
      }

      if (
        requestedModuleScope === 'travel' &&
        typeof outletContext.fetchTravelDashboardSummary === 'function'
      ) {
        await outletContext.fetchTravelDashboardSummary({ forceRefresh: true });
      }

      if (type === 'close') {
        navigate(closePath);
      } else if (type === 'new') {
        resetForm();
      }
    } catch (err) {
      notify(t('alerts.error') + err.message);
    } finally {
      setLoading(false);
    }
  };

  const calculateCreditTotal = () => {
    return creditEntries.reduce((sum, entry) => sum + parseFloat(entry.amount || 0), 0);
  };
  const selectedPaymentAccounts = () => creditEntries.map((entry) => accounts.find((account) => account._id === entry.account)?.name).filter(Boolean).join(', ');

  const handlePrint = () => {
    const creditTotal = calculateCreditTotal();
    const win = window.open('', '', 'width=800,height=600');
    win.document.write(`
      <html><head><title>${t('print')}</title></head><body>
      <h2 style="text-align:center;">${t('expense.invoiceTitle')}</h2>
      <p><strong>${t('title')}:</strong> ${formData.title}</p>
      <p><strong>${t('date')}:</strong> ${formData.date} ${formData.time}</p>
      <p><strong>${t('amount')}:</strong> ${formatMoneyDisplay(creditTotal)}</p>
      <p><strong>${isInstallmentsExpenseView ? t('installments.reports.paidFrom') : t('paymentType')}:</strong> ${isInstallmentsExpenseView ? selectedPaymentAccounts() : formData.paymentType}</p>
      <p><strong>${t('description')}:</strong> ${formData.description || '-'}</p>
      </body></html>
    `);
    win.document.close();
    win.print();
  };

  const handleExportPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text(t('expense.invoiceTitle'), 70, 15);

    doc.setFontSize(12);
    doc.text(`${t('title')}: ${formData.title}`, 14, 30);
    doc.text(`${t('date')}: ${formData.date} ${formData.time}`, 14, 38);
    doc.text(`${t('amount')}: ${formatMoneyDisplay(calculateCreditTotal())}`, 14, 46);
    doc.text(`${isInstallmentsExpenseView ? t('installments.reports.paidFrom') : t('paymentType')}: ${isInstallmentsExpenseView ? selectedPaymentAccounts() : formData.paymentType}`, 14, 54);
    doc.text(`${t('description')}: ${formData.description || '-'}`, 14, 62);

    doc.save('expense-invoice.pdf');
  };

  return (
    <>
      {isInstallmentsExpenseView && <InstallmentsDialog open={Boolean(installmentsAlert)} type="error" message={installmentsAlert} onClose={() => setInstallmentsAlert('')} onConfirm={() => setInstallmentsAlert('')} />}
      <form
        noValidate={isInstallmentsExpenseView}
        onSubmit={(e) => handleSubmit(e, 'close')}
        className="bg-gradient-to-br from-white via-gray-50 to-gray-100 shadow-xl rounded-xl md:rounded-2xl p-3 md:p-4 grid grid-cols-1 md:grid-cols-2 gap-y-2 gap-x-3 border border-gray-200 content-start"
      >
        <h2 className="text-xl font-bold md:col-span-2 mb-2">
          {id
            ? t(requestedModuleScope === 'travel' ? 'travel.expenses.editTitle' : 'expense.edit')
            : t(requestedModuleScope === 'travel' ? 'travel.expenses.addTitle' : 'expense.new')}
        </h2>
        <div className="md:col-span-2"><InvoiceCorrectionNotice correction={correction} /></div>

        <div className="relative" ref={dropdownRef}>
          <label className="font-semibold text-gray-700">{t('title')}:</label>

          <input
            type="text"
            value={search}
            onChange={(e) => {
              const value = e.target.value;

              setSearch(value);

              setFormData((prev) => ({
                ...prev,
                title: value,
                titleId: null,
                category: '',
              }));

              searchExpenseTitles(value);
            }}
            onFocus={() => {
              searchExpenseTitles(search);
            }}
            placeholder={t('expense.searchPlaceholder')}
            className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-2 focus:ring-blue-500 outline-none"
          />

          {(titles.length > 0 || (canManageExpenseTitles && search.trim())) && (
            <div className="absolute z-10 bg-white w-full border border-gray-200 rounded-xl shadow-lg max-h-52 overflow-y-auto mt-1">
              {titles.map((item) => (
                <div
                  key={item._id}
                  onClick={() => {
                    setSearch(item.name);

                    setFormData((prev) => ({
                      ...prev,
                      title: item.name,
                      titleId: item._id,
                      category: item.categoryId?._id || item.categoryId || '',
                    }));

                    setTitles([]);
                  }}
                  className="p-3 hover:bg-blue-50 cursor-pointer border-b"
                >
                  {item.name}
                </div>
              ))}

              {!local && canManageExpenseTitles &&
                search.trim() &&
                !isSearchingTitles &&
                !hasExactTitleMatch && (
                  <div
                    onClick={() => {
                      setTitleSaveError('');
                      setNewAccount((prev) => ({
                        ...prev,
                        name: search,
                      }));

                      setShowModal(true);
                    }}
                    className="p-3 text-blue-600 font-semibold cursor-pointer hover:bg-gray-100"
                  >
                    + {t('expense.addNewTitle')} "{search}"
                  </div>
                )}
            </div>
          )}
        </div>

        <div>
          <label>{t('date')}:</label>
          <input
            type="date"
            name="date"
            value={formData.date}
            onChange={handleChange}
            className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500 outline-none"
          />
        </div>

        <div>
          <label>{t('time')}:</label>
          <input
            type="time"
            name="time"
            value={formData.time}
            onChange={handleChange}
            className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500 outline-none"
          />
        </div>

        <div className="md:col-span-2">
          <label>{t('description')}:</label>
          <textarea
            name="description"
            value={formData.description}
            onChange={handleChange}
            className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500 outline-none"
            rows="2"
          />
        </div>

        <div className="md:col-span-2">
          <label>{t('attachment')}:</label>
          <input
            type="file"
            onChange={handleFileChange}
            className="w-full border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-1 md:focus:ring-2 focus:ring-blue-500 outline-none"
          />
        </div>

        {formData.attachment && (
          <div className="md:col-span-2 flex items-center justify-between bg-gray-100 px-3 py-2 rounded">
            <span
              onClick={() => setShowPreview(!showPreview)}
              className="text-blue-700 cursor-pointer underline"
            >
              {t('preview')}
            </span>
            <span
              onClick={() => {
                if (window.confirm(t('alerts.removeAttachment'))) {
                  setFormData((prev) => ({ ...prev, attachment: null }));
                  setShowPreview(false);
                }
              }}
              className="text-red-600 font-bold cursor-pointer"
            >
              ✕
            </span>
          </div>
        )}

        {showPreview && formData.attachment && (
          <div className="md:col-span-2">
            <iframe
              src={URL.createObjectURL(formData.attachment)}
              title="Preview"
              className="w-full h-64 border rounded"
            />
          </div>
        )}

        <div className="md:col-span-2">
          <label>{t('expense.creditAccounts')}:</label>
          {creditEntries.map((entry, index) => (
            <div key={index} className="grid grid-cols-12 gap-1 md:gap-2 items-center mb-1 md:mb-2">
              <select
                name="account"
                value={entry.account}
                onChange={(e) => {
                  const selectedAccount = creditableAccounts.find((account) => account._id === e.target.value);
                  const derivedType = selectedAccount?.category === 'cash' ? 'cash' : selectedAccount?.category === 'cheque' ? 'cheque' : 'online';
                  setCreditEntries((prev) => prev.map((item, i) => i === index ? { ...item, account: e.target.value, ...(isInstallmentsExpenseView ? { paymentType: derivedType } : {}) } : item));
                }}
                className={`${isInstallmentsExpenseView ? 'col-span-8' : 'col-span-5'} border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm focus:ring-2 focus:ring-blue-500`}
                required
              >
                <option value="">{t('expense.selectAccount')}</option>
                {creditableAccounts.map((a) => (
                  <option key={a._id} value={a._id}>
                    {a.name}
                  </option>
                ))}
              </select>

              <input
                type="number"
                placeholder={t('amount')}
                value={entry.amount}
                onChange={(e) =>
                  setCreditEntries((prev) =>
                    prev.map((item, i) =>
                      i === index ? { ...item, amount: e.target.value } : item
                    )
                  )
                }
                className="col-span-3 border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm text-right shadow-sm"
                required
              />

              {!isInstallmentsExpenseView && <select
                value={entry.paymentType}
                onChange={(e) =>
                  setCreditEntries((prev) =>
                    prev.map((item, i) =>
                      i === index ? { ...item, paymentType: e.target.value } : item
                    )
                  )
                }
                className="col-span-3 border border-gray-200 rounded-lg md:rounded-xl px-2 py-1.5 md:px-3 md:py-2 text-xs md:text-sm shadow-sm"
              >
                <option value="Cash">{t('payment.cash')}</option>
                <option value="Cheque">{t('payment.cheque')}</option>
                <option value="Online">{t('payment.online')}</option>
              </select>}

              {creditEntries.length > 1 && (
                <button
                  type="button"
                  onClick={() => setCreditEntries((prev) => prev.filter((_, i) => i !== index))}
                  className="col-span-1 text-red-500 text-sm md:text-lg"
                >
                  ✕
                </button>
              )}
            </div>
          ))}

          <button
            type="button"
            onClick={() =>
              setCreditEntries((prev) => [
                ...prev,
                { account: '', amount: '', paymentType: 'Cash' },
              ])
            }
            className="text-blue-600 text-sm mt-1 font-medium hover:text-blue-800"
          >
            + {t('expense.addCreditEntry')}
          </button>

          <div className="flex justify-end mt-4">
            <div className="w-full md:w-56 rounded-lg md:rounded-xl p-2 md:p-3 bg-gradient-to-r from-blue-50 to-blue-100 border border-blue-200 shadow-sm">
              <div className="flex justify-between font-semibold text-sm">
                <span>{t('total')}</span>
                <span>{formatMoneyDisplay(calculateCreditTotal())}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="md:col-span-2 flex flex-wrap justify-end items-center gap-3 mt-4">
          {((id && canEditExpenses) || (!id && canCreateExpenses)) && (
            <>
              <button
                type="submit"
                disabled={loading}
                className={`bg-green-600 text-white px-4 py-2 rounded ${
                  loading ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              >
                {loading ? t('saving') : id ? t('expense.updateClose') : t('expense.saveClose')}
              </button>

              <button
                type="button"
                onClick={(e) => handleSubmit(e, 'new')}
                disabled={loading}
                className={`bg-blue-600 text-white px-4 py-2 rounded ${
                  loading ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              >
                {loading ? t('saving') : t('expense.saveNew')}
              </button>
            </>
          )}

          {((id && canEditExpenses) || (!id && canCreateExpenses)) && (
            <button
              type="button"
              onClick={resetForm}
              className="bg-gray-400 text-white px-4 py-2 rounded"
            >
              {t('clear')}
            </button>
          )}

          {canViewExpenses && formData.title && formData.category && (
            <>
              <button
                onClick={handlePrint}
                type="button"
                className="bg-gray-700 text-white px-4 py-2 rounded"
              >
                🖨 {t('print')}
              </button>

              <button
                onClick={handleExportPDF}
                type="button"
                className="bg-red-600 text-white px-4 py-2 rounded"
              >
                ⬇️ {t('pdf')}
              </button>
            </>
          )}
        </div>
      </form>
      {canManageExpenseTitles && showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl p-6 w-96 shadow-xl">
            <h3 className="text-xl font-bold mb-4 text-gray-800">{t('expense.addNewTitle')}</h3>

            <input
              placeholder={t('common.enterTitle')}
              value={newAccount.name}
              onChange={(e) => setNewAccount({ ...newAccount, name: e.target.value })}
              className="w-full border-2 border-gray-200 focus:border-blue-500 rounded-lg p-2 mb-3"
            />

            <select
              value={newAccount.category}
              onChange={(e) => setNewAccount({ ...newAccount, category: e.target.value })}
              className="w-full border-2 border-gray-200 focus:border-blue-500 rounded-lg p-2 mb-4"
            >
              <option value="">{t('expense.selectCategory')}</option>
              {expenseAccounts.map((a) => (
                <option key={a._id} value={a._id}>
                  {a.name}
                </option>
              ))}
            </select>

            {titleSaveError && <p className="mb-3 text-sm text-red-600">{titleSaveError}</p>}

            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  setTitleSaveError('');
                  setShowModal(false);
                }}
                disabled={isSavingTitle}
                className="px-4 py-2 bg-gray-300 rounded-lg"
              >
                {t('cancel')}
              </button>

              <button
                disabled={isSavingTitle}
                onClick={async () => {
                  if (!canManageExpenseTitles) {
                    notify('You do not have permission to manage expense titles');
                    return;
                  }
                  try {
                    setIsSavingTitle(true);
                    setTitleSaveError('');
                    const createdTitle = await createExpenseTitle(
                      {
                        name: newAccount.name,
                        categoryId: newAccount.category,
                        ...(requestedModuleScope === 'trading'
                          ? {}
                          : { moduleScope: requestedModuleScope }),
                      },
                      scopedExpenseOptions
                    );
                    const categoryId = createdTitle?.categoryId?._id || createdTitle?.categoryId;
                    if (!createdTitle?._id || !categoryId) {
                      throw new Error('The created title does not have a valid category.');
                    }
                    setAllTitles((prev) =>
                      [
                        ...prev.filter((item) => String(item?._id) !== String(createdTitle._id)),
                        createdTitle,
                      ].sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')))
                    );
                    setSearch(createdTitle.name || '');
                    setFormData((prev) => ({
                      ...prev,
                      title: createdTitle.name || '',
                      titleId: createdTitle._id,
                      category: categoryId,
                    }));
                    setTitles([]);
                    setNewAccount({ name: '', category: '' });
                    setShowModal(false);
                  } catch (error) {
                    setTitleSaveError(
                      error.response?.data?.error ||
                        error.response?.data?.message ||
                        error.message ||
                        t('alerts.error')
                    );
                  } finally {
                    setIsSavingTitle(false);
                  }
                }}
                className="px-4 py-2 bg-gradient-to-r from-blue-500 to-indigo-600 text-white rounded-lg disabled:opacity-50"
              >
                {isSavingTitle ? t('saving') : t('save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default ExpenseForm;
