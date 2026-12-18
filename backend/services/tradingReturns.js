const { roundMoney } = require("../utils/money");
const { syncError } = require("./syncProtocol");
const { oid, SALE_RULE, PURCHASE_RULE, stockUnits, journalBalances, settlementLines, servesAs, owedBalance } = require("./tradingPostingRules");
const { money, checkExpectedVersions } = require("./tradingPayments");

const fields = new Set(["originalId", "items", "refundAmount", "paymentAccountId", "tender", "notes"]);
const fail = (message, code = "FINANCIAL_INVARIANT") => { throw syncError(code, message, 422); };
const journalLine = (account, type, amount) => ({ account, type, amount });
const units = 1000000;

function normalizeReturn(payload) {
  if (!payload || Object.keys(payload).some((field) => !fields.has(field)) || !oid(payload.originalId) ||
      !Array.isArray(payload.items) || !payload.items.length || payload.items.length > 100 ||
      (payload.notes !== undefined && (typeof payload.notes !== "string" || payload.notes.length > 1000))) {
    fail("Select an original invoice and its return quantities.", "INVALID_ENVELOPE");
  }
  const items = payload.items.map((item) => {
    if (!item || Object.keys(item).some((key) => !["productId", "quantity"].includes(key)) || !oid(item.productId) ||
        typeof item.quantity !== "number" || !Number.isFinite(item.quantity) || item.quantity <= 0 || item.quantity > 100000000 ||
        stockUnits(item.quantity) / units !== item.quantity) fail("Return quantities must use the product's base unit.", "INVALID_ENVELOPE");
    return { productId: item.productId, quantity: item.quantity };
  });
  if (new Set(items.map(({ productId }) => productId)).size !== items.length) fail("Enter one total return quantity per product.");
  const paidAmount = money(payload.refundAmount ?? 0, true);
  if (paidAmount ? (!oid(payload.paymentAccountId) || !["cash", "bank", "online", "cheque"].includes(payload.tender)) :
    (payload.paymentAccountId != null || payload.tender != null)) fail("A refund requires an eligible payment account and tender.");
  return { items, originalId: payload.originalId, paidAmount, paymentAccountId: payload.paymentAccountId ?? null, tender: payload.tender ?? null,
    notes: payload.notes ?? "", accountIds: payload.paymentAccountId ? [payload.paymentAccountId] : [] };
}

function recordReturned(original, source) {
  const returned = { ...original.returned };
  for (const { productId, quantity } of source.lines) returned[productId] = (returned[productId] ?? 0) + stockUnits(quantity);
  return { ...original, returned, credited: roundMoney(original.credited + source.net), version: original.version + 1 };
}

