import { act, renderHook, waitFor } from '@testing-library/react';
import useNotebook from './useNotebook';

const session = JSON.stringify(['fixture-token', 'actor', 'tenant']);
jest.mock('../../offline/client', () => ({
  getOfflineSessionKey: () => JSON.stringify(['fixture-token', 'actor', 'tenant']),
}));

jest.mock('./notebookStore', () => {
  let sequence = 0;
  return {
    notebookId: () => String(++sequence).padStart(32, '0'),
    createNotebookStore: () => {
      let cached = { notes: {}, pending: {} };
      return {
        durable: true, needsKey: false,
        synchronize: async (work) => work(),
        read: async () => cached,
        unlock: async () => {},
        change: async (transform) => { cached = transform(cached); return cached; },
      };
    },
  };
});

const note = { id: 'page1', title: 'Test', text: 'Initial', revision: 1 };
const originalFetch = global.fetch;
const methods = () => global.fetch.mock.calls.map(([, options]) => options.method);
const response = (body) => ({ status: 200, ok: true, json: async () => body });

beforeEach(() => {
  jest.useFakeTimers();
  global.fetch = jest.fn(async (url, options) => options.method === 'PUT'
    ? response({ ...note, text: JSON.parse(options.body).text, revision: 2, version: 2 })
    : response({ notes: [note], version: 1 }));
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.useRealTimers();
});

test('notebook stays idle until opened and closing it suppresses focus refreshes', async () => {
  const { result, rerender } = renderHook(({ active, open }) => useNotebook(session, active, open), {
    initialProps: { active: false, open: false },
  });
  expect(methods()).toEqual([]);
  rerender({ active: true, open: true });
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(methods()).toEqual(['POST']);
  rerender({ active: true, open: false });
  await act(async () => {
    jest.advanceTimersByTime(35000);
    window.dispatchEvent(new Event('focus'));
    jest.advanceTimersByTime(1000);
  });
  expect(methods()).toEqual(['POST']);
  rerender({ active: true, open: true });
  await act(async () => { jest.advanceTimersByTime(650); });
  expect(methods()).toEqual(['POST', 'GET']);
  expect(global.fetch.mock.calls[1][0]).toMatch(/version=1$/);
});

test('unchanged content produces no PUT and rapid edits save the latest note once', async () => {
  const { result } = renderHook(() => useNotebook(session, true, true));
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { result.current.edit(note); });
  await act(async () => { jest.advanceTimersByTime(650); });
  expect(methods()).toEqual(['POST']);
  await act(async () => {
    result.current.edit({ ...note, text: 'First edit' });
    result.current.edit({ ...note, text: 'Latest edit' });
  });
  await act(async () => { jest.advanceTimersByTime(650); });
  expect(methods()).toEqual(['POST', 'PUT']);
  expect(JSON.parse(global.fetch.mock.calls[1][1].body).text).toBe('Latest edit');
});
