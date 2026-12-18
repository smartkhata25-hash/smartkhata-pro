// Offline Trading Parties: master records, role rules and the posting direction of a Party's single account (no database needed).
const test = require("node:test");
const assert = require("node:assert/strict");
const { expectedVersions, calculate, apply } = require("../services/tradingProvisionalEffects");
const { operations, provisionalCommand } = require("../services/tradingProvisionalProtocol");
const { servesAs, owedBalance } = require("../services/tradingPostingRules");
const { partyAccountType } = require("../services/tradingMasterRecords");

const id = (n) => String(n).padStart(24, "a");
const account = (n, extra) => ({ id: id(n), name: "Account " + n, version: 3, currency: "PKR", moduleScope: "trading", balance: 0, ...extra });
const PARTY_BOTH = id(40);
const PARTY_CUSTOMER = id(41);
const PARTY_SUPPLIER = id(42);
const CUSTOMER = id(43);
const PRODUCT = id(30);
const state = () => ({
  lockedPeriods: [], originals: [],
  system: { inventory: id(11), sales: id(12), cogs: id(13) },
  products: { [PRODUCT]: { id: PRODUCT, name: "Units", version: 2, quantity: 20000000, unitCost: 4, salePrice: 12 } },
  parties: [
    { id: PARTY_BOTH, kind: "party", role: "both", name: "Both Party", account: id(50) },
    { id: PARTY_CUSTOMER, kind: "party", role: "customer", name: "Buyer Party", account: id(51) },
    { id: PARTY_SUPPLIER, kind: "party", role: "supplier", name: "Vendor Party", account: id(52) },
    { id: CUSTOMER, kind: "customer", name: "Plain Customer", account: id(53) },
  ],
  accounts: {
    [id(1)]: account(1, { type: "Asset", category: "cash", normalBalance: "debit", balance: 500, tender: ["cash"] }),
    [id(11)]: account(11, { type: "Asset", category: "inventory", normalBalance: "debit", balance: 80 }),
    [id(12)]: account(12, { type: "Income", category: "sales", normalBalance: "credit" }),
    [id(13)]: account(13, { type: "Expense", category: "cogs", normalBalance: "debit" }),
    // A "both" Party that is owed 200 by the business: its debit-normal account shows -200.
    [id(50)]: account(50, { type: "Asset", category: "party", normalBalance: "debit", balance: -200 }),
    [id(51)]: account(51, { type: "Asset", category: "party", normalBalance: "debit", balance: 0 }),
    [id(52)]: account(52, { type: "Liability", category: "party", normalBalance: "credit", balance: 0 }),
    [id(53)]: account(53, { type: "Asset", category: "customer", normalBalance: "debit", balance: 0 }),
  },
  masters: { categories: [], missingHistory: [], entities: { party: { records: [
    { id: PARTY_BOTH, kind: "party", name: "Both Party", phone: "", email: "", address: "", notes: "", role: "both", account: id(50), version: 0 },
  ], names: [["both party", [PARTY_BOTH]]] } } },
});
const who = { tenantId: id(7), actorId: id(7), deviceId: id(8), installationId: "0f0e0d0c-0b0a-4908-8706-050403020100", generation: 1,
  clientDeviceId: id(8), batchId: "1f0e0d0c-0b0a-4908-8706-050403020100", epoch: 1 };
const command = (type, payload, current, documentId = id(5)) => {
  const base = { commandId: "2f0e0d0c-0b0a-4908-8706-050403020100", documentId, businessDate: "2026-12-13", type, payload,
    idempotencyKey: "2f0e0d0c-0b0a-4908-8706-050403020100", module: "trading", protocolVersion: 1, schemaVersion: 1,
    ruleVersion: operations[type], localSequence: 1 };
  return provisionalCommand({ ...base, expectedVersions: expectedVersions(base, current) }, who, 1);
};
const balanceOf = (effects, key) => effects.account.find(({ id: row }) => row === key)?.balance;

test("party create and update are offline operations, role is fixed after creation", () => {
  assert.ok(operations["party.create"] && operations["party.update"]);
  const current = state();
  const created = calculate(command("party.create", { name: "New Party", phone: "0300", email: "A@Example.TEST", role: "supplier" }, current),
    "", current);
  assert.equal(created.master.record.kind, "party");
  assert.equal(created.master.record.role, "supplier");
  assert.equal(created.master.record.email, "a@example.test");
  assert.deepEqual({ type: created.master.account.type, normalBalance: created.master.account.normalBalance, category: created.master.account.category },
    { type: "Liability", normalBalance: "credit", category: "party" });
  assert.equal(created.master.account.name, "New Party");
  assert.equal(created.master.record.account, created.master.account.id);
  const updated = calculate(command("party.update", { recordId: PARTY_BOTH, phone: "0311", notes: "Visits weekly" }, current), "", current);
  assert.equal(updated.master.record.role, "both");
  assert.equal(updated.master.record.account, id(50));
  assert.equal(updated.master.account, null);
  assert.throws(() => command("party.update", { recordId: PARTY_BOTH, role: "supplier" }, current), { code: "INVALID_ENVELOPE" });
  assert.throws(() => calculate(command("party.create", { name: "BOTH PARTY" }, current), "", current), { code: "DUPLICATE_MASTER_RECORD" });
});

