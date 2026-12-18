const { roundMoney } = require("../utils/money");
const { PURCHASE_RULE, calculatePurchaseTotals } = require("../utils/purchaseAccounting");
const { syncError } = require("./syncProtocol");
const { additionalTradingRules } = require("./tradingCommandCatalogue");

const SALE_RULE = "trading-sale-gross-discount-v1";
const accountIds = Object.freeze({ inventory: "INVENTORY", sales: "INC-SALES", cogs: "COGS", saleDiscount: "SALES_DISCOUNT", purchaseDiscount: "PURCHASE_DISCOUNT" });
const extendedRules = Object.freeze({
  "receipt.create": Object.freeze({ version: "trading-receipt-v1", kind: "settlement", purchase: false, permission: "receive_payments.create", view: "receive_payments.view", series: "receipt" }),
  "pay-bill.create": Object.freeze({ version: "trading-pay-bill-v1", kind: "settlement", purchase: true, permission: "pay_bills.create", view: "pay_bills.view", series: "payment" }),
  "transfer.create": Object.freeze({ version: "trading-transfer-v1", kind: "cash", permission: "accounts.edit", view: "accounts.view", series: "transfer" }),
  "expense.post": Object.freeze({ version: "trading-expense-v1", kind: "cash", permission: "expenses.create", view: "expenses.view", series: "expense" }),
  "sale-return.create": Object.freeze({ version: "trading-sale-return-v1", kind: "return", purchase: false, permission: "refunds.create",
    view: "refunds.view", payment: "sales.receive_payment", series: "sale-return" }),
  "purchase-return.create": Object.freeze({ version: "trading-purchase-return-v1", kind: "return", purchase: true, permission: "purchase_returns.create",
    view: "purchase_returns.view", payment: "pay_bills.create", series: "purchase-return" }),
});
const oid = (value) => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const number = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000000;
const quantityStep = 1000000;
const stockUnits = (value) => Math.round(value * quantityStep);
const balanceValue = (value) => Number(Number(value).toFixed(8));
const expense = (code, message) => { throw syncError(code, message, 422); };

function tradingRule(command) {
  const entry = Object.hasOwn(extendedRules, command.type) ? extendedRules[command.type] :
    Object.hasOwn(additionalTradingRules, command.type) && additionalTradingRules[command.type];
  if (command.module === "trading" && entry && entry.version === command.ruleVersion) return entry;
  if (command.module === "trading" && command.type === "purchase.create" && command.ruleVersion === PURCHASE_RULE) {
    return { purchase: true, permission: "purchases.create", payment: "pay_bills.create", view: "purchases.view", series: "purchase-internal" };
  }
  if (command.module === "trading" && command.type === "sale.create" && command.ruleVersion === SALE_RULE) {
    return { purchase: false, permission: "sales.create", payment: "sales.receive_payment", view: "sales.view", series: "sale-invoice" };
  }
  expense("UNSUPPORTED_RULE", "Only approved Trading posting rules are available.");
}

function supportsTrading(command) {
  if (command.module !== "trading") return false;
  return (command.type === "sale.create" && command.ruleVersion === SALE_RULE) ||
    (command.type === "purchase.create" && command.ruleVersion === PURCHASE_RULE) ||
    [extendedRules, additionalTradingRules].some((rules) => Object.hasOwn(rules, command.type) && rules[command.type].version === command.ruleVersion);
}

const line = (account, type, amount) => ({ account: String(account), type, amount });

function sourceLines({ purchase, partyAccount, inventoryAccount, salesAccount, cogsAccount, gross, cogs }) {
  if (purchase) return [line(inventoryAccount, "debit", gross), line(partyAccount, "credit", gross)];
  return [line(partyAccount, "debit", gross), line(salesAccount, "credit", gross),
    line(cogsAccount, "debit", cogs), line(inventoryAccount, "credit", cogs)];
}

function discountLines({ purchase, partyAccount, discountAccount, amount }) {
  return [line(purchase ? partyAccount : discountAccount, "debit", amount), line(purchase ? discountAccount : partyAccount, "credit", amount)];
}

function settlementLines({ outgoing, partyAccount, paymentAccount, amount }) {
  return [line(outgoing ? partyAccount : paymentAccount, "debit", amount), line(outgoing ? paymentAccount : partyAccount, "credit", amount)];
}

function journalBalances(journal, accounts) {
  const deltas = new Map();
  for (const entry of journal) for (const { account, type, amount } of entry.lines) {
    if (!accounts[account] || !Number.isFinite(accounts[account].balance)) expense("FINANCIAL_STATE_UNAVAILABLE", "A journal account is unavailable.");
    deltas.set(account, (deltas.get(account) ?? 0) + amount * (accounts[account].normalBalance === type ? 1 : -1));
  }
  return [...deltas].map(([id, delta]) => ({ id, previous: balanceValue(accounts[id].balance), delta: balanceValue(delta),
    balance: balanceValue(accounts[id].balance + delta) }));
}

