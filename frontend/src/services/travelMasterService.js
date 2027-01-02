import axios from 'axios';

import { clearAccountsCache } from './accountService';
import { clearTravelReminderCache } from './travelReminderService';
import {
  getCachedTravelRecords,
  hasTravelCache,
  clearTravelCacheDomainPrefix,
  clearTravelCacheDomain,
  removeCachedTravelRecord,
  setCachedTravelRecords,
  upsertCachedTravelRecord,
  TRAVEL_CACHE_DOMAINS,
} from '../utils/travelMasterCache';
import { isValidTravelDashboardSummary } from '../utils/travelDashboardContract';

const BASE_URL = process.env.REACT_APP_API_BASE_URL;
const TRAVEL_API = `${BASE_URL}/api/travel`;
const SUPPLIER_API = `${BASE_URL}/api/suppliers`;
const CUSTOMER_API = `${BASE_URL}/api/customers`;
const TRAVEL_DASHBOARD_CACHE_MAX_AGE_MS = 30 * 1000;
const TRAVEL_REPORT_CACHE_MAX_AGE_MS = 30 * 1000;
const activeListRequests = new Map();

export const hasFreshTravelDashboardCache = () => {
  if (
    !hasTravelCache(TRAVEL_CACHE_DOMAINS.DASHBOARD, {
      maxAgeMs: TRAVEL_DASHBOARD_CACHE_MAX_AGE_MS,
    })
  ) {
    return false;
  }

  return isValidTravelDashboardSummary(
    getCachedTravelRecords(TRAVEL_CACHE_DOMAINS.DASHBOARD)[0]
  );
};

const getConfig = (params = {}) => ({
  headers: {
    Authorization: `Bearer ${localStorage.getItem('token')}`,
  },
  params,
});

const isFileLike = (value) => typeof File !== 'undefined' && value instanceof File;

const hasUploadFiles = (data = {}) =>
  Array.isArray(data.attachments) && data.attachments.some((file) => isFileLike(file));

const buildMultipartPayload = (data = {}) => {
  const formData = new FormData();

  Object.entries(data || {}).forEach(([key, value]) => {
    if (key === 'attachments') {
      (value || []).filter(isFileLike).forEach((file) => {
        formData.append('attachments', file);
      });

      return;
    }

    if (value === undefined || value === null || value === '') {
      return;
    }

    if (Array.isArray(value) || typeof value === 'object') {
      formData.append(key, JSON.stringify(value));

      return;
    }

    formData.append(key, value);
  });

  return formData;
};

const prepareUploadPayload = (data = {}) => (hasUploadFiles(data) ? buildMultipartPayload(data) : data);

const normalizeParams = (params = {}) =>
  Object.entries(params || {}).reduce((result, [key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      result[key] = value;
    }

    return result;
  }, {});

const getRequestCacheKey = (domain, params = {}) =>
  `${domain}:${JSON.stringify(
    Object.keys(params)
      .sort()
      .map((key) => [key, params[key]])
  )}`;

const isCacheableListRequest = (params = {}) => {
  const safeParams = normalizeParams(params);
  const nonCacheKeys = [
    'search',
    'customerId',
    'categoryId',
    'city',
    'country',
    'vendorId',
    'vendorType',
    'role',
    'eligibleRole',
  ];

  return !nonCacheKeys.some((key) => safeParams[key]);
};

const fetchList = async (domain, url, params = {}, options = {}) => {
  const safeParams = normalizeParams(params);
  const cacheable = isCacheableListRequest(safeParams);

  if (!options.forceRefresh && cacheable && hasTravelCache(domain)) {
    return getCachedTravelRecords(domain);
  }

  const requestKey = getRequestCacheKey(domain, safeParams);

  if (!options.forceRefresh && activeListRequests.has(requestKey)) {
    return activeListRequests.get(requestKey);
  }

  const request = axios
    .get(url, getConfig(safeParams))
    .then((response) => {
      const data = Array.isArray(response.data) ? response.data : [];

      if (cacheable) {
        setCachedTravelRecords(domain, data);
      }

      return data;
    })
    .finally(() => {
      activeListRequests.delete(requestKey);
    });

  if (!options.forceRefresh) {
    activeListRequests.set(requestKey, request);
  }

  return request;
};

const createRecord = async (domain, url, data) => {
  const response = await axios.post(url, data, getConfig());

  upsertCachedTravelRecord(domain, response.data);

  return response.data;
};

const updateRecord = async (domain, url, data) => {
  const response = await axios.put(url, data, getConfig());

  upsertCachedTravelRecord(domain, response.data);

  return response.data;
};

const updateStatus = async (domain, url, isActive) => {
  const response = await axios.patch(url, { isActive }, getConfig());

  upsertCachedTravelRecord(domain, response.data);

  return response.data;
};

const deleteRecord = async (domain, url, options = {}) => {
  const response = await axios.delete(url, getConfig(normalizeParams(options)));

  removeCachedTravelRecord(domain, options.recordId);

  return response.data;
};

