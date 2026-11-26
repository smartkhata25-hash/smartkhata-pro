const safeNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const timestamp = (value) => {
  const parsed = new Date(value || 0).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
};

const stableText = (transaction = {}) =>
  [transaction._id, transaction.referenceId, transaction.billNo, transaction.lineIndex]
    .map((value) => String(value ?? ''))
    .join(':');

export const compareAccountTransactionsChronologically = (left = {}, right = {}) => {
  const dateDifference = timestamp(left.date) - timestamp(right.date);
  if (dateDifference) return dateDifference;

  const timeDifference = String(left.time || '').localeCompare(String(right.time || ''));
  if (timeDifference) return timeDifference;

  const createdDifference = timestamp(left.createdAt) - timestamp(right.createdAt);
  if (createdDifference) return createdDifference;

  if (String(left._id || '') === String(right._id || '')) {
    const lineDifference = safeNumber(left.lineIndex) - safeNumber(right.lineIndex);
    if (lineDifference) return lineDifference;
  }

  return stableText(left).localeCompare(stableText(right));
};

export const getAccountTransactionEffect = (transaction = {}, normalBalance = 'debit') => {
  const debit = safeNumber(transaction.debit);
  const credit = safeNumber(transaction.credit);
  return String(normalBalance).toLowerCase() === 'credit'
    ? credit - debit
    : debit - credit;
};

export const attachAccountRunningBalances = (
  transactions = [],
  { closingBalance = 0, normalBalance = 'debit' } = {}
) => {
  const ordered = [...transactions]
    .filter(Boolean)
    .sort(compareAccountTransactionsChronologically);
  const totalEffect = ordered.reduce(
    (sum, transaction) => sum + getAccountTransactionEffect(transaction, normalBalance),
    0
  );
  let runningBalance = Number((safeNumber(closingBalance) - totalEffect).toFixed(2));

  return ordered.map((transaction) => {
      runningBalance = Number(
        (runningBalance + getAccountTransactionEffect(transaction, normalBalance)).toFixed(2)
      );
      const row = {
        ...transaction,
        runningBalance: Number(runningBalance.toFixed(2)),
      };
      return row;
    });
};

export const getAccountOpeningBalance = (transactions = [], normalBalance = 'debit') => {
  const first = [...transactions].filter(Boolean).sort(compareAccountTransactionsChronologically)[0];
  if (!first || !Number.isFinite(Number(first.runningBalance))) return 0;
  return Number(
    (safeNumber(first.runningBalance) - getAccountTransactionEffect(first, normalBalance)).toFixed(2)
  );
};

