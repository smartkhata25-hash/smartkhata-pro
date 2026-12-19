// Version 1.1.1 corrections, verified against an isolated local MongoDB replica (never an Atlas database):
// shared RCV-/PB- numbering and complete, chunk-diffed ledger history.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { generateKeyPairSync } = require("node:crypto");
const path = require("node:path");
const mongoose = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const ReceivePayment = require("../models/ReceivePayment");
const PayBill = require("../models/PayBill");
const Counter = require("../models/Counter");
const { DocumentSeries, NumberAllocation } = require("../models/FinancialAuthority");
const { Consumed } = require("../models/FinancialSync");
const { nextOnlinePaymentNumber, onlinePaymentFloor } = require("../services/onlinePaymentNumbers");
const { allocateFinalNumber } = require("../services/tradingProvisionalPosting");
const { operations } = require("../services/tradingProvisionalProtocol");
const RefundInvoice = require("../models/RefundInvoice");
const { seriesFloors } = require("../services/tradingReplica");
const { applyAccountingDelta } = require("../services/tradingReplicaProtocol");
const { finalNumber } = require("../services/tradingProvisionalProtocol");
const { tradingLedgerHistory } = require("../services/tradingLedgerHistory");
const { offlineSigner } = require("../services/offlineReadTokens");
const { chunkSignature } = require("../services/syncProtocol");
const { createLedgerHistoryClient, readLedgerHistory } = require("../../electron/tradingLedgerClient");

const oid = () => new mongoose.Types.ObjectId();
const binary = process.env.SMARTKHATA_TEST_MONGOD || path.resolve(__dirname, "../../resources/mongodb/mongod.exe");

async function transaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally { await session.endSession(); }
}

test("offline receipts and Pay Bills continue the one online sequence of their own business", { timeout: 180000 }, async (t) => {
  await isolatedMongo(t, binary, "corrections");
  const business = oid();
  const other = oid();
  await ReceivePayment.collection.insertMany([{ userId: business, billNo: "RCV-1652", isDeleted: true }, { userId: business, billNo: "RCV-1653" },
    { userId: business, billNo: "RCV-1" }]);
  await PayBill.collection.insertOne({ userId: business, billNo: "PB-1020" });
  const who = (tenant) => ({ tenantId: String(tenant), installationId: "installation", generation: 1 });
  const command = (type, id) => ({ type, module: "trading", ruleVersion: operations[type], commandId: id, authorityEpoch: 1, authorityHolderId: "holder" });
  const offline = (tenant, type, id, session) => allocateFinalNumber(who(tenant), command(type, id), session).then(({ printed }) => printed);

  // The business already uses RCV-1653 (and a stray RCV-1): the offline receipt is 1654, never 1.
  assert.equal(await transaction((session) => offline(business, "receipt.create", "c1", session)), "RCV-1654");
  assert.equal(await transaction((session) => offline(business, "receipt.create", "c2", session)), "RCV-1655");
  // Online and offline share the same atomic counter.
  assert.equal(await nextOnlinePaymentNumber("receipt", business), "RCV-1656");
  assert.equal(await transaction((session) => offline(business, "receipt.create", "c3", session)), "RCV-1657");
  assert.equal(await onlinePaymentFloor("receipt", business), 1657);
  assert.equal(await transaction((session) => offline(business, "pay-bill.create", "p1", session)), "PB-1021");
  assert.equal(await nextOnlinePaymentNumber("payment", business), "PB-1022");
  // Another business is independent.
  assert.equal(await transaction((session) => offline(other, "receipt.create", "o1", session)), "RCV-1001");
  assert.equal(await onlinePaymentFloor("receipt", oid()), 1000);

  // A transaction that fails after taking a number gives it back; a retry never consumes an extra number.
  await assert.rejects(transaction(async (session) => { await offline(business, "receipt.create", "c4", session); throw new Error("abort"); }), /abort/);
  assert.equal(await onlinePaymentFloor("receipt", business), 1657);
  assert.equal(await transaction((session) => offline(business, "receipt.create", "c4", session)), "RCV-1658");
  assert.equal(await Consumed.countDocuments({ tenantId: String(business), commandId: "c4" }), 1);
  assert.equal(await NumberAllocation.countDocuments({ tenantId: String(business) }), 5);
  const series = await DocumentSeries.findOne({ tenantId: String(business), series: "RCV" }).lean();
  assert.equal(series.highWater, 1658);
  assert.equal((await Counter.countDocuments({ userId: business })), 2);
  // Existing records are untouched.
  assert.equal(await ReceivePayment.countDocuments({ userId: business }), 3);
});