const fetchReferenceRecord = async (domain, url, options = {}) => {
  if (!options.forceRefresh && hasTravelCache(domain)) {
    return getCachedTravelRecords(domain)[0] || null;
  }

  const response = await axios.get(url, getConfig());
  setCachedTravelRecords(domain, response.data ? [response.data] : []);

  return response.data;
};

const fetchBookingList = async (params = {}, options = {}) => {
  const safeParams = normalizeParams(params);
  const cacheable =
    Object.keys(safeParams).length === 0 ||
    Object.keys(safeParams).every((key) =>
      ['page', 'limit'].includes(key) && String(safeParams[key]) === (key === 'page' ? '1' : '50')
    );

  if (!options.forceRefresh && cacheable && hasTravelCache(TRAVEL_CACHE_DOMAINS.BOOKINGS)) {
    return {
      data: getCachedTravelRecords(TRAVEL_CACHE_DOMAINS.BOOKINGS),
      total: getCachedTravelRecords(TRAVEL_CACHE_DOMAINS.BOOKINGS).length,
      page: 1,
      limit: 50,
    };
  }

  const response = await axios.get(`${TRAVEL_API}/bookings`, getConfig(safeParams));
  const payload = response.data || {};
  const bookings = Array.isArray(payload.data) ? payload.data : [];

  if (cacheable) {
    setCachedTravelRecords(TRAVEL_CACHE_DOMAINS.BOOKINGS, bookings);
  }

  return {
    data: bookings,
    total: Number(payload.total || bookings.length),
    page: Number(payload.page || 1),
    limit: Number(payload.limit || 50),
  };
};

const clearTravelBookingFinancialCaches = () => {
  clearAccountsCache();
  clearTravelReminderCache();
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.BOOKINGS);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.DASHBOARD);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.TRAVEL_CUSTOMERS);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.VENDORS);
  clearTravelCacheDomainPrefix(TRAVEL_CACHE_DOMAINS.REPORTS);
};

const clearTravelCustomerFinancialCaches = () => {
  clearAccountsCache();
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.DASHBOARD);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.TRAVEL_CUSTOMERS);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES);
  clearTravelCacheDomainPrefix(TRAVEL_CACHE_DOMAINS.REPORTS);
};

const clearTravelVendorFinancialCaches = () => {
  clearAccountsCache();
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.DASHBOARD);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.VENDORS);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES);
  clearTravelCacheDomainPrefix(TRAVEL_CACHE_DOMAINS.REPORTS);
};

const clearTravelPartyFinancialCaches = () => {
  clearAccountsCache();
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.DASHBOARD);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES);
  clearTravelCacheDomainPrefix(TRAVEL_CACHE_DOMAINS.REPORTS);
};

const clearTravelRefundFinancialCaches = () => {
  clearTravelBookingFinancialCaches();
};

const clearTravelVendorReturnFinancialCaches = () => {
  clearAccountsCache();
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.DASHBOARD);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.VENDORS);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES);
  clearTravelCacheDomain(TRAVEL_CACHE_DOMAINS.VENDOR_RETURNS);
  clearTravelCacheDomainPrefix(TRAVEL_CACHE_DOMAINS.REPORTS);
};

const getTravelReportCacheDomain = (params = {}) => {
  const safeParams = normalizeParams(params);
  const searchParams = new URLSearchParams();

  Object.keys(safeParams)
    .sort()
    .forEach((key) => {
      searchParams.set(key, safeParams[key]);
    });

  return `${TRAVEL_CACHE_DOMAINS.REPORTS}:${searchParams.toString()}`;
};

const updateReferenceRecord = async (domain, url, data) => {
  const response = await axios.put(url, data, getConfig());
  setCachedTravelRecords(domain, response.data ? [response.data] : []);

  return response.data;
};

export const fetchTravelers = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.TRAVELERS,
    `${TRAVEL_API}/travelers`,
    { status: 'all', limit: 500, ...params },
    options
  );

export const createTraveler = (data) =>
  createRecord(TRAVEL_CACHE_DOMAINS.TRAVELERS, `${TRAVEL_API}/travelers`, data);

export const updateTraveler = (id, data) =>
  updateRecord(TRAVEL_CACHE_DOMAINS.TRAVELERS, `${TRAVEL_API}/travelers/${id}`, data);

export const updateTravelerStatus = (id, isActive) =>
  updateStatus(TRAVEL_CACHE_DOMAINS.TRAVELERS, `${TRAVEL_API}/travelers/${id}/status`, isActive);

export const deleteTraveler = (id, options = {}) =>
  deleteRecord(TRAVEL_CACHE_DOMAINS.TRAVELERS, `${TRAVEL_API}/travelers/${id}`, {
    ...options,
    recordId: id,
  });

export const fetchTravelServiceCategories = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.SERVICE_CATEGORIES,
    `${TRAVEL_API}/service-categories`,
    { status: 'all', limit: 500, ...params },
    options
  );

export const createTravelServiceCategory = (data) =>
  createRecord(
    TRAVEL_CACHE_DOMAINS.SERVICE_CATEGORIES,
    `${TRAVEL_API}/service-categories`,
    data
  );

