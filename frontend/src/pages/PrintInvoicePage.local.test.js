import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import PrintInvoicePage from './PrintInvoicePage';

const mockNavigate = jest.fn();
let mockState = {};
let mockParams = { type: 'local', id: 'doc-1' };
jest.mock('react-router-dom', () => ({
  useParams: () => mockParams,
  useLocation: () => ({ search: '', state: mockState }),
  useNavigate: () => mockNavigate,
}), { virtual: true });
jest.mock('../utils/documentShare', () => ({ sharePdfDocument: jest.fn() }));

const html = '<html><head><style>@page{size:A4}</style></head><body><div class="container"><div id="doc">Bill No: 1234</div><table><tr><td>1</td></tr></table></div></body></html>';

beforeEach(() => {
  mockParams = { type: 'local', id: 'doc-1' };
  jest.useFakeTimers();
  mockNavigate.mockClear();
  global.fetch = jest.fn();
  window.print = jest.fn();
  window.smartKhataTradingProvisional = { render: jest.fn(async () => ({ value: html })) };
});
afterEach(() => {
  jest.useRealTimers();
  delete window.smartKhataTradingProvisional;
});

test('an offline document previews through the shared print page without printing or contacting the server', async () => {
  mockState = { autoPrint: false, returnTo: '/create-sale' };
  render(<PrintInvoicePage />);
  await waitFor(() => expect(document.getElementById('doc').textContent).toBe('Bill No: 1234'));
  act(() => { jest.advanceTimersByTime(5000); });
  expect(window.print).not.toHaveBeenCalled();
  expect(window.smartKhataTradingProvisional.render).toHaveBeenCalledTimes(1);
  expect(window.smartKhataTradingProvisional.render.mock.calls[0].slice(0, 1)).toEqual(['doc-1']);
  expect(window.smartKhataTradingProvisional.render.mock.calls[0][2]).toBe('preview');
  expect(global.fetch).not.toHaveBeenCalled();
});

test('Print shows the document and opens exactly one print dialog, then returns to the form', async () => {
  mockState = { autoPrint: true, returnTo: '/create-sale' };
  render(<PrintInvoicePage />);
  await waitFor(() => expect(document.getElementById('doc')).not.toBeNull());
  act(() => { jest.advanceTimersByTime(5000); });
  expect(window.print).toHaveBeenCalledTimes(1);
  act(() => { window.dispatchEvent(new Event('afterprint')); });
  expect(mockNavigate).toHaveBeenCalledWith('/create-sale', { replace: true });
  expect(global.fetch).not.toHaveBeenCalled();
});

test('a document that cannot be opened shows an error and never prints', async () => {
  mockState = { autoPrint: true, returnTo: '/create-sale' };
  window.smartKhataTradingProvisional.render = jest.fn(async () => ({ error: 'DENIED' }));
  render(<PrintInvoicePage />);
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  act(() => { jest.advanceTimersByTime(5000); });
  expect(window.print).not.toHaveBeenCalled();
});

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => body });

test.each([
  ['a server error', reply(500, 'Failed to generate sale invoice HTML')],
  ['an empty reply', reply(200, '')],
  ['a successful reply that is not an invoice', reply(200, '{"message":"Failed"}')],
])('an online saved document never prints %s', async (_label, response) => {
  mockParams = { type: 'sale', id: 'saved-1' };
  mockState = { autoPrint: true, returnTo: '/create-sale' };
  global.fetch = jest.fn(async () => response);
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  render(<PrintInvoicePage />);
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  act(() => { jest.advanceTimersByTime(5000); });
  expect(window.print).not.toHaveBeenCalled();
  expect(document.getElementById('doc')).toBeNull();
  spy.mockRestore();
});

test('an online saved invoice loads once by its id and prints once', async () => {
  mockParams = { type: 'sale', id: 'saved-1' };
  mockState = { autoPrint: true, returnTo: '/create-sale' };
  global.fetch = jest.fn(async () => reply(200, html));
  render(<PrintInvoicePage />);
  await waitFor(() => expect(document.getElementById('doc')).not.toBeNull());
  act(() => { jest.advanceTimersByTime(5000); });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][0]).toMatch(/\/api\/print\/sale-html\/saved-1\?lang=en$/);
  expect(window.print).toHaveBeenCalledTimes(1);
});

describe('selected language and document number on saved documents', () => {
  const numbered = html.replace('<div class="container">', '<div class="container" data-document-number="INV-1045">');
  afterEach(() => localStorage.removeItem('lang'));

  test.each([['ur'], ['en']])('Preview, Print, PDF and Share all carry the selected language (%s)', async (lang) => {
    localStorage.setItem('lang', lang);
    mockParams = { type: 'sale', id: 'saved-1' };
    mockState = { autoPrint: false, returnTo: '/create-sale' };
    global.fetch = jest.fn(async (url) => (String(url).includes('/sale-pdf/') ? { ok: true, blob: async () => new Blob(['%PDF'], { type: 'application/pdf' }) } : reply(200, numbered)));
    window.URL.createObjectURL = jest.fn(() => 'blob:x');
    window.URL.revokeObjectURL = jest.fn();
    const names = [];
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { names.push(this.download); });
    render(<PrintInvoicePage />);
    await waitFor(() => expect(document.getElementById('doc')).not.toBeNull());
    expect(global.fetch.mock.calls[0][0]).toMatch(new RegExp(`/api/print/sale-html/saved-1\\?lang=${lang}$`));
    const [, download] = screen.getAllByRole('button');
    await act(async () => { fireEvent.click(download); });
    await waitFor(() => expect(names).toEqual(['Invoice-INV-1045.pdf']));
    expect(global.fetch.mock.calls[1][0]).toMatch(new RegExp(`/api/print/sale-pdf/saved-1\\?lang=${lang}$`));
    click.mockRestore();
  });
});