test("party account type follows the online rule", () => {
  assert.deepEqual(partyAccountType("supplier"), { type: "Liability", normalBalance: "credit" });
  assert.deepEqual(partyAccountType("customer"), { type: "Asset", normalBalance: "debit" });
  assert.deepEqual(partyAccountType("both"), { type: "Asset", normalBalance: "debit" });
});

test("role decides which side a party serves; customers and suppliers are unchanged", () => {
  const [both, buyer, vendor, customer] = state().parties;
  assert.ok(servesAs(both, "customer") && servesAs(both, "supplier"));
  assert.ok(servesAs(buyer, "customer") && !servesAs(buyer, "supplier"));
  assert.ok(!servesAs(vendor, "customer") && servesAs(vendor, "supplier"));
  assert.ok(servesAs(customer, "customer") && !servesAs(customer, "supplier"));
  const accounts = state().accounts;
  assert.equal(owedBalance(both, accounts[id(50)], "supplier"), 200);
  assert.equal(owedBalance(both, accounts[id(50)], "customer"), -200);
  assert.equal(owedBalance(customer, { balance: 75 }, "customer"), 75);
});

test("a sale to a party posts to the party's own account and keeps its identity", () => {
  const current = state();
  const effects = calculate(command("sale.create", { partyId: PARTY_CUSTOMER, items: [{ productId: PRODUCT, quantity: 2, price: 12 }] }, current),
    "PROVISIONAL-1", current);
  assert.equal(effects.source.partyId, PARTY_CUSTOMER);
  assert.equal(balanceOf(effects, id(51)), 24);
  assert.equal(balanceOf(effects, id(12)), 24);
  assert.throws(() => calculate(command("sale.create", { partyId: PARTY_SUPPLIER, items: [{ productId: PRODUCT, quantity: 1, price: 12 }] },
    current), "PROVISIONAL-1", current), { code: "FINANCIAL_STATE_UNAVAILABLE" });
});

test("a both party pays and is paid in the right direction", () => {
  const current = state();
  // The business owes this party 200, so a bill payment up to 200 is allowed and moves the account toward zero.
  const paid = calculate(command("pay-bill.create", { partyId: PARTY_BOTH, entries: [{ accountId: id(1), amount: 150, tender: "cash" }] }, current),
    "PROVISIONAL-2", current);
  assert.equal(balanceOf(paid, id(50)), -50);
  assert.equal(balanceOf(paid, id(1)), 350);
  assert.equal(paid.source.previousBalance, 200);
  assert.throws(() => calculate(command("pay-bill.create", { partyId: PARTY_BOTH, entries: [{ accountId: id(1), amount: 250, tender: "cash" }] },
    current), "PROVISIONAL-2", current));
  // Nothing is receivable from it, so a receipt needs an explicit advance.
  assert.throws(() => calculate(command("receipt.create", { partyId: PARTY_BOTH, entries: [{ accountId: id(1), amount: 10, tender: "cash" }] },
    current), "PROVISIONAL-3", current));
  const advance = calculate(command("receipt.create", { partyId: PARTY_BOTH, advance: true, entries: [{ accountId: id(1), amount: 10, tender: "cash" }] },
    current), "PROVISIONAL-3", current);
  assert.equal(balanceOf(advance, id(50)), -210);
});

test("a party created offline is usable immediately after it is applied", () => {
  const current = state();
  const created = calculate(command("party.create", { name: "Walk-in Party", role: "both" }, current, id(60)), "", current);
  apply(current, { master: { entity: "party", create: true, ...created.master } });
  const party = current.parties.find(({ id: row }) => row === id(60));
  assert.equal(party?.kind, "party");
  assert.equal(party?.role, "both");
  const sale = calculate(command("sale.create", { partyId: id(60), items: [{ productId: PRODUCT, quantity: 1, price: 12 }] }, current),
    "PROVISIONAL-4", current);
  assert.equal(balanceOf(sale, created.master.account.id), 12);
});
