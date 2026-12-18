const { oid, journalBalances, settlementLines } = require("./tradingPostingRules");
const { syncError } = require("./syncProtocol");
const { money, checkExpectedVersions } = require("./tradingPayments");
const { roundMoney } = require("../utils/money");

const fail = (message, code = "FINANCIAL_INVARIANT") => { throw syncError(code, message, 422); };
const transferFields = new Set(["fromAccountId", "toAccountId", "amount", "notes", "currency"]);
const expenseFields = new Set(["categoryId", "entries", "notes", "currency"]);
const allowedTender = ["cash", "bank", "online", "cheque"];

function normalizeCashOperation(type, payload) {
  const transfer = type === "transfer.create";
  const fields = transfer ? transferFields : expenseFields;
  if (!payload || Object.keys(payload).some((field) => !fields.has(field)) ||
      (payload.currency !== undefined && payload.currency !== "PKR") ||
      (payload.notes !== undefined && (typeof payload.notes !== "string" || payload.notes.length > 1000))) {
    fail("Only the configured PKR operation and supported fields can be used offline.", "INVALID_ENVELOPE");
  }
  const common = { items: [], notes: payload.notes ?? "", currency: "PKR" };
  if (transfer) {
    const { fromAccountId, toAccountId } = payload;
    if (![fromAccountId, toAccountId].every(oid) || fromAccountId === toAccountId) fail("Select two different eligible accounts.");
    return { ...common, fromAccountId, toAccountId, amount: money(payload.amount), accountIds: [fromAccountId, toAccountId] };
  }
  if (!oid(payload.categoryId) || !Array.isArray(payload.entries) || !payload.entries.length || payload.entries.length > 12) {
    fail("Select an existing category and at least one payment account.", "INVALID_ENVELOPE");
  }
  const entries = payload.entries.map((entry) => {
    if (!entry || Object.keys(entry).some((field) => !["accountId", "amount", "tender"].includes(field)) ||
        !oid(entry.accountId) || !allowedTender.includes(entry.tender)) fail("Select an eligible expense payment account.", "INVALID_ENVELOPE");
    return { ...entry, amount: money(entry.amount) };
  });
  return { ...common, categoryId: payload.categoryId, entries, amount: money(roundMoney(entries.reduce((sum, row) => sum + row.amount, 0))),
    accountIds: [...new Set([payload.categoryId, ...entries.map(({ accountId }) => accountId)])] };
}

function cashEffects(command, printed, { accounts, locked }, input) {
  if (locked || !oid(command.documentId)) fail("The accounting period or posting record is unavailable.", "FINANCIAL_STATE_UNAVAILABLE");
  checkExpectedVersions(command, input.accountIds, accounts);
  const eligible = (id) => accounts[id]?.tender && accounts[id].currency === input.currency;
  const transfer = command.type === "transfer.create";
  let journal;
  let payments = [];
  let name;
  if (transfer) {
    const { fromAccountId, toAccountId } = input;
    if (!eligible(fromAccountId) || !eligible(toAccountId)) fail("Both transfer accounts must be authorized PKR liquid assets.");
    journal = [{ kind: "account_transfer", lines: settlementLines({ outgoing: false, partyAccount: fromAccountId,
      paymentAccount: toAccountId, amount: input.amount }) }];
    name = accounts[fromAccountId].name + " / " + accounts[toAccountId].name;
  } else {
    const category = accounts[input.categoryId];
    if (category?.type !== "Expense" || category.currency !== input.currency) fail("An existing PKR Expense account is required.");
    payments = input.entries.map(({ accountId, amount, tender }) => {
      if (!eligible(accountId) || !accounts[accountId].tender.includes(tender)) fail("The expense payment account cannot be used for this tender.");
      return { documentId: command.documentId, accountId, amount, tender: tender === "bank" ? "online" : tender, displayTender: tender };
    });
    journal = [{ kind: "expense", lines: [{ account: category.id, type: "debit", amount: input.amount },
      ...payments.map(({ accountId, amount, tender }) => ({ account: accountId, type: "credit", amount, paymentType: tender }))] }];
    name = category.name;
  }
  const account = journalBalances(journal, accounts).map((row) => ({ ...row, version: accounts[row.id].version + 1 }));
  const source = { id: command.documentId, number: printed, type: command.type, ruleVersion: command.ruleVersion, businessDate: command.businessDate,
    partyName: name, partyPhone: "", gross: input.amount, discount: 0, net: input.amount, paid: input.amount, outstanding: 0,
    notes: input.notes, supplierReference: "", lines: [], currency: input.currency,
    ...(transfer ? { fromAccountId: input.fromAccountId, toAccountId: input.toAccountId } : { categoryId: input.categoryId }) };
  return { source, journal, stock: [], products: [], payments, account, party: [] };
}

module.exports = { normalizeCashOperation, cashEffects };
