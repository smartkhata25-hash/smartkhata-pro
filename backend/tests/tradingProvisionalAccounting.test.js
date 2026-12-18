// Offline manual journals and opening balances: local effects, version checks and numbering (no database needed).
const test = require("node:test");
const assert = require("node:assert/strict");
const { expectedVersions, calculate } = require("../services/tradingProvisionalEffects");
const { operations, finalPrefix, finalNumber, provisionalCommand } = require("../services/tradingProvisionalProtocol");

const id = (n) => String(n).padStart(24, "a");
const account = (n, extra) => ({ id: id(n), name: "Account " + n, version: 3, currency: "PKR", moduleScope: "trading", manualEligible: true,
  hasPosting: false, hasOpening: false, balance: 0, ...extra });
const state = () => ({
  products: {}, parties: [], originals: [], lockedPeriods: [], system: { opening: id(9) },
  accounts: {
    [id(1)]: account(1, { type: "Asset", category: "cash", normalBalance: "debit", balance: 500, hasPosting: true }),
    [id(2)]: account(2, { type: "Expense", category: "rent", normalBalance: "debit" }),
    [id(3)]: account(3, { type: "Asset", category: "bank", normalBalance: "debit" }),
    [id(9)]: account(9, { type: "Equity", category: "capital", normalBalance: "credit", manualEligible: false }),
  },
});
const who = { tenantId: id(7), actorId: id(7), deviceId: id(8), installationId: "0f0e0d0c-0b0a-4908-8706-050403020100", generation: 1,
  clientDeviceId: id(8), batchId: "1f0e0d0c-0b0a-4908-8706-050403020100", epoch: 1 };
const draft = (type, payload, current) => {
  const base = { commandId: "2f0e0d0c-0b0a-4908-8706-050403020100", documentId: id(5), businessDate: "2026-12-13", type, payload,
    idempotencyKey: "2f0e0d0c-0b0a-4908-8706-050403020100", module: "trading", protocolVersion: 1, schemaVersion: 1,
    ruleVersion: operations[type], localSequence: 1 };
  return { ...base, expectedVersions: expectedVersions(base, current) };
};

test("journal, opening balances are offline operations with their own final series", () => {
  for (const type of ["journal.create", "opening.post", "opening.account"]) assert.ok(operations[type], type);
  assert.equal(finalPrefix["journal.create"], "JV");
  assert.ok(finalNumber("journal.create", "JV-1") && finalNumber("opening.post", "OB-12") && !finalNumber("opening.post", "12"));
});

test("an offline manual journal checks every posted account and moves balances", () => {
  const current = state();
  const command = provisionalCommand(draft("journal.create", { notes: "Rent paid", lines: [
    { account: id(2), type: "debit", amount: 120 }, { account: id(1), type: "credit", amount: 120 }] }, current), who, 1);
  assert.deepEqual(command.expectedVersions.map(({ recordId }) => recordId).sort(), [id(1), id(2)]);
  const effects = calculate(command, "PROVISIONAL-1", current);
  const balances = Object.fromEntries(effects.account.map(({ id: key, balance }) => [key, balance]));
  assert.equal(balances[id(1)], 380);
  assert.equal(balances[id(2)], 120);
  assert.equal(effects.source.net, 120);
});

test("an unbalanced journal and a stale account version are refused", () => {
  const current = state();
  assert.throws(() => draft("journal.create", { notes: "x", lines: [{ account: id(2), type: "debit", amount: 10 },
    { account: id(1), type: "credit", amount: 9 }] }, current), { code: "FINANCIAL_INVARIANT" });
  const command = provisionalCommand(draft("journal.create", { notes: "Rent", lines: [
    { account: id(2), type: "debit", amount: 5 }, { account: id(1), type: "credit", amount: 5 }] }, current), who, 1);
  current.accounts[id(1)].version = 4;
  assert.throws(() => calculate(command, "PROVISIONAL-1", current), { code: "VERSION_CONFLICT" });
});

test("an opening balance needs an unused eligible account and posts against opening equity", () => {
  const current = state();
  const command = provisionalCommand(draft("opening.post", { accountId: id(3), amount: 900, notes: "Bank opening" }, current), who, 1);
  assert.deepEqual(command.expectedVersions.map(({ recordId }) => recordId).sort(), [id(3), id(9)]);
  const effects = calculate(command, "PROVISIONAL-1", current);
  assert.equal(effects.account.find(({ id: key }) => key === id(3)).balance, 900);
  const used = provisionalCommand(draft("opening.post", { accountId: id(1), amount: 10, notes: "Cash" }, current), who, 1);
  assert.throws(() => calculate(used, "PROVISIONAL-1", current), { code: "OPENING_BALANCE_POLICY_REQUIRED" });
});
