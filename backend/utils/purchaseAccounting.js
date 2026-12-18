const { roundMoney } = require("./money");

const PURCHASE_RULE = "trading-purchase-gross-discount-v2";

const lockPurchaseInventory = (userId, session) => require("../models/Account").findOneAndUpdate(
  { userId, code: "INVENTORY", moduleScope: { $nin: ["travel", "weaving", "installments"] } },
  { $inc: { purchaseCreateRevision: 1 } },
  { session, strict: false, sort: { _id: 1 } },
);

const invalid = (message) => Object.assign(new Error(message), {
  statusCode: 400, code: "PURCHASE_TOTALS",
});

const number = (value, label) => {
  if (!["string", "number"].includes(typeof value) || String(value).trim() === "") {
    throw invalid(`${label} is required.`);
  }
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(Math.round(amount * 100))) {
    throw invalid(`Invalid ${label}.`);
  }
  return amount;
};

function calculatePurchaseTotals(input, { verifySubmitted = true } = {}) {
  const items = input.items.map((item) => {
    const quantity = number(item.quantity, "quantity");
    const price = number(item.price, "unit price");
    const total = roundMoney(number(quantity * price, "line total"));
    if (item.total != null && roundMoney(number(item.total, "line total")) !== total) {
      throw invalid("Purchase line total does not match quantity and price.");
    }
    return { ...item, quantity, price, total };
  });
  const submittedGross = input.isOpening || verifySubmitted ? roundMoney(number(input.totalAmount, "purchase total")) : null;
  const totalAmount = input.isOpening ? submittedGross : roundMoney(items.reduce((sum, item) => sum + item.total, 0));
  if (!input.isOpening && (!items.length || totalAmount <= 0)) throw invalid("Purchase requires positive item totals.");
  const discountPercent = number(input.discountPercent || 0, "discount percentage");
  const submittedDiscount = roundMoney(number(input.discountAmount || 0, "discount amount"));
  const discountAmount = discountPercent > 0
    ? roundMoney(totalAmount * discountPercent / 100)
    : submittedDiscount;
  const grandTotal = roundMoney(totalAmount - discountAmount);
  const paidAmount = roundMoney(number(input.paidAmount || 0, "payment amount"));

  if (discountPercent > 100 || grandTotal < 0 ||
      (input.isOpening && (discountAmount > 0 || discountPercent > 0))) {
    throw invalid("Discount exceeds the purchase total or is invalid for an opening purchase.");
  }
  if (verifySubmitted && (submittedGross !== totalAmount ||
      roundMoney(number(input.grandTotal, "net purchase total")) !== grandTotal)) {
    throw invalid("Purchase totals do not match the calculated discount and item amounts.");
  }
  return { items, totalAmount, discountPercent, discountAmount, grandTotal, paidAmount };
}

module.exports = { PURCHASE_RULE, calculatePurchaseTotals, lockPurchaseInventory };
