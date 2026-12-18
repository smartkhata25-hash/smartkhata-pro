import axios from 'axios';
import purchaseInvoiceService from './purchaseInvoiceService';

jest.mock('axios', () => ({ post: jest.fn(), get: jest.fn() }));

const form = (billNo = 'SUP-1') => {
  const data = new FormData();
  data.append('billNo', billNo);
  data.append('items', '[]');
  return data;
};

const makeReceipt = { data: { success: true, data: { _id: 'one-invoice' } } };

beforeAll(() => {
  const { webcrypto } = require('node:crypto');
  const { TextEncoder } = require('node:util');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  globalThis.TextEncoder = TextEncoder;
});

beforeEach(() => {
  jest.resetAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  localStorage.setItem('userId', expect.getState().currentTestName);
});

test('shares one in-flight save and sends a new key only for the next save', async () => {
  axios.post.mockResolvedValue(makeReceipt);
  const data = form();
  const first = purchaseInvoiceService.addPurchaseInvoice(data);
  const repeated = purchaseInvoiceService.addPurchaseInvoice(data);
  expect(repeated).toBe(first);
  await expect(purchaseInvoiceService.addPurchaseInvoice(form('other'))).rejects.toThrow('in progress');
  await first;
  expect(axios.post).toHaveBeenCalledTimes(1);
  await purchaseInvoiceService.addPurchaseInvoice(data);
  expect(axios.post.mock.calls[0][2].headers['Idempotency-Key'])
    .not.toEqual(axios.post.mock.calls[1][2].headers['Idempotency-Key']);
});

test('keeps the same key across timeout and retry with newly constructed form data', async () => {
  axios.post.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(makeReceipt);
  await expect(purchaseInvoiceService.addPurchaseInvoice(form())).rejects.toThrow('could not be confirmed');
  expect(sessionStorage.length).toBe(1);
  await expect(purchaseInvoiceService.addPurchaseInvoice(form())).resolves.toEqual(makeReceipt.data);
  expect(axios.post.mock.calls[0][2].headers['Idempotency-Key'])
    .toEqual(axios.post.mock.calls[1][2].headers['Idempotency-Key']);
  expect(sessionStorage.length).toBe(0);
});

test('checks an unresolved receipt before an edited submission and does not send a second post', async () => {
  axios.post.mockRejectedValueOnce(new Error('timeout'));
  axios.get.mockResolvedValueOnce(makeReceipt);
  await expect(purchaseInvoiceService.addPurchaseInvoice(form())).rejects.toThrow('could not be confirmed');
  await expect(purchaseInvoiceService.addPurchaseInvoice(form('edited'))).rejects.toThrow('previous purchase was saved');
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(axios.get.mock.calls[0][1].headers['Idempotency-Key'])
    .toEqual(axios.post.mock.calls[0][2].headers['Idempotency-Key']);
  expect(sessionStorage.length).toBe(0);
});
