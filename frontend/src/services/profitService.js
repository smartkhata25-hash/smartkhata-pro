import axios from 'axios';
import { joinTradingRequest, loadProfitSummaryData } from './tradingLedgerCache';

const API_URL = `${process.env.REACT_APP_API_BASE_URL}/api/profit`;

const getConfig = (params = undefined) => ({
  headers: {
    Authorization: `Bearer ${localStorage.getItem('token')}`,
  },
  ...(params ? { params } : {}),
});

const cleanParams = (params = {}) => {
  const cleaned = {};

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      cleaned[key] = value;
    }
  });

  return cleaned;
};

const loadReport = (path, params) => {
  const filters = cleanParams(params);
  return joinTradingRequest('profit/' + path, filters,
    () => axios.get(`${API_URL}/${path}`, getConfig(filters)).then(({ data }) => data));
};

export const getProfitSummary = (params = {}) => loadProfitSummaryData(cleanParams(params));
export const getSalesBreakdown = (params = {}) => loadReport('sales-breakdown', params);
export const getExpenseBreakdown = (params = {}) => loadReport('expense-breakdown', params);
export const getCogsBreakdown = (params = {}) => loadReport('cogs-breakdown', params);
export const getProductProfitability = (params = {}) => loadReport('product-profitability', params);

const profitService = {
  getProfitSummary,
  getSalesBreakdown,
  getExpenseBreakdown,
  getCogsBreakdown,
  getProductProfitability,
};

export default profitService;
