import axios from 'axios';

const BASE_URL = process.env.REACT_APP_API_BASE_URL;
const API_URL = `${BASE_URL}/api/purchase-invoices`;

const CACHE_PREFIX = 'purchase_invoice_form_options_cache_v1';

let activeFormOptionsRequest = null;

const getToken = () => localStorage.getItem('token');

const getConfig = () => ({
  headers: {
    Authorization: `Bearer ${getToken()}`,
  },
});

const getFormOptionsCacheKey = () => {
  const userId = localStorage.getItem('userId') || 'default';
  return `${CACHE_PREFIX}_${userId}`;
};

const emptyFormOptions = () => ({
  suppliers: [],
  parties: [],
  products: [],
  paymentAccounts: [],
});

const emptyVersions = () => ({
  suppliers: '',
  parties: '',
  products: '',
  paymentAccounts: '',
});

const safeParse = (value, fallback = null) => {
  if (!value) return fallback;

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const normalizeFormOptions = (data = {}) => ({
  suppliers: Array.isArray(data.suppliers) ? data.suppliers : [],
  parties: Array.isArray(data.parties) ? data.parties : [],
  products: Array.isArray(data.products) ? data.products : [],
  paymentAccounts: Array.isArray(data.paymentAccounts) ? data.paymentAccounts : [],
});

const normalizeVersions = (versions = {}) => ({
  suppliers: String(versions.suppliers || ''),
  parties: String(versions.parties || ''),
  products: String(versions.products || ''),
  paymentAccounts: String(versions.paymentAccounts || ''),
});

const getFormOptionsCache = () => {
  try {
    const parsed = safeParse(localStorage.getItem(getFormOptionsCacheKey()), null);

    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    return {
      data: normalizeFormOptions(parsed.data),
      versions: normalizeVersions(parsed.versions),
    };
  } catch {
    return null;
  }
};

const saveFormOptionsCache = ({ data, versions }) => {
  const payload = {
    data: normalizeFormOptions(data),
    versions: normalizeVersions(versions),
  };

  try {
    localStorage.setItem(getFormOptionsCacheKey(), JSON.stringify(payload));
  } catch (error) {
    console.error('Purchase invoice options cache save failed:', error);
  }

  return payload;
};

export const getCachedPurchaseInvoiceFormOptions = () => {
  return getFormOptionsCache()?.data || null;
};

export const clearPurchaseInvoiceFormOptionsCache = () => {
  localStorage.removeItem(getFormOptionsCacheKey());
};

export const invalidatePurchaseInvoiceFormOptionsSections = (sections = []) => {
  const cache = getFormOptionsCache();

  if (!cache || !Array.isArray(sections)) {
    return;
  }

  const nextVersions = {
    ...cache.versions,
  };

  sections.forEach((section) => {
    if (Object.prototype.hasOwnProperty.call(nextVersions, section)) {
      nextVersions[section] = '';
    }
  });

  saveFormOptionsCache({
    data: cache.data,
    versions: nextVersions,
  });
};

export const invalidatePurchaseItemCodeOptions = (enabled) => {
  const cache = getFormOptionsCache();
  if (!cache) return;
  if (!enabled) cache.data.products = cache.data.products.map(({ itemCode, ...product }) => product);
  cache.versions.products = '';
  saveFormOptionsCache(cache);
};

const requestPurchaseInvoiceFormOptions = async ({ forceRefresh = false } = {}) => {
  const token = getToken();

  if (!token) {
    throw new Error('Authentication token missing');
  }

  const cached = getFormOptionsCache();

  const cachedData = cached?.data || emptyFormOptions();
  const cachedVersions = cached?.versions || emptyVersions();

  const params = {};

  if (!forceRefresh) {
    if (cachedVersions.suppliers) {
      params.suppliersVersion = cachedVersions.suppliers;
    }

    if (cachedVersions.parties) {
      params.partiesVersion = cachedVersions.parties;
    }

    if (cachedVersions.products) {
      params.productsVersion = cachedVersions.products;
    }

    if (cachedVersions.paymentAccounts) {
      params.paymentAccountsVersion = cachedVersions.paymentAccounts;
    }
  }

  const response = await axios.get(`${API_URL}/form-options`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    params,
  });

  const payload = response.data;

  if (!payload?.success) {
    throw new Error(payload?.message || 'Failed to load purchase invoice form options');
  }

  const serverVersions = normalizeVersions(payload.versions);

  if (payload.notModified === true && cached) {
    saveFormOptionsCache({
      data: cachedData,
      versions: serverVersions,
    });

    return {
      ...cachedData,
      versions: serverVersions,
      changed: payload.changed || {},
      fromCache: true,
    };
  }

  const changedData = payload?.data || {};

  const mergedData = {
    suppliers: Array.isArray(changedData.suppliers) ? changedData.suppliers : cachedData.suppliers,

    parties: Array.isArray(changedData.parties) ? changedData.parties : cachedData.parties,

    products: Array.isArray(changedData.products) ? changedData.products : cachedData.products,

    paymentAccounts: Array.isArray(changedData.paymentAccounts)
      ? changedData.paymentAccounts
      : cachedData.paymentAccounts,
  };

  saveFormOptionsCache({
    data: mergedData,
    versions: serverVersions,
  });

  return {
    ...mergedData,
    versions: serverVersions,
    changed: payload.changed || {},
    fromCache: false,
  };
};

