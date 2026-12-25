import { render, screen, waitFor, act } from '@testing-library/react';
import { mergeInventory } from './inventoryCache';
import { inventoryChanged, useInventorySync } from './inventorySync';

const mockRequests = [];
let mockReply = () => ({});
jest.mock('axios', () => ({ get: (url, config) => { mockRequests.push(config.params); return mockReply(config.params); } }));
jest.mock('./moduleConfig', () => ({ isModuleEnabled: () => true, MODULE_KEYS: { TRADING: 'trading' } }));

const id = (n) => String(n).padStart(24, 'a');
const row = (n, stock, name = `Item ${n}`) => [id(n), name, '', '', null, '', 'piece', 10, 12, 5, stock, '', ''];
const rev = (c) => c.repeat(43);
const settings = { enabled: false, lastUsed: 0 };

function Probe() {
  const inventory = useInventorySync(true, 'k');
  return <p data-testid="probe">{inventory.status}:{inventory.products.map((p) => `${p.name}=${p.stock}`).join(',')}</p>;
}

beforeEach(() => {
  mockRequests.length = 0;
  const token = 'h.' + btoa(JSON.stringify({ id: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 })) + '.s';
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify({ _id: 'u1', accountRole: 'owner' }));
});

test('merges a delta by final position, removes deleted items and keeps decimal and negative stock', () => {
  const first = mergeInventory(null, { revision: rev('a'), settings, count: 3, rows: [row(1, 1.5), row(2, 0), row(3, -2)] }, true);
  const next = mergeInventory(first, { revision: rev('b'), base: rev('a'), settings, count: 3,
    changes: [[0, row(4, 0.25, 'New')], [2, row(3, -2.125)]], removed: [id(2)] }, true);
  expect(next.products.map((p) => [p.name, p.stock, p.isNegativeStock, p.isLowStock]))
    .toEqual([['New', 0.25, false, true], ['Item 1', 1.5, false, true], ['Item 3', -2.125, true, true]]);
  expect(mergeInventory(next, { revision: rev('b') }, true)).toBe(next);
  expect(() => mergeInventory(first, { revision: rev('c'), base: rev('z'), settings, count: 3, changes: [], removed: [] }, true)).toThrow();
  expect(() => mergeInventory(null, { revision: rev('d'), settings, count: 1, rows: [row(1, 1)] }, false)).toThrow();
});

test('one request on open, the revision on re-check, and a full snapshot when a delta cannot be applied', async () => {
  mockReply = (params) => (params.revision
    ? { data: { revision: rev('c'), base: rev('x'), settings, count: 1, changes: [], removed: [] } }
    : { data: { revision: mockRequests.length > 1 ? rev('c') : rev('a'), settings, count: 1, rows: [row(1, mockRequests.length > 1 ? 7 : 3)] } });
  render(<Probe />);
  await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('ready:Item 1=3'));
  expect(mockRequests).toEqual([{}]);
  await act(async () => { inventoryChanged(); });
  await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('ready:Item 1=7'));
  expect(mockRequests).toEqual([{}, { revision: rev('a') }, {}]);
});

test('lost access clears the list instead of showing cached stock', async () => {
  mockReply = () => Promise.reject(Object.assign(new Error('x'), { response: { status: 403 } }));
  await act(async () => { inventoryChanged(); });
  render(<Probe />);
  await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('denied:'));
});