export const updateTravelServiceCategory = (id, data) =>
  updateRecord(
    TRAVEL_CACHE_DOMAINS.SERVICE_CATEGORIES,
    `${TRAVEL_API}/service-categories/${id}`,
    data
  );

export const updateTravelServiceCategoryStatus = (id, isActive) =>
  updateStatus(
    TRAVEL_CACHE_DOMAINS.SERVICE_CATEGORIES,
    `${TRAVEL_API}/service-categories/${id}/status`,
    isActive
  );

export const deleteTravelServiceCategory = (id, options = {}) =>
  deleteRecord(
    TRAVEL_CACHE_DOMAINS.SERVICE_CATEGORIES,
    `${TRAVEL_API}/service-categories/${id}`,
    {
      ...options,
      recordId: id,
    }
  );

export const fetchTravelServices = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.SERVICES,
    `${TRAVEL_API}/services`,
    { status: 'all', limit: 500, ...params },
    options
  );

export const createTravelService = (data) =>
  createRecord(TRAVEL_CACHE_DOMAINS.SERVICES, `${TRAVEL_API}/services`, data);

export const updateTravelService = (id, data) =>
  updateRecord(TRAVEL_CACHE_DOMAINS.SERVICES, `${TRAVEL_API}/services/${id}`, data);

export const updateTravelServiceStatus = (id, isActive) =>
  updateStatus(TRAVEL_CACHE_DOMAINS.SERVICES, `${TRAVEL_API}/services/${id}/status`, isActive);

export const deleteTravelService = (id, options = {}) =>
  deleteRecord(TRAVEL_CACHE_DOMAINS.SERVICES, `${TRAVEL_API}/services/${id}`, {
    ...options,
    recordId: id,
  });

export const fetchTravelHotels = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.HOTELS,
    `${TRAVEL_API}/hotels`,
    { status: 'all', limit: 500, ...params },
    options
  );

export const createTravelHotel = (data) =>
  createRecord(TRAVEL_CACHE_DOMAINS.HOTELS, `${TRAVEL_API}/hotels`, data);

export const updateTravelHotel = (id, data) =>
  updateRecord(TRAVEL_CACHE_DOMAINS.HOTELS, `${TRAVEL_API}/hotels/${id}`, data);

export const updateTravelHotelStatus = (id, isActive) =>
  updateStatus(TRAVEL_CACHE_DOMAINS.HOTELS, `${TRAVEL_API}/hotels/${id}/status`, isActive);

export const deleteTravelHotel = (id, options = {}) =>
  deleteRecord(TRAVEL_CACHE_DOMAINS.HOTELS, `${TRAVEL_API}/hotels/${id}`, {
    ...options,
    recordId: id,
  });

export const fetchTravelCities = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.CITIES,
    `${TRAVEL_API}/cities`,
    { status: 'all', limit: 500, ...params },
    options
  );

export const createTravelCity = (data) =>
  createRecord(TRAVEL_CACHE_DOMAINS.CITIES, `${TRAVEL_API}/cities`, data);

export const updateTravelCity = (id, data) =>
  updateRecord(TRAVEL_CACHE_DOMAINS.CITIES, `${TRAVEL_API}/cities/${id}`, data);

export const updateTravelCityStatus = (id, isActive) =>
  updateStatus(TRAVEL_CACHE_DOMAINS.CITIES, `${TRAVEL_API}/cities/${id}/status`, isActive);

export const deleteTravelCity = (id, options = {}) =>
  deleteRecord(TRAVEL_CACHE_DOMAINS.CITIES, `${TRAVEL_API}/cities/${id}`, {
    ...options,
    recordId: id,
  });

export const fetchTravelAirlines = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.AIRLINES,
    `${TRAVEL_API}/airlines`,
    { status: 'all', limit: 500, ...params },
    options
  );

export const createTravelAirline = (data) =>
  createRecord(TRAVEL_CACHE_DOMAINS.AIRLINES, `${TRAVEL_API}/airlines`, data);

export const updateTravelAirline = (id, data) =>
  updateRecord(TRAVEL_CACHE_DOMAINS.AIRLINES, `${TRAVEL_API}/airlines/${id}`, data);

export const updateTravelAirlineStatus = (id, isActive) =>
  updateStatus(TRAVEL_CACHE_DOMAINS.AIRLINES, `${TRAVEL_API}/airlines/${id}/status`, isActive);

export const deleteTravelAirline = (id, options = {}) =>
  deleteRecord(TRAVEL_CACHE_DOMAINS.AIRLINES, `${TRAVEL_API}/airlines/${id}`, {
    ...options,
    recordId: id,
  });

export const fetchTravelAirports = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.AIRPORTS,
    `${TRAVEL_API}/airports`,
    { status: 'all', limit: 800, ...params },
    options
  );

export const fetchTravelAirportById = async (id) =>
  (await axios.get(`${TRAVEL_API}/airports/${id}`, getConfig())).data;

