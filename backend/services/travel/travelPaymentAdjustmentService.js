const mongoose = require("mongoose");

const Account = require("../../models/Account");
const JournalEntry = require("../../models/JournalEntry");
const { MODULE_SCOPES } = require("../../utils/moduleScope");
const { parseBusinessDateTime } = require("../../utils/businessDate");

const ADJUSTMENT_TYPES = Object.freeze({
  NONE: "none",
  DISCOUNT: "discount",
  ADDITIONAL_CHARGES: "additional_charges",
});

const TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES = Object.freeze({
  receive: Object.freeze([
    "receive_payment",
    "travel_receive_payment_adjustment",
  ]),
  vendor: Object.freeze(["pay_bill", "travel_vendor_payment_adjustment"]),
});

const roundMoney = (value = 0) =>
  Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

const normalizeAdjustmentType = (value = "none") => {
  const normalized = String(value || "none").trim().toLowerCase();
  if (!Object.values(ADJUSTMENT_TYPES).includes(normalized)) {
    const error = new Error("Invalid adjustment type");
    error.statusCode = 400;
    throw error;
  }
  return normalized;
};

const calculateTravelPaymentAdjustment = ({
  direction,
  amount = 0,
  adjustmentType = "none",
  adjustmentAmount = 0,
}) => {
  const principalAmount = roundMoney(amount);
  const type = normalizeAdjustmentType(adjustmentType);
  const normalizedAdjustment =
    type === ADJUSTMENT_TYPES.NONE ? 0 : roundMoney(adjustmentAmount);

  if (principalAmount < 0 || normalizedAdjustment < 0) {
    const error = new Error("Payment and adjustment amounts cannot be negative");
    error.statusCode = 400;
    throw error;
  }
  if (type !== ADJUSTMENT_TYPES.NONE && normalizedAdjustment <= 0) {
    const error = new Error("Adjustment amount must be greater than zero");
    error.statusCode = 400;
    throw error;
  }
  if (type === ADJUSTMENT_TYPES.NONE && principalAmount <= 0) {
    const error = new Error("Payment amount must be greater than zero");
    error.statusCode = 400;
    throw error;
  }
  if (type === ADJUSTMENT_TYPES.DISCOUNT && principalAmount <= 0) {
    const error = new Error("A discount requires an actual payment amount");
    error.statusCode = 400;
    throw error;
  }
  if (!["receive", "vendor"].includes(direction)) {
    throw new Error("Invalid Travel payment direction");
  }

  const actualCashAmount = roundMoney(
    principalAmount +
      (type === ADJUSTMENT_TYPES.ADDITIONAL_CHARGES
        ? normalizedAdjustment
        : 0),
  );
  const balanceAdjustmentAmount = roundMoney(
    principalAmount +
      (type === ADJUSTMENT_TYPES.DISCOUNT ? normalizedAdjustment : 0),
  );

  return {
    adjustmentType: type,
    adjustmentAmount: normalizedAdjustment,
    principalAmount,
    actualCashAmount,
    balanceAdjustmentAmount,
  };
};

const ensureTravelAccount = async ({
  userId,
  code,
  name,
  type,
  normalBalance,
  category,
  session,
}) => {
  const query = Account.findOneAndUpdate(
    { userId, code, moduleScope: MODULE_SCOPES.TRAVEL },
    {
      $set: { isActive: true },
      $setOnInsert: {
        userId,
        code,
        moduleScope: MODULE_SCOPES.TRAVEL,
        name,
        type,
        normalBalance,
        category,
        openingBalance: 0,
        balance: 0,
        isSystem: true,
      },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true, session },
  );
  return query;
};

const buildTravelAdjustmentLines = ({
  direction,
  adjustmentType,
  adjustmentAmount,
  counterPartyAccountId,
  adjustmentAccountId,
}) => {
  const counterpartyAccount = new mongoose.Types.ObjectId(counterPartyAccountId);
  const adjustmentAccount = new mongoose.Types.ObjectId(adjustmentAccountId);
  const isAdditional = adjustmentType === ADJUSTMENT_TYPES.ADDITIONAL_CHARGES;

  if (direction === "receive" && isAdditional) {
    return [
      { account: counterpartyAccount, type: "debit", amount: adjustmentAmount },
      { account: adjustmentAccount, type: "credit", amount: adjustmentAmount },
    ];
  }
  if (direction === "receive") {
    return [
      { account: adjustmentAccount, type: "debit", amount: adjustmentAmount },
      { account: counterpartyAccount, type: "credit", amount: adjustmentAmount },
    ];
  }
  if (isAdditional) {
    return [
      { account: adjustmentAccount, type: "debit", amount: adjustmentAmount },
      { account: counterpartyAccount, type: "credit", amount: adjustmentAmount },
    ];
  }
  return [
    { account: counterpartyAccount, type: "debit", amount: adjustmentAmount },
    { account: adjustmentAccount, type: "credit", amount: adjustmentAmount },
  ];
};

const postTravelPaymentAdjustment = async ({
  userId,
  referenceId,
  billNo,
  direction,
  counterPartyAccountId,
  adjustmentType,
  adjustmentAmount,
  originModule,
  description,
  customerId = null,
  supplierId = null,
  partyId = null,
  entryDate,
  entryTime,
  session,
}) => {
  if (adjustmentType === ADJUSTMENT_TYPES.NONE || !(adjustmentAmount > 0)) {
    return null;
  }

  const isAdditional = adjustmentType === ADJUSTMENT_TYPES.ADDITIONAL_CHARGES;
  const account = await ensureTravelAccount({
    userId,
    code:
      direction === "receive"
        ? isAdditional
          ? "TRAVEL_SALES"
          : "TRAVEL_DISCOUNT"
        : "TRAVEL_COST",
    name:
      direction === "receive"
        ? isAdditional
          ? "travel sales"
          : "travel discount"
        : "cost of travel service",
    type:
      direction === "receive" && isAdditional ? "Income" : "Expense",
    normalBalance:
      direction === "receive" && isAdditional ? "credit" : "debit",
    category:
      direction === "receive"
        ? isAdditional
          ? "service"
          : "discount"
        : "other_expense",
    session,
  });

  const lines = buildTravelAdjustmentLines({
    direction,
    adjustmentType,
    adjustmentAmount,
    counterPartyAccountId,
    adjustmentAccountId: account._id,
  });

  const journal = new JournalEntry({
    date: parseBusinessDateTime(entryDate || new Date(), entryTime || "", {
      defaultTime: "00:00",
      label: "Travel payment adjustment date",
    }),
    time: entryTime || "",
    sourceType:
      direction === "receive"
        ? "travel_receive_payment_adjustment"
        : "travel_vendor_payment_adjustment",
    originModule,
    moduleScope: MODULE_SCOPES.TRAVEL,
    referenceId,
    billNo,
    createdBy: userId,
    description,
    customerId,
    supplierId,
    partyId,
    lines,
  });
  await journal.save({ session });
  return journal;
};

module.exports = {
  ADJUSTMENT_TYPES,
  TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES,
  buildTravelAdjustmentLines,
  calculateTravelPaymentAdjustment,
  normalizeAdjustmentType,
  postTravelPaymentAdjustment,
};
