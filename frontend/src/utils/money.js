const MONEY_INPUT_PATTERN = /^\d*(?:\.\d{0,2})?$/;

export const sanitizeMoneyInput = (value) => {
  const text = String(value ?? '');
  return MONEY_INPUT_PATTERN.test(text) ? text : null;
};

export const roundMoney = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;

  return Math.round((number + Math.sign(number || 1) * Number.EPSILON) * 100) / 100;
};

export const moneyNumber = (value) => roundMoney(value || 0);

/**
 * Formats a monetary value for display using Pakistani lakh/crore grouping.
 * This helper never mutates or rounds the value used by calculations; the
 * fraction options only control its rendered representation.
 */
export const formatMoneyDisplay = (
  value,
  { minimumFractionDigits, maximumFractionDigits = 2, fallback = '0' } = {}
) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;

  const displayMinimum = minimumFractionDigits ?? (Number.isInteger(number) ? 0 : Math.min(2, maximumFractionDigits));

  return number.toLocaleString('en-IN', {
    minimumFractionDigits: displayMinimum,
    maximumFractionDigits,
  });
};

export const getInvoiceItemMoney = (item = {}) => ({
  price: moneyNumber(item.rate),
  total: moneyNumber(
    item.amount ?? Number(item.quantity || 0) * Number(item.rate || 0)
  ),
});

const isPurchaseNumber = (value) =>
  Number.isFinite(value) && value >= 0 && Number.isSafeInteger(Math.round(value * 100));

export const getPurchaseLineAmount = (quantity, rate) => roundMoney(quantity * rate);

export const updatePurchaseItemMoney = (item, field, value) => {
  const number = Number(value);
  if (!isPurchaseNumber(number)) return item;

  if (field === 'amount') {
    const amount = roundMoney(number);
    const rate = item.quantity > 0 ? amount / item.quantity : 0;
    if (!isPurchaseNumber(rate)) return item;
    return { ...item, amount, rate, purchaseAmountPending: !item.quantity && amount > 0 };
  }

  const next = { ...item, [field]: number };
  if (field === 'cost') return next;
  if (field === 'quantity' && item.purchaseAmountPending) {
    const updated = updatePurchaseItemMoney(next, 'amount', item.amount);
    return updated === next ? item : updated;
  }

  const amount = next.quantity * next.rate;
  if (!isPurchaseNumber(amount)) return item;
  return { ...next, amount: getPurchaseLineAmount(next.quantity, next.rate), purchaseAmountPending: false };
};

export const serializePurchaseItems = (items, { includeDetails = false } = {}) => items
  .filter(item => item.productId && item.quantity > 0 && (item.cost > 0 || item.rate > 0))
  .map(item => ({
    productId: item.productId,
    quantity: Number(item.quantity),
    price: Number(item.rate),
    salePrice: Number(item.cost || 0),
    total: moneyNumber(item.amount ?? item.quantity * item.rate),
    ...(includeDetails && {
      name: item.name || item.search || '',
      description: item.description || '',
      uom: item.uom || item.unit || '',
    }),
  }));