export const createTravelAirport = (data) =>
  createRecord(TRAVEL_CACHE_DOMAINS.AIRPORTS, `${TRAVEL_API}/airports`, data);

export const updateTravelAirport = (id, data) =>
  updateRecord(TRAVEL_CACHE_DOMAINS.AIRPORTS, `${TRAVEL_API}/airports/${id}`, data);

export const updateTravelAirportStatus = (id, isActive) =>
  updateStatus(TRAVEL_CACHE_DOMAINS.AIRPORTS, `${TRAVEL_API}/airports/${id}/status`, isActive);

export const deleteTravelAirport = (id, options = {}) =>
  deleteRecord(TRAVEL_CACHE_DOMAINS.AIRPORTS, `${TRAVEL_API}/airports/${id}`, {
    ...options,
    recordId: id,
  });

export const fetchTravelVendors = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.VENDORS,
    `${SUPPLIER_API}/travel-vendors`,
    { status: 'active', limit: 500, includeBalance: 'true', ...params },
    options
  );

export const createTravelVendor = (data) =>
  createRecord(TRAVEL_CACHE_DOMAINS.VENDORS, `${SUPPLIER_API}/travel-vendors`, data).then(
    (record) => {
      clearTravelVendorFinancialCaches();
      return record;
    }
  );

export const updateTravelVendor = (id, data) =>
  updateRecord(TRAVEL_CACHE_DOMAINS.VENDORS, `${SUPPLIER_API}/travel-vendors/${id}`, data).then(
    (record) => {
      clearTravelVendorFinancialCaches();
      return record;
    }
  );

export const deleteTravelVendor = async (id, options = {}) => {
  const response = await axios.delete(
    `${SUPPLIER_API}/travel-vendors/${id}`,
    getConfig(normalizeParams(options))
  );

  removeCachedTravelRecord(TRAVEL_CACHE_DOMAINS.VENDORS, id);
  clearTravelVendorFinancialCaches();

  return response.data;
};

export const restoreTravelVendor = async (id) => {
  const response = await axios.post(`${SUPPLIER_API}/travel-vendors/${id}/restore`, {}, getConfig());

  if (response.data?.supplier?._id) {
    upsertCachedTravelRecord(TRAVEL_CACHE_DOMAINS.VENDORS, response.data.supplier);
  }

  clearTravelVendorFinancialCaches();

  return response.data;
};

export const convertTravelVendorToParty = async (id) => {
  const response = await axios.post(
    `${SUPPLIER_API}/travel-vendors/${id}/convert-to-party`,
    {},
    getConfig()
  );

  removeCachedTravelRecord(TRAVEL_CACHE_DOMAINS.VENDORS, id);
  clearTravelVendorFinancialCaches();
  clearTravelPartyFinancialCaches();

  return response.data;
};

export const fetchTravelCustomers = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.TRAVEL_CUSTOMERS,
    `${CUSTOMER_API}/travel-options`,
    { status: 'active', limit: 500, includeBalance: 'true', ...params },
    options
  );

export const createTravelCustomer = async (data) => {
  const response = await axios.post(`${CUSTOMER_API}/travel-quick-add`, data, getConfig());

  if (response.data?._id) {
    upsertCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_CUSTOMERS, response.data);
  }

  clearTravelCustomerFinancialCaches();

  return response.data;
};

export const updateTravelCustomer = async (id, data) => {
  const response = await axios.put(`${CUSTOMER_API}/travel-options/${id}`, data, getConfig());

  if (response.data?._id) {
    upsertCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_CUSTOMERS, response.data);
  }

  clearTravelCustomerFinancialCaches();

  return response.data;
};

export const deleteTravelCustomer = async (id, options = {}) => {
  const response = await axios.delete(
    `${CUSTOMER_API}/travel-options/${id}`,
    getConfig(normalizeParams(options))
  );

  removeCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_CUSTOMERS, id);
  clearTravelCustomerFinancialCaches();

  return response.data;
};

export const restoreTravelCustomer = async (id) => {
  const response = await axios.post(`${CUSTOMER_API}/travel-options/${id}/restore`, {}, getConfig());

  if (response.data?.customer?._id) {
    upsertCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_CUSTOMERS, response.data.customer);
  }

  clearTravelCustomerFinancialCaches();

  return response.data;
};

export const convertTravelCustomerToParty = async (id) => {
  const response = await axios.post(
    `${CUSTOMER_API}/travel-options/${id}/convert-to-party`,
    {},
    getConfig()
  );

  removeCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_CUSTOMERS, id);
  clearTravelCustomerFinancialCaches();
  clearTravelPartyFinancialCaches();

  return response.data;
};

export const fetchTravelParties = (params = {}, options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES,
    `${TRAVEL_API}/parties`,
    { status: 'active', limit: 500, includeBalance: 'true', ...params },
    options
  );

export const fetchTravelPartyById = async (id) => {
  const response = await axios.get(`${TRAVEL_API}/parties/${id}`, getConfig());
  return response.data;
};

