const DEFAULT_LOCALE = "en-IN";

const formatWeavingNumber = (
  value,
  { fallback = "-", maximumFractionDigits = 2 } = {},
) => {
  if (value === null || value === undefined || value === "") return fallback;
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return fallback;

  return numericValue.toLocaleString(DEFAULT_LOCALE, {
    minimumFractionDigits: 0,
    maximumFractionDigits,
  });
};

const formatWeavingCount = (value, options = {}) =>
  formatWeavingNumber(value, { ...options, maximumFractionDigits: 0 });

module.exports = { formatWeavingCount, formatWeavingNumber };
