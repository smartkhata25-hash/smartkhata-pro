// Measured API requests and transferred bytes of the offline ledger-history channel (isolated local MongoDB, synthetic business).
// Bytes are the gzip size the route sends when the device accepts gzip; "raw" is the uncompressed JSON.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { generateKeyPairSync } = require("node:crypto");
const zlib = require("node:zlib");
const path = require("node:path");
const mongoose = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const { tradingLedgerHistory } = require("../services/tradingLedgerHistory");
const { offlineSigner } = require("../services/offlineReadTokens");
const { createLedgerHistoryClient, readLedgerHistory } = require("../../electron/tradingLedgerClient");

const oid = () => new mongoose.Types.ObjectId();
const binary = process.env.SMARTKHATA_TEST_MONGOD || path.resolve(__dirname, "../../resources/mongodb/mongod.exe");
const sizes = (value) => { const raw = Buffer.from(JSON.stringify(value)); return { raw: raw.length, gzip: zlib.gzipSync(raw, { level: 6 }).length }; };

test("ledger history traffic: initial download, local opening, unchanged refresh, one new entry, interrupted download", { timeout: 240000 }, async (t) => {
  await isolatedMongo(t, binary, "bandwidth");
  const Accounts = mongoose.connection.collection("accounts");
  const Journal = mongoose.connection.collection("journalentries");
  const business = oid();
  const cash = oid();
  const customers = Array.from({ length: 150 }, () => oid());
  await Accounts.insertMany([{ _id: cash, userId: business, name: "Cash", normalBalance: "debit", category: "cash" },
    ...customers.map((_id, n) => ({ _id, userId: business, name: "Customer " + n, normalBalance: "debit" }))]);
  // 150 customers: 10 busy (150 entries), 40 regular (30), 100 occasional (8): about 3,500 entries; the cash ledger carries them all.
  const volume = (n) => (n < 10 ? 150 : n < 50 ? 30 : 8);
  let serial = 0;
  const entries = customers.flatMap((account, n) => Array.from({ length: volume(n) }, () => {
    const k = serial++;
    const amount = 500 + (k % 97) * 25;
    return { _id: oid(), createdBy: business, isDeleted: false, date: new Date(Date.UTC(2026, 0, 1) + k * 3600000 * 2), time: "10:15",
      billNo: String(1001 + k), description: `Sale Invoice ${1001 + k} - Customer ${n}`, sourceType: "sale_invoice", moduleScope: "trading",
      lines: [{ account, type: "debit", amount }, { account: cash, type: "credit", amount }] };
  }));
  await Journal.insertMany(entries);

  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signer = offlineSigner(pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  const device = { _id: oid(), offlineRead: { installationId: "11111111-1111-4111-8111-111111111111", generation: 1 } };
  const tenantId = String(business);
  const deviceId = String(device._id);
  const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", key.privateKey);
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  const owner = { identity: { id: device.offlineRead.installationId, publicKey, privateKey: key.privateKey }, binding: { id: deviceId, tenantId, actorId: tenantId } };
  const anchorJwk = pair.publicKey.export({ format: "jwk" });
  const anchor = Buffer.concat([Buffer.from([4]), Buffer.from(anchorJwk.x, "base64url"), Buffer.from(anchorJwk.y, "base64url")]).toString("base64url");

  const balances = new Map();
  const totals = async () => {
    const sums = await Journal.aggregate([{ $match: { createdBy: business, isDeleted: false } }, { $unwind: "$lines" },
      { $group: { _id: "$lines.account", d: { $sum: { $cond: [{ $eq: ["$lines.type", "debit"] }, "$lines.amount", 0] } }, c: { $sum: { $cond: [{ $eq: ["$lines.type", "credit"] }, "$lines.amount", 0] } } } }]).toArray();
    for (const row of sums) balances.set(String(row._id), row.d - row.c);
  };
  await totals();
  const stored = new Map();
  const checkpoint = () => ({ records: { ...Object.fromEntries(customers.map((id, n) => [`parties:${n}`, { id: String(oid()), kind: "customer", account: String(id) }])),
    ...Object.fromEntries([cash, ...customers].map((id) => [`accounts:${id}`, { id: String(id), version: 1, balance: balances.get(String(id)) ?? 0,
      normalBalance: "debit", category: String(id) === String(cash) ? "cash" : null }])) } });
  const store = { owner: async () => owner, read: async () => checkpoint(),
    ledger: async (_owner, action) => action({ get: (id) => stored.has(id) ? JSON.parse(stored.get(id)) : undefined,
      put: (list) => { for (const [id, value] of list) stored.set(id, JSON.stringify(value)); } }) };
  let log = [];
  let failAfter = Infinity;
  const api = async (route, _token, body) => {
    if (route === "/challenge") {
      log.push({ route, ...sizes({ challenge: "x".repeat(260) }) });
      return { challenge: signer.issue({ type: "trading-ledger", tenantId, actorId: tenantId, deviceId, publicKey, generation: 1, exp: Date.now() + 40000 }) };
    }
    if (log.filter((entry) => entry.route !== "/challenge").length >= failAfter) throw Object.assign(new Error("network"), { code: "NETWORK_UNAVAILABLE" });
    const wire = await tradingLedgerHistory({ device, tenantId, actorId: tenantId, signer, session: null, request: body.request });
    log.push({ route, ...sizes(wire), request: sizes(body).raw });
    return wire;
  };
  const summary = (label) => {
    const data = log.filter((entry) => entry.route !== "/challenge");
    const row = { step: label, requests: log.length, dataRequests: data.length, rawKB: +(data.reduce((s, e) => s + e.raw, 0) / 1024).toFixed(1),
      gzipKB: +(data.reduce((s, e) => s + e.gzip, 0) / 1024).toFixed(1) };
    console.log("BANDWIDTH", JSON.stringify(row));
    return row;
  };
  const client = createLedgerHistoryClient({ api, anchor, store });

  // 1. Interrupted first download, then resumed: finished work is never downloaded again.
  failAfter = 3;
  await assert.rejects(client.refresh("token"), { code: "NETWORK_UNAVAILABLE" });
  const partial = summary("initial (interrupted after 3 batches)");
  const resumedFrom = [...stored.keys()].filter((id) => id.startsWith("ledger-") && id !== "ledger-index").length;
  log = [];
  failAfter = Infinity;
  const first = await client.refresh("token");
  const resume = summary("initial (resumed)");
  assert.equal(first.state, "complete");
  assert.equal(partial.dataRequests, 3);
  // The two parts together download each chunk once: no repeated complete history.
  const allChunks = [...stored.keys()].filter((id) => id.startsWith("ledger-") && id !== "ledger-index").length;
  assert.ok(first.chunks <= allChunks - resumedFrom + 1, `resume re-downloaded finished chunks (${first.chunks} of ${allChunks}, ${resumedFrom} already stored)`);
  assert.ok(resume.requests < 9);

  // 2. Opening and filtering ledgers many times: local data only, no request.
  log = [];
  for (let n = 0; n < 40; n++) assert.ok((await readLedgerHistory(store, owner, String(customers[n % 150]))).rows.length > 0);
  assert.ok((await readLedgerHistory(store, owner, String(cash))).rows.length > 3000);
  assert.equal(log.length, 0);

  // 3. Unchanged refresh (every replica refresh calls this): no request at all.
  assert.deepEqual(await client.refresh("token"), { state: "complete", accounts: 151, chunks: 0 });
  assert.equal(log.length, 0);

  // 4. One new sale: only the customer's and the cash ledger's last chunk travel.
  const sale = { _id: oid(), createdBy: business, isDeleted: false, date: new Date(Date.UTC(2026, 11, 20)), time: "11:00", billNo: "9001",
    description: "Sale Invoice 9001 - Customer 0", sourceType: "sale_invoice", moduleScope: "trading",
    lines: [{ account: customers[0], type: "debit", amount: 1200 }, { account: cash, type: "credit", amount: 1200 }] };
  await Journal.insertOne(sale);
  await totals();
  log = [];
  const after = await client.refresh("token");
  const delta = summary("after one new entry");
  assert.equal(after.chunks, 2);
  assert.equal(delta.requests, 2);
  assert.ok(delta.gzipKB < 60, `one entry must not cost a full ledger (${delta.gzipKB} KB)`);
  assert.equal(new Set((await readLedgerHistory(store, owner, String(customers[0]))).rows.map((row) => row[0])).size, 151);
});
