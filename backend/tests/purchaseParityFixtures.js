// Decimal strings are fixture expectations. Convert at the adapter edge and
// compare at the declared scale; preserve item order when it affects rounding.
const line = { item: "first", quantity: "2", price: "50.00", salePrice: "55.00", total: "100.00" };

module.exports = [
  {
    name: "credit", lines: [line], gross: "100.00", discount: "0.00", net: "100.00", paid: "0.00",
    tender: "credit", counts: [1, 1, 1], balances: { INVENTORY: "100.00", SUP: "100.00" },
  },
  {
    name: "cash", lines: [line], gross: "100.00", discount: "0.00", net: "100.00", paid: "100.00",
    tender: "cash", counts: [1, 2, 1], balances: { INVENTORY: "100.00", SUP: "0.00", CASH: "-100.00" },
  },
  {
    name: "partial payment", lines: [line], gross: "100.00", discount: "0.00", net: "100.00", paid: "9.00",
    tender: "cash", counts: [1, 2, 1], balances: { INVENTORY: "100.00", SUP: "91.00", CASH: "-9.00" },
  },
  {
    // Older clients send zero; the current rule derives the effective amount.
    name: "percentage discount as submitted by the form",
    lines: [line], gross: "100.00", discount: "0.00", discountPercent: "5",
    net: "95.00", paid: "0.00", tender: "credit",
    effectiveDiscount: "5.00", counts: [1, 2, 1],
    balances: { INVENTORY: "100.00", SUP: "95.00", PURCHASE_DISCOUNT: "-5.00" },
  },
  {
    name: "discount and multiple fractional quantities",
    lines: [
      { item: "first", quantity: "1.25", price: "20.01", salePrice: "24.00", total: "25.01" },
      { item: "second", quantity: "0.675", price: "40.04", salePrice: "52.00", total: "27.03" },
    ],
    gross: "52.04", discount: "2.00", net: "50.04", paid: "0.00", tender: "credit",
    counts: [1, 2, 2], balances: { INVENTORY: "52.04", SUP: "50.04", PURCHASE_DISCOUNT: "-2.00" },
  },
  {
    name: "opening balance", lines: [], gross: "100.00", discount: "0.00", net: "100.00", paid: "0.00",
    tender: "credit", opening: true, counts: [1, 1, 0],
    balances: { OPENING_BALANCE: "-100.00", SUP: "100.00" },
  },
];