function saleLine(item, product) {
  const quantity = Number(item.quantity);
  const price = Number(item.price);
  const costPrice = Number(product.unitCost || 0);
  return { ...item, productId: String(product.id ?? product._id), quantity, price, total: quantity * price,
    costPrice, profit: (price - costPrice) * quantity, margin: price > 0 ? Number((((price - costPrice) / price) * 100).toFixed(2)) : 0 };
}

function calculateSaleTotals(lines, { discountAmount = 0, discountPercent = 0, paidAmount = 0 }, { allowAdvance = false } = {}) {
  const gross = roundMoney(lines.reduce((sum, item) => sum + item.total, 0));
  const discount = discountPercent ? roundMoney(gross * discountPercent / 100) : roundMoney(discountAmount);
  const net = roundMoney(gross - discount);
  const paid = roundMoney(paidAmount);
  const cogs = lines.reduce((sum, item) => sum + item.quantity * item.costPrice, 0);
  if (!number(gross) || !gross || !Number.isFinite(cogs) || cogs < 0.01 || net < 0 || (!allowAdvance && paid > net)) {
    expense("FINANCIAL_INVARIANT", "Invalid invoice totals, positive sale cost or initial payment.");
  }
  return { gross, discount, net, paid, cogs };
}

const fields = new Set(["partyId", "items", "discountAmount", "discountPercent", "paidAmount", "paymentType", "paymentAccountId", "supplierReference", "notes"]);
const itemFields = new Set(["productId", "quantity", "price", "salePrice"]);

function normalizeTrading(payload, purchase) {
  if (!payload || Object.keys(payload).some((key) => !fields.has(key)) || !oid(payload.partyId) ||
      !Array.isArray(payload.items) || !payload.items.length || payload.items.length > 100 ||
      (!purchase && payload.supplierReference !== undefined)) expense("INVALID_ENVELOPE", "Invalid or unsupported Trading invoice fields.");
  const items = payload.items.map((item) => {
    if (!item || Object.keys(item).some((key) => !itemFields.has(key)) || !oid(item.productId) ||
        !number(item.quantity) || item.quantity <= 0 || Math.abs(item.quantity - stockUnits(item.quantity) / quantityStep) > Number.EPSILON ||
        !number(item.price) || (!purchase && (item.price <= 0 || item.salePrice !== undefined)) ||
        (item.salePrice !== undefined && !number(item.salePrice))) expense("INVALID_ENVELOPE", "The invoice requires valid base-unit item quantities and prices.");
    return item;
  });
  const discountAmount = payload.discountAmount ?? 0;
  const discountPercent = payload.discountPercent ?? 0;
  const paidAmount = payload.paidAmount ?? 0;
  const paymentAccountId = payload.paymentAccountId ?? null;
  const paymentType = payload.paymentType ?? "credit";
  if (![discountAmount, discountPercent, paidAmount].every(number) || discountPercent > 100 || (discountAmount && discountPercent) ||
      (paidAmount ? !oid(paymentAccountId) || !["cash", "bank", "online", "cheque"].includes(paymentType) : paymentAccountId !== null || paymentType !== "credit")) {
    expense("FINANCIAL_INVARIANT", "Invalid invoice discount or initial payment.");
  }
  const supplierReference = payload.supplierReference ?? "";
  const notes = payload.notes ?? "";
  if (typeof supplierReference !== "string" || supplierReference.length > 128 || /^opening$/i.test(supplierReference.trim()) ||
      typeof notes !== "string" || notes.length > 1000) expense("INVALID_ENVELOPE", "Invalid invoice reference or notes.");
  return { items, partyId: payload.partyId, discountAmount, discountPercent, paidAmount: roundMoney(paidAmount), paymentType,
    paymentAccountId, supplierReference: supplierReference.trim(), notes };
}

// A Trading Party acts as a customer, a supplier or both (its role); Customers and Suppliers keep their own kind.
function servesAs(party, side) {
  return party?.kind === side || (party?.kind === "party" && (party.role === side || party.role === "both"));
}

// The amount owed in the operation's direction: receivable for customer flows, payable for supplier flows.
// Customer and supplier accounts already carry that direction; a Party's single account follows its normal balance.
function owedBalance(party, account, side) {
  if (party.kind !== "party") return account.balance;
  return account.normalBalance === (side === "customer" ? "debit" : "credit") ? account.balance : -account.balance;
}

