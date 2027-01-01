import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  FaBalanceScale,
  FaBook,
  FaEdit,
  FaExchangeAlt,
  FaPlus,
  FaSearch,
  FaTrash,
  FaUniversity,
  FaWallet,
  FaUser,
} from 'react-icons/fa';
import InstallmentsDialog from '../components/installments/InstallmentsDialog';
import AccountSyncNotice from '../components/AccountSyncNotice';
import useAccountRevalidation from '../hooks/useAccountRevalidation';

import {
  getAccounts,
  getCachedAccountList,
  createAccount,
  updateAccount,
  deleteAccount,
  transferBetweenAccounts,
  adjustAccountBalance,
  getAccountTransferById,
  updateAccountTransfer,
  getAccountAdjustmentById,
  updateAccountAdjustment,
  createOwnerTransaction,
  getOwnerTransactionById,
  updateOwnerTransaction,
} from '../services/accountService';
import { t } from '../i18n/i18n';
import { hasPermission } from '../utils/permissionHelper';
import { getBusinessDateInputValue } from '../utils/localDateTime';
import { buildTravelRouteState } from '../utils/travelContext';
import { buildWeavingRouteState } from '../utils/weavingContext';
import { formatMoneyDisplay } from '../utils/money';
import { InvoiceCorrectionNotice, submitEntryCorrection, tradingLocal, useEntryCorrection, useTradingLocal } from '../offline/tradingData';

const MODULE_SCOPES = Object.freeze({
  TRADING: 'trading',
  TRAVEL: 'travel',
  WEAVING: 'weaving',
  INSTALLMENTS: 'installments',
  BOTH: 'both',
  SHARED: 'shared',
});

const pageSize = 10;
const BALANCE_SHEET_ACCOUNT_TYPES = ['Asset', 'Liability', 'Equity'];
const TRANSFER_ACCOUNT_CATEGORIES = ['cash', 'bank', 'online', 'cheque'];
const ADJUSTMENT_EXCLUDED_CATEGORIES = ['customer', 'supplier', 'party', 'receivable', 'payable'];
const RESERVED_BALANCING_ACCOUNT_CODES = [
  'OPENING_BALANCE',
  'TRAVEL_OPENING_BALANCE',
  'WEAVING_OPENING_BALANCE',
  'ACCOUNT_ADJUSTMENT',
  'TRAVEL_ACCOUNT_ADJUSTMENT',
  'WEAVING_ACCOUNT_ADJUSTMENT',
  'INSTALLMENTS_OPENING_BALANCE',
  'INSTALLMENTS_ACCOUNT_ADJUSTMENT',
];

const categoryTypeMap = {
  cash: 'Asset',
  bank: 'Asset',
  online: 'Asset',
  cheque: 'Asset',
  inventory: 'Asset',
  receivable: 'Asset',
  prepaid: 'Asset',
  fixed: 'Asset',
  payable: 'Liability',
  credit: 'Liability',
  loan: 'Liability',
  tax: 'Liability',
  capital: 'Equity',
  drawings: 'Equity',
  sales: 'Income',
  service: 'Income',
  discount_income: 'Income',
  other_income: 'Income',
  purchase: 'Expense',
  salary: 'Expense',
  rent: 'Expense',
  utility: 'Expense',
  transport: 'Expense',
  marketing: 'Expense',
  maintenance: 'Expense',
  other_expense: 'Expense',
};

const categoryGroups = [
  {
    label: 'Assets',
    options: ['cash', 'bank', 'online', 'cheque', 'inventory', 'receivable', 'prepaid', 'fixed'],
  },
  {
    label: 'Liabilities',
    options: ['payable', 'credit', 'loan', 'tax'],
  },
  {
    label: 'Equity',
    options: ['capital', 'drawings'],
  },
  {
    label: 'Income',
    options: ['sales', 'service', 'discount_income', 'other_income'],
  },
  {
    label: 'Expenses',
    options: [
      'purchase',
      'salary',
      'rent',
      'utility',
      'transport',
      'marketing',
      'maintenance',
      'other_expense',
    ],
  },
];

const isCounterpartyAccountName = (name = '') =>
  /^(Customer|Supplier|Party):/i.test(String(name).trim());

const isManualAdjustmentAccount = (account) =>
  account?.isActive !== false &&
  account?.isSystem !== true &&
  BALANCE_SHEET_ACCOUNT_TYPES.includes(account.type) &&
  !ADJUSTMENT_EXCLUDED_CATEGORIES.includes(account.category) &&
  !RESERVED_BALANCING_ACCOUNT_CODES.includes(String(account.code || '').trim().toUpperCase()) &&
  !isCounterpartyAccountName(account.name);

const getPageScope = (location) => {
  if (location.pathname.startsWith('/installments/accounts')) {
    return MODULE_SCOPES.INSTALLMENTS;
  }
  if (location.pathname.startsWith('/travel/accounts')) {
    return MODULE_SCOPES.TRAVEL;
  }

  if (location.pathname.startsWith('/weaving/accounts')) {
    return MODULE_SCOPES.WEAVING;
  }

  return MODULE_SCOPES.TRADING;
};

const buildEmptyForm = (moduleScope) => ({
  name: '',
  type: 'Asset',
  code: '',
  category: '',
  moduleScope,
  openingBalance: '0',
  isActive: true,
});

const getTodayDateKey = () => new Date().toISOString().slice(0, 10);

const buildEmptyTransferForm = () => ({
  fromAccountId: '',
  toAccountId: '',
  amount: '',
  date: getTodayDateKey(),
  note: '',
});

const buildEmptyAdjustmentForm = () => ({
  accountId: '',
  amount: '',
  direction: 'increase',
  date: getTodayDateKey(),
  note: '',
});

const buildEmptyOwnerForm = () => ({ transactionType: 'owner_money_in', accountId: '', amount: '', date: getTodayDateKey(), note: '' });

const normalizeScope = (scope, fallback = MODULE_SCOPES.TRADING) =>
  Object.values(MODULE_SCOPES).includes(String(scope || '').toLowerCase())
    ? String(scope || '').toLowerCase()
    : fallback;

const formatMoney = formatMoneyDisplay;

const scopeLabel = (scope) => {
  const normalized = normalizeScope(scope);

  if (normalized === MODULE_SCOPES.TRAVEL) return t('moduleScope.travel');
  if (normalized === MODULE_SCOPES.WEAVING) return t('moduleScope.weaving');
  if (normalized === MODULE_SCOPES.INSTALLMENTS) return t('moduleScope.installments');
  if (normalized === MODULE_SCOPES.BOTH) return t('moduleScope.both');
  if (normalized === MODULE_SCOPES.SHARED) return t('moduleScope.shared');

  return t('moduleScope.trading');
};

