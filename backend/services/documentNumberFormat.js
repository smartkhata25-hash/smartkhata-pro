const validSeriesPart = (value) => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(value);

function formatNumber(series, number) {
  if (!validSeriesPart(series.series) || (series.fiscalPeriod !== null && !validSeriesPart(series.fiscalPeriod)) ||
      !Number.isSafeInteger(number) || number < 1) throw new TypeError("Invalid final number.");
  const fiscal = series.fiscalPeriod ? `-${series.fiscalPeriod}` : "";
  return `${series.series}${fiscal}-${String(number).padStart(6, "0")}`;
}

module.exports = { validSeriesPart, formatNumber };