export const fetchPurchaseInvoiceFormOptions = async (options = {}) => {
  if (activeFormOptionsRequest && !options.forceRefresh) {
    return activeFormOptionsRequest;
  }

  activeFormOptionsRequest = requestPurchaseInvoiceFormOptions(options);

  try {
    return await activeFormOptionsRequest;
  } finally {
    activeFormOptionsRequest = null;
  }
};

const pendingPurchaseSaves = new Map();
const inFlightPurchaseSaves = new Map();

const purchaseSaveScope = () => {
  const user = safeParse(localStorage.getItem('user'), {});
  const actor = user?._id || user?.id || localStorage.getItem('userId') || '';
  return `purchase_create_intent:${user?.businessOwnerId || actor}:${actor}`;
};

const readPurchaseSave = (scope) => {
  try {
    return pendingPurchaseSaves.get(scope) || safeParse(sessionStorage.getItem(scope));
  } catch {
    return pendingPurchaseSaves.get(scope);
  }
};

const rememberPurchaseSave = (scope, intent) => {
  pendingPurchaseSaves.set(scope, intent);
  try {
    sessionStorage.setItem(scope, JSON.stringify(intent));
  } catch {
    // In-memory retry protection still applies when session storage is blocked.
  }
};

const forgetPurchaseSave = (scope) => {
  pendingPurchaseSaves.delete(scope);
  try {
    sessionStorage.removeItem(scope);
  } catch {
    // The previous save is settled in this page.
  }
};

const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const digest = async (data) => hex(new Uint8Array(await window.crypto.subtle.digest('SHA-256', data)));
const purchaseSaveFingerprint = async (invoiceData) => {
  if (!window.crypto.subtle) return null;
  const ignored = new Set(['keepAttachmentKeys', 'createJournal', 'journalEntries']);
  const fields = [];
  for (const [name, value] of invoiceData.entries()) {
    if (ignored.has(name)) continue;
    fields.push(typeof value === 'string'
      ? [name, value]
      : [name, value.name, value.type, await digest(await value.arrayBuffer())]);
  }
  fields.sort(([first], [second]) => first.localeCompare(second));
  return digest(new TextEncoder().encode(JSON.stringify(fields)));
};

const sendPurchaseInvoice = async (invoiceData, scope) => {
  const config = getConfig();
  const existing = readPurchaseSave(scope);
  const fingerprint = await purchaseSaveFingerprint(invoiceData);
  if (existing?.fingerprint && fingerprint && existing.fingerprint !== fingerprint) {
    let confirmed;
    try {
      const result = await axios.get(`${API_URL}/create-receipt`, {
        ...config,
        timeout: 10000,
        headers: { ...config.headers, 'Idempotency-Key': existing.key },
      });
      confirmed = result.data?.data;
    } catch {
      // Unavailable is not proof that the previous request failed.
    }
    if (confirmed?._id) {
      forgetPurchaseSave(scope);
      throw new Error('The previous purchase was saved. Review it in the purchase list before submitting the edited invoice.');
    }
    throw new Error('The previous purchase save is unresolved. Restore the original invoice details and attachments, then retry that save.');
  }
  const intent = existing || {
    key: hex(window.crypto.getRandomValues(new Uint8Array(16))),
    fingerprint,
  };
  rememberPurchaseSave(scope, intent);
  try {
    const response = await axios.post(API_URL, invoiceData, {
      ...config,
      timeout: 45000,
      headers: {
        ...config.headers,
        'Idempotency-Key': intent.key,
        'Content-Type': 'multipart/form-data',
      },
    });

    forgetPurchaseSave(scope);
    try {
      invalidatePurchaseInvoiceFormOptionsSections(['products']);
    } catch (error) {
      console.error('Purchase committed but options cache invalidation failed:', error.name);
    }
    return response.data;
  } catch (err) {
    const code = err.response?.data?.code;
    if (!existing && [400, 403, 409].includes(err.response?.status) &&
        code !== 'PURCHASE_REQUEST_CONFLICT') {
      forgetPurchaseSave(scope);
    }
    if (!err.response || err.response.status >= 500) {
      err.message = 'Purchase save could not be confirmed. Retry the same save without changing the invoice.';
    }
    throw err;
  }
};

