const money = (value) => Number(Number(value || 0).toFixed(2));

const buildPurchaseLines = ({ assetAccountId, settlementAccountId, totalAmount }) => [
  { account: assetAccountId, type: "debit", amount: money(totalAmount) },
  { account: settlementAccountId, type: "credit", amount: money(totalAmount) },
];

const buildSaleLines = ({ assetAccountId, legacyEquityAccountId, proceedsAccountId, gainAccountId, lossAccountId, saleAmount, carryingValue }) => {
  const gainLoss = money(saleAmount - carryingValue);
  const lines = [
    { account: proceedsAccountId, type: "debit", amount: money(saleAmount) },
    { account: assetAccountId || legacyEquityAccountId, type: "credit", amount: money(carryingValue) },
  ];
  if (gainLoss > 0) lines.push({ account: gainAccountId, type: "credit", amount: gainLoss });
  if (gainLoss < 0) lines.push({ account: lossAccountId, type: "debit", amount: Math.abs(gainLoss) });
  return { lines: lines.filter((line) => line.amount > 0), gainLoss };
};

module.exports = { money, buildPurchaseLines, buildSaleLines };
