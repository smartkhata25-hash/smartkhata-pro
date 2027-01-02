import axios from 'axios';

import { clearTravelCacheDomain, TRAVEL_CACHE_DOMAINS } from '../utils/travelMasterCache';
import { invalidateInstallmentsAccountData } from '../utils/installmentsMasterCache';
import { isOwner } from '../utils/permissionHelper';
import { forgetPendingAccounts, loadAccountData, peekAccountData } from './tradingLedgerCache';

const BASE_URL = process.env.REACT_APP_API_BASE_URL;
const API_URL = `${BASE_URL}/api/accounts`;
const ACCOUNT_CACHE_PREFIX = 'accounts_cache_v2';
const PAYMENT_ACCOUNT_CACHE_PREFIX = 'payment_accounts_cache_v2';
const MODULE_SCOPES = Object.freeze({
  TRADING: 'trading',
  TRAVEL: 'travel',
  WEAVING: 'weaving',
  INSTALLMENTS: 'installments',
  BOTH: 'both',
  SHARED: 'shared',
});

const getToken = () => localStorage.getItem('token');

const safeParseJson = (value, fallback = null) => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

const getCurrentUserScope = () => {
  const user = safeParseJson(localStorage.getItem('user'), {});
  const businessId =
    user?.businessOwnerId ||
    user?.businessOwner ||
    localStorage.getItem('businessOwnerId') ||
    user?._id ||
    localStorage.getItem('userId') ||
    'anonymous';
  const actorId = user?._id || localStorage.getItem('userId') || businessId;

  return `${businessId}:${actorId}`;
};

const normalizeModuleScope = (moduleScope = MODULE_SCOPES.TRADING) => {
  const cleanScope = String(moduleScope || '')
    .trim()
    .toLowerCase();

  return Object.values(MODULE_SCOPES).includes(cleanScope) ? cleanScope : MODULE_SCOPES.TRADING;
};

const invalidateInstallmentsAccountsIfNeeded = (moduleScope) => {
  if ([MODULE_SCOPES.INSTALLMENTS, MODULE_SCOPES.BOTH, MODULE_SCOPES.SHARED].includes(normalizeModuleScope(moduleScope))) {
    invalidateInstallmentsAccountData();
  }
};

const normalizeOptions = (forceRefreshOrOptions = false, maybeOptions = {}) => {
  if (
    forceRefreshOrOptions &&
    typeof forceRefreshOrOptions === 'object' &&
    !Array.isArray(forceRefreshOrOptions)
  ) {
    return {
      forceRefresh: false,
      ...forceRefreshOrOptions,
      moduleScope: normalizeModuleScope(forceRefreshOrOptions.moduleScope),
    };
  }

  return {
    forceRefresh: Boolean(forceRefreshOrOptions),
    ...maybeOptions,
    moduleScope: normalizeModuleScope(maybeOptions.moduleScope),
  };
};

const getCacheKey = (prefix, options = {}) =>
  `${prefix}:${getCurrentUserScope()}:${normalizeModuleScope(options.moduleScope)}:${
    options.filter || 'all'
  }`;