export const createTravelParty = async (data) => {
  const response = await axios.post(
    `${TRAVEL_API}/parties`,
    { ...data, moduleScope: 'travel' },
    getConfig()
  );

  if (response.data?._id) {
    upsertCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES, response.data);
  }

  clearTravelPartyFinancialCaches();

  return response.data;
};

export const updateTravelParty = async (id, data) => {
  const response = await axios.put(
    `${TRAVEL_API}/parties/${id}`,
    { ...data, moduleScope: 'travel' },
    getConfig()
  );

  if (response.data?._id) {
    upsertCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES, response.data);
  }

  clearTravelPartyFinancialCaches();

  return response.data;
};

export const deleteTravelParty = async (id, options = {}) => {
  const response = await axios.delete(
    `${TRAVEL_API}/parties/${id}`,
    getConfig(normalizeParams(options))
  );

  removeCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES, id);
  clearTravelPartyFinancialCaches();

  return response.data;
};

export const restoreTravelParty = async (id) => {
  const response = await axios.post(`${TRAVEL_API}/parties/${id}/restore`, {}, getConfig());

  if (response.data?.party?._id) {
    upsertCachedTravelRecord(TRAVEL_CACHE_DOMAINS.TRAVEL_PARTIES, response.data.party);
  }

  clearTravelPartyFinancialCaches();

  return response.data;
};

export const mergeTravelParties = async (payload = {}) => {
  const response = await axios.post(`${TRAVEL_API}/parties/merge/confirm`, payload, getConfig());

  clearTravelPartyFinancialCaches();

  return response.data;
};

export const fetchTravelBookings = fetchBookingList;

export const fetchTravelPurchaseInvoices = async (params = {}) => {
  const response = await axios.get(
    `${TRAVEL_API}/purchase-invoices`,
    getConfig(normalizeParams(params))
  );
  const payload = response.data || {};
  const rows = Array.isArray(payload.data) ? payload.data : [];

  return {
    data: rows,
    total: Number(payload.total || rows.length),
    page: Number(payload.page || 1),
    limit: Number(payload.limit || 50),
  };
};

export const fetchTravelBookingById = async (id) => {
  const response = await axios.get(`${TRAVEL_API}/bookings/${id}`, getConfig());

  return response.data;
};

const invoicePriceQuery = (priceMode) => ['total', 'services'].includes(priceMode) ? `?priceMode=${priceMode}` : '';
export const getTravelBookingPreviewUrl = (id, priceMode) => `${TRAVEL_API}/print/bookings/${id}/preview${invoicePriceQuery(priceMode)}`;

export const fetchTravelPrintBranding = async () => {
  const response = await axios.get(`${TRAVEL_API}/print/branding`, {
    ...getConfig(),
    params: { output: 'print' },
  });

  return response.data;
};

export const getTravelBookingPrintUrl = (id, priceMode) => `${TRAVEL_API}/print/bookings/${id}/print${invoicePriceQuery(priceMode)}`;

export const getTravelBookingPdfUrl = (id, priceMode) => `${TRAVEL_API}/print/bookings/${id}/pdf${invoicePriceQuery(priceMode)}`;

const VOUCHER_API = `${TRAVEL_API}/umrah-vouchers`;
export const fetchVoucherProfiles = async () => (await axios.get(`${VOUCHER_API}/profiles`, getConfig())).data;
export const saveVoucherProfile = async (data) => (await axios.put(`${VOUCHER_API}/profiles`, data, getConfig())).data;
export const fetchBookingVouchers = async (id) => (await axios.get(`${VOUCHER_API}/bookings/${id}`, getConfig())).data;
export const issueBookingVoucher = async (id, expectedRevision) =>
  (await axios.post(`${VOUCHER_API}/bookings/${id}`, { expectedRevision }, getConfig())).data;
export const revokeBookingVoucher = async (id, revision) =>
  (await axios.post(`${VOUCHER_API}/bookings/${id}/revoke`, { revision }, getConfig())).data;
export const getBookingVoucherUrl = (id, type, revision, kind) => {
  const params = new URLSearchParams();
  if (revision != null) params.set('revision', revision);
  if (kind === 'general') params.set('kind', kind);
  return `${VOUCHER_API}/bookings/${id}/${type}${params.size ? `?${params}` : ''}`;
};
export const getLiveBookingVoucherUrl = (id, kind) => {
  const params = new URLSearchParams();
  if (id) params.set('live', '1');
  if (kind === 'general') params.set('kind', kind);
  const path = id ? `/bookings/${id}/preview` : '/preview';
  return `${VOUCHER_API}${path}${params.size ? `?${params}` : ''}`;
};

export const getTravelReceivePaymentPrintUrl = (id) =>
  `${TRAVEL_API}/print/payments/received/${id}/print`;

export const getTravelReceivePaymentPreviewUrl = (id) =>
  `${TRAVEL_API}/print/payments/received/${id}/preview`;

export const getTravelReceivePaymentPdfUrl = (id) =>
  `${TRAVEL_API}/print/payments/received/${id}/pdf`;

