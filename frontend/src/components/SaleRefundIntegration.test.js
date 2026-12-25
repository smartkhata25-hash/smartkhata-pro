/* eslint-disable testing-library/no-unnecessary-act, testing-library/prefer-find-by, testing-library/await-async-query */
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import InvoiceForm from './InvoiceForm';

const mockCalls = { updated: [], navigated: [], fetched: [], downloads: [], optionFetches: 0 };
const mockSaved = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', billNo: 'INV-77', customerName: 'Ali', customerPhone: '', customerId: 'c1', paidAmount: 0, totalAmount: 100,
  paymentType: 'credit', invoiceDate: '2026-12-18', invoiceTime: '10:00',
  items: [{ productId: { _id: 'p1', name: 'Rice' }, quantity: 1, price: 100, total: 100 }] };
let mockUpdate = async () => ({});
let mockSlowOptions = null;
const mockNavigate = (to) => { mockCalls.navigated.push(to); };

jest.mock('react-router-dom', () => ({
  useParams: () => ({}), useLocation: () => ({ pathname: '/create-sale', search: '?invoiceId=aaaaaaaaaaaaaaaaaaaaaaaa', state: null }),
  useNavigate: () => mockNavigate,
}), { virtual: true });
jest.mock('../utils/permissionHelper', () => ({ hasPermission: p => p !== "sales.delete" }));
jest.mock('./InvoiceTable', () => () => null);
jest.mock('./QuotationDrawer', () => () => null);
jest.mock('./InvoiceSearchModal', () => () => null);
jest.mock('./CustomerForm', () => () => null);
jest.mock('../services/printSettingService', () => ({
  getPrintSettings: async () => ({ sales: { settings: {}, header: {}, layout: {} } }),
  updatePrintSettings: async () => ({}),
  resetPrintSettings: async () => ({}),
}));
jest.mock('../services/salesService', () => ({
  createInvoice: async () => ({ invoice: { _id: 'new1', billNo: 'INV-78' } }),
  updateInvoice: (...args) => { mockCalls.updated.push(args); return mockUpdate(); },
  deleteInvoice: async () => ({}),
  getInvoiceById: async () => mockSaved,
  navigateInvoice: async () => ({}),
  getLastInvoiceNo: async () => 'INV-76',
}));
jest.mock('../services/customerLedgerService', () => ({ getCustomerBalance: async () => ({ balance: 0 }) }));
jest.mock('../services/partyLedgerService', () => ({ getPartyBalance: async () => ({ balance: 0 }) }));
jest.mock('../services/quotationService', () => ({
  createQuotation: async () => ({}), deleteQuotation: async () => ({}), getQuotationById: async () => ({}),
  getQuotations: async () => [], updateQuotation: async () => ({}),
}));
jest.mock('../services/invoiceFormOptionsService', () => ({
  fetchInvoiceFormOptions: () => {
    mockCalls.optionFetches += 1;
    return mockSlowOptions || Promise.resolve({ customers: [], parties: [], products: [], paymentAccounts: [] });
  },
  getCachedInvoiceFormOptions: () => null,
  invalidateInvoiceFormOptionsSections: () => {},
}));
jest.mock('../offline/tradingData', () => ({
  localInvoiceOptions: async () => ({}), localNextNumber: async () => '',
  saveLocalInvoice: async () => ({}), tradingLocal: async () => new Uint8Array([37]),
  useTradingLocal: () => null, useInvoiceCorrection: () => ({ draft: null, id: null }),
  submitInvoiceCorrection: async () => {}, InvoiceCorrectionNotice: () => null,
  useLocalInvoicePreview: () => ({ open: async () => {}, modal: null }),
}));

beforeEach(() => {
  Object.assign(mockCalls, { updated: [], navigated: [], fetched: [], downloads: [], optionFetches: 0 });
  mockUpdate = async () => ({});
  mockSlowOptions = null;
  localStorage.setItem('token', 't');
  localStorage.setItem('lang', 'en');
  window.alert = () => {};
  window.URL.createObjectURL = () => 'blob:x';
  window.URL.revokeObjectURL = () => {};
  global.fetch = async (url) => {
    mockCalls.fetched.push(String(url));
    return { ok: true, blob: async () => new Blob(['%PDF'], { type: 'application/pdf' }) };
  };
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { mockCalls.downloads.push(this.download); });
});
afterEach(() => { jest.restoreAllMocks(); });


import RefundInvoiceForm from './RefundInvoiceForm';
import { getSaleRefundSource, createRefund } from '../services/refundService';
import { loadState } from '../utils/pageState';
import { t } from '../i18n/i18n';
jest.mock('../services/refundService', () => ({getSaleRefundSource: jest.fn(), createRefund: jest.fn()}));
jest.mock('../utils/pageState', () => ({loadState: jest.fn(), saveState: jest.fn(), clearState: jest.fn()}));
test('saved sale without delete permission', async () => {
  render(<InvoiceForm token="t" />);
  fireEvent.click(await screen.findByRole('button',{name:'Sale Refund'}));
  expect(mockCalls.navigated).toContain('/refunds/new?originalInvoiceId='+mockSaved._id);
});
test('direct source loads remaining stock once without saving', async () => {
  getSaleRefundSource.mockResolvedValue({...mockSaved, revision:'v', remainingAmount:60,
    items:[{productId:'p1', name:'Rice', quantity:6,price:10,total:60,unit:'kg'}]});
  render(<RefundInvoiceForm token="t" sourceId={mockSaved._id} />);
  await screen.findByDisplayValue('6');
  expect(screen.getByDisplayValue('Ali')).toBeTruthy();
  expect(getSaleRefundSource).toHaveBeenCalledTimes(1);
  expect(createRefund).not.toHaveBeenCalled();
});
test('draft cancellation', async () => {
  loadState.mockReturnValue({items:[{}]});
  jest.spyOn(window,'confirm').mockReturnValue(false);
  getSaleRefundSource.mockClear();
  render(<RefundInvoiceForm token="t" sourceId={mockSaved._id} />);
  await waitFor(()=>expect(window.confirm).toHaveBeenCalledWith(t('saleRefund.draft')));
  expect(getSaleRefundSource).not.toHaveBeenCalled();
});