const getCachedAccounts = (options = {}) => {
  try {
    const cached = localStorage.getItem(getCacheKey(ACCOUNT_CACHE_PREFIX, options));

    if (!cached) return null;

    const parsed = JSON.parse(cached);

    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const setCachedAccounts = (accounts, options = {}) => {
  if (!Array.isArray(accounts)) return;

  try {
    localStorage.setItem(getCacheKey(ACCOUNT_CACHE_PREFIX, options), JSON.stringify(accounts));
  } catch (error) {
    console.warn('Account cache write skipped:', error?.message || error);
  }
};

export const clearAccountsCache = () => {
  // Kept revisions are always re-verified by the server; only answers still in flight could be outdated.
  forgetPendingAccounts();

  Object.keys(localStorage)
    .filter(
      (key) =>
        key.startsWith(ACCOUNT_CACHE_PREFIX) ||
        key.startsWith(PAYMENT_ACCOUNT_CACHE_PREFIX) ||
        key === 'accounts_cache_v1' ||
        key === 'paymentAccounts'
    )
    .forEach((key) => localStorage.removeItem(key));

  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.PAYMENT_ACCOUNTS);
};

const authHeaders = (params = {}) => ({
  headers: {
    Authorization: `Bearer ${getToken()}`,
    'Content-Type': 'application/json',
  },
  params,
});

export const getAccounts = async (forceRefreshOrOptions = false, maybeOptions = {}) => {
  const options = normalizeOptions(forceRefreshOrOptions, maybeOptions);
  const params = {
    moduleScope: options.moduleScope,
  };

  if (options.filter) params.filter = options.filter;
  if (options.category) params.category = options.category;
  if (options.type) params.type = options.type;

  if (!options.forceRefresh && options.moduleScope !== MODULE_SCOPES.TRADING) {
    const cached = getCachedAccounts(options);

    if (cached) {
      return cached;
    }
  }

  // Always verified by the server; unchanged accounts are not downloaded again.
  const { rows, revision } = await loadAccountData('', params);
  const valid = Boolean(revision) || rows.every((account) => account?._id);
  if (options.requireValidResponse && !valid) {
    throw new Error('Account list response is unavailable.');
  }
  const data = valid ? [...rows] : [];

  if (options.moduleScope !== MODULE_SCOPES.TRADING) setCachedAccounts(data, options);

  return data;
};

// The last verified list of this session, for display while it is checked again. Staff wait for the check, because
// their permission may have been withdrawn on another device.
export const getCachedAccountList = (moduleScope) =>
  isOwner() ? peekAccountData('', { moduleScope: normalizeModuleScope(moduleScope) })?.rows || null : null;

const ledgerParams = ({ moduleScope, view, accountId }) => ({
  moduleScope: normalizeModuleScope(moduleScope),
  view,
  ...(accountId ? { accountId } : {}),
});

// Accounts of the Cash or Bank view with the complete history of one account, or of all when none is selected.
export const getAccountLedger = async (options) => {
  const result = await loadAccountData('/ledger', ledgerParams(options));
  if (!result.head) throw new Error('ledger.unverified');
  return result;
};

export const getCachedAccountLedger = (options) =>
  isOwner() ? peekAccountData('/ledger', ledgerParams(options)) : null;

export const getValidPaymentAccounts = async (forceRefreshOrOptions = false, maybeOptions = {}) => {
  const options = {
    ...normalizeOptions(forceRefreshOrOptions, maybeOptions),
    filter: 'payment',
  };
  const cacheKey = getCacheKey(PAYMENT_ACCOUNT_CACHE_PREFIX, options);

  if (!options.forceRefresh) {
    const cached = localStorage.getItem(cacheKey);

    if (cached) {
      const parsed = safeParseJson(cached, null);

      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  }

  const res = await axios.get(
    API_URL,
    authHeaders({ moduleScope: options.moduleScope, filter: 'payment' })
  );
  const data = Array.isArray(res.data) ? res.data : [];

  localStorage.setItem(cacheKey, JSON.stringify(data));

  return data;
};

export const getAccountsByCategory = async (category, options = {}) => {
  if (!category) return [];

  const normalizedOptions = normalizeOptions({
    ...options,
    category,
  });
  const res = await axios.get(
    API_URL,
    authHeaders({
      moduleScope: normalizedOptions.moduleScope,
      category,
    })
  );

  return Array.isArray(res.data) ? res.data : [];
};

export const createAccount = async (data, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.post(
    API_URL,
    {
      ...data,
      moduleScope: normalizeModuleScope(data?.moduleScope || normalizedOptions.moduleScope),
    },
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );

  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(data?.moduleScope || normalizedOptions.moduleScope);

  return res.data;
};

export const updateAccount = async (id, data, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.put(
    `${API_URL}/${id}`,
    {
      ...data,
      moduleScope: normalizeModuleScope(data?.moduleScope || normalizedOptions.moduleScope),
    },
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );

  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(data?.moduleScope || normalizedOptions.moduleScope);

  return res.data;
};

export const deleteAccount = async (id, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.delete(
    `${API_URL}/${id}`,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );

  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(normalizedOptions.moduleScope);

  return res.data;
};

export const transferBetweenAccounts = async (data, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.post(
    `${API_URL}/transfer`,
    data,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );

  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(normalizedOptions.moduleScope);

  return res.data;
};

export const adjustAccountBalance = async (data, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.post(
    `${API_URL}/adjustment`,
    data,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );

  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(normalizedOptions.moduleScope);

  return res.data;
};

export const getAccountTransferById = async (id, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.get(
    `${API_URL}/transfer/${id}`,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );
  return res.data;
};

export const updateAccountTransfer = async (id, data, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.put(
    `${API_URL}/transfer/${id}`,
    data,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );
  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(normalizedOptions.moduleScope);
  return res.data;
};

export const getAccountAdjustmentById = async (id, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.get(
    `${API_URL}/adjustment/${id}`,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );
  return res.data;
};

export const updateAccountAdjustment = async (id, data, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.put(
    `${API_URL}/adjustment/${id}`,
    data,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );
  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(normalizedOptions.moduleScope);
  return res.data;
};

export const createOwnerTransaction = async (data, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.post(
    `${API_URL}/owner-transaction`,
    data,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );
  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(normalizedOptions.moduleScope);
  return res.data;
};

export const getOwnerTransactionById = async (id, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.get(
    `${API_URL}/owner-transaction/${id}`,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );
  return res.data;
};

export const updateOwnerTransaction = async (id, data, options = {}) => {
  const normalizedOptions = normalizeOptions(options);
  const res = await axios.put(
    `${API_URL}/owner-transaction/${id}`,
    data,
    authHeaders({ moduleScope: normalizedOptions.moduleScope })
  );
  clearAccountsCache();
  invalidateInstallmentsAccountsIfNeeded(normalizedOptions.moduleScope);
  return res.data;
};

const getSummary = async (path, options) => {
  const { moduleScope } = normalizeOptions(options);
  const { rows } = await loadAccountData(path, { moduleScope });

  return rows[0];
};

export const getCashSummary = (options = {}) => getSummary('/cash-summary', options);

export const getBankSummary = (options = {}) => getSummary('/bank-summary', options);

export const getAllAccounts = getAccounts;