export const getTravelVendorPaymentPrintUrl = (id) =>
  `${TRAVEL_API}/print/payments/vendors/${id}/print`;

export const getTravelVendorPaymentPreviewUrl = (id) =>
  `${TRAVEL_API}/print/payments/vendors/${id}/preview`;

export const getTravelVendorPaymentPdfUrl = (id) =>
  `${TRAVEL_API}/print/payments/vendors/${id}/pdf`;

export const getTravelRefundPreviewUrl = (id) => `${TRAVEL_API}/print/refunds/${id}/preview`;

export const getTravelRefundPrintUrl = (id) => `${TRAVEL_API}/print/refunds/${id}/print`;

export const getTravelRefundPdfUrl = (id) => `${TRAVEL_API}/print/refunds/${id}/pdf`;

export const getTravelVendorReturnPreviewUrl = (id) =>
  `${TRAVEL_API}/print/vendor-returns/${id}/preview`;

export const getTravelVendorReturnPrintUrl = (id) =>
  `${TRAVEL_API}/print/vendor-returns/${id}/print`;

export const getTravelVendorReturnPdfUrl = (id) =>
  `${TRAVEL_API}/print/vendor-returns/${id}/pdf`;

export const createTravelBooking = async (data) => {
  const response = await axios.post(`${TRAVEL_API}/bookings`, prepareUploadPayload(data), getConfig());
  clearTravelBookingFinancialCaches();

  return response.data;
};

export const updateTravelBooking = async (id, data) => {
  const response = await axios.put(`${TRAVEL_API}/bookings/${id}`, prepareUploadPayload(data), getConfig());
  clearTravelBookingFinancialCaches();

  return response.data;
};

export const updateTravelBookingStatus = async (id, status, note = '') => {
  const response = await axios.patch(`${TRAVEL_API}/bookings/${id}/status`, { status, note }, getConfig());
  clearTravelBookingFinancialCaches();

  return response.data;
};

export const cancelTravelBooking = async (id, note = '') => {
  const response = await axios.patch(`${TRAVEL_API}/bookings/${id}/cancel`, { note }, getConfig());
  clearTravelBookingFinancialCaches();

  return response.data;
};

export const deleteTravelBooking = async (id, options = {}) => {
  const response = await axios.delete(
    `${TRAVEL_API}/bookings/${id}`,
    getConfig(normalizeParams(options))
  );
  clearTravelBookingFinancialCaches();

  return response.data;
};

export const deleteTravelInvoicePayment = async (bookingId, journalId) => {
  const response = await axios.delete(
    `${TRAVEL_API}/bookings/${bookingId}/payments/${journalId}`,
    getConfig()
  );
  clearTravelCustomerFinancialCaches();
  clearTravelVendorFinancialCaches();
  return response.data;
};

export const voidTravelBooking = async (id, data = {}) => {
  const response = await axios.post(`${TRAVEL_API}/bookings/${id}/void`, data, getConfig());
  clearTravelBookingFinancialCaches();

  return response.data;
};

export const fetchTravelPaymentAccounts = (options = {}) =>
  fetchList(
    TRAVEL_CACHE_DOMAINS.PAYMENT_ACCOUNTS,
    `${TRAVEL_API}/bookings/payment-accounts`,
    {},
    options
  );

export const fetchTravelRefundableInvoices = async (params = {}) => {
  const response = await axios.get(
    `${TRAVEL_API}/refunds/refundable-invoices`,
    getConfig(normalizeParams(params))
  );

  return Array.isArray(response.data) ? response.data : [];
};

export const fetchTravelRefunds = async (params = {}) => {
  const response = await axios.get(`${TRAVEL_API}/refunds`, getConfig(normalizeParams(params)));
  const payload = response.data || {};
  const refunds = Array.isArray(payload.data) ? payload.data : [];

  return {
    data: refunds,
    total: Number(payload.total || refunds.length),
    page: Number(payload.page || 1),
    limit: Number(payload.limit || 50),
  };
};

export const fetchTravelRefundById = async (id) => {
  const response = await axios.get(`${TRAVEL_API}/refunds/${id}`, getConfig());

  return response.data;
};

export const createTravelRefund = async (data) => {
  const response = await axios.post(`${TRAVEL_API}/refunds`, prepareUploadPayload(data), getConfig());
  clearTravelRefundFinancialCaches();

  return response.data;
};

export const deleteTravelRefund = async (id, options = {}) => {
  const response = await axios.delete(
    `${TRAVEL_API}/refunds/${id}`,
    getConfig(normalizeParams(options))
  );
  clearTravelRefundFinancialCaches();

  return response.data;
};

export const createTravelReceivePayment = async (data) => {
  const response = await axios.post(`${TRAVEL_API}/payments/receive`, data, getConfig());
  clearTravelCustomerFinancialCaches();

  return response.data;
};

export const fetchTravelReceivePayment = async (id) => {
  const response = await axios.get(`${TRAVEL_API}/payments/received/${id}`, getConfig());
  return response.data;
};

