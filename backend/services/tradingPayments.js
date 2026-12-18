const { roundMoney } = require("../utils/money");
const { syncError } = require("./syncProtocol");
const { oid, settlementLines, discountLines, journalBalances, servesAs, owedBalance } = require("./tradingPostingRules");

const receiveDiscountCode = "RECEIVE_PAYMENT_DISCOUNT";
const allowed = new Set(["partyId", "entries", "discountAmount", "advance", "notes"]);
const fail = (message, code = "FINANCIAL_INVARIANT") => { throw syncError(code, message, 422); };

function money(value, allowZero = false) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100000000 || roundMoney(value) !== value || (!allowZero && !value)) {
    fail("Enter a valid amount in rupees and paisa.");
  }
  return value;
}

function normalizeSettlement(payload) {
  if (!payload || Object.keys(payload).some((field) => !allowed.has(field)) || !oid(payload.partyId) ||
      !Array.isArray(payload.entries) || !payload.entries.length || payload.entries.length > 12 ||
      (payload.advance !== undefined && typeof payload.advance !== "boolean") ||
      (payload.notes !== undefined && (typeof payload.notes !== "string" || payload.notes.length > 1000))) {
    fail("The settlement supports an existing counterparty, cash or bank entries and an optional discount.", "INVALID_ENVELOPE");
  }
  const entries = payload.entries.map((entry) => {
    if (!entry || Object.keys(entry).some((field) => !["accountId", "amount", "tender"].includes(field)) || !oid(entry.accountId) ||
        !["cash", "bank", "online"].includes(entry.tender)) fail("Select an authorized cash or bank account.", "INVALID_ENVELOPE");
    return { ...entry, amount: money(entry.amount) };
  });
  return { items: [], partyId: payload.partyId, entries, discount: money(payload.discountAmount ?? 0, true),
    advance: payload.advance === true, notes: payload.notes ?? "", accountIds: entries.map(({ accountId }) => accountId) };
}

function settlementAccounts(input, party, system, purchase) {
  return [...new Set([party?.account, ...input.accountIds, ...(input.discount ? [system[purchase ? "purchaseDiscount" : "receiveDiscount"]] : [])])].filter(Boolean);
}

function checkExpectedVersions(command, ids, records) {
  if (command.expectedVersions.length !== ids.length || command.expectedVersions.some(({ recordId, version }) =>
    !ids.includes(recordId) || records[recordId]?.version !== version)) fail("The authoritative account or stock version changed.", "VERSION_CONFLICT");
}

function settlementEffects(command, printed, state, input, purchase) {
  const { party, accounts, system } = state;
  if (state.locked || !oid(command.documentId) || !servesAs(party, purchase ? "supplier" : "customer") || party.id !== input.partyId || !accounts[party.account]) {
    fail("The dated posting baseline or counterparty is unavailable.", "FINANCIAL_STATE_UNAVAILABLE");
  }
  const ids = settlementAccounts(input, party, system, purchase);
  checkExpectedVersions(command, ids, accounts);
  const prior = roundMoney(owedBalance(party, accounts[party.account], purchase ? "supplier" : "customer"));
  const paid = money(roundMoney(input.entries.reduce((total, entry) => total + entry.amount, 0)));
  const net = roundMoney(paid + input.discount);
  if ((!input.advance && net > Math.max(0, prior)) || (input.advance && (input.discount > 0 || paid <= Math.max(0, prior)))) {
    fail("The settlement exceeds the outstanding balance or needs an explicit advance without a discount.");
  }
  const kind = purchase ? "pay_bill" : "receive_payment";
  const payments = input.entries.map(({ accountId, amount, tender }) => {
    if (accountId === party.account || !accounts[accountId]?.tender?.includes(tender) ||
        (accounts[accountId].currency ?? "PKR") !== "PKR") fail("The specified PKR tender account is unavailable.");
    return { documentId: command.documentId, accountId, amount, tender: tender === "bank" ? "online" : tender };
  });
  const journal = payments.map(({ accountId, amount, tender }) => ({ kind, lines: settlementLines({ outgoing: purchase, partyAccount: party.account,
    paymentAccount: accountId, amount }).map((line) => ({ ...line, paymentType: tender })) }));
  if (input.discount) {
    const discountAccount = system[purchase ? "purchaseDiscount" : "receiveDiscount"];
    if (!discountAccount || discountAccount === party.account) fail("The existing settlement discount account is unavailable.", "FINANCIAL_STATE_UNAVAILABLE");
    journal.push({ kind: purchase ? kind : "receive_payment_discount", lines: discountLines({ purchase, partyAccount: party.account,
      discountAccount, amount: input.discount }) });
  }
  const account = journalBalances(journal, accounts).map((row) => ({ ...row, version: accounts[row.id].version + 1 }));
  const source = { id: command.documentId, number: printed, type: command.type, ruleVersion: command.ruleVersion, businessDate: command.businessDate,
    partyId: party.id, partyName: party.name, partyPhone: party.phone, gross: paid, discount: input.discount, net, paid,
    outstanding: roundMoney(prior - net), previousBalance: prior, advance: input.advance, notes: input.notes, supplierReference: "", lines: [] };
  return { source, journal, stock: [], products: [], payments, account, party: account.filter(({ id }) => id === party.account) };
}

module.exports = { receiveDiscountCode, money, normalizeSettlement, settlementAccounts, checkExpectedVersions, settlementEffects };
