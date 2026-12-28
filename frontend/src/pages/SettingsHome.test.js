import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SettingsHome from './SettingsHome';
import { t } from '../i18n/i18n';

jest.mock('axios', () => ({}));
jest.mock('react-router-dom', () => ({
  useLocation: () => ({ search: '' }),
  Link: ({ to, children }) => <a href={to}>{children}</a>,
}), { virtual: true });
jest.mock('../offline/tradingData', () => ({ useTradingLocal: () => false }));

function login(accountRole, permissions = []) {
  localStorage.setItem('token', 'fixture-' + accountRole);
  localStorage.setItem('user', JSON.stringify({ accountRole, permissions, enabledModules: { trading: true } }));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('lang', 'en');
  global.fetch = jest.fn(async (url, options) => ({
    ok: true, json: async () => options.body ? JSON.parse(options.body) : { enabled: false },
  }));
});

test('owner landing links reuse existing pages without eager requests', () => {
  login('owner');
  render(<SettingsHome />);
  expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
    '/inventory?settings=true', '/settings/sales', '/print-settings', '/whatsapp-settings',
  ]);
  expect(global.fetch).not.toHaveBeenCalled();
});

test('staff cannot change the sales option even through a direct link', () => {
  login('staff', ['settings.print']);
  const { rerender } = render(<SettingsHome />);
  expect(screen.queryByText(t('book.sales'))).toBeNull();
  rerender(<SettingsHome sales />);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('only the flag is loaded and stored, Urdu label follows language', async () => {
  login('owner');
  localStorage.setItem('lang', 'ur');
  render(<SettingsHome sales />);
  const option = screen.getByLabelText('بل بک نمبر کی سہولت فعال کریں');
  await waitFor(() => expect(option.disabled).toBe(false));
  expect(option.checked).toBe(false);
  fireEvent.click(option);
  await waitFor(() => expect(option.checked).toBe(true));
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(global.fetch.mock.calls[0][0]).toMatch(/\/api\/print-settings\/bill-book$/);
  expect(global.fetch.mock.calls[0][1].method).toBe('GET');
  expect(global.fetch.mock.calls[1][0]).toMatch(/\/api\/print-settings\/sales\/bill-book$/);
  expect(global.fetch.mock.calls[1][1].method).toBe('PUT');
  expect(global.fetch.mock.calls[1][1].body).toBe('{"enabled":true}');
});