const accountToneClass = (type) => {
  const tones = {
    Asset: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    Liability: 'bg-rose-50 text-rose-700 ring-rose-200',
    Equity: 'bg-violet-50 text-violet-700 ring-violet-200',
    Income: 'bg-blue-50 text-blue-700 ring-blue-200',
    Expense: 'bg-amber-50 text-amber-700 ring-amber-200',
  };

  return tones[type] || 'bg-slate-50 text-slate-700 ring-slate-200';
};

const ChartOfAccountsPage = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const pageModuleScope = getPageScope(location);
  const offline = useTradingLocal();
  const local = offline && pageModuleScope === MODULE_SCOPES.TRADING;
  const transferTicket = useRef(null);
  const openingTicket = useRef(null);
  // Offline conflict correction opens the saved transfer in this page's own transfer form.
  const correction = useEntryCorrection(['transfer.create', 'opening.post', 'opening.account']);
  const isTravelScoped = pageModuleScope === MODULE_SCOPES.TRAVEL;
  const isWeavingScoped = pageModuleScope === MODULE_SCOPES.WEAVING;
  const isInstallmentsScoped = pageModuleScope === MODULE_SCOPES.INSTALLMENTS;

  const canEditAccounts = isInstallmentsScoped
    ? ['installments.accounts.create', 'installments.accounts.edit', 'installments.accounts.manage', 'installments.accounts.transfer', 'installments.accounts.adjust'].some((permission) => hasPermission(permission))
    : hasPermission('accounts.edit');
  const [ownerForm, setOwnerForm] = useState(buildEmptyOwnerForm);
  const [showOwnerForm, setShowOwnerForm] = useState(false);
  const [manualEdit, setManualEdit] = useState(null);
  const [manualBusy, setManualBusy] = useState(false);

  const [accounts, setAccounts] = useState([]);
  const [form, setForm] = useState(buildEmptyForm(pageModuleScope));
  const [search, setSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [filterType, setFilterType] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showTransferForm, setShowTransferForm] = useState(false);
  const [showAdjustmentForm, setShowAdjustmentForm] = useState(false);
  const [editId, setEditId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // 'ready' only after the server verified the displayed balances.
  const [syncStatus, setSyncStatus] = useState('ready');
  const loadSequence = useRef(0);
  const [transferForm, setTransferForm] = useState(buildEmptyTransferForm);
  const [adjustmentForm, setAdjustmentForm] = useState(buildEmptyAdjustmentForm);

  const fetchAccounts = useCallback(async () => {
    loadSequence.current += 1;
    const sequence = loadSequence.current;
    const superseded = () => loadSequence.current !== sequence;
    const cached = local ? null : getCachedAccountList(pageModuleScope);

    try {
      // The last verified list appears at once, marked as being checked.
      if (cached) setAccounts(cached);
      setSyncStatus(cached ? 'checking' : 'ready');
      setLoading(!cached);

      let data;
      if (local) {
        // Offline: tender accounts for transfers, plus unused accounts that may still receive their first opening balance.
        const options = await tradingLocal('invoiceOptions');
        const rows = new Map(options.paymentAccounts.filter(({ currency }) => currency === 'PKR').map((account) => [account.id, account]));
        for (const account of options.openingAccounts || []) rows.set(account.id, { ...rows.get(account.id), ...account });
        data = [...rows.values()].map((account) => ({ ...account, _id: account.id }));
      } else data = await getAccounts(true, { moduleScope: pageModuleScope });

      if (superseded()) return;
      setAccounts(Array.isArray(data) ? data : []);
      setSyncStatus('ready');
    } catch (err) {
      if (superseded()) return;
      if ([401, 403].includes(err.response?.status)) { setAccounts([]); setSyncStatus('ready'); }
      else if (!local) setSyncStatus('stale');
      if (local) { setAccounts([]); setError(err.message); }
      else console.error(t('alerts.accountsFetchError'), err);
    } finally {
      if (!superseded()) setLoading(false);
    }
  }, [pageModuleScope, local]);

  const revalidate = useCallback((identityChanged) => {
    if (identityChanged) setAccounts([]);
    fetchAccounts();
  }, [fetchAccounts]);
  useAccountRevalidation(revalidate);

  useEffect(() => {
    setForm(buildEmptyForm(pageModuleScope));
    setEditId(null);
    setShowForm(false);
    setShowTransferForm(false);
    setShowAdjustmentForm(false);
    setShowOwnerForm(false);
    setManualEdit(null);
    setAccounts([]);
    fetchAccounts();
  }, [fetchAccounts, pageModuleScope]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(location.search);
    const type = params.get('manualType');
    const id = params.get('manualId');
    const getters = { transfer: getAccountTransferById, adjustment: getAccountAdjustmentById, owner: getOwnerTransactionById };
    setManualEdit(null);
    setManualBusy(false);
    if (local || !id || !getters[type] || !canEditAccounts) return undefined;
    setShowTransferForm(false);
    setShowAdjustmentForm(false);
    setShowOwnerForm(false);
    setError('');
    setManualBusy(true);
    getters[type](id, { moduleScope: pageModuleScope }).then((row) => {
      if (cancelled) return;
      if (row.moduleScope && row.moduleScope !== pageModuleScope) throw new Error(t('accounts.manualScopeMismatch'));
      const common = { amount: row.amount, date: getBusinessDateInputValue(row.date), note: row.note || '' };
      if (type === 'transfer') setTransferForm({ ...common, fromAccountId: row.fromAccountId, toAccountId: row.toAccountId });
      if (type === 'adjustment') setAdjustmentForm({ ...common, accountId: row.accountId, direction: row.direction });
      if (type === 'owner') setOwnerForm({ ...common, accountId: row.accountId, transactionType: row.transactionType });
      setManualEdit({ type, id });
      setShowTransferForm(type === 'transfer');
      setShowAdjustmentForm(type === 'adjustment');
      setShowOwnerForm(type === 'owner');
    }).catch((err) => {
      if (!cancelled) setError(err.response?.data?.message || err.message || t('accounts.manualLoadFailed'));
    }).finally(() => { if (!cancelled) setManualBusy(false); });
    return () => { cancelled = true; };
  }, [location.search, pageModuleScope, canEditAccounts, local]);

  useEffect(() => {
    if (!correction.draft) return;
    const { payload, businessDate, type } = correction.draft;
    if (type !== 'transfer.create') {
      // Opening balance: the account's own edit form, with the corrected first opening amount.
      const target = (correction.draft.catalogue.paymentAccounts || []).find(({ id }) => id === payload.accountId);
      setForm((previous) => ({ ...previous, name: target?.name || '', type: target?.type || 'Asset', category: target?.category || '',
        openingBalance: String(payload.amount) }));
      setEditId(payload.accountId);
      setShowForm(true);
      return;
    }
    setTransferForm({ fromAccountId: payload.fromAccountId, toAccountId: payload.toAccountId, amount: payload.amount,
      date: businessDate, note: payload.notes || '' });
    setShowTransferForm(true);
  }, [correction.draft]);

  const clearManualEdit = () => {
    setManualEdit(null);
    const params = new URLSearchParams(location.search);
    params.delete('manualType');
    params.delete('manualId');
    navigate({ pathname: location.pathname, search: params.toString() }, { replace: true, state: { ...location.state, manualReturnTo: undefined } });
  };

  const cancelManual = () => {
    setShowTransferForm(false);
    setShowAdjustmentForm(false);
    setShowOwnerForm(false);
    setError('');
    const returnTo = location.state?.manualReturnTo;
    const base = pageModuleScope === 'installments' ? '/installments/accounts' : pageModuleScope === 'weaving' ? '/weaving/accounts' : pageModuleScope === 'travel' ? '/travel/accounts' : '/accounts';
    if (manualEdit && typeof returnTo === 'string' && returnTo.startsWith(base + '/')) {
      navigate(returnTo, { replace: true });
    } else {
      clearManualEdit();
    }
  };

  const saveManualTransaction = async (type, values) => {
    const payload = { ...values, amount: Number(values.amount || 0) };
    const options = { moduleScope: pageModuleScope };
    const isEditing = manualEdit?.type === type;
    const create = { transfer: transferBetweenAccounts, adjustment: adjustAccountBalance, owner: createOwnerTransaction };
    const update = { transfer: updateAccountTransfer, adjustment: updateAccountAdjustment, owner: updateOwnerTransaction };
    if (local && correction.id) {
      if (type !== 'transfer' || values.date !== correction.draft?.businessDate) throw new Error(t('accounts.offlineTransferDate'));
      await submitEntryCorrection(correction, { fromAccountId: values.fromAccountId, toAccountId: values.toAccountId,
        amount: payload.amount, notes: values.note || '' });
      navigate('/offline', { replace: true });
      return;
    } else if (local) {
      if (type !== 'transfer' || isEditing) throw new Error(t('accounts.manualScopeMismatch'));
      transferTicket.current ??= await tradingLocal('draft');
      if (values.date !== transferTicket.current.businessDate) throw new Error(t('accounts.offlineTransferDate'));
      await tradingLocal('save', 'transfer.create', transferTicket.current, {
        fromAccountId: values.fromAccountId, toAccountId: values.toAccountId, amount: payload.amount, notes: values.note || '',
      });
      transferTicket.current = null;
    } else if (isEditing) await update[type](manualEdit.id, payload, options);
    else await create[type](payload, options);
    await fetchAccounts();
    setShowTransferForm(false);
    setShowAdjustmentForm(false);
    setShowOwnerForm(false);
    setManualEdit(null);
    const returnTo = location.state?.manualReturnTo;
    const base = pageModuleScope === 'installments' ? '/installments/accounts' : pageModuleScope === 'weaving' ? '/weaving/accounts' : pageModuleScope === 'travel' ? '/travel/accounts' : '/accounts';
    if (isEditing && typeof returnTo === 'string' && returnTo.startsWith(base + '/')) {
      // Returning remounts the existing account detail page, reloading balances and rows.
      navigate(returnTo, { replace: true });
    } else {
      clearManualEdit();
    }
  };

  const handleOwnerSubmit = async (event) => {
    event.preventDefault();
    if (manualBusy || !canEditAccounts) return;
    setManualBusy(true);
    setError('');
    try {
      await saveManualTransaction('owner', ownerForm);
      setOwnerForm(buildEmptyOwnerForm());
      alert(t('accounts.ownerSaved'));
    } catch (err) {
      setError(err.response?.data?.message || err.message || t('accounts.ownerFailed'));
    } finally { setManualBusy(false); }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;

    if (name === 'category') {
      const autoType = categoryTypeMap[value] || 'Asset';

      setForm((previous) => ({
        ...previous,
        category: value,
        type: autoType,
        openingBalance: BALANCE_SHEET_ACCOUNT_TYPES.includes(autoType)
          ? previous.openingBalance
          : '0',
      }));

      return;
    }

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));
  };

  const resetForm = () => {
    setForm(buildEmptyForm(pageModuleScope));
    setEditId(null);
  };

  const resetTransferForm = () => {
    setTransferForm(buildEmptyTransferForm());
  };

  const resetAdjustmentForm = () => {
    setAdjustmentForm(buildEmptyAdjustmentForm());
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const payload = {
      ...form,
      moduleScope: normalizeScope(form.moduleScope, pageModuleScope),
      openingBalance: BALANCE_SHEET_ACCOUNT_TYPES.includes(form.type)
        ? Number(form.openingBalance || 0)
        : 0,
    };

    try {
      if (local && correction.id && correction.draft?.type !== 'transfer.create') {
        if (!(payload.openingBalance > 0)) throw new Error(t('accounts.offlineOpeningScope'));
        await submitEntryCorrection(correction, { accountId: editId, amount: payload.openingBalance,
          notes: correction.draft.payload.notes });
        navigate('/offline', { replace: true });
        return;
      } else if (local) {
        // Offline the existing form records only a first opening balance on an unused account (owner-confirmed rules).
        const target = accounts.find(({ _id }) => _id === editId);
        if (!target?.openingType || !(payload.openingBalance > 0)) throw new Error(t('accounts.offlineOpeningScope'));
        openingTicket.current ??= await tradingLocal('draft');
        await tradingLocal('save', target.openingType, openingTicket.current, {
          accountId: target.id, amount: payload.openingBalance, notes: `${t('accounts.openingBalance')}: ${target.name}`,
        });
        openingTicket.current = null;
        alert(t('alerts.accountUpdated'));
      } else if (editId) {
        await updateAccount(editId, payload, {
          moduleScope: pageModuleScope,
        });

        alert(t('alerts.accountUpdated'));
      } else {
        await createAccount(payload, {
          moduleScope: pageModuleScope,
        });

        alert(t('alerts.accountCreated'));
      }

      setShowForm(false);
      resetForm();
      fetchAccounts();
    } catch (err) {
      const msg =
        err.response?.data?.error || err.response?.data?.message || err.message || 'Unknown error';

      setError(msg);
    }
  };

  const handleEdit = (account) => {
    // The form is filled with the opening balance, so it must come from a verified list.
    if (syncStatus !== 'ready') {
      setError(t(syncStatus === 'stale' ? 'accounts.staleData' : 'accounts.checkingLatest'));
      return;
    }

    setForm({
      name: account.name || '',
      type: account.type || 'Asset',
      code: account.code || '',
      category: account.category || '',
      moduleScope: normalizeScope(account.moduleScope, pageModuleScope),
      openingBalance: String(Number(account.manualOpeningBalance || 0)),
      isActive: account.isActive !== false,
    });

    setEditId(account._id);
    setShowForm(true);
  };

  const confirmDelete = async () => {
    if (!deleteTarget?._id) return;

    try {
      await deleteAccount(deleteTarget._id, {
        moduleScope: pageModuleScope,
      });

      setDeleteTarget(null);
      fetchAccounts();

      alert(t('alerts.accountDeleted'));
    } catch (err) {
      alert(err.response?.data?.message || t('alerts.accountDeleteFailed'));
    }
  };

  const handleTransferSubmit = async (e) => {
    e.preventDefault();
    if (manualBusy || (local && !canEditAccounts)) return;
    setError('');

    if (!transferForm.fromAccountId || !transferForm.toAccountId) {
      setError(t('accounts.selectTransferAccounts'));
      return;
    }

    if (transferForm.fromAccountId === transferForm.toAccountId) {
      setError(t('accounts.sameTransferAccount'));
      return;
    }

    setManualBusy(true);
    try {
      await saveManualTransaction('transfer', transferForm);

      resetTransferForm();
      setShowTransferForm(false);
      alert(t('accounts.transferSaved'));
    } catch (err) {
      setError(err.response?.data?.message || err.message || t('accounts.transferFailed'));
    } finally {
      setManualBusy(false);
    }
  };

  const handleAdjustmentSubmit = async (e) => {
    e.preventDefault();
    if (manualBusy) return;
    setError('');

    if (!adjustmentForm.accountId) {
      setError(t('accounts.selectAdjustmentAccount'));
      return;
    }

    setManualBusy(true);
    try {
      await saveManualTransaction('adjustment', adjustmentForm);

      resetAdjustmentForm();
      setShowAdjustmentForm(false);
      alert(t('accounts.adjustmentSaved'));
    } catch (err) {
      setError(err.response?.data?.message || err.message || t('accounts.adjustmentFailed'));
    } finally {
      setManualBusy(false);
    }
  };

  const filtered = useMemo(() => {
    const normalizedSearch = search.toLowerCase().trim();

    return accounts.filter((account) => {
      const matchSearch =
        !normalizedSearch ||
        [account.name, account.code, account.type, account.category, account.moduleScope]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(normalizedSearch);

      const matchType = filterType ? account.type === filterType : true;

      const matchCategory = filterCategory ? account.category === filterCategory : true;

      return matchSearch && matchType && matchCategory;
    });
  }, [accounts, filterCategory, filterType, search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, filterType, filterCategory]);

  const totalPages = Math.max(Math.ceil(filtered.length / pageSize), 1);

  const paginatedAccounts = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const transferAccounts = accounts.filter(
    (account) =>
      account.isActive !== false &&
      account.isSystem !== true &&
      account.type === 'Asset' &&
      TRANSFER_ACCOUNT_CATEGORIES.includes(account.category)
  );
  const adjustmentAccounts = accounts.filter(isManualAdjustmentAccount);
  const showOpeningBalanceField = BALANCE_SHEET_ACCOUNT_TYPES.includes(form.type);
  const canModifyAccount = (account) =>
    !local && account?.isSystem !== true &&
    !((isWeavingScoped || isInstallmentsScoped) && normalizeScope(account?.moduleScope) === MODULE_SCOPES.SHARED);
  const canEditAccount = (account) => canModifyAccount(account) || Boolean(local && canEditAccounts && account?.openingType);
  const scopeOptions = isInstallmentsScoped
    ? [{ value: MODULE_SCOPES.INSTALLMENTS, label: t('moduleScope.installments') }]
    : isWeavingScoped
    ? [
        {
          value: MODULE_SCOPES.WEAVING,
          label: t('moduleScope.weaving'),
        },
      ]
    : [
        {
          value: MODULE_SCOPES.TRADING,
          label: t('moduleScope.trading'),
        },
        {
          value: MODULE_SCOPES.TRAVEL,
          label: t('moduleScope.travel'),
        },
        {
          value: MODULE_SCOPES.BOTH,
          label: t('moduleScope.both'),
        },
      ];
  const displayedScopeOptions =
    normalizeScope(form.moduleScope) === MODULE_SCOPES.SHARED &&
    !scopeOptions.some((option) => option.value === MODULE_SCOPES.SHARED)
      ? [
          ...scopeOptions,
          {
            value: MODULE_SCOPES.SHARED,
            label: t('moduleScope.shared'),
          },
        ]
      : scopeOptions;

  const totalAccounts = filtered.length;

  const systemAccounts = filtered.filter((account) => account.isSystem).length;

  const userAccounts = filtered.filter((account) => !account.isSystem).length;

  const pageTitle = isWeavingScoped
    ? t('weaving.sidebar.accounts')
    : isTravelScoped
      ? t('travel.sidebar.accounts')
      : t('accounts.chartTitle');

  const headerClass = isTravelScoped
    ? 'border-cyan-200 bg-gradient-to-r from-slate-950 via-slate-900 to-cyan-900 text-white'
    : isInstallmentsScoped
      ? 'border-indigo-200 bg-gradient-to-r from-slate-950 via-indigo-950 to-violet-900 text-white'
    : isWeavingScoped
      ? 'border-emerald-200 bg-gradient-to-r from-slate-950 via-teal-950 to-emerald-900 text-white'
    : 'border-blue-200 bg-gradient-to-r from-blue-700 to-blue-900 text-white';

  const primaryButtonClass = isTravelScoped
    ? 'bg-cyan-500 text-white hover:bg-cyan-600 focus-visible:outline-cyan-300'
    : isInstallmentsScoped
      ? 'bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-indigo-300'
    : isWeavingScoped
      ? 'bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:outline-emerald-300'
    : 'bg-blue-600 text-white hover:bg-blue-700 focus-visible:outline-blue-300';

  const openCash = () => {
    const path = isInstallmentsScoped
      ? '/installments/accounts/cash'
      : isWeavingScoped
      ? '/weaving/accounts/cash'
      : isTravelScoped
        ? '/travel/accounts/cash'
        : '/accounts/cash';

    navigate(
      path,
      isWeavingScoped
        ? {
            state: buildWeavingRouteState('/weaving/accounts'),
          }
        : isTravelScoped
        ? {
            state: buildTravelRouteState('/travel/accounts'),
          }
        : undefined
    );
  };

  const openBank = () => {
    const path = isInstallmentsScoped
      ? '/installments/accounts/bank'
      : isWeavingScoped
      ? '/weaving/accounts/bank'
      : isTravelScoped
        ? '/travel/accounts/bank'
        : '/accounts/bank';

    navigate(
      path,
      isWeavingScoped
        ? {
            state: buildWeavingRouteState('/weaving/accounts'),
          }
        : isTravelScoped
        ? {
            state: buildTravelRouteState('/travel/accounts'),
          }
        : undefined
    );
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden p-2 sm:p-3 lg:p-4">
      {/* COMPACT HEADER */}
      <section
        className={`flex-shrink-0 rounded-lg border px-3 py-2.5 shadow-sm sm:px-4 sm:py-3 ${headerClass}`}
      >
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          {/* TITLE */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="hidden h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-white/10 ring-1 ring-white/15 sm:inline-flex">
              <FaBook aria-hidden="true" className="text-sm" />
            </span>

            <h1 className="min-w-0 truncate text-base font-extrabold sm:text-lg lg:text-xl">
              {pageTitle}
            </h1>
          </div>

          {/* ACTION ICONS */}
          <div className="flex flex-shrink-0 items-center gap-1.5 sm:gap-2">
            <button hidden={local}
              type="button"
              title={showForm ? t('close') : t('accounts.addAccount')}
              aria-label={showForm ? t('close') : t('accounts.addAccount')}
              onClick={() => {
                setShowForm((previous) => !previous);

                if (!showForm) {
                  resetForm();
                }
              }}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-sm shadow-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 sm:h-9 sm:w-9 ${primaryButtonClass}`}
            >
              <FaPlus
                aria-hidden="true"
                className={`transition-transform ${showForm ? 'rotate-45' : ''}`}
              />
            </button>

            <button
              type="button"
              disabled={manualBusy}
              hidden={local && !canEditAccounts}
              title={t('accounts.transferBetweenAccounts')}
              aria-label={t('accounts.transferBetweenAccounts')}
              onClick={() => {
                clearManualEdit();
                resetTransferForm();
                setShowOwnerForm(false);
                setShowTransferForm((previous) => !previous);
                setShowAdjustmentForm(false);
              }}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/20 bg-white/10 text-sm text-white transition hover:bg-white/20 sm:h-9 sm:w-9"
            >
              <FaExchangeAlt aria-hidden="true" />
            </button>

            <button
              type="button"
              disabled={manualBusy}
              hidden={local}
              title={t('accounts.balanceAdjustment')}
              aria-label={t('accounts.balanceAdjustment')}
              onClick={() => {
                clearManualEdit();
                resetAdjustmentForm();
                setShowOwnerForm(false);
                setShowAdjustmentForm((previous) => !previous);
                setShowTransferForm(false);
              }}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/20 bg-white/10 text-sm text-white transition hover:bg-white/20 sm:h-9 sm:w-9"
            >
              <FaBalanceScale aria-hidden="true" />
            </button>

            {!local && canEditAccounts && <button type="button" disabled={manualBusy}
              title={t('accounts.ownerTransaction')} aria-label={t('accounts.ownerTransaction')}
              onClick={() => { clearManualEdit(); setOwnerForm(buildEmptyOwnerForm()); setShowOwnerForm((previous) => !previous); setShowTransferForm(false); setShowAdjustmentForm(false); }}
              className="inline-flex h-8 items-center justify-center gap-2 rounded-md border border-white/20 bg-white/10 px-2 text-sm text-white transition hover:bg-white/20 sm:h-9">
              <FaUser aria-hidden="true" /><span className="hidden lg:inline">{t('accounts.ownerTransaction')}</span>
            </button>}

            <button
              type="button"
              hidden={local}
              title={t('accounts.cashAccounts')}
              aria-label={t('accounts.cashAccounts')}
              onClick={openCash}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/20 bg-white/10 text-sm text-white transition hover:bg-white/20 sm:h-9 sm:w-9"
            >
              <FaWallet aria-hidden="true" />
            </button>

            <button
              type="button"
              hidden={local}
              title={t('accounts.bankAccounts')}
              aria-label={t('accounts.bankAccounts')}
              onClick={openBank}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/20 bg-white/10 text-sm text-white transition hover:bg-white/20 sm:h-9 sm:w-9"
            >
              <FaUniversity aria-hidden="true" />
            </button>
          </div>
        </div>

        {local && <p role="status" className="mt-2 text-sm">{t('accounts.offlineTransferScope')} {t('accounts.offlineOpeningScope')}</p>}
        <InvoiceCorrectionNotice correction={correction} />
        {/* COMPACT COUNTERS */}
        <div className="mt-2 grid grid-cols-3 gap-1.5 sm:gap-2">
          {[
            {
              label: t('total'),
              value: totalAccounts,
            },
            {
              label: t('accounts.system'),
              value: systemAccounts,
            },
            {
              label: t('accounts.user'),
              value: userAccounts,
            },
          ].map((item) => (
            <div
              key={item.label}
              className="flex min-w-0 items-center justify-center gap-1.5 rounded-md bg-white/10 px-2 py-1.5 ring-1 ring-white/10 sm:gap-2"
            >
              <span className="truncate text-[10px] font-bold uppercase text-white/70 sm:text-xs">
                {item.label}
              </span>

              <span className="flex-shrink-0 text-sm font-extrabold text-white sm:text-base">
                {item.value}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ERROR */}
      {isInstallmentsScoped && <InstallmentsDialog open={Boolean(error)} type="error" message={error} onClose={() => setError('')} onConfirm={() => setError('')} />}
      {!isInstallmentsScoped && error && (
        <div className="mt-2 flex-shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {/* ADD / EDIT FORM */}
      {showForm && (
        <section className="mt-3 flex-shrink-0 rounded-lg border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
          <h2 className="text-base font-extrabold text-slate-900">
            {editId ? t('accounts.editAccount') : t('accounts.addNewAccount')}
          </h2>

          <form noValidate={isInstallmentsScoped} onSubmit={handleSubmit} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="space-y-1.5 text-sm font-bold text-slate-700">
              <span>{t('accounts.accountName')}</span>

              <input
                name="name"
                value={form.name}
                onChange={handleChange}
                placeholder={t('accounts.accountNameExample')}
                required
                className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
            </label>

            <label className="space-y-1.5 text-sm font-bold text-slate-700">
              <span>{t('accounts.accountCode')}</span>

              <input
                name="code"
                value={form.code}
                onChange={handleChange}
                placeholder={t('accounts.accountCodeExample')}
                required
                disabled={Boolean(editId)}
                className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </label>

            <label className="space-y-1.5 text-sm font-bold text-slate-700">
              <span>{t('accounts.accountType')}</span>

              <select
                name="type"
                value={form.type}
                onChange={handleChange}
                disabled
                className="min-h-10 w-full rounded-md border border-slate-300 bg-slate-100 px-3 py-2 font-medium text-slate-600"
              >
                <option value="Asset">{t('accounts.type.asset')}</option>

                <option value="Liability">{t('accounts.type.liability')}</option>

                <option value="Equity">{t('accounts.type.equity')}</option>

                <option value="Income">{t('accounts.type.income')}</option>

                <option value="Expense">{t('accounts.type.expense')}</option>
              </select>
            </label>

            <label className="space-y-1.5 text-sm font-bold text-slate-700">
              <span>{t('inventory.category')}</span>

              <select
                name="category"
                value={form.category}
                onChange={handleChange}
                required
                className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              >
                <option value="">{t('accounts.selectCategory')}</option>

                {categoryGroups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map((category) => (
                      <option key={category} value={category}>
                        {t(
                          `accounts.category.${
                            category === 'discount_income'
                              ? 'discount'
                              : category === 'other_income'
                                ? 'otherIncome'
                                : category === 'other_expense'
                                  ? 'otherExpense'
                                  : category
                          }`
                        )}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>

            {showOpeningBalanceField && (
              <label className="space-y-1.5 text-sm font-bold text-slate-700">
                <span>{t('accounts.openingBalance')}</span>

                <input
                  type="number"
                  name="openingBalance"
                  value={form.openingBalance}
                  onChange={handleChange}
                  min="0"
                  step="0.01"
                  placeholder="0"
                  className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
              </label>
            )}

            {editId && (
              <label className="flex min-h-10 items-center gap-2 text-sm font-bold text-slate-700">
                <input type="checkbox" name="isActive" checked={form.isActive !== false} onChange={(event) => setForm((previous) => ({ ...previous, isActive: event.target.checked }))} />
                <span>{form.isActive !== false ? t('accounts.active') : t('accounts.inactive')}</span>
              </label>
            )}

            <label className="space-y-1.5 text-sm font-bold text-slate-700 md:col-span-2">
              <span>{t('accounts.availableIn')}</span>

              <select
                name="moduleScope"
                value={form.moduleScope}
                onChange={handleChange}
                className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              >
                {displayedScopeOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-wrap gap-2 md:col-span-2">
              <button
                type="submit"
                className={`inline-flex min-h-10 items-center justify-center rounded-md px-4 py-2 text-sm font-extrabold transition ${primaryButtonClass}`}
              >
                {editId ? t('accounts.updateAccount') : t('accounts.addAccount')}
              </button>

              <button
                type="button"
                onClick={resetForm}
                className="inline-flex min-h-10 items-center justify-center rounded-md bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-200"
              >
                {t('clear')}
              </button>
            </div>
          </form>
        </section>
      )}

      {(showTransferForm || showAdjustmentForm || showOwnerForm) && (
        <section className="mt-3 flex-shrink-0 rounded-lg border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
          <fieldset disabled={manualBusy}>
          {showTransferForm && (
            <>
              <h2 className="text-base font-extrabold text-slate-900">
                {t('accounts.transferBetweenAccounts')}
              </h2>

              <form
                onSubmit={handleTransferSubmit}
                className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-5"
              >
                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('accounts.fromAccount')}</span>

                  <select
                    value={transferForm.fromAccountId}
                    onChange={(e) =>
                      setTransferForm((previous) => ({
                        ...previous,
                        fromAccountId: e.target.value,
                      }))
                    }
                    required
                    className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="">{t('accounts.selectAccount')}</option>
                    {transferAccounts.map((account) => (
                      <option key={account._id} value={account._id}>
                        {account.name} ({account.code})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('accounts.toAccount')}</span>

                  <select
                    value={transferForm.toAccountId}
                    onChange={(e) =>
                      setTransferForm((previous) => ({
                        ...previous,
                        toAccountId: e.target.value,
                      }))
                    }
                    required
                    className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="">{t('accounts.selectAccount')}</option>
                    {transferAccounts.map((account) => (
                      <option key={account._id} value={account._id}>
                        {account.name} ({account.code})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('amount')}</span>

                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={transferForm.amount}
                    onChange={(e) =>
                      setTransferForm((previous) => ({
                        ...previous,
                        amount: e.target.value,
                      }))
                    }
                    required
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </label>

                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('date')}</span>

                  <input
                    type="date"
                    value={transferForm.date}
                    onChange={(e) =>
                      setTransferForm((previous) => ({
                        ...previous,
                        date: e.target.value,
                      }))
                    }
                    required
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </label>

                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('accounts.noteReference')}</span>

                  <input
                    value={transferForm.note}
                    onChange={(e) =>
                      setTransferForm((previous) => ({
                        ...previous,
                        note: e.target.value,
                      }))
                    }
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </label>

                <div className="flex flex-wrap items-end gap-2 md:col-span-2 lg:col-span-5">
                  <button
                    type="submit"
                    className={`inline-flex min-h-10 items-center justify-center rounded-md px-4 py-2 text-sm font-extrabold transition ${primaryButtonClass}`}
                  >
                    {t(manualEdit?.type === 'transfer' ? 'accounts.updateTransaction' : 'accounts.saveTransfer')}
                  </button>

                  <button
                    type="button"
                    onClick={manualEdit?.type === 'transfer' ? cancelManual : resetTransferForm}
                    className="inline-flex min-h-10 items-center justify-center rounded-md bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-200"
                  >
                    {t(manualEdit?.type === 'transfer' ? 'cancel' : 'clear')}
                  </button>
                </div>
              </form>
            </>
          )}

          {showAdjustmentForm && (
            <>
              <h2 className="text-base font-extrabold text-slate-900">
                {t('accounts.balanceAdjustment')}
              </h2>

              <form
                onSubmit={handleAdjustmentSubmit}
                className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-5"
              >
                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('account')}</span>

                  <select
                    value={adjustmentForm.accountId}
                    onChange={(e) =>
                      setAdjustmentForm((previous) => ({
                        ...previous,
                        accountId: e.target.value,
                      }))
                    }
                    required
                    className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="">{t('accounts.selectAccount')}</option>
                    {adjustmentAccounts.map((account) => (
                      <option key={account._id} value={account._id}>
                        {account.name} ({account.code})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('amount')}</span>

                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={adjustmentForm.amount}
                    onChange={(e) =>
                      setAdjustmentForm((previous) => ({
                        ...previous,
                        amount: e.target.value,
                      }))
                    }
                    required
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </label>

                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('accounts.direction')}</span>

                  <select
                    value={adjustmentForm.direction}
                    onChange={(e) =>
                      setAdjustmentForm((previous) => ({
                        ...previous,
                        direction: e.target.value,
                      }))
                    }
                    className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="increase">{t('accounts.increase')}</option>
                    <option value="decrease">{t('accounts.decrease')}</option>
                  </select>
                </label>

                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('date')}</span>

                  <input
                    type="date"
                    value={adjustmentForm.date}
                    onChange={(e) =>
                      setAdjustmentForm((previous) => ({
                        ...previous,
                        date: e.target.value,
                      }))
                    }
                    required
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </label>

                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('accounts.reasonNote')}</span>

                  <input
                    value={adjustmentForm.note}
                    onChange={(e) =>
                      setAdjustmentForm((previous) => ({
                        ...previous,
                        note: e.target.value,
                      }))
                    }
                    required
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </label>

                <div className="flex flex-wrap items-end gap-2 md:col-span-2 lg:col-span-5">
                  <button
                    type="submit"
                    className={`inline-flex min-h-10 items-center justify-center rounded-md px-4 py-2 text-sm font-extrabold transition ${primaryButtonClass}`}
                  >
                    {t(manualEdit?.type === 'adjustment' ? 'accounts.updateTransaction' : 'accounts.saveAdjustment')}
                  </button>

                  <button
                    type="button"
                    onClick={manualEdit?.type === 'adjustment' ? cancelManual : resetAdjustmentForm}
                    className="inline-flex min-h-10 items-center justify-center rounded-md bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-200"
                  >
                    {t(manualEdit?.type === 'adjustment' ? 'cancel' : 'clear')}
                  </button>
                </div>
              </form>
            </>
          )}
          {showOwnerForm && (
            <>
              <h2 className="text-base font-extrabold text-slate-900">{t('accounts.ownerTransaction')}</h2>
              <form onSubmit={handleOwnerSubmit} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-5">
                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('accounts.transactionType')}</span>
                  <select value={ownerForm.transactionType} onChange={(event) => setOwnerForm({ ...ownerForm, transactionType: event.target.value })}
                    className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100">
                    <option value="owner_money_in">{t('accounts.moneyIn')}</option>
                    <option value="owner_money_out">{t('accounts.moneyOut')}</option>
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('account')}</span>
                  <select required value={ownerForm.accountId} onChange={(event) => setOwnerForm({ ...ownerForm, accountId: event.target.value })}
                    className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100">
                    <option value="">{t('accounts.selectAccount')}</option>
                    {transferAccounts.map((account) => <option key={account._id} value={account._id}>{account.name} ({account.code})</option>)}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('amount')}</span>
                  <input required type="number" min="0.01" step="0.01" value={ownerForm.amount} onChange={(event) => setOwnerForm({ ...ownerForm, amount: event.target.value })}
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
                </label>
                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('date')}</span>
                  <input required type="date" value={ownerForm.date} onChange={(event) => setOwnerForm({ ...ownerForm, date: event.target.value })}
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
                </label>
                <label className="space-y-1.5 text-sm font-bold text-slate-700">
                  <span>{t('accounts.ownerNote')}</span>
                  <input value={ownerForm.note} onChange={(event) => setOwnerForm({ ...ownerForm, note: event.target.value })}
                    className="min-h-10 w-full rounded-md border border-slate-300 px-3 py-2 font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
                </label>
                <div className="flex flex-wrap items-end gap-2 md:col-span-2 lg:col-span-5">
                  <button type="submit" className={`inline-flex min-h-10 items-center justify-center rounded-md px-4 py-2 text-sm font-extrabold transition ${primaryButtonClass}`}>
                    {t(manualEdit?.type === 'owner' ? 'accounts.updateTransaction' : 'accounts.saveTransaction')}
                  </button>
                  <button type="button" onClick={cancelManual} className="inline-flex min-h-10 items-center justify-center rounded-md bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-200">{t('cancel')}</button>
                </div>
              </form>
            </>
          )}
          </fieldset>
        </section>
      )}

      {/* SEARCH / FILTERS */}
      <section className="mt-3 flex-shrink-0 rounded-lg border border-slate-200 bg-white p-2.5 shadow-sm sm:p-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-[minmax(220px,1fr)_180px_180px]">
          <label className="relative block sm:col-span-2 md:col-span-1">
            <FaSearch
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400"
            />

            <input
              type="text"
              placeholder={t('accounts.searchAccounts')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-h-10 w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-sm font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>

          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="min-h-10 min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
          >
            <option value="">{t('accounts.allTypes')}</option>

            <option value="Asset">{t('accounts.type.asset')}</option>

            <option value="Liability">{t('accounts.type.liability')}</option>

            <option value="Equity">{t('accounts.type.equity')}</option>

            <option value="Income">{t('accounts.type.income')}</option>

            <option value="Expense">{t('accounts.type.expense')}</option>
          </select>

          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="min-h-10 min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
          >
            <option value="">{t('accounts.allCategories')}</option>

            <option value="cash">{t('accounts.category.cash')}</option>

            <option value="bank">{t('accounts.category.bank')}</option>

            <option value="online">{t('accounts.category.online')}</option>

            <option value="cheque">{t('accounts.category.cheque')}</option>

            <option value="credit">{t('accounts.category.credit')}</option>

            <option value="other">{t('accounts.category.other')}</option>
          </select>
        </div>
      </section>

      {/* ACCOUNT LIST */}
      {!loading && syncStatus !== 'ready' && <div className="mt-3"><AccountSyncNotice status={syncStatus} onRetry={fetchAccounts} /></div>}
      <section className="mt-3 min-h-0 flex-1 overflow-hidden">
        {loading ? (
          <div className="rounded-lg border border-slate-200 bg-white py-12 text-center text-sm font-semibold text-slate-500">
            {t('loading')}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 py-12 text-center text-sm font-semibold text-slate-500">
            {t('accounts.noAccounts')}
          </div>
        ) : (
          <>
            {/* DESKTOP TABLE */}
            <div className="hidden h-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm md:block">
              <div className="h-full overflow-auto">
                <table className="w-full min-w-[820px] border-collapse text-sm">
                  <thead className="sticky top-0 z-10 bg-slate-100">
                    <tr className="text-left text-xs uppercase tracking-normal text-slate-500">
                      <th className="px-4 py-3">{t('accounts.code')}</th>

                      <th className="px-4 py-3">{t('accounts.accountName')}</th>

                      <th className="px-4 py-3">{t('accounts.type')}</th>

                      <th className="px-4 py-3">{t('inventory.category')}</th>

                      <th className="px-4 py-3">{t('accounts.availableIn')}</th>

                      <th className="px-4 py-3 text-right">{t('accounts.balance')}</th>

                      <th className="px-4 py-3 text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>

                  <tbody>
                    {paginatedAccounts.map((account) => (
                      <tr key={account._id} className="border-t border-slate-100 hover:bg-slate-50">
                        <td className="px-4 py-3 font-extrabold text-slate-800">{account.code}</td>

                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-950">{account.name}</div>

                          <div className="mt-1 text-xs font-semibold text-slate-500">
                            {account.isSystem ? t('accounts.system') : t('accounts.user')}
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-1 text-xs font-extrabold ring-1 ${accountToneClass(
                              account.type
                            )}`}
                          >
                            {account.type}
                          </span>
                        </td>

                        <td className="px-4 py-3 font-semibold capitalize text-slate-600">
                          {account.category}
                        </td>

                        <td className="px-4 py-3">
                          <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-extrabold text-slate-700">
                            {scopeLabel(account.moduleScope)}
                          </span>
                        </td>

                        <td className="px-4 py-3 text-right font-extrabold text-slate-900">
                          {isWeavingScoped && 'Rs. '}{formatMoney(account.balance)}
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={!canEditAccount(account)}
                              onClick={() => handleEdit(account)}
                              className="inline-flex h-9 items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <FaEdit aria-hidden="true" />
                              {t('edit')}
                            </button>

                            <button
                              type="button"
                              disabled={!canModifyAccount(account)}
                              onClick={() => setDeleteTarget(account)}
                              className="inline-flex h-9 items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <FaTrash aria-hidden="true" />
                              {t('delete')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* MOBILE CARDS - SCROLLABLE */}
            <div
              className="h-full min-h-0 overflow-y-auto overscroll-contain pr-1 md:hidden"
              style={{
                WebkitOverflowScrolling: 'touch',
                touchAction: 'pan-y',
              }}
            >
              <div className="space-y-2 pb-3">
                {paginatedAccounts.map((account) => (
                  <article
                    key={account._id}
                    className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-extrabold text-slate-950 sm:text-base">
                          {account.name}
                        </p>

                        <p className="mt-0.5 truncate text-[11px] font-bold uppercase text-slate-400">
                          {account.code}
                        </p>
                      </div>

                      <span
                        className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-extrabold ring-1 ${accountToneClass(
                          account.type
                        )}`}
                      >
                        {account.type}
                      </span>
                    </div>

                    <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs">
                      <div className="min-w-0 rounded-md bg-slate-50 px-2 py-1.5">
                        <p className="truncate text-[10px] font-bold uppercase text-slate-400">
                          {t('inventory.category')}
                        </p>

                        <p className="mt-0.5 truncate font-bold capitalize text-slate-800">
                          {account.category || '-'}
                        </p>
                      </div>

                      <div className="min-w-0 rounded-md bg-slate-50 px-2 py-1.5">
                        <p className="truncate text-[10px] font-bold uppercase text-slate-400">
                          {t('accounts.availableIn')}
                        </p>

                        <p className="mt-0.5 truncate font-bold text-slate-800">
                          {scopeLabel(account.moduleScope)}
                        </p>
                      </div>

                      <div className="min-w-0 rounded-md bg-slate-50 px-2 py-1.5">
                        <p className="truncate text-[10px] font-bold uppercase text-slate-400">
                          {t('accounts.system')}
                        </p>

                        <p className="mt-0.5 truncate font-bold text-slate-800">
                          {account.isSystem ? t('accounts.system') : t('accounts.user')}
                        </p>
                      </div>

                      <div className="min-w-0 rounded-md bg-slate-50 px-2 py-1.5">
                        <p className="truncate text-[10px] font-bold uppercase text-slate-400">
                          {t('accounts.balance')}
                        </p>

                        <p className="mt-0.5 truncate font-extrabold text-slate-900">
                          {isWeavingScoped && 'Rs. '}{formatMoney(account.balance)}
                        </p>
                      </div>
                    </div>

                    {canEditAccount(account) && (
                      <div className="mt-2 flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleEdit(account)}
                          aria-label={t('edit')}
                          title={t('edit')}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-blue-200 bg-blue-50 text-xs text-blue-700 transition active:bg-blue-100"
                        >
                          <FaEdit aria-hidden="true" />
                        </button>

                        {canModifyAccount(account) && <button
                          type="button"
                          onClick={() => setDeleteTarget(account)}
                          aria-label={t('delete')}
                          title={t('delete')}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-rose-200 bg-rose-50 text-xs text-rose-700 transition active:bg-rose-100"
                        >
                          <FaTrash aria-hidden="true" />
                        </button>}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </div>
          </>
        )}
      </section>

      {/* PAGINATION */}
      <div className="mt-2 flex flex-shrink-0 items-center justify-center gap-2 text-xs font-semibold text-slate-600 sm:gap-3 sm:text-sm">
        <button
          type="button"
          disabled={currentPage === 1}
          onClick={() => setCurrentPage((page) => Math.max(page - 1, 1))}
          className="min-h-9 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:px-4"
        >
          {t('previous')}
        </button>

        <span className="whitespace-nowrap">
          {t('page')} {currentPage} {t('of')} {totalPages}
        </span>

        <button
          type="button"
          disabled={currentPage === totalPages}
          onClick={() => setCurrentPage((page) => Math.min(page + 1, totalPages))}
          className="min-h-9 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:px-4"
        >
          {t('next')}
        </button>
      </div>

      {/* DELETE CONFIRMATION */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl">
            <h2 className="text-lg font-extrabold text-slate-950">{t('accounts.deleteAccount')}</h2>

            <p className="mt-2 text-sm font-medium text-slate-600">
              {t('accounts.deleteConfirm')} {deleteTarget.name ? `(${deleteTarget.name})` : ''}
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-10 rounded-md bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-200"
              >
                {t('common.no')}
              </button>

              <button
                type="button"
                onClick={confirmDelete}
                className="min-h-10 rounded-md bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700"
              >
                {t('common.yes')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ChartOfAccountsPage;
