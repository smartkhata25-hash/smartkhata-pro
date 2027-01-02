const Account = require("../models/Account");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Party = require("../models/Party");
const Employee = require("../models/Employee");
const WeavingParty = require("../models/WeavingParty");
const Invoice = require("../models/Invoice");
const PurchaseInvoice = require("../models/PurchaseInvoice");
const RefundInvoice = require("../models/RefundInvoice");
const PurchaseReturn = require("../models/PurchaseReturn");
const BusinessReceivableLoan = require("../models/BusinessReceivableLoan");
const BusinessReceivableLoanPayment = require("../models/BusinessReceivableLoanPayment");
const InstallmentsPaymentTransaction = require("../models/InstallmentsPaymentTransaction");
const InstallmentsMember = require("../models/InstallmentsMember");
const InstallmentsSupplier = require("../models/InstallmentsSupplier");

const { atSnapshot } = require("./tradingLedgerVerification");

const MONEY_CATEGORIES = new Set(["cash", "bank", "online", "cheque"]);

// Trading documents that store the counterparty name as it was when the document was saved.
const DOCUMENTS = {
  Invoice: { model: Invoice, owner: "createdBy", name: "customerName" },
  PurchaseInvoice: { model: PurchaseInvoice, owner: "userId", name: "supplierName" },
  RefundInvoice: { model: RefundInvoice, owner: "createdBy", name: "customerName" },
  PurchaseReturn: { model: PurchaseReturn, owner: "createdBy", name: "supplierName" },
};

const key = (value) => (value ? String(value) : "");

const documentKind = (entry) => {
  if (entry.moduleScope && entry.moduleScope !== "trading") return "";
  if (Object.hasOwn(DOCUMENTS, entry.invoiceModel || "")) return entry.invoiceModel;

  const source = entry.sourceType || "";
  const origin = entry.originModule || "";

  if (source.includes("purchase_return") || origin.startsWith("purchase_return")) return "PurchaseReturn";
  if (source.startsWith("refund_") || origin.startsWith("refund_")) return "RefundInvoice";
  if (source === "sale_invoice" || origin === "sale_invoice") return "Invoice";
  if (["purchase_invoice", "purchase_payment"].includes(source) || origin === "purchase_invoice") return "PurchaseInvoice";

  return "";
};

const isReceivableLoan = (entry) => String(entry.originModule || "").includes("business_receivable_loan");

// One query per collection for the whole result, whatever the number of rows.
const readRows = (proof, model, filter, ids, fields, field = "_id") =>
  ids.size ? atSnapshot(model.find({ ...filter, [field]: { $in: [...ids] } }).select(fields).lean(), proof) : [];

const nameMap = (rows, name = "name", field = "_id") =>
  new Map(rows.map((row) => [key(row[field]), String(row[name] || "").trim()]));

/**
 * Who received or paid each entry. Only recorded references are used: the saved document name, the journal's own
 * customer/supplier/party/employee, the linked payment, or the opposite account. Anything else stays empty.
 * Returns (entry, accountId) => name.
 */
