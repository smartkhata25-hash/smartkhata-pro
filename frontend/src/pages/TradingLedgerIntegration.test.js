import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axios from 'axios';
import { t } from '../i18n/i18n';
import CustomersPage from './CustomersPage';
import PartiesPage from './PartiesPage';
import CustomerLedgerPage from './CustomerLedgerPage';
import PartyLedgerPage from './PartyLedgerPage';
import { clearTradingLedgerCache } from '../services/tradingLedgerCache';
import { sendPdfToWhatsApp } from '../utils/whatsappPdf';
import { tradingLocal, useTradingLocal } from '../offline/tradingData';

const mockEntity = { _id: 'abc', name: 'Fixture', balance: 90, isActive: true, role: 'both' };
const mockList = [mockEntity];
const mockUpdate = jest.fn();
const mockNavigate = jest.fn();
let mockDeleted;
jest.mock('axios', () => ({ get: jest.fn() }));
jest.mock('react-router-dom', () => ({
  useParams: () => ({}), useLocation: () => ({ search: '', pathname: '/' }),
  useSearchParams: () => [new URLSearchParams()], useNavigate: () => mockNavigate,
}), { virtual: true });
jest.mock('../hooks/usePageMemory', () => (key, defaults) => ({
  state: { ...defaults, selectedCustomerId: 'abc', selectedPartyId: 'abc', cid: 'abc',
    ledgerStartDate: '2026-01-02', ledgerEndDate: '2026-01-03',
    start: '2026-01-02', end: '2026-01-03', startDate: '2026-01-02', endDate: '2026-01-03',
    customerName: 'Fixture', partyName: 'Fixture', selectedPartyName: 'Fixture' },
  updateField: mockUpdate, resetFields: mockUpdate, isHydrated: true,
}));
jest.mock('../services/customerService', () => ({ fetchCustomers: async () => mockList }));
jest.mock('../services/partyService', () => ({ fetchParties: async () => mockList }));
jest.mock('../utils/customerCache', () => ({ getCachedCustomers: () => [] }));
jest.mock('../utils/permissionHelper', () => ({ hasPermission: () => true }));
jest.mock('../services/whatsAppTemplateService', () => ({ fetchWhatsAppTemplate: async () => null }));
jest.mock('../services/customerLedgerService', () => ({}));
jest.mock('../services/partyLedgerService', () => ({}));
jest.mock('../services/travelMasterService', () => ({}));
jest.mock('../hooks/useTravelScopedFeedback', () => () => mockUpdate);
jest.mock('../hooks/useTradingLedgerDelete', () => ({ onDeleted }) => {
  mockDeleted = onDeleted;
  return {};
});
jest.mock('../hooks/useTravelLedgerDelete', () => () => ({}));
jest.mock('../components/travel/master/TravelMasterUI', () => ({ useTravelModal: () => ({}) }));
jest.mock('../offline/tradingData', () => ({ useTradingLocal: jest.fn(), tradingLocal: jest.fn(),
  localInvoiceOptions: async () => ({ customers: mockList, allParties: mockList }) }));
jest.mock('../components/PageLayout', () => ({ children, header, headerContent }) => <>{header}{headerContent}{children}</>);
jest.mock('../components/CustomerForm', () => () => null);
jest.mock('../components/PartyForm', () => () => null);
jest.mock('../components/CompactDateInput', () => () => null);
jest.mock('../components/WhatsAppShareModal', () => ({ onSelect }) =>
  <button onClick={() => onSelect('whatsapp')}>share fixture</button>);
jest.mock('../utils/whatsappPdf', () => ({ sendPdfToWhatsApp: jest.fn() }));

const rows = [
  ['opening', '2026-01-01T01:00:00Z', '', 'Old', '', 'opening_balance', '', '', 50, 0],
  ['bill', '2026-01-02T01:00:00Z', '', 'Test-123', '', 'sale_invoice', '', '', 100, 0, '', '', '', 'aaaaaaaaaaaaaaaaaaaaaaaa', 'Invoice', null, null, null, null, false, '00125'],
  ['receipt', '2026-01-03T01:00:00Z', '', 'Receipt', '', 'receive_payment', '', '', 0, 60],
];
beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = jest.fn();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '', blob: async () => new Blob() });
  window.open = jest.fn(() => ({ document: { write: jest.fn(), close: jest.fn() } }));
  window.URL.createObjectURL = jest.fn(() => 'blob:fixture');
  window.URL.revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  sendPdfToWhatsApp.mockClear();
  clearTradingLedgerCache();
  localStorage.clear();
  localStorage.setItem('lang', 'en');
  useTradingLocal.mockReturnValue(false);
  axios.get.mockClear().mockImplementation(async (url, { params } = {}) => {
    if (url.endsWith('/customers')) return { data: mockList };
    if (url.endsWith('/profile')) return { data: {} };
    if (params?.daysOnly) return { data: { revision: 'ages', dates: [['bill', '2026-01-02']], asOfDate: '2026-01-03' } };
    return { data: params?.revision ? { revision: 'v1', bookEnabled: true } : { revision: 'v1', bookEnabled: true, rows } };
  });
});
const requests = () => axios.get.mock.calls.filter(([url]) => /-ledger\/|bill-wise-aging/.test(url));