const addPurchaseInvoice = (invoiceData) => {
  const scope = purchaseSaveScope();
  const active = inFlightPurchaseSaves.get(scope);
  if (active) {
    return active.invoiceData === invoiceData
      ? active.promise
      : Promise.reject(new Error('A purchase save is already in progress.'));
  }
  const promise = sendPurchaseInvoice(invoiceData, scope).finally(() => {
    inFlightPurchaseSaves.delete(scope);
  });
  inFlightPurchaseSaves.set(scope, { invoiceData, promise });
  return promise;
};

const getAllPurchaseInvoices = async (params = {}) => {
  try {
    const response = await axios.get(API_URL, {
      ...getConfig(),

      params: {
        page: params.page || 1,
        limit: params.limit || 50,
        search: params.search || '',
        status: params.status || '',
        dateFilter: params.dateFilter || '',
        fromDate: params.fromDate || '',
        toDate: params.toDate || '',
      },
    });

    return response.data;
  } catch (err) {
    console.error('Error fetching invoices:', err.response?.data || err.message);
    throw err;
  }
};

const getPurchaseInvoiceById = async (id) => {
  try {
    const response = await axios.get(`${API_URL}/${id}`, getConfig());

    return response.data;
  } catch (err) {
    console.error('Error fetching invoice by ID:', err.response?.data || err.message);
    throw err;
  }
};

const updatePurchaseInvoice = async (id, invoiceData) => {
  try {
    const response = await axios.put(`${API_URL}/${id}`, invoiceData, {
      ...getConfig(),
      headers: {
        ...getConfig().headers,
        'Content-Type': 'multipart/form-data',
      },
    });

    invalidatePurchaseInvoiceFormOptionsSections(['products']);

    return response.data;
  } catch (err) {
    console.error('Error updating invoice:', err.response?.data || err.message);
    throw err;
  }
};

const deletePurchaseInvoice = async (id) => {
  try {
    const response = await axios.delete(`${API_URL}/${id}`, getConfig());

    invalidatePurchaseInvoiceFormOptionsSections(['products']);

    return response.data;
  } catch (err) {
    console.error('Error deleting invoice:', err.response?.data || err.message);
    throw err;
  }
};

export const searchPurchaseInvoices = async (query, limit = 25) => {
  try {
    const response = await axios.get(`${API_URL}/search`, {
      ...getConfig(),
      params: {
        query,
        limit,
      },
    });

    return response.data;
  } catch (err) {
    console.error('Error searching purchase invoices:', err.response?.data || err.message);
    throw err;
  }
};

const getPurchaseInvoices = getAllPurchaseInvoices;

const getItemPurchaseHistory = async (productId, filters = {}) => {
  try {
    const response = await axios.get(`${API_URL}/item-history/${productId}`, {
      ...getConfig(),
      params: {
        supplierId: filters.supplierId || '',
        partyId: filters.partyId || '',
      },
    });

    return response.data;
  } catch (err) {
    console.error('Error fetching item purchase history:', err.response?.data || err.message);
    throw err;
  }
};

const purchaseInvoiceService = {
  addPurchaseInvoice,
  getPurchaseInvoices,
  getAllPurchaseInvoices,
  getPurchaseInvoiceById,
  updatePurchaseInvoice,
  deletePurchaseInvoice,
  searchPurchaseInvoices,
  getItemPurchaseHistory,
  fetchPurchaseInvoiceFormOptions,
  getCachedPurchaseInvoiceFormOptions,
  clearPurchaseInvoiceFormOptionsCache,
  invalidatePurchaseInvoiceFormOptionsSections,
};

export default purchaseInvoiceService;