function returnEffects(command, printed, { party, accounts, products, system, original, locked }, input, purchase) {
  if (!original || original.ruleVersion !== (purchase ? PURCHASE_RULE : SALE_RULE) || original.partyId !== party?.id ||
      !servesAs(party, purchase ? "supplier" : "customer") || !accounts[party.account] || locked || !oid(command.documentId) ||
      command.businessDate < original.businessDate) fail("The original financial record or dated return baseline is unavailable.", "FINANCIAL_STATE_UNAVAILABLE");
  const ids = input.items.map(({ productId }) => productId);
  checkExpectedVersions(command, [original.id, ...ids], { ...products, [original.id]: original });
  const grouped = new Map();
  for (const line of original.lines) {
    const candidates = grouped.get(line.productId) || [];
    candidates.push(line);
    grouped.set(line.productId, candidates);
  }
  const requested = new Map(input.items.map(({ productId, quantity }) => [productId, stockUnits(quantity)]));
  const remaining = new Map([...grouped].map(([id, lines]) => [id, lines.reduce((sum, line) => sum + stockUnits(line.quantity), 0) -
    (original.returned[id] ?? 0)]));
  if (ids.some((id) => !remaining.has(id) || requested.get(id) > remaining.get(id))) fail("The quantity exceeds the original invoice's remaining returnable stock.");
  const priorReturns = original.version > 0;
  const fullRemaining = [...remaining].every(([id, quantity]) => quantity === (requested.get(id) ?? 0));
  const fullOriginal = fullRemaining && !priorReturns;
  if (original.net <= 0 || (original.discount > 0 && !fullOriginal)) {
    fail("Zero-net or partial discounted returns require an approved accounting policy.", "RETURN_POLICY_REQUIRED");
  }
  const lines = [];
  const stock = [];
  const updated = [];
  for (const id of ids) {
    const product = products[id];
    const quantity = requested.get(id);
    if (!product || !Number.isSafeInteger(product.quantity) || (purchase && quantity < 10000) ||
        (purchase && product.quantity < quantity) || !Number.isSafeInteger(product.quantity + quantity)) {
      fail("The original product or available return stock is insufficient.");
    }
    const originals = grouped.get(id);
    if (!fullOriginal && new Set(originals.map((line) => JSON.stringify([line.price, purchase ? line.price : line.costPrice]))).size > 1) {
      fail("Partial returns with differing original line rates require explicit line allocation.", "RETURN_POLICY_REQUIRED");
    }
    const selected = fullOriginal ? originals : [{ ...originals[0], quantity: quantity / units }];
    for (const row of selected) {
      const costPrice = purchase ? row.price : row.costPrice;
      if (!Number.isFinite(costPrice) || costPrice < 0 || !Number.isFinite(row.price) || row.price < 0) fail("Original valuation is unavailable.");
      const total = purchase ? roundMoney(row.quantity * row.price) : row.quantity * row.price;
      lines.push({ productId: id, quantity: row.quantity, price: row.price, costPrice, total, profitReversed: (row.price - costPrice) * row.quantity });
      stock.push({ productId: id, direction: purchase ? "OUT" : "IN", quantity: row.quantity, rate: costPrice });
    }
    updated.push({ id, version: product.version + 1, quantity: product.quantity + (purchase ? -quantity : quantity),
      unitCost: product.unitCost, salePrice: product.salePrice });
  }
  const gross = fullOriginal ? original.gross : roundMoney(lines.reduce((sum, line) => sum + line.total, 0));
  const net = fullRemaining ? roundMoney(original.net - original.credited) : gross;
  const discount = fullOriginal ? original.discount : 0;
  if (net <= 0 || roundMoney(original.credited + net) > original.net || input.paidAmount > net) fail("The credit exceeds the original returnable invoice amount.");
  const partyAccount = party.account;
  const before = roundMoney(owedBalance(party, accounts[partyAccount], purchase ? "supplier" : "customer"));
  if (input.paidAmount > Math.max(0, roundMoney(net - Math.max(0, before))) ||
      (input.paidAmount && (input.paymentAccountId === partyAccount || !accounts[input.paymentAccountId]?.tender?.includes(input.tender)))) {
    fail("The refund exceeds the credit available after reversal or the tender is not authorized.");
  }
  const cogs = lines.reduce((total, line) => total + line.quantity * line.costPrice, 0);
  const kind = purchase ? "purchase_return" : "refund_invoice";
  const journal = [{ kind, lines: purchase ?
    [journalLine(partyAccount, "debit", net), journalLine(system.inventory, "credit", net)] :
    [journalLine(partyAccount, "credit", net), journalLine(system.saleReturn, "debit", net),
      ...(cogs ? [journalLine(system.inventory, "debit", cogs), journalLine(system.cogs, "credit", cogs)] : [])] }];
  if (purchase && discount) {
    if (!original.discountAccount) fail("The original Purchase Discount GL cannot be verified.", "RETURN_POLICY_REQUIRED");
    journal.push({ kind, lines: [journalLine(original.discountAccount, "debit", discount), journalLine(system.inventory, "credit", discount)] });
  }
  const payments = [];
  if (input.paidAmount) {
    const tender = input.tender === "bank" ? "online" : input.tender;
    journal.push({ kind: purchase ? "purchase_return_payment" : "refund_payment",
      lines: settlementLines({ outgoing: !purchase, partyAccount, paymentAccount: input.paymentAccountId, amount: input.paidAmount })
        .map((line) => ({ ...line, paymentType: tender })) });
    payments.push({ documentId: command.documentId, accountId: input.paymentAccountId, amount: input.paidAmount, tender });
  }
  const account = journalBalances(journal, accounts).map((row) => ({ ...row, version: accounts[row.id].version + 1 }));
  const source = { id: command.documentId, number: printed, type: command.type, ruleVersion: command.ruleVersion, businessDate: command.businessDate,
    partyId: party.id, partyName: party.name, partyPhone: party.phone, originalId: original.id, originalNumber: original.number,
    supplierReference: purchase ? original.supplierReference : "", gross, discount, net, paid: input.paidAmount, outstanding: roundMoney(net - input.paidAmount),
    notes: input.notes, paymentType: input.tender ?? "credit", accountId: input.paymentAccountId, lines };
  return { source, journal, stock, products: updated, payments, account, party: account.filter(({ id }) => id === partyAccount) };
}

module.exports = { normalizeReturn, returnEffects, recordReturned };
