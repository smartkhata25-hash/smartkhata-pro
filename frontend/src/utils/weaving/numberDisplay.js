// Keep Weaving quantities aligned with the application's existing money grouping.
const DEFAULT_LOCALE = 'en-IN';

export const formatWeavingNumber = (
  value,
  { fallback = '0', maximumFractionDigits = 2 } = {}
) => {
  if (value === null || value === undefined || value === '') return fallback;
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return fallback;

  return numericValue.toLocaleString(DEFAULT_LOCALE, {
    minimumFractionDigits: 0,
    maximumFractionDigits,
  });
};

export const formatWeavingCount = (value, options = {}) =>
  formatWeavingNumber(value, { ...options, maximumFractionDigits: 0 });

export const formatWeavingMoney = (value, options = {}) =>
  formatWeavingNumber(value, options);