test.each([
  ['customer', CustomersPage, CustomerLedgerPage],
  ['party', PartiesPage, PartyLedgerPage],
])('%s embedded and standalone share verified revisions and Days', async (type, Embedded, Standalone) => {
  const { unmount } = render(<Embedded />);
  await screen.findByText('02/01/26');
  expect(screen.getByLabelText('Book No').checked).toBe(false);
  fireEvent.click(screen.getByLabelText('Book No'));
  expect(screen.getByRole('cell', { name: '00125' })).toBeTruthy();
  const embeddedCount = requests().length;
  fireEvent.scroll(screen.getByRole('table'));
  fireEvent.click(screen.getByRole('button', { name: 'Sale Refund' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('/refunds/new?originalInvoiceId=aaaaaaaaaaaaaaaaaaaaaaaa');
  expect(requests()).toHaveLength(embeddedCount);
  await screen.findByRole('cell', { name: '150' });
  expect(within(screen.getAllByRole('rowgroup')[1]).getAllByRole('row')).toHaveLength(2);
  expect(requests()).toHaveLength(1);
  expect(requests()[0][0]).toContain('/' + type + '-ledger/abc');
  expect(requests()[0][1].params.compact).toBe(1);
  expect(screen.queryByRole('cell', { name: 'Old' })).toBeNull();
  expect(within(screen.getAllByRole('rowgroup')[2]).getByRole('cell', { name: '90' })).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: 'Days' })).toBeNull();
  fireEvent.click(screen.getByText('share fixture'));
  expect(sendPdfToWhatsApp.mock.calls[0][0].pdfUrl).not.toContain('days=');
  expect(sendPdfToWhatsApp.mock.calls[0][0].pdfUrl).toContain('book=1');
  fireEvent.click(screen.getByLabelText('Book No'));
  expect(screen.queryByRole('columnheader', { name: 'Book No' })).toBeNull();
  fireEvent.click(screen.getByLabelText('Days'));
  await screen.findByRole('cell', { name: '1' });
  expect(requests()).toHaveLength(2);
  expect(requests()[1][1].params).toMatchObject({ daysOnly: 1, asOfDate: '2026-01-03' });
  fireEvent.click(screen.getByText('share fixture'));
  expect(sendPdfToWhatsApp.mock.calls[1][0].pdfUrl).toContain('days=1');
  expect(sendPdfToWhatsApp.mock.calls[1][0].pdfUrl).not.toContain('book=1');
  fireEvent.click(screen.getByText(t('print')));
  fireEvent.click(screen.getByText(t('pdf')));
  await waitFor(() => expect(window.URL.revokeObjectURL).toHaveBeenCalled());
  expect(global.fetch).toHaveBeenCalledTimes(2);
  const urls = global.fetch.mock.calls.map(([url]) => new URL(url, 'http://localhost/'));
  expect(urls.map(url => url.pathname.split('/').pop())).toEqual(['html', 'pdf']);
  for (const url of urls) {
    expect(url.searchParams.get('days')).toBe('1');
    expect(url.searchParams.get('endDate')).toBe('2026-01-03');
  }
  unmount();

  const { unmount: closeStandalone } = render(<Standalone />);
  await screen.findByText('02/01/26');
  expect(screen.queryByRole('cell', { name: '00125' })).toBeNull();
  const requestCount = requests().length;
  fireEvent.scroll(screen.getByRole('table'));
  fireEvent.click(screen.getByRole('button', { name: 'Sale Refund' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('/refunds/new?originalInvoiceId=aaaaaaaaaaaaaaaaaaaaaaaa');
  expect(requests()).toHaveLength(requestCount);
  await screen.findByRole('cell', { name: '1' });
  expect(screen.getByLabelText('Book No').checked).toBe(false);
  fireEvent.click(screen.getByLabelText('Book No'));
  expect(screen.getByRole('cell', { name: '00125' })).toBeTruthy();
  expect(requests()).toHaveLength(4);
  expect(requests()[2][1].params).toEqual({ compact: 1, revision: 'v1' });
  expect(requests()[3][1].params.revision).toBe('ages');
  fireEvent.click(screen.getByLabelText('Days'));
  closeStandalone();

  render(<Embedded />);
  await screen.findByRole('cell', { name: '150' });
  expect(requests()).toHaveLength(5);
  expect(screen.queryByRole('columnheader', { name: 'Days' })).toBeNull();
  const original = axios.get.getMockImplementation();
  axios.get.mockImplementation((url, options) => options?.params?.compact
    ? Promise.resolve({ data: { revision: 'v2', base: 'v1', prefix: 2, suffix: 0, rows: [] } })
    : original(url, options));
  await act(async () => { await mockDeleted(); });
  await waitFor(() => expect(within(screen.getAllByRole('rowgroup')[2]).getByRole('cell', { name: '150' })).toBeTruthy());
  expect(requests()).toHaveLength(6);
});

afterEach(() => jest.restoreAllMocks());

test.each([CustomersPage, PartiesPage])('offline embedded entry keeps local ledger and no Days', async Page => {
  useTradingLocal.mockReturnValue(true);
  tradingLocal.mockResolvedValue({ ledger: [{ _id: 'local', date: '2026-01-02', debit: 15, balance: 15 }] });
  render(<Page />);
  await screen.findAllByRole('cell', { name: '15' });
  expect(screen.queryByLabelText('Days')).toBeNull();
  expect(requests()).toHaveLength(0);
});