export const updateTravelReceivePayment = async (id, data) => {
  const response = await axios.put(`${TRAVEL_API}/payments/received/${id}`, data, getConfig());
  clearTravelCustomerFinancialCaches();
  return response.data;
};

export const fetchTravelReceivePayments = async (params = {}) => {
  const response = await axios.get(
    `${TRAVEL_API}/payments/received`,
    getConfig(normalizeParams(params))
  );
  const payload = response.data || {};
  const records = Array.isArray(payload.data) ? payload.data : [];

  return {
    data: records,
    total: Number(payload.total || records.length),
    page: Number(payload.page || 1),
    limit: Number(payload.limit || 50),
  };
};

export const deleteTravelReceivePayment = async (id, options = {}) => {
  const response = await axios.delete(
    `${TRAVEL_API}/payments/received/${id}`,
    getConfig(normalizeParams(options))
  );
  clearTravelCustomerFinancialCaches();

  return response.data;
};

export const createTravelVendorPayment = async (data) => {
  const response = await axios.post(`${TRAVEL_API}/payments/vendor`, data, getConfig());
  clearTravelVendorFinancialCaches();

  return response.data;
};

export const fetchTravelVendorPayment = async (id) => {
  const response = await axios.get(`${TRAVEL_API}/payments/vendors/${id}`, getConfig());
  return response.data;
};

export const updateTravelVendorPayment = async (id, data) => {
  const response = await axios.put(`${TRAVEL_API}/payments/vendors/${id}`, data, getConfig());
  clearTravelVendorFinancialCaches();
  return response.data;
};

export const fetchTravelVendorPayments = async (params = {}) => {
  const response = await axios.get(
    `${TRAVEL_API}/payments/vendors`,
    getConfig(normalizeParams(params))
  );
  const payload = response.data || {};
  const records = Array.isArray(payload.data) ? payload.data : [];

  return {
    data: records,
    total: Number(payload.total || records.length),
    page: Number(payload.page || 1),
    limit: Number(payload.limit || 50),
  };
};

export const deleteTravelVendorPayment = async (id, options = {}) => {
  const response = await axios.delete(
    `${TRAVEL_API}/payments/vendors/${id}`,
    getConfig(normalizeParams(options))
  );
  clearTravelVendorFinancialCaches();

  return response.data;
};

export const fetchTravelRefundOutstandingSummary = async () => {
  const response = await axios.get(`${TRAVEL_API}/payments/refunds/outstanding-summary`, getConfig());
  return response.data || { customers: [], vendors: [] };
};

export const fetchOutstandingCustomerRefunds = async (params = {}) => {
  const response = await axios.get(
    `${TRAVEL_API}/payments/customer-refunds`,
    getConfig(normalizeParams(params))
  );
  return Array.isArray(response.data) ? response.data : [];
};

export const createTravelCustomerRefundPayment = async (refundId, data) => {
  const response = await axios.post(
    `${TRAVEL_API}/payments/customer-refunds/${refundId}`,
    data,
    getConfig()
  );
  clearTravelRefundFinancialCaches();
  return response.data;
};

export const fetchTravelCustomerRefundPaymentHistory = async (refundId) => {
  const response = await axios.get(
    `${TRAVEL_API}/payments/customer-refunds/${refundId}/history`,
    getConfig()
  );
  return Array.isArray(response.data) ? response.data : [];
};

export const reverseTravelCustomerRefundPayment = async (refundId, journalId) => {
  const response = await axios.delete(
    `${TRAVEL_API}/payments/customer-refunds/${refundId}/${journalId}`,
    getConfig()
  );
  clearTravelRefundFinancialCaches();
  return response.data;
};

export const fetchOutstandingVendorRefundSources = async (params = {}) => {
  const response = await axios.get(
    `${TRAVEL_API}/payments/vendor-refunds`,
    getConfig(normalizeParams(params))
  );
  return Array.isArray(response.data) ? response.data : [];
};

export const createTravelVendorRefundReceipt = async (sourceType, sourceId, data) => {
  const response = await axios.post(
    `${TRAVEL_API}/payments/vendor-refunds/${sourceType}/${sourceId}`,
    data,
    getConfig()
  );
  clearTravelRefundFinancialCaches();
  clearTravelVendorReturnFinancialCaches();
  return response.data;
};

export const fetchTravelVendorRefundReceiptHistory = async (
  sourceType,
  sourceId,
  params = {}
) => {
  const response = await axios.get(
    `${TRAVEL_API}/payments/vendor-refunds/${sourceType}/${sourceId}/history`,
    getConfig(normalizeParams(params))
  );
  return Array.isArray(response.data) ? response.data : [];
};

export const reverseTravelVendorRefundReceipt = async (
  sourceType,
  sourceId,
  journalId
) => {
  const response = await axios.delete(
    `${TRAVEL_API}/payments/vendor-refunds/${sourceType}/${sourceId}/${journalId}`,
    getConfig()
  );
  clearTravelRefundFinancialCaches();
  clearTravelVendorReturnFinancialCaches();
  return response.data;
};

