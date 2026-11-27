import { formatMoneyDisplay } from './money';

const normalizeCurrency = (currency = 'PKR') =>
  String(currency || 'PKR').trim().toUpperCase();

export const isPakistaniRupee = (currency = 'PKR') =>
  ['PKR', 'RS', 'RS.', '₨'].includes(normalizeCurrency(currency));

export const formatTravelCurrencyAmount = (value, currency = 'PKR') => {
  const amount = formatMoneyDisplay(value);
  const code = normalizeCurrency(currency);

  return isPakistaniRupee(code) ? amount : `${code} ${amount}`;
};

const normalizeAccountText = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export const formatTravelPaymentAccount = (account) => {
  const name = String(account?.name || '').trim();
  const identifier = String(
    account?.accountNumber || account?.iban || account?.IBAN || account?.code || ''
  ).trim();
  const isDuplicate =
    identifier && name && normalizeAccountText(identifier) === normalizeAccountText(name);
  const hasGenuineNumber = /\d/.test(identifier);

  if (!identifier || isDuplicate || !hasGenuineNumber) {
    return name || identifier || '-';
  }

  const compactIdentifier = identifier.replace(/\s+/g, '');
  return `${name || 'Account'} • ${compactIdentifier.slice(-4)}`;
};