test("complete ledger history is chunk-diffed, verified and kept per business", { timeout: 180000 }, async (t) => {
  await isolatedMongo(t, binary, "ledger");
  const Account = mongoose.connection.collection("accounts");
  const Journal = mongoose.connection.collection("journalentries");
  const business = oid();
  const other = oid();
  const customer = oid();
  const cash = oid();
  const foreign = oid();
  await Account.insertMany([{ _id: customer, userId: business, name: "Customer", normalBalance: "debit" },
    { _id: cash, userId: business, name: "Cash", normalBalance: "debit", category: "cash" }, { _id: foreign, userId: other, name: "Other", normalBalance: "debit" }]);
  const entry = (n, extra = {}) => ({ _id: oid(), createdBy: business, isDeleted: false, date: new Date(Date.UTC(2026, 0, 1 + Math.floor(n / 4), 7)),
    time: String(n).padStart(4, "0"), billNo: String(1000 + n), description: "Sale " + n, sourceType: "sale_invoice", moduleScope: "trading",
    lines: [{ account: customer, type: "debit", amount: 10 + (n % 7) }, { account: cash, type: "credit", amount: 10 + (n % 7) }], ...extra });
  const rows = Array.from({ length: 450 }, (_, n) => entry(n));
  await Journal.insertMany([...rows, entry(900, { isDeleted: true }), entry(901, { sourceType: "reversal" }),
    { ...entry(902), originModule: "travel_invoice", sourceType: "travel_booking" }, { ...entry(903), createdBy: other }]);

  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signer = offlineSigner(pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  const device = { _id: oid(), offlineRead: { installationId: "11111111-1111-4111-8111-111111111111", generation: 1 } };
  const ask = (accounts) => tradingLedgerHistory({ device, tenantId: String(business), actorId: String(business), signer, session: null,
    request: { protocol: 1, accounts } });
  const first = (await ask([{ id: String(customer), kind: "party", have: [] }])).data.accounts[0];
  // Deleted, travel-scope and other-business entries are not part of the customer ledger; the reversal is sent (flagged) so the
  // device can decide which presentation reconciles with the verified balance.
  assert.equal(first.count, 451);
  assert.equal(first.chunks.length, 3);
  assert.deepEqual(Object.keys(first.send), ["0", "1", "2"]);
  assert.equal(first.debit, rows.reduce((sum, row) => sum + Math.round(row.lines[0].amount * 100), 0) + Math.round((10 + (901 % 7)) * 100));
  assert.deepEqual(Object.values(first.send).flat().filter((row) => row[5] === "reversal").length, 1);
  assert.equal(first.credit, 0);
  // The cash ledger (account kind) shows reversals too: 450 posted entries plus the reversal.
  assert.equal((await ask([{ id: String(cash), kind: "account", have: [] }])).data.accounts[0].count, 451);
  // Nothing changed: no rows travel. One edited entry: only its chunk travels.
  const unchanged = (await ask([{ id: String(customer), kind: "party", have: first.chunks }])).data.accounts[0];
  assert.deepEqual(unchanged.send, {});
  // Digests the device already holds are not repeated, and the root still identifies the whole list.
  assert.deepEqual(unchanged.chunks, [null, null, null]);
  assert.equal(unchanged.root, first.root);
  await Journal.updateOne({ _id: rows[250]._id }, { $set: { description: "Corrected" } });
  const changed = (await ask([{ id: String(customer), kind: "party", have: first.chunks }])).data.accounts[0];
  assert.deepEqual(Object.keys(changed.send), ["1"]);
  assert.equal(changed.send[1].length, 200);
  assert.equal(changed.send[1][50][4], "Corrected");
  assert.deepEqual(changed.chunks.map((digest) => digest === null), [true, false, true]);
  // A foreign or malformed request is refused.
  await assert.rejects(ask([{ id: String(foreign), kind: "party", have: [] }]), { code: "LEDGER_ACCOUNT_INVALID" });
  await assert.rejects(ask([{ id: String(customer), kind: "party", have: ["short"] }]), { code: "INVALID_LEDGER_REQUEST" });

  // The Windows client: initial download, then incremental refresh that fetches only the changed chunk.
  const tenantId = String(business);
  const deviceId = String(device._id);
  const identityKey = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", identityKey.privateKey);
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  const owner = { identity: { id: device.offlineRead.installationId, publicKey, privateKey: identityKey.privateKey },
    binding: { id: deviceId, tenantId, actorId: tenantId } };
  const anchorJwk = pair.publicKey.export({ format: "jwk" });
  const anchor = Buffer.concat([Buffer.from([4]), Buffer.from(anchorJwk.x, "base64url"), Buffer.from(anchorJwk.y, "base64url")]).toString("base64url");
  const stores = new Map();
  let balance = 4521;
  const checkpoint = () => ({ records: {
    [`parties:${customer}`]: { id: String(oid()), kind: "customer", account: String(customer) },
    [`accounts:${customer}`]: { id: String(customer), version: 1, balance, normalBalance: "debit", category: null },
    [`accounts:${cash}`]: { id: String(cash), version: 1, balance: -balance, normalBalance: "debit", category: "cash" } } });
  const store = { owner: async () => owner, read: async () => checkpoint(),
    ledger: async (_owner, action) => action({ get: (id) => stores.has(id) ? JSON.parse(stores.get(id)) : undefined,
      put: (entries) => { for (const [id, value] of entries) stores.set(id, JSON.stringify(value)); } }) };
  let calls = 0;
  let corrupt = false;
  const api = async (route, _token, body) => {
    if (route === "/challenge") {
      return { challenge: signer.issue({ type: "trading-ledger", tenantId, actorId: tenantId, deviceId, publicKey, generation: 1, exp: Date.now() + 40000 }) };
    }
    calls++;
    const wire = await tradingLedgerHistory({ device, tenantId, actorId: tenantId, signer, session: null, request: body.request });
    if (corrupt) {
      const [account] = wire.data.accounts;
      const [index] = Object.keys(account.send);
      account.send[index][0][4] = "tampered";
      return chunkSignature("trading-ledger-history", wire.data, { tenantId, actorId: tenantId, deviceId, installationId: device.offlineRead.installationId, generation: 1 }, signer);
    }
    return wire;
  };
  const client = createLedgerHistoryClient({ api, anchor, store });

  corrupt = true;
  await assert.rejects(client.refresh("token"), { code: "LEDGER_INTEGRITY" });
  assert.equal(await readLedgerHistory(store, owner, String(customer)), null);
  corrupt = false;
  assert.deepEqual(await client.refresh("token"), { state: "complete", accounts: 2, chunks: 6 });
  const stored = await readLedgerHistory(store, owner, String(customer));
  assert.equal(stored.rows.length, 451);
  assert.equal(new Set(stored.rows.map((row) => row[0])).size, 451);
  assert.equal(stored.rows[250][4], "Corrected");
  assert.equal(stored.debit - stored.credit, first.debit);
  const before = calls;
  assert.deepEqual(await client.refresh("token"), { state: "complete", accounts: 2, chunks: 0 });
  assert.equal(calls, before);
  // A later online change moves the account's stamp; only the changed chunk is downloaded and rows are not duplicated.
  await Journal.updateOne({ _id: rows[10]._id }, { $set: { description: "Edited later" } });
  balance += 1;
  assert.deepEqual(await client.refresh("token"), { state: "complete", accounts: 2, chunks: 2 });
  const updated = await readLedgerHistory(store, owner, String(customer));
  assert.equal(updated.rows.length, 451);
  assert.equal(updated.rows[10][4], "Edited later");
  assert.equal(new Set(updated.rows.map((row) => row[0])).size, 451);
});


test("offline sale returns continue the online R- counter and previously prepared devices receive the series counters once", { timeout: 180000 }, async (t) => {
  await isolatedMongo(t, binary, "returns");
  const business = oid();
  const fresh = oid();
  await RefundInvoice.collection.insertMany([{ createdBy: business, billNo: "R-1004" }, { createdBy: business, billNo: "SR-2" }, { createdBy: fresh, billNo: "OPENING" }]);
  const who = (tenant) => ({ tenantId: String(tenant), installationId: "installation", generation: 1 });
  const command = (id) => ({ type: "sale-return.create", module: "trading", ruleVersion: operations["sale-return.create"], commandId: id, authorityEpoch: 1, authorityHolderId: "holder" });
  const offline = (tenant, id) => transaction((session) => allocateFinalNumber(who(tenant), command(id), session)).then(({ printed }) => printed);

  // A business that already issued R-1004 online: the offline return is R-1005, never SR-1 and never a reused number.
  assert.deepEqual(await seriesFloors(String(business)).then((floors) => floors["sale-return.create"]), 1004);
  assert.equal(await offline(business, "r1"), "R-1005");
  // The online controller's own counter record is the one advanced, so the next online return continues after it.
  assert.equal((await Counter.findOne({ userId: business, type: "refund_invoice" }).lean()).seq, 1005);
  assert.equal(await offline(business, "r2"), "R-1006");
  // A number that already exists on a stored return is skipped, not duplicated.
  await RefundInvoice.collection.insertOne({ createdBy: business, billNo: "R-1007" });
  assert.equal(await offline(business, "r3"), "R-1008");
  // A business with no returns starts where the online series starts (R-1001); a retry that aborts consumes nothing.
  await assert.rejects(transaction(async (session) => { await allocateFinalNumber(who(fresh), command("x1"), session); throw new Error("abort"); }), /abort/);
  assert.equal(await offline(fresh, "x2"), "R-1001");
  // Entries saved before this change keep their SR- expected number and stay valid.
  assert.ok(finalNumber("sale-return.create", "SR-3") && finalNumber("sale-return.create", "R-1005") && !finalNumber("sale-return.create", "X-1"));
  assert.ok(!finalNumber("receipt.create", "R-5"));

  // The counters of the other series: receipts/payments continue online numbering; offline-only series report their own high-water mark.
  const floors = await seriesFloors(String(business));
  assert.equal(floors["sale-return.create"], 1008);
  assert.equal(floors["receipt.create"], 1000);
  assert.equal(floors["expense.post"], 0);

  // An incremental packet carries them; counters only ever move forward and malformed ones are refused.
  const metadata = { state: {}, counters: { "sale.create": 1100, "receipt.create": 1, "sale-return.create": 5 } };
  const packet = { upsert: [], remove: [], system: null, saleCounter: null, purchaseCounter: null, counters: { "receipt.create": 1653, "sale-return.create": 2, "pay-bill.create": 1020 } };
  const next = applyAccountingDelta({ metadata }, packet).metadata.counters;
  assert.deepEqual(next, { "sale.create": 1100, "receipt.create": 1653, "sale-return.create": 5, "pay-bill.create": 1020 });
  assert.throws(() => applyAccountingDelta({ metadata }, { ...packet, counters: { "receipt.create": -1 } }), { code: "REPLICA_INTEGRITY" });
  assert.throws(() => applyAccountingDelta({ metadata }, { ...packet, counters: { "__proto__.x": 1 } }), { code: "REPLICA_INTEGRITY" });
  assert.deepEqual(applyAccountingDelta({ metadata }, { ...packet, counters: undefined }).metadata.counters, metadata.counters);
});
