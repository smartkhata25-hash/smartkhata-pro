/* eslint-disable testing-library/no-unnecessary-act, testing-library/prefer-find-by, testing-library/await-async-query */
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import InvoiceForm from './InvoiceForm';
import useBillBook from '../hooks/useBillBook';
import { t } from '../i18n/i18n';

jest.mock('../hooks/useBillBook', () => jest.fn());

const mockCalls = { updated: [], navigated: [], fetched: [], downloads: [], optionFetches: 0 };
const mockSaved = { _id: 'inv1', billNo: 'INV-77', customerName: 'Ali', customerPhone: '', customerId: '', paidAmount: 0, totalAmount: 100,
  paymentType: 'credit', invoiceDate: '2026-12-18', invoiceTime: '10:00',
  items: [{ productId: { _id: 'p1', name: 'Rice' }, quantity: 1, price: 100, total: 100 }] };
let mockUpdate = async () => ({});
let mockSlowOptions = null;
const mockNavigate = (to) => { mockCalls.navigated.push(to); };

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/create-sale', search: '?invoiceId=inv1', state: null }),
  useNavigate: () => mockNavigate,
}), { virtual: true });
jest.mock('../utils/permissionHelper', () => ({ hasPermission: () => true }));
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
  useBillBook.mockReturnValue({ value: false });
  localStorage.setItem('token', 't');
  localStorage.setItem('lang', 'ur');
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

const pdfButton = () => screen.getByText(/📄/);

test('PDF saves the invoice exactly once, then downloads the saved invoice by its number in the selected language', async () => {
  render(<InvoiceForm token="t" />);
  await waitFor(() => expect(screen.getByDisplayValue('INV-77')).toBeTruthy());
  await act(async () => { fireEvent.click(pdfButton()); fireEvent.click(pdfButton()); });
  await waitFor(() => expect(mockCalls.downloads).toEqual(['Invoice-INV-77.pdf']));
  expect(mockCalls.updated).toHaveLength(1);
  expect(mockCalls.updated[0][1].has('billBookNo')).toBe(false);
  expect(mockCalls.fetched).toHaveLength(1);
  expect(mockCalls.fetched[0]).toMatch(/\/api\/print\/sale-pdf\/inv1\?lang=ur$/);
  expect(mockCalls.navigated).toContain('/create-sale');
});

test('the saved invoice does not wait for the stock refresh', async () => {
  let release;
  mockSlowOptions = new Promise((resolve) => { release = resolve; });
  render(<InvoiceForm token="t" />);
  await waitFor(() => expect(screen.getByDisplayValue('INV-77')).toBeTruthy());
  await act(async () => { fireEvent.click(pdfButton()); });
  await waitFor(() => expect(mockCalls.downloads).toEqual(['Invoice-INV-77.pdf']));
  expect(mockCalls.optionFetches).toBeGreaterThan(1);
  await act(async () => { release({ customers: [], parties: [], products: [], paymentAccounts: [] }); });
});

test('if the PDF fails after saving, the saved invoice opens for a retry and is not saved again', async () => {
  global.fetch = async (url) => { mockCalls.fetched.push(String(url)); return { ok: false, blob: async () => new Blob([]) }; };
  render(<InvoiceForm token="t" />);
  await waitFor(() => expect(screen.getByDisplayValue('INV-77')).toBeTruthy());
  await act(async () => { fireEvent.click(pdfButton()); });
  await waitFor(() => expect(mockCalls.navigated).toContain('/print/sale/inv1'));
  expect(mockCalls.updated).toHaveLength(1);
  expect(mockCalls.downloads).toEqual([]);
});

test('book number stays text and does not replace the saved invoice identifier', async () => {
  useBillBook.mockReturnValue({ value: true });
  render(<InvoiceForm token="t" />);
  await screen.findByDisplayValue('INV-77');
  expect(t('book.label')).toBe('بل بک نمبر');
  fireEvent.change(screen.getByLabelText(t('book.label')), { target: { value: ' 00125 ' } });
  await act(async () => { fireEvent.click(pdfButton()); });
  await waitFor(() => expect(mockCalls.updated).toHaveLength(1));
  expect(mockCalls.updated[0][0]).toBe('inv1');
  expect(mockCalls.updated[0][1].get('billBookNo')).toBe('00125');
  expect(mockCalls.updated[0][1].has('billNo')).toBe(false);
});
