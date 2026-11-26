const mongoose = require("mongoose");
const JournalEntry = require("../models/JournalEntry");
const { recalculateAccountBalance } = require("./accountHelper");
const Account = require("../models/Account");
const {
  getCurrentBusinessTimeInput,
  parseBusinessDateTime,
} = require("./businessDate");

const recalculateUniqueAccounts = async (lines = []) => {
  const uniqueAccounts = [
    ...new Set(lines.map((line) => line?.account?.toString()).filter(Boolean)),
  ];

  if (uniqueAccounts.length === 0) {
    return;
  }

  await Promise.all(
    uniqueAccounts.map((accountId) => recalculateAccountBalance(accountId)),
  );
};

const buildPaymentLines = ({
  sourceType,
  accountId,
  counterPartyAccountId,
  amount,
  paymentType,
}) => {
  const paymentAccount = new mongoose.Types.ObjectId(accountId);
  const counterpartyAccount = new mongoose.Types.ObjectId(counterPartyAccountId);
  const line = (account, type) => ({
    account,
    type,
    amount,
    paymentType: paymentType || "cash",
  });

  switch (sourceType) {
    case "receive_payment":
      return [line(paymentAccount, "debit"), line(counterpartyAccount, "credit")];
    case "pay_bill":
    case "purchase_payment":
    case "refund_payment":
      return [line(counterpartyAccount, "debit"), line(paymentAccount, "credit")];
    case "purchase_return_payment":
      return [line(paymentAccount, "debit"), line(counterpartyAccount, "credit")];
    default:
      throw new Error(`Unsupported payment sourceType: ${sourceType}`);
  }
};

const createPaymentEntry = async ({
  userId,
  referenceId,
  sourceType,
  billNo,
  accountId,
  counterPartyAccountId,
  amount,
  paymentType,
  description = "",
  originModule = "",
  moduleScope = undefined,
  customerId = null,
  supplierId = null,
  partyId = null,
  paymentComponentId = null,
  invoiceId = null,
  invoiceModel = null,
  entryDate = new Date(),
  entryTime = getCurrentBusinessTimeInput(),
  session = null,
}) => {
  amount = Number(amount);

  if (!accountId || !counterPartyAccountId || !amount) {
    throw new Error("Missing required payment fields");
  }

  if (
    !mongoose.Types.ObjectId.isValid(accountId) ||
    !mongoose.Types.ObjectId.isValid(counterPartyAccountId)
  ) {
    throw new Error("Invalid payment account");
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Invalid payment amount");
  }

  const lines = buildPaymentLines({
    sourceType,
    accountId,
    counterPartyAccountId,
    amount,
    paymentType,
  });

  const journal = new JournalEntry({
    date: parseBusinessDateTime(entryDate || new Date(), entryTime, {
      defaultTime: "00:00",
      label: "payment entry date",
    }),
    time: entryTime || "",
    sourceType,
    originModule,
    moduleScope,
    referenceId,
    paymentComponentId: paymentComponentId || null,
    invoiceId: invoiceId || null,
    invoiceModel: invoiceModel || null,
    billNo,
    createdBy: userId,
    description,

    customerId: customerId || null,
    supplierId: supplierId || null,
    partyId: partyId || null,

    lines,
  });

  if (session) {
    await journal.save({ session });
  } else {
    await journal.save();
  }

  if (!session) {
    await recalculateUniqueAccounts(lines);
  }

  return journal;
};

