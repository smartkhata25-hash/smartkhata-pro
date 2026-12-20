/* eslint-disable testing-library/no-unnecessary-act, testing-library/prefer-find-by, testing-library/await-async-query */
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import ReceivePaymentForm from './ReceivePaymentForm';

const calls = { created: [], navigated: [], opened: [], fetched: [], localSaved: 0, localOpened: [] };
let mockLocal = null;
let mockCreate = async () => ({ data: { _id: 'saved-1', billNo: 'RCV-1045' } });
const mockNavigate = (to) => { calls.navigated.push(to); };
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate, useParams: () => ({}) }), { virtual: true });
jest.mock('../utils/permissionHelper', () => ({ hasPermission: () => true }));
jest.mock('../services/receivePaymentService', () => ({
  createReceivePayment: (...args) => { calls.created.push(args); return mockCreate(); },
  updateReceivePayment: async () => ({}),
  getReceivePaymentById: async () => ({}),
}));
jest.mock('../services/customerLedgerService', () => ({ getLedgerByCustomerAccount: async () => [], getCustomerBalance: async () => 0 }));
jest.mock('../services/partyLedgerService', () => ({ getPartyLedger: async () => [], getPartyBalance: async () => 0 }));
const options = { customers: [{ _id: 'c1', name: 'Ali' }], parties: [], paymentAccounts: [{ _id: 'hand', name: 'HANDCASH', category: 'cash' }] };
jest.mock('../services/invoiceFormOptionsService', () => ({ fetchInvoiceFormOptions: async () => options, getCachedInvoiceFormOptions: () => null }));
jest.mock('../offline/tradingData', () => ({
  InvoiceCorrectionNotice: () => null,
  localInvoiceOptions: async () => options,
  saveLocalSettlement: async () => { calls.localSaved += 1; return { source: { id: 'local-9', number: 'RCV-1046' } }; },
  settlementFormValues: () => ({}),
  submitSettlementCorrection: async () => {},
  tradingLocal: async () => new Uint8Array([37, 80, 68, 70]),
  useEntryCorrection: () => ({ draft: null, id: null }),
  useLocalInvoicePreview: () => ({ open: async (...args) => { calls.localOpened.push(args); } }),
  useTradingLocal: () => mockLocal,
}));

const popup = () => ({ document: { write: () => {}, open: () => {}, close: () => {} }, close: () => {} });

beforeEach(() => {
  mockLocal = null;
  mockCreate = async () => ({ data: { _id: 'saved-1', billNo: 'RCV-1045' } });
  Object.assign(calls, { created: [], navigated: [], opened: [], fetched: [], localSaved: 0, localOpened: [] });
  localStorage.setItem('token', 't');
  window.open = () => { const w = popup(); calls.opened.push(w); return w; };
  window.URL.createObjectURL = () => 'blob:x';
  window.URL.revokeObjectURL = () => {};
  window.alert = () => {};
  Object.defineProperty(window, 'crypto', { configurable: true, value: { getRandomValues: (array) => array.fill(7) } });
  global.fetch = async (url) => {
    calls.fetched.push(String(url));
    return String(url).includes('/pdf')
      ? { ok: true, headers: { get: () => 'attachment; filename=Receipt-RCV-1045.pdf' }, blob: async () => new Blob(['%PDF'], { type: 'application/pdf' }) }
      : { ok: true, text: async () => '<html>receipt</html>' };
  };
});

const pickCustomer = async () => {
  const input = await screen.findByRole('textbox', { name: '' }).catch(() => null);
  const field = input || screen.getAllByRole('textbox')[0];
  fireEvent.change(field, { target: { value: 'Al' } });
  fireEvent.click(await screen.findByText('Ali'));
};
const pdfButton = () => screen.getByText('PDF');
const printButton = () => screen.getByText('🖨');

test('PDF saves a new receipt exactly once and builds the PDF from the saved record, then returns to the Dashboard', async () => {
  render(<ReceivePaymentForm />);
  await pickCustomer();
  await act(async () => { fireEvent.click(pdfButton()); fireEvent.click(pdfButton()); });
  await waitFor(() => expect(calls.navigated).toEqual(['/dashboard']));
  expect(calls.created).toHaveLength(1);
  expect(calls.fetched).toHaveLength(1);
  expect(calls.fetched[0]).toMatch(/receive-payment\/saved-1\/pdf/);
});

test('Print saves once, prints the saved record and returns to the Dashboard', async () => {
  render(<ReceivePaymentForm />);
  await pickCustomer();
  await act(async () => { fireEvent.click(printButton()); });
  await waitFor(() => expect(calls.navigated).toEqual(['/dashboard']));
  expect(calls.created).toHaveLength(1);
  expect(calls.fetched[0]).toMatch(/receive-payment\/saved-1\/html/);
  expect(calls.fetched.join()).not.toMatch(/preview/);
});

test('if the output fails after saving, the saved receipt opens for a retry and nothing is saved again', async () => {
  global.fetch = async () => ({ ok: false, json: async () => ({ message: 'nope' }), text: async () => '' });
  render(<ReceivePaymentForm />);
  await pickCustomer();
  await act(async () => { fireEvent.click(pdfButton()); });
  await waitFor(() => expect(calls.navigated).toEqual(['/receive-payments/edit/saved-1']));
  expect(calls.created).toHaveLength(1);
});

test('a failed save never prints and the print window is closed', async () => {
  mockCreate = async () => { throw new Error('server down'); };
  render(<ReceivePaymentForm />);
  await pickCustomer();
  await act(async () => { fireEvent.click(printButton()); });
  await waitFor(() => expect(calls.created).toHaveLength(1));
  expect(calls.fetched).toHaveLength(0);
  expect(calls.navigated).toEqual([]);
});

test('offline Print saves once locally and opens the saved document for printing, returning to the Dashboard', async () => {
  mockLocal = {};
  render(<ReceivePaymentForm />);
  await pickCustomer();
  await act(async () => { fireEvent.click(printButton()); });
  await waitFor(() => expect(calls.localOpened).toHaveLength(1));
  expect(calls.localSaved).toBe(1);
  expect(calls.localOpened[0]).toEqual(['local-9', { autoPrint: true, returnTo: '/dashboard' }]);
  expect(calls.created).toHaveLength(0);
});
