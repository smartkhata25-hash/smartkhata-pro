const BANK_CATEGORIES = new Set(['bank', 'online', 'cheque', 'wallet']);

const safeNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

// Match the cash-summary endpoint's simple MongoDB ordering: name, then ObjectId.
const compareText = (left, right) => {
  const a = Array.from(String(left || ''), char => char.codePointAt(0));
  const b = Array.from(String(right || ''), char => char.codePointAt(0));
  const difference = a.findIndex((value, index) => index < b.length && value !== b[index]);
  return difference < 0 ? a.length - b.length : a[difference] - b[difference];
};

export const getDefaultTradingCashAccount = accounts => accounts
  .filter(account => account.category === 'cash' && account.isActive !== false)
  .sort((left, right) => compareText(left.name, right.name) || compareText(left._id, right._id))[0];

export const getTradingDashboardAccountBalances = (cashSummary = {}, accounts = []) => ({
  totalCash: safeNumber(cashSummary?.balance),
  totalBank: (Array.isArray(accounts) ? accounts : [])
    .filter((account) => BANK_CATEGORIES.has(String(account?.category || '').trim().toLowerCase()))
    .reduce((sum, account) => sum + safeNumber(account?.balance), 0),
});