function tradingEffects(command, printed, state) {
  const { purchase } = tradingRule(command);
  const input = normalizeTrading(command.payload, purchase);
  if (!oid(command.documentId) || !state || state.locked || !state.party || state.party.id !== input.partyId ||
      !servesAs(state.party, purchase ? "supplier" : "customer")) expense("FINANCIAL_STATE_UNAVAILABLE", "The dated financial baseline or counterparty is unavailable.");

  const stock = new Map();
  const lines = input.items.map((item) => {
    const product = state.products[item.productId];
    if (!product || !number(product.unitCost) || !Number.isSafeInteger(product.version) || !Number.isSafeInteger(product.quantity)) {
      expense("FINANCIAL_STATE_UNAVAILABLE", "The authoritative product, costing or inventory record is unavailable.");
    }
    const before = stock.get(product.id) || { id: product.id, version: product.version, quantity: product.quantity,
      unitCost: product.unitCost, salePrice: product.salePrice };
    const movement = stockUnits(item.quantity) * (purchase ? 1 : -1);
    before.quantity += movement;
    if (!Number.isSafeInteger(before.quantity) || before.quantity < 0) expense("FINANCIAL_INVARIANT", "Insufficient available stock.");
    if (purchase) {
      before.unitCost = item.price;
      before.salePrice = item.salePrice ?? product.salePrice;
    }
    stock.set(product.id, before);
    return purchase ? { ...item, salePrice: before.salePrice } : saleLine(item, product);
  });
  if (command.expectedVersions.length !== stock.size || command.expectedVersions.some(({ recordId, version }) => stock.get(recordId)?.version !== version)) {
    expense("VERSION_CONFLICT", "An authoritative stock version changed.");
  }
  const calculated = purchase ? calculatePurchaseTotals({ ...input, items: lines }, { verifySubmitted: false }) : null;
  const { gross, discount, net, cogs } = purchase ? { gross: calculated.totalAmount, discount: calculated.discountAmount,
    net: calculated.grandTotal, cogs: 0 } : calculateSaleTotals(lines, input);
  if (purchase && (!number(gross) || input.paidAmount > net)) expense("FINANCIAL_INVARIANT", "Invalid purchase total or initial payment.");

  const needs = ["inventory", ...(!purchase ? ["sales", "cogs"] : []), ...(discount ? [purchase ? "purchaseDiscount" : "saleDiscount"] : [])];
  const accounts = state.accounts;
  const system = Object.fromEntries(needs.map((role) => [role, state.system[role]]));
  const destination = accounts[input.paymentAccountId];
  if (!accounts[state.party.account] || needs.some((role) => !accounts[system[role]]) ||
      (input.paidAmount && (!destination?.tender || !destination.tender.includes(input.paymentType)))) {
    expense("FINANCIAL_STATE_UNAVAILABLE", "An eligible posting or payment account is unavailable.");
  }
  const partyAccount = state.party.account;
  const journal = [{ kind: purchase ? "purchase_invoice" : "sale_invoice", lines: sourceLines({ purchase, partyAccount, inventoryAccount: system.inventory,
    salesAccount: system.sales, cogsAccount: system.cogs, gross, cogs }) }];
  if (discount) journal.push({ kind: purchase ? "purchase_discount" : "sale_discount", lines: discountLines({ purchase,
    partyAccount, discountAccount: system[purchase ? "purchaseDiscount" : "saleDiscount"], amount: discount }) });
  const payments = [];
  if (input.paidAmount) {
    const tender = input.paymentType === "bank" ? "online" : input.paymentType;
    journal.push({ kind: purchase ? "purchase_payment" : "receive_payment", lines: settlementLines({ outgoing: purchase, partyAccount,
      paymentAccount: input.paymentAccountId, amount: input.paidAmount }).map((entry) => ({ ...entry, paymentType: tender })) });
    payments.push({ documentId: command.documentId, amount: input.paidAmount, accountId: input.paymentAccountId, tender });
  }
  const account = journalBalances(journal, accounts);
  const party = account.filter(({ id }) => id === partyAccount);
  const source = { id: command.documentId, number: printed, type: command.type, ruleVersion: command.ruleVersion, businessDate: command.businessDate,
    partyId: state.party.id, partyName: state.party.name, partyPhone: state.party.phone, lines: calculated?.items ?? lines, supplierReference: input.supplierReference,
    gross, discount, discountPercent: input.discountPercent, net, paid: input.paidAmount, outstanding: roundMoney(net - input.paidAmount), cogs,
    accountId: input.paymentAccountId, paymentType: input.paymentType, notes: input.notes };
  const movements = source.lines.map((item) => ({ productId: item.productId, direction: purchase ? "IN" : "OUT", quantity: item.quantity,
    rate: purchase ? item.price : item.costPrice }));
  return { source, journal, stock: movements, products: [...stock.values()].map((item) => ({ ...item, version: item.version + 1 })),
    payments, account, party };
}

module.exports = { SALE_RULE, PURCHASE_RULE, accountIds, extendedRules, oid, stockUnits, balanceValue, tradingRule, supportsTrading,
  normalizeTrading, tradingEffects, sourceLines, saleLine, calculateSaleTotals, discountLines, settlementLines, journalBalances, servesAs, owedBalance };
