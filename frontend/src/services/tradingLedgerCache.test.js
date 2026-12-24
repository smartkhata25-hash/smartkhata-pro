import React from 'react';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import axios from 'axios';
import LedgerTable from '../components/LedgerTable';
import useTradingLedger from '../hooks/useTradingLedger';
import {
  clearTradingLedgerCache, ageByJournal, ledgerRange, loadTradingLedger, mergeLedger, unpackLedger,
} from './tradingLedgerCache';

jest.mock('axios', () => ({ get: jest.fn() }));

const wire = (index, amount = 100) => [
  String(index), '2026-01-02T03:00:00Z', '08:00', 'B-' + index, 'Test bill ' + index,
  'sale_invoice', 'sale_invoice', 'Sale', amount, 0, 'cash',
];
beforeEach(() => {
  clearTradingLedgerCache();
  localStorage.clear();
  axios.get.mockReset();
});

test('historical insert, edit, deletion and unchanged response rederive downstream balances', () => {
  const original = mergeLedger(null, { revision: 'r', rows: [wire(1), wire(3)] });
  expect(mergeLedger(original, { revision: 'r' })).toBe(original);
  const apply = (previous, revision, prefix, suffix, rows) =>
    mergeLedger(previous, { base: previous.revision, revision, prefix, suffix, rows });
  const added = apply(original, 'a', 1, 1, [wire(2)]);
  const receipt = wire(2, 0);
  receipt[9] = 35;
  const edited = apply(added, 'b', 1, 1, [receipt]);
  const removed = apply(edited, 'c', 0, 2, []);
  expect(unpackLedger(added.rows, 'party').map(row => row.balance)).toEqual([100, 200, 300]);
  expect(unpackLedger(edited.rows, 'customer').map(row => row.balance)).toEqual([100, 65, 165]);
  expect(unpackLedger(removed.rows, 'party').map(row => row.balance)).toEqual([-35, 65]);
  expect(() => apply(null, 'd', 1, 0, [])).toThrow();
  const opening = wire(0);
  opening[1] = '2026-01-01T18:59:59Z';
  const range = ledgerRange(unpackLedger([opening, receipt, wire(3)], 'customer'), '2026-01-02', '2026-01-02');
  expect(range).toMatchObject({ opening: 100, debit: 100, credit: 35, closing: 165 });
  expect(ledgerRange(range.ledger, '2026-02-01', '').closing).toBe(165);
});

test('requests coalesce, verify revision on reopen, and isolate new sessions and permissions', async () => {
  axios.get.mockResolvedValueOnce({ data: { revision: 'abc', rows: [wire(1)] } });
  const first = loadTradingLedger('customer', 'id');
  expect(loadTradingLedger('customer', 'id')).toBe(first);
  const data = await first;
  axios.get.mockResolvedValueOnce({ data: { revision: 'abc' } });
  expect((await loadTradingLedger('customer', 'id')).ledger).toBe(data.ledger);
  expect(axios.get.mock.calls[1][1].params.revision).toBe('abc');
  for (const field of ['userId', 'token', 'user']) {
    localStorage.setItem(field, 'changed');
    axios.get.mockResolvedValueOnce({ data: { revision: 'abc', rows: [] } });
    await loadTradingLedger('customer', 'id');
    expect(axios.get.mock.calls.at(-1)[1].params.revision).toBeUndefined();
  }
  axios.get.mockRejectedValueOnce({ response: { status: 403 } });
  await expect(loadTradingLedger('customer', 'id')).rejects.toBeDefined();
  axios.get.mockResolvedValueOnce({ data: { revision: 'new', rows: [] } });
  await loadTradingLedger('customer', 'id');
  expect(axios.get.mock.calls.at(-1)[1].params.revision).toBeUndefined();
});

