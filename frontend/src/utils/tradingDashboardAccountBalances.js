const BANK_CATEGORIES = new Set(['bank', 'online', 'cheque', 'wallet']);

const safeNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

export const getTradingDashboardAccountBalances = (cashSummary = {}, accounts = []) => ({
  totalCash: safeNumber(cashSummary?.balance),
  totalBank: (Array.isArray(accounts) ? accounts : [])
    .filter((account) => BANK_CATEGORIES.has(String(account?.category || '').trim().toLowerCase()))
    .reduce((sum, account) => sum + safeNumber(account?.balance), 0),
});

