const Account = require("../models/Account");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Party = require("../models/Party");
const WeavingParty = require("../models/WeavingParty");
const JournalEntry = require("../models/JournalEntry");
const { createReversalEntry } = require("../utils/journalReversal");
const {
  getScopedBusinessValueAccountConfig,
  getScopedBusinessValueOrigin,
} = require("../utils/businessValueModuleScope");
const { applyModuleScopeFilter } = require("../utils/moduleScope");

const MODULE_CAPABILITIES = Object.freeze({
  trading: { enabled: true, counterparties: ["supplier", "party", "customer"] },
  travel: { enabled: true, counterparties: ["supplier", "party", "customer"] },
  weaving: { enabled: true, counterparties: ["weaving_party"] },
  installments: { enabled: false, counterparties: [], adapter: "installments-business-value" },
});

const ACCOUNT_CONFIG = Object.freeze({
  asset: { name: "Business Fixed Assets", code: "BUSINESS_FIXED_ASSETS", type: "Asset", category: "fixed", normalBalance: "debit" },
  gain: { name: "Gain on Asset Disposal", code: "ASSET_DISPOSAL_GAIN", type: "Income", category: "other_income", normalBalance: "credit" },
  loss: { name: "Loss on Asset Disposal", code: "ASSET_DISPOSAL_LOSS", type: "Expense", category: "other_expense", normalBalance: "debit" },
  legacyEquity: { name: "Legacy Asset Capital", code: "LEGACY_ASSET_CAPITAL", type: "Equity", category: "capital", normalBalance: "credit" },
});

const money = (value) => Number(Number(value || 0).toFixed(2));

const calculateAssetSalePosition = ({ availableQuantity, saleQuantity }) => {
  const available = Number(availableQuantity);
  const sold = Number(saleQuantity);
  if (!Number.isFinite(sold) || sold <= 0) {
    throw Object.assign(new Error("Sale quantity must be greater than zero."), { statusCode: 400 });
  }
  if (!Number.isFinite(available) || available <= 0 || sold > available) {
    throw Object.assign(new Error("Sale quantity exceeds available quantity."), { statusCode: 400 });
  }
  const remainingQuantity = money(available - sold);
  return { quantity: sold, remainingQuantity, isFullSale: remainingQuantity === 0 };
};

const getOrCreateSystemAccount = async (userId, moduleScope, kind, session) => {
  const config = getScopedBusinessValueAccountConfig(ACCOUNT_CONFIG[kind], moduleScope);
  return Account.findOneAndUpdate(
    { userId, moduleScope: config.moduleScope, code: config.code },
    { $setOnInsert: { userId, moduleScope: config.moduleScope, name: config.name, code: config.code, type: config.type, category: config.category, normalBalance: config.normalBalance, isSystem: true, isActive: true } },
    { new: true, upsert: true, setDefaultsOnInsert: true, session },
  );
};

const getPaymentAccount = async ({ userId, moduleScope, accountId, paymentMethod, session }) => {
  const query = { _id: accountId, userId, isActive: { $ne: false }, category: paymentMethod === "cash" ? "cash" : { $in: ["bank", "online", "cheque"] } };
  applyModuleScopeFilter(query, moduleScope);
  const account = await Account.findOne(query).session(session || null);
  if (!account) throw Object.assign(new Error("Valid payment account is required."), { statusCode: 400 });
  return account;
};

const counterpartyQuery = (moduleScope) =>
  moduleScope === "trading"
    ? { moduleScope: { $in: ["trading", "both", null, ""] } }
    : { moduleScope: { $in: [moduleScope, "both"] } };

const getCounterpartyAccount = async ({ userId, moduleScope, counterpartyType, counterpartyId, purpose, session }) => {
  const allowed = MODULE_CAPABILITIES[moduleScope]?.counterparties || [];
  if (!allowed.includes(counterpartyType)) throw Object.assign(new Error("Counterparty is not supported for this module."), { statusCode: 400 });
  let record;
  if (counterpartyType === "weaving_party") {
    record = await WeavingParty.findOne({ _id: counterpartyId, userId, isActive: true, isHidden: { $ne: true }, role: { $in: [purpose, "both"] } }).session(session || null);
    if (record?.accountId) return { record, accountId: record.accountId };
  } else if (counterpartyType === "party") {
    record = await Party.findOne({ _id: counterpartyId, userId, isActive: true, isDeleted: { $ne: true }, role: { $in: [purpose, "both"] }, ...counterpartyQuery(moduleScope) }).session(session || null);
  } else if (counterpartyType === "supplier") {
    record = await Supplier.findOne({ _id: counterpartyId, userId, isDeleted: { $ne: true }, ...counterpartyQuery(moduleScope) }).session(session || null);
  } else {
    record = await Customer.findOne({ _id: counterpartyId, createdBy: userId, isActive: true, ...counterpartyQuery(moduleScope) }).session(session || null);
  }
  if (!record?.account) throw Object.assign(new Error("Valid counterparty account is required."), { statusCode: 400 });
  return { record, accountId: record.account };
};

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

const createAssetJournal = async ({ userId, moduleScope, transactionType, assetId, transactionId, date, notes, lines, counterpartyType, counterpartyId, session }) => {
  const payload = {
    date, description: `Business asset ${transactionType}`, note: notes || "", lines,
    createdBy: userId, moduleScope, sourceType: `business_asset_${transactionType}`,
    originModule: getScopedBusinessValueOrigin(`business_asset_${transactionType}`, moduleScope),
    referenceId: transactionId, invoiceId: assetId, invoiceModel: "BusinessAsset",
  };
  if (counterpartyType === "customer") payload.customerId = counterpartyId;
  if (counterpartyType === "supplier") payload.supplierId = counterpartyId;
  if (counterpartyType === "party") payload.partyId = counterpartyId;
  const [journal] = await JournalEntry.create([payload], { session });
  return journal;
};

const listOptions = async ({ userId, moduleScope }) => {
  const accountQuery = { userId, isActive: { $ne: false }, category: { $in: ["cash", "bank", "online", "cheque"] } };
  applyModuleScopeFilter(accountQuery, moduleScope);
  const accounts = await Account.find(accountQuery).select("name code category").sort({ category: 1, name: 1 }).lean();
  const scope = counterpartyQuery(moduleScope);
  let counterparties = [];
  if (moduleScope === "weaving") {
    counterparties = (await WeavingParty.find({ userId, isActive: true, isHidden: { $ne: true } }).select("name role accountId").sort({ name: 1 }).lean()).map((row) => ({ ...row, type: "weaving_party" }));
  } else {
    const [customers, suppliers, parties] = await Promise.all([
      Customer.find({ createdBy: userId, isActive: true, ...scope }).select("name account").lean(),
      Supplier.find({ userId, isDeleted: { $ne: true }, ...scope }).select("name account").lean(),
      Party.find({ userId, isActive: true, isDeleted: { $ne: true }, ...scope }).select("name role account").lean(),
    ]);
    counterparties = [
      ...customers.map((row) => ({ ...row, type: "customer" })),
      ...suppliers.map((row) => ({ ...row, type: "supplier" })),
      ...parties.map((row) => ({ ...row, type: "party" })),
    ];
  }
  return { accounts, counterparties, capability: MODULE_CAPABILITIES[moduleScope] };
};

module.exports = {
  MODULE_CAPABILITIES, money, calculateAssetSalePosition, getOrCreateSystemAccount, getPaymentAccount,
  getCounterpartyAccount, buildPurchaseLines, buildSaleLines, createAssetJournal,
  createReversalEntry, listOptions,
};