const createDiscountEntry = async ({
  userId,
  referenceId,
  billNo,
  customerAccountId,
  discountAmount,
  description = "",
  originModule = "",
  sourceType = "sale_discount",
  discountAccountCode = "SALES_DISCOUNT",
  discountAccountName = "sales discount",
  entryDate = new Date(),
  entryTime = getCurrentBusinessTimeInput(),
  customerId = null,
  supplierId = null,
  partyId = null,
  session = null,
}) => {
  discountAmount = Number(discountAmount);

  if (!customerAccountId || !discountAmount) {
    throw new Error("Missing required discount fields");
  }

  if (!mongoose.Types.ObjectId.isValid(customerAccountId)) {
    throw new Error("Invalid customer account");
  }

  if (!Number.isFinite(discountAmount) || discountAmount <= 0) {
    throw new Error("Invalid discount amount");
  }

  let accountQuery = Account.findOne({
    code: discountAccountCode,
    userId,
  });

  if (session) {
    accountQuery = accountQuery.session(session);
  }

  let salesDiscountAccount = await accountQuery;

  if (!salesDiscountAccount) {
    if (session) {
      const createdAccounts = await Account.create(
        [
          {
            userId,
            name: discountAccountName,
            type: "Expense",
            normalBalance: "debit",
            code: discountAccountCode,
            category: "discount",
            isSystem: true,
          },
        ],
        { session },
      );

      salesDiscountAccount = createdAccounts[0];
    } else {
      salesDiscountAccount = await Account.create({
        userId,
        name: discountAccountName,
        type: "Expense",
        normalBalance: "debit",
        code: discountAccountCode,
        category: "discount",
        isSystem: true,
      });
    }
  }

  let lines = [];

  if (sourceType === "purchase_discount") {
    lines = [
      {
        account: new mongoose.Types.ObjectId(customerAccountId),
        type: "debit",
        amount: discountAmount,
      },
      {
        account: new mongoose.Types.ObjectId(salesDiscountAccount._id),
        type: "credit",
        amount: discountAmount,
      },
    ];
  } else {
    lines = [
      {
        account: new mongoose.Types.ObjectId(salesDiscountAccount._id),
        type: "debit",
        amount: discountAmount,
      },
      {
        account: new mongoose.Types.ObjectId(customerAccountId),
        type: "credit",
        amount: discountAmount,
      },
    ];
  }

  const journal = new JournalEntry({
    date: parseBusinessDateTime(entryDate || new Date(), entryTime, {
      defaultTime: "00:00",
      label: "discount entry date",
    }),
    time: entryTime || "",
    sourceType,
    originModule,
    referenceId,
    billNo,
    createdBy: userId,
    description,

    customerId: customerId || null,
    supplierId: supplierId || null,
    partyId: partyId || null,

    lines,
  });

  if (session) {
    await journal.save({ session });
  } else {
    await journal.save();
  }

  if (!session) {
    await recalculateUniqueAccounts(lines);
  }

  return journal;
};

const createReceivePaymentDiscountEntry = async ({
  userId,
  referenceId,
  billNo,
  customerAccountId,
  discountAmount,
  description = "",
  originModule = "",
  customerId = null,
  partyId = null,
  entryDate = new Date(),
  entryTime = getCurrentBusinessTimeInput(),
  session = null,
}) => {
  discountAmount = Number(discountAmount);

  if (!customerAccountId || !discountAmount) {
    throw new Error("Missing required receive payment discount fields");
  }

  if (!mongoose.Types.ObjectId.isValid(customerAccountId)) {
    throw new Error("Invalid customer account");
  }

  if (!Number.isFinite(discountAmount) || discountAmount <= 0) {
    throw new Error("Invalid discount amount");
  }

  let accountQuery = Account.findOne({
    code: "RECEIVE_PAYMENT_DISCOUNT",
    userId,
  });

  if (session) {
    accountQuery = accountQuery.session(session);
  }

  let discountAccount = await accountQuery;

  if (!discountAccount) {
    if (session) {
      const createdAccounts = await Account.create(
        [
          {
            userId,
            name: "receive payment discount",
            type: "Expense",
            normalBalance: "debit",
            code: "RECEIVE_PAYMENT_DISCOUNT",
            category: "discount",
            isSystem: true,
          },
        ],
        { session },
      );

      discountAccount = createdAccounts[0];
    } else {
      discountAccount = await Account.create({
        userId,
        name: "receive payment discount",
        type: "Expense",
        normalBalance: "debit",
        code: "RECEIVE_PAYMENT_DISCOUNT",
        category: "discount",
        isSystem: true,
      });
    }
  }

  const lines = [
    {
      account: new mongoose.Types.ObjectId(discountAccount._id),
      type: "debit",
      amount: discountAmount,
    },
    {
      account: new mongoose.Types.ObjectId(customerAccountId),
      type: "credit",
      amount: discountAmount,
    },
  ];

  const journal = new JournalEntry({
    date: parseBusinessDateTime(entryDate || new Date(), entryTime, {
      defaultTime: "00:00",
      label: "receive payment discount date",
    }),
    time: entryTime || "",
    sourceType: "receive_payment_discount",
    originModule,
    referenceId,
    billNo,
    createdBy: userId,

    description: description || "Receive Payment Discount",

    customerId: customerId || null,
    partyId: partyId || null,

    lines,
  });

  if (session) {
    await journal.save({ session });
  } else {
    await journal.save();
  }

  if (!session) {
    await recalculateUniqueAccounts(lines);
  }

  return journal;
};

module.exports = {
  buildPaymentLines,
  createPaymentEntry,
  createDiscountEntry,
  createReceivePaymentDiscountEntry,
};