export const fetchTravelVendorReturnInvoices = async (params = {}) => {
  const response = await axios.get(
    `${TRAVEL_API}/vendor-returns/eligible-invoices`,
    getConfig(normalizeParams(params))
  );

  return Array.isArray(response.data) ? response.data : [];
};

export const fetchTravelVendorReturns = async (params = {}, options = {}) => {
  const safeParams = normalizeParams(params);
  const cacheable = Object.keys(safeParams).length === 0;

  if (!options.forceRefresh && cacheable && hasTravelCache(TRAVEL_CACHE_DOMAINS.VENDOR_RETURNS)) {
    const cached = getCachedTravelRecords(TRAVEL_CACHE_DOMAINS.VENDOR_RETURNS);

    return {
      data: cached,
      total: cached.length,
      page: 1,
      limit: 50,
    };
  }

  const response = await axios.get(`${TRAVEL_API}/vendor-returns`, getConfig(safeParams));
  const payload = response.data || {};
  const records = Array.isArray(payload.data) ? payload.data : [];

  if (cacheable) {
    setCachedTravelRecords(TRAVEL_CACHE_DOMAINS.VENDOR_RETURNS, records);
  }

  return {
    data: records,
    total: Number(payload.total || records.length),
    page: Number(payload.page || 1),
    limit: Number(payload.limit || 50),
  };
};

export const fetchTravelVendorReturnById = async (id) => {
  const response = await axios.get(`${TRAVEL_API}/vendor-returns/${id}`, getConfig());

  return response.data;
};

export const createTravelVendorReturn = async (data) => {
  const response = await axios.post(
    `${TRAVEL_API}/vendor-returns`,
    prepareUploadPayload(data),
    getConfig()
  );
  clearTravelVendorReturnFinancialCaches();

  return response.data;
};

export const deleteTravelVendorReturn = async (id, options = {}) => {
  const response = await axios.delete(
    `${TRAVEL_API}/vendor-returns/${id}`,
    getConfig(normalizeParams(options))
  );
  clearTravelVendorReturnFinancialCaches();

  return response.data;
};

let dashboardRequestVersion = 0;
let activeDashboardRequest;
export const fetchTravelDashboardSummary = async (options = {}) => {
  const { forceRefresh } = options;
  const token = localStorage.getItem('token');
  if (activeDashboardRequest?.token === token && (!forceRefresh || activeDashboardRequest.forceRefresh)) {
    return activeDashboardRequest.promise;
  }
  if (!forceRefresh && hasFreshTravelDashboardCache()) {
    return getCachedTravelRecords(TRAVEL_CACHE_DOMAINS.DASHBOARD)[0] || null;
  }

  const version = ++dashboardRequestVersion;
  const promise = axios.get(
    `${TRAVEL_API}/dashboard-summary`,
    getConfig(forceRefresh ? { refresh: 'true' } : {})
  ).then(({ data }) => {
    if (!isValidTravelDashboardSummary(data)) throw new Error('Travel dashboard response is incomplete');
    if (version === dashboardRequestVersion && token === localStorage.getItem('token')) {
      setCachedTravelRecords(TRAVEL_CACHE_DOMAINS.DASHBOARD, [data]);
    }
    return data;
  }).finally(() => {
    if (activeDashboardRequest?.promise === promise) activeDashboardRequest = undefined;
  });
  activeDashboardRequest = { token, forceRefresh, promise };
  return promise;
};

export const fetchTravelReportSummary = async (params = {}, options = {}) => {
  const safeParams = normalizeParams(params);
  const cacheDomain = getTravelReportCacheDomain(safeParams);

  if (
    !options.forceRefresh &&
    hasTravelCache(cacheDomain, {
      maxAgeMs: TRAVEL_REPORT_CACHE_MAX_AGE_MS,
    })
  ) {
    return getCachedTravelRecords(cacheDomain)[0] || null;
  }

  const response = await axios.get(
    `${TRAVEL_API}/reports/summary`,
    getConfig({
      ...safeParams,
      ...(options.forceRefresh ? { refresh: 'true' } : {}),
    })
  );

  setCachedTravelRecords(cacheDomain, response.data ? [response.data] : []);

  return response.data;
};

export const fetchTravelCurrencySettings = (options = {}) =>
  fetchReferenceRecord(
    TRAVEL_CACHE_DOMAINS.CURRENCY_SETTINGS,
    `${TRAVEL_API}/currency-settings`,
    options
  );

export const updateTravelCurrencySettings = (data) =>
  updateReferenceRecord(
    TRAVEL_CACHE_DOMAINS.CURRENCY_SETTINGS,
    `${TRAVEL_API}/currency-settings`,
    data
  );

export const updateTravelCurrencyDefaultRate = async (currency, side, rateToBase) => {
  const response = await axios.patch(
    `${TRAVEL_API}/currency-settings/rates/${encodeURIComponent(currency)}`,
    { side, rateToBase },
    getConfig()
  );
  setCachedTravelRecords(TRAVEL_CACHE_DOMAINS.CURRENCY_SETTINGS, [response.data]);
  return response.data;
};