test('Days off, local date changes, Days on and isolated historical dates', async () => {
  axios.get.mockResolvedValueOnce({ data: { revision: 'abc', rows: [wire(1)] } });
  const view = renderHook(({ start, end }) => useTradingLedger('party', 'id', start, end, true),
    { initialProps: { start: '', end: '2026-01-02' } });
  await waitFor(() => expect(view.result.current.closing).toBe(100));
  view.rerender({ start: '2026-01-03', end: '2026-01-03' });
  expect(view.result.current.opening).toBe(100);
  expect(axios.get).toHaveBeenCalledTimes(1);
  expect(view.result.current.days).toBe(false);
  axios.get.mockResolvedValueOnce({ data: { revision: 'b', dates: [['1','2026-01-02']], asOfDate: '2026-01-03' } });
  act(() => view.result.current.columns.toggle());
  await waitFor(() => expect(view.result.current.columns.ages?.get('1')).toBe(1));
  expect(axios.get).toHaveBeenCalledTimes(2);
  expect(axios.get.mock.calls[1][1].params.daysOnly).toBe(1);
  act(() => view.result.current.columns.toggle());
  view.rerender({ start: '', end: '2026-01-08' });
  expect(axios.get).toHaveBeenCalledTimes(2);
});

test('uncapped numeric Days, zero, payment and cleared rows, Urdu and unrelated contexts', () => {
  const days = [0, 100, 114, 200, 365];
  const pairs = days.map((age, i) => [String(i), new Date(Date.parse('2026-12-24') - age * 86400000).toISOString().slice(0, 10)]);
  const ages = ageByJournal({ pairs, asOfDate: '2026-12-24' });
  const rows = unpackLedger([...days.map((age, i) => wire(i)), wire(5), wire(6, 0)], 'customer');
  const element = columns => <LedgerTable ledgerData={rows} tradingColumns={columns} />;
  const view = render(element(null));
  expect(view.container.querySelector('.col-days')).toBeNull();
  view.rerender(element({ days: true, ages }));
  expect(view.getAllByText('Days')).toHaveLength(2);
  expect(Array.from(view.container.querySelectorAll('tbody .col-days'), cell => cell.textContent))
    .toEqual(['0','100','114','200','365','','']);
  localStorage.setItem('lang', 'ur');
  view.rerender(element({ days: true, ages }));
  expect(view.getAllByText('\u062f\u0646')).toHaveLength(2);
  expect(axios.get).not.toHaveBeenCalled();
});

test.each([20, 3000])('local render and scroll fixture %i', count => {
  const input = Array.from({ length: count }, (_, i) => wire(i));
  const decode = performance.now();
  const rows = unpackLedger(input, 'customer');
  const decodeMs = performance.now() - decode;
  const start = performance.now();
  const legacy = render(<LedgerTable ledgerData={rows} />);
  const previous = performance.now() - start;
  expect(legacy.container.querySelectorAll('tbody .ledger-row')).toHaveLength(count);
  legacy.unmount();
  const before = performance.now();
  const table = search => <LedgerTable ledgerData={rows} search={search} tradingColumns={{ days: false }} />;
  const current = render(table(''));
  const elapsed = performance.now() - before;
  const rendered = current.container.querySelectorAll('tbody .ledger-row');
  expect(rendered).toHaveLength(Math.min(count, 50));
  expect(rendered[rendered.length - 1].textContent).toContain('B-' + (count - 1));
  const body = current.container.querySelector('tbody').parentElement.parentElement;
  fireEvent.scroll(body, { target: { scrollTop: 0 } });
  expect(current.container.querySelector('tbody').textContent).toContain('B-0');
  expect(current.container.querySelector('tfoot').textContent.replace(/,/g, '')).toContain(String(count * 100));
  current.rerender(table('B-0'));
  expect(current.container.querySelectorAll('tbody .ledger-row')).toHaveLength(1);
  expect(axios.get).not.toHaveBeenCalled();
  console.info({ count, decodeMs: Math.round(decodeMs), previousMs: Math.round(previous), windowMs: Math.round(elapsed), rendered: rendered.length });
}, 30000);
