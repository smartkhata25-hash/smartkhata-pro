import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import CustomerForm from './CustomerForm';
import SupplierForm from './SupplierForm';
import PartyForm from './PartyForm';
import { formatPhone } from '../utils/whatsapp';
import { t } from '../i18n/i18n';

jest.mock('../utils/permissionHelper', () => ({ hasPermission: () => true }));

const select = jest.fn();
const phone = '0300 123-4567';
const label = 'Select from Contacts';
const field = name => screen.getAllByRole('textbox').find(input => input.name === name);
const originalContacts = Object.getOwnPropertyDescriptor(navigator, 'contacts');
const originalSecure = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
const originalFetch = window.fetch;
const contacts = value => Object.defineProperty(navigator, 'contacts', { configurable: true, value });
const secure = value => Object.defineProperty(window, 'isSecureContext', { configurable: true, value });

beforeEach(() => {
  localStorage.setItem('lang', 'en');
  secure(true);
  select.mockReset();
  contacts({ select });
  window.fetch = jest.fn();
  jest.spyOn(XMLHttpRequest.prototype, 'open');
});

afterEach(() => {
  expect(window.fetch).not.toHaveBeenCalled();
  expect(XMLHttpRequest.prototype.open).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  localStorage.removeItem('lang');
  window.fetch = originalFetch;
  if (originalContacts) Object.defineProperty(navigator, 'contacts', originalContacts);
  else delete navigator.contacts;
  if (originalSecure) Object.defineProperty(window, 'isSecureContext', originalSecure);
  else delete window.isSecureContext;
});

const pick = async () => {
  const button = screen.getByRole('button', { name: t('contactPicker.select') });
  await act(async () => { button.click(); });
};

describe.each([
  ['customer', CustomerForm], ['supplier', SupplierForm], ['party', PartyForm],
])('%s Trading phone', (type, Form) => {
  test('Add fills an empty name and a formatted number, saving only on submit', async () => {
    const onSubmit = jest.fn();
    render(<Form initialData={null} onSubmit={onSubmit} />);
    expect(select).not.toHaveBeenCalled();
    select.mockResolvedValueOnce([{ name: ['Ali'], tel: [phone] }]);
    await pick();
    expect(select).toHaveBeenCalledWith(['name', 'tel'], { multiple: false });
    expect(field('name').value).toBe('Ali');
    expect(field('phone').value).toBe(phone);
    expect(formatPhone(field('phone').value)).toBe('923001234567');
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button').find(button => button.type === 'submit'));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Ali', phone }));
  });

  test('Add keeps an entered business name and asks only for tel', async () => {
    render(<Form initialData={null} localProfileOnly />);
    fireEvent.change(field('name'), { target: { value: 'My Shop' } });
    select.mockResolvedValueOnce([{ name: ['Personal'], tel: [phone] }]);
    await pick();
    expect(select).toHaveBeenCalledWith(['tel'], { multiple: false });
    expect(field('name').value).toBe('My Shop');
    expect(field('phone').value).toBe(phone);
  });

  test('Edit changes only the chosen phone and does not submit', async () => {
    const onSubmit = jest.fn();
    render(<Form initialData={{ _id: 'old', name: 'Shop', phone: '123' }} onSubmit={onSubmit} />);
    select.mockResolvedValueOnce([{ name: ['Personal'], tel: ['', phone, '+92 301 2223333'] }]);
    await pick();
    expect(select).toHaveBeenCalledWith(['tel'], { multiple: false });
    expect(field('phone').value).toBe('123');
    fireEvent.click(screen.getByRole('button', { name: '+92 301 2223333' }));
    expect(field('phone').value).toBe('+92 301 2223333');
    expect(field('name').value).toBe('Shop');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

test.each([
  ['no API', true, undefined, 'trading'],
  ['insecure', false, { select }, 'trading'],
  ['Travel', true, { select }, 'travel'],
  ['Weaving', true, { select }, 'weaving'],
  ['Installments', true, { select }, 'installments'],
])('%s keeps manual input without a picker', (_, secureContext, api, moduleScope) => {
  secure(secureContext);
  contacts(api);
  render(<CustomerForm initialData={{ moduleScope }} />);
  expect(screen.queryByRole('button', { name: label })).toBeNull();
  fireEvent.change(field('phone'), { target: { value: phone } });
  expect(field('phone').value).toBe(phone);
  expect(select).not.toHaveBeenCalled();
});

test('native cancellation, denial and missing number leave the form untouched', async () => {
  const onCancel = jest.fn();
  render(<SupplierForm initialData={{ phone: '123' }} onCancel={onCancel} />);
  select.mockResolvedValueOnce([])
    .mockRejectedValueOnce(new DOMException('', 'AbortError'))
    .mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))
    .mockResolvedValueOnce([{ name: ['Ali'], tel: [] }]);
  await pick();
  await pick();
  expect(screen.queryByRole('status')).toBeNull();
  await pick();
  expect(screen.getByRole('status').textContent).toBe(t('contactPicker.unavailable'));
  await pick();
  expect(screen.getByRole('status').textContent).toBe(t('contactPicker.noPhone'));
  expect(field('name').value).toBe('');
  expect(field('phone').value).toBe('123');
  expect(onCancel).not.toHaveBeenCalled();
});

test('Urdu picker and local number choice can be cancelled without a partial fill', async () => {
  localStorage.setItem('lang', 'ur');
  render(<PartyForm initialData={null} />);
  expect(screen.getByTitle('موبائل کانٹیکٹس سے منتخب کریں')).toBeTruthy();
  select.mockResolvedValueOnce([{ name: ['Ali'], tel: ['123', '456'] }]);
  await pick();
  expect(screen.getByRole('group', { name: 'فون نمبر منتخب کریں' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'منسوخ' }));
  expect(field('name').value).toBe('');
  expect(field('phone').value).toBe('');
});