async function resolveCounterparties({ userId, entries, proof }) {
  const loadRows = (...args) => readRows(proof, ...args);
  const readBatch = async (queries) => {
    if (!proof) return Promise.all(queries);
    const results = [];
    for (const query of queries) results.push(await query);
    return results;
  };
  const ids = {
    customer: new Set(), supplier: new Set(), party: new Set(), employee: new Set(),
    account: new Set(), loan: new Set(), installments: new Set(),
  };
  const documents = Object.fromEntries(Object.keys(DOCUMENTS).map((kind) => [kind, new Set()]));
  const collect = (set, value) => { if (value) set.add(String(value)); };

  for (const entry of entries) {
    collect(ids.customer, entry.customerId);
    collect(ids.supplier, entry.supplierId);
    collect(ids.party, entry.partyId);
    collect(ids.employee, entry.employeeId);
    for (const line of entry.lines || []) collect(ids.account, line.account);

    const kind = documentKind(entry);
    if (kind) {
      collect(documents[kind], entry.referenceId);
      collect(documents[kind], entry.invoiceId);
    }
    if (isReceivableLoan(entry)) collect(ids.loan, entry.referenceId);
    if (entry.originModule === "installments_payment") collect(ids.installments, entry.referenceId);
  }

  const user = { userId };
  const installmentsOwner = { businessOwnerId: userId };
  const [customers, suppliers, parties, employees, accounts, loanPayments, transactions, ...saved] = await readBatch([
    loadRows(Customer, { createdBy: userId }, ids.customer, "name"),
    loadRows(Supplier, user, ids.supplier, "name"),
    loadRows(Party, user, ids.party, "name"),
    loadRows(Employee, user, ids.employee, "name"),
    loadRows(Account, user, ids.account, "name category"),
    loadRows(BusinessReceivableLoanPayment, user, ids.loan, "loanId"),
    loadRows(InstallmentsPaymentTransaction, installmentsOwner, ids.installments, "memberId supplierId"),
    ...Object.entries(DOCUMENTS).map(([kind, { model, owner, name }]) =>
      loadRows(model, { [owner]: userId }, documents[kind], name)),
  ]);

  // A repayment reversal refers to the repayment, every other loan entry refers to the loan itself.
  for (const payment of loanPayments) collect(ids.loan, payment.loanId);
  const members = new Set();
  const installmentsSuppliers = new Set();
  for (const transaction of transactions) {
    collect(members, transaction.memberId);
    collect(installmentsSuppliers, transaction.supplierId);
  }
  // Ledger accounts of customers, suppliers, parties and employees: entries that name only the account.
  const linkedIds = new Set(accounts.filter(({ category }) => !MONEY_CATEGORIES.has(category)).map(({ _id }) => String(_id)));

  const [loans, memberRows, installmentsSupplierRows, ...linked] = await readBatch([
    loadRows(BusinessReceivableLoan, user, ids.loan, "borrowerName"),
    loadRows(InstallmentsMember, installmentsOwner, members, "fullName"),
    loadRows(InstallmentsSupplier, installmentsOwner, installmentsSuppliers, "name"),
    loadRows(Customer, { createdBy: userId }, linkedIds, "name account", "account"),
    loadRows(Supplier, user, linkedIds, "name account", "account"),
    loadRows(Party, user, linkedIds, "name account", "account"),
    loadRows(Employee, user, linkedIds, "name account", "account"),
    loadRows(WeavingParty, user, linkedIds, "name accountId", "accountId"),
  ]);

  const names = {
    customer: nameMap(customers), supplier: nameMap(suppliers), party: nameMap(parties), employee: nameMap(employees),
    loan: nameMap(loans, "borrowerName"), member: nameMap(memberRows, "fullName"),
    installmentsSupplier: nameMap(installmentsSupplierRows),
  };
  const savedNames = Object.fromEntries(Object.entries(DOCUMENTS).map(([kind, { name }], index) => [kind, nameMap(saved[index], name)]));
  const loanByPayment = new Map(loanPayments.map((payment) => [key(payment._id), key(payment.loanId)]));
  const transactionById = new Map(transactions.map((transaction) => [key(transaction._id), transaction]));
  const accountById = new Map(accounts.map((account) => [key(account._id), account]));
  const linkedNames = new Map();
  linked.forEach((rows, index) => {
    for (const [id, name] of nameMap(rows, "name", index === linked.length - 1 ? "accountId" : "account")) {
      if (name && !linkedNames.has(id)) linkedNames.set(id, name);
    }
  });

  const oppositeName = (entry, accountId) => {
    const found = new Set();
    const showAccount = entry.sourceType === "account_transfer" || /account_transfer$|owner_money$/.test(entry.originModule || "");

    for (const line of entry.lines || []) {
      const id = key(line.account);
      if (id === accountId) continue;
      const account = accountById.get(id);
      const name = linkedNames.get(id) ||
        (account && (showAccount || MONEY_CATEGORIES.has(account.category)) ? String(account.name || "").trim() : "");
      if (name) found.add(name);
    }

    // Two different names would be a guess.
    return found.size === 1 ? [...found][0] : "";
  };

  return (entry, accountId) => {
    const kind = documentKind(entry);
    const reference = key(entry.referenceId);
    const transaction = entry.originModule === "installments_payment" ? transactionById.get(reference) : null;

    return (kind && (savedNames[kind].get(key(entry.invoiceId)) || savedNames[kind].get(reference))) ||
      names.employee.get(key(entry.employeeId)) ||
      names.customer.get(key(entry.customerId)) ||
      names.supplier.get(key(entry.supplierId)) ||
      names.party.get(key(entry.partyId)) ||
      (transaction && (names.member.get(key(transaction.memberId)) ||
        names.installmentsSupplier.get(key(transaction.supplierId)))) ||
      (isReceivableLoan(entry) && names.loan.get(loanByPayment.get(reference) || reference)) ||
      oppositeName(entry, key(accountId)) ||
      "";
  };
}

const counterpartyCollections = [Account, Customer, Supplier, Party, Employee, WeavingParty,
  Invoice, PurchaseInvoice, RefundInvoice, PurchaseReturn, BusinessReceivableLoan, BusinessReceivableLoanPayment,
  InstallmentsPaymentTransaction, InstallmentsMember, InstallmentsSupplier].map((model) => model.collection.name);

module.exports = { resolveCounterparties, counterpartyCollections };
