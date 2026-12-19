const assert = require("node:assert/strict");
const { test } = require("node:test");
const { generateKeyPairSync, randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const User = require("../models/User");
const Account = require("../models/Account");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Product = require("../models/Product");
const Inventory = require("../models/InventoryTransaction");
const Invoice = require("../models/Invoice");
const Purchase = require("../models/PurchaseInvoice");
const Journal = require("../models/JournalEntry");
const Counter = require("../models/Counter");
const Notification = require("../models/Notification");
const { ReplicaChange, ProvisionalReceipt, ProvisionalBatch } = require("../models/FinancialSync");
const { openProtectedDatabase } = require("../services/protectedDatabase");
const { getBusinessDateKey } = require("../utils/businessDate");
const { createAccountingReplicaClient } = require("../../electron/tradingReplicaClient");
const { createTradingProvisionalClient } = require("../../electron/tradingProvisionalClient");
const { checkIsolatedOfflineHost, verifyIsolatedOfflineReplica } = require("../services/isolatedOfflineHost");

test("hosted offline opt-in requires the dedicated loopback replica and exact test cohort", () => {
  const tenant = "100000000000000000000000";
  const web = "https://trading-uat.example.test";
  const env = { HOST: "127.0.0.1", SMARTKHATA_OFFLINE_HOST_MODE: "isolated-loopback", SMARTKHATA_OFFLINE_TEST_WEB_ORIGIN: web,
    MONGO_URI: "mongodb://fixture:fixture@127.0.0.1:27017/smartkhata_authority_test?directConnection=true&replicaSet=smartkhataOfflineUat&authSource=smartkhata_authority_test",
    SMARTKHATA_CORS_ORIGINS: web + ",app://smart-khata", SMARTKHATA_OFFLINE_READ_PRIVATE_KEY: "fixture", JWT_SECRET: "fixture",
    SMARTKHATA_OFFLINE_READ_TENANTS: tenant, SMARTKHATA_TRADING_OFFLINE_TENANTS: tenant, SMARTKHATA_TRADING_PROVISIONAL_TENANTS: tenant };
  assert.equal(checkIsolatedOfflineHost({}), false);
  assert.equal(checkIsolatedOfflineHost(env), true);
  for (const bad of [{ SMARTKHATA_OFFLINE_HOST_MODE: "" }, { HOST: "0.0.0.0" }, { MONGO_URI: env.MONGO_URI.replace("127.0.0.1", "db.example.test") },
    { MONGO_URI: env.MONGO_URI.replace("smartkhataOfflineUat", "production") },
    { MONGO_URI: env.MONGO_URI.replace("fixture:fixture@", "") }, { MONGO_URI: env.MONGO_URI + "&directConnection=false" },
    { SMARTKHATA_TRADING_PROVISIONAL_TENANTS: "200000000000000000000000" }, { SMARTKHATA_CORS_ORIGINS: "*" }]) {
    assert.throws(() => checkIsolatedOfflineHost({ ...env, ...bad }), { code: "ISOLATED_OFFLINE_HOST_INVALID" });
  }
});

test("provisional Sale and Purchase reconcile through authenticated HTTP and the canonical allocator after reconnect", { timeout: 240000 }, async (t) => {
  const uri = await isolatedMongo(t, process.env.SMARTKHATA_TEST_MONGOD || path.resolve(__dirname, "../../resources/mongodb/mongod.exe"), "authority",
    { replicaName: "smartkhataOfflineUat", authenticated: true });
  await verifyIsolatedOfflineReplica(mongoose.connection);
  const unauthorized = new mongoose.mongo.MongoClient(uri.replace(/\/\/[^@]+@/, "//"), { serverSelectionTimeoutMS: 3000 });
  try {
    await assert.rejects(unauthorized.db(mongoose.connection.name).collection("users").findOne(), { code: 13 });
  } finally { await unauthorized.close(); }
  await ReplicaChange.createIndexes();
  await ProvisionalReceipt.createIndexes();
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = key.publicKey.export({ format: "jwk" });
  const anchor = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  const password = randomBytes(18).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  const email = "provisional-owner@example.test";
  const admin = "provisional-admin@example.test";
  const owner = await User.create({ name: "Test Owner", fullName: "Test Owner", email, password: passwordHash, cnic: "0000000000000",
    address: "Synthetic fixture", mobile: "03000000000", businessName: "Test retailer", businessType: "Retail", currency: "PKR" });
  await User.create({ name: "Test Admin", email: admin, password: passwordHash, role: "admin" });
  const tenantId = owner.id;
  Object.assign(process.env, { JWT_SECRET: randomBytes(36).toString("hex"), RESEND_API_KEY: "re_isolated_fixture",
    SMARTKHATA_OFFLINE_READ_TENANTS: tenantId, SMARTKHATA_TRADING_OFFLINE_TENANTS: tenantId, SMARTKHATA_TRADING_PROVISIONAL_TENANTS: tenantId,
    SMARTKHATA_OFFLINE_READ_PRIVATE_KEY: key.privateKey.export({ type: "pkcs8", format: "pem" }),
    R2_ENDPOINT: "http://127.0.0.1:1", R2_BUCKET: "fixture", R2_ACCESS_KEY: "fixture", R2_SECRET_KEY: "fixture" });
  const archive = process.env.SMARTKHATA_REPLICA_SMOKE_ASAR;
  const host = archive ? "localhost" : "127.0.0.1";
  if (archive) process.env.SMARTKHATA_CORS_ORIGINS = "app://smart-khata,http://localhost:5000";
  const server = require("../app").listen(archive ? 5000 : 0, host);
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://${host}:${server.address().port}`;
  async function http(route, token, body, method = "POST", agent = "test-owner") {
    const reply = await fetch(origin + route, { method, signal: AbortSignal.timeout(15000), headers: { "Content-Type": "application/json", "User-Agent": agent,
      ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
    const data = await reply.json();
    if (!reply.ok) throw Object.assign(new Error(JSON.stringify(data)), { code: data.code });
    return data;
  }
  const login = async (email, agent) => (await http("/api/auth/login", null, { email, password }, "POST", agent)).token;
  const adminToken = await login(admin, "test-admin");
  const token = await login(email, "test-owner");
  const second = await login(email, "test-second");
  const day = (offset) => getBusinessDateKey(new Date(Date.now() + offset * 86400000));
  const entitlement = (version, enabled) => http("/api/auth/admin/users/" + tenantId + "/offline-entitlement",
    adminToken, { version, enabled }, "PUT");
  await entitlement(0, true);
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const identity = { id: crypto.randomUUID(), privateKey: pair.privateKey,
    publicKey: Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url") };
  let disconnected = false;
  let loseReceipt = true;
  let lostAmendment = false;
  let postRequests = 0;
  const api = async (route, token, body, method) => {
    if (disconnected) throw Object.assign(new Error("The fixture link is down"), { code: "NETWORK_UNAVAILABLE" });
    const result = await http("/api/offline-read" + route, token, body, method);
    if (route === "/trading-provisional" && ["post", "post-many"].includes(body.request.action)) postRequests++;
    if (body?.request?.action === "amend" && lostAmendment) {
      lostAmendment = false;
      throw Object.assign(new Error("Lost amendment response"), { code: "NETWORK_UNAVAILABLE" });
    }
    if (route === "/trading-provisional" && body.request.action === "post-many" && loseReceipt) {
      loseReceipt = false;
      throw Object.assign(new Error("Committed receipt deliberately lost"), { code: "NETWORK_UNAVAILABLE" });
    }
    return result;
  };
  const { challenge } = await api("/challenge", token, { purpose: "enroll", platform: "windows", publicKey: identity.publicKey, installationId: identity.id });
  const sign = async (value) => Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey, Buffer.from(value))).toString("base64url");
  const device = await api("/enroll", token, { challenge, proof: await sign(challenge) });
  await api(`/devices/${device.id}`, token, { status: "approved", features: ["catalog"], days: 1, generation: device.generation }, "PATCH");
  await api(`/devices/${device.id}/identity`, token, { prefer: true }, "PATCH");
  await assert.rejects(api("/challenge", second, { purpose: "trading-provisional", deviceId: device.id }));
  const ledger = (name, code, type, category, normalBalance) => Account.create({ userId: owner._id, name, code, type, category, normalBalance, moduleScope: "trading" });
  const receivable = await ledger("Provisional receivable", "PROVREC", "Asset", "receivable", "debit");
  const payable = await ledger("Provisional payable", "PROVPAY", "Liability", "supplier", "credit");
  const cash = await ledger("Test cash drawer", "UATCASH", "Asset", "cash", "debit");
  const bank = await ledger("Test bank", "UATBANK", "Asset", "bank", "debit");
  const buyer = await Customer.create({ name: "Buyer", createdBy: owner._id, account: receivable._id, creditLimit: 1000 });
  const vendor = await Supplier.create({ name: "Vendor", userId: owner._id, account: payable._id });
  const item = await Product.create({ name: "Units", unitCost: 4, salePrice: 12, userId: owner._id });
  await Inventory.create({ userId: owner._id, productId: item._id, type: "IN", date: new Date(), quantity: 20, rate: 4 });
  await Counter.create({ type: "sale_invoice", seq: 299, userId: owner._id });
  const onlineSale = () => http("/api/invoices", second, { customerId: buyer.id, customerName: buyer.name, invoiceDate: day(0),
    totalAmount: 12, subTotal: 12, discountAmount: 0, paidAmount: 0, paymentType: "cash",
    items: [{ productId: item.id, quantity: 1, price: 12 }] }, "POST", "test-second");
  assert.equal((await onlineSale()).invoice.billNo, "300");

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "smartkhata-provisional-test-"));
  const rootKey = randomBytes(32);
  const db = openProtectedDatabase(dir, { create: true, rootKey, scope: { tenantId, installationId: identity.id } });
  t.after(async () => {
    db.close();
    rootKey.fill(0);
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith("smartkhata-provisional-test-"));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const read = (key) => JSON.parse(db.readRecord(key)?.toString() || "null");
  const write = (key, value) => db.transact(db.metadata().revision, (tx) => tx.put(key, Buffer.from(JSON.stringify(value))));
  const store = { owner: async () => ({ identity, binding: { tenantId, actorId: tenantId, id: device.id } }),
    read: () => read("checkpoint"), publish(_profile, checkpoint) { write("checkpoint", checkpoint); },
    provisional(_profile, apply) { return apply({ batch: read("batch"), put: (value) => write("batch", value) }); } };
  const replica = createAccountingReplicaClient({ api, anchor, store });
  const newClient = () => createTradingProvisionalClient({ api, anchor, store, refreshAccounting: (token, initial) => replica.refresh(token, initial) });
  let windows = newClient();
  t.after(() => windows.stop());
  await windows.prepare(token);
  assert.equal((await windows.status("en")).operationalState, "ready");
  disconnected = true;
  await windows.startOffline();
  // The expected next numbers are read-only: asking repeatedly neither reserves nor consumes a number.
  const firstNext = await windows.nextNumbers();
  assert.equal(firstNext["sale.create"], "301");
  assert.equal(firstNext["purchase.create"], "PUR-1001");
  assert.deepEqual(await windows.nextNumbers(), firstNext);
  assert.equal(firstNext["customer.create"], undefined);
  const saleDraft = await windows.draft();
  const sale = await windows.save("sale.create", saleDraft, { partyId: buyer.id, items: [{ productId: item.id, quantity: 2, price: 12 }] });
  const purchase = await windows.save("purchase.create", await windows.draft(), { partyId: vendor.id, supplierReference: "NEW-REF",
    items: [{ productId: item.id, quantity: 3, price: 4, salePrice: 12 }] });
  assert.equal(sale.source.number, "301");
  assert.equal(purchase.source.number, "PUR-1001");
  const secondNext = await windows.nextNumbers();
  assert.equal(secondNext["sale.create"], "302");
  assert.equal(secondNext["purchase.create"], "PUR-1002");
  for (const record of [sale, purchase]) assert.match(record.provisionalNumber, /^PROVISIONAL-/);
  const buyerLedger = await windows.partyLedger("customer", buyer.id, { from: "", through: "" });
  assert.equal(buyerLedger.ledger[0].debit, 24);
  assert.equal(buyerLedger.ledger[0].balance, buyerLedger.openingBalance + 24);
  // The printed customer total balance is the verified local account balance with this sale applied, never added twice.
  assert.equal(sale.customerTotalBalance, buyerLedger.ledger[0].balance);
  assert.equal(purchase.customerTotalBalance, undefined);
  const vendorLedger = await windows.partyLedger("supplier", vendor.id, { from: "", through: "" });
  assert.equal(vendorLedger.ledger[0].credit, 12);
  assert.equal(vendorLedger.ledger[0].balance, vendorLedger.openingBalance + 12);
  const found = await windows.searchInvoices("sale.create", { number: sale.provisionalNumber }, 0);
  assert.equal(found.rows[0].id, sale.source.id);
  assert.equal(await Invoice.exists({ _id: sale.source.id }), null);
  assert.equal(await Purchase.exists({ _id: purchase.source.id }), null);
  windows.stop();
  windows = newClient();
  windows.watch(token);
  assert.equal((await windows.status("en")).pending, 2);
  await assert.rejects(windows.restoreOnline(), { code: "PROVISIONAL_PENDING" });
  const existing = (await onlineSale()).invoice;
  assert.equal(existing.billNo, "301");
  const established = await Invoice.findById(existing._id).lean();
  disconnected = false;
  await assert.rejects(windows.sync(), /deliberately lost/);
  assert.equal(await ProvisionalReceipt.countDocuments({ tenantId }), 2);
  assert.deepEqual(await windows.sync(), { verified: true });
  assert.equal((await Invoice.findById(sale.source.id)).billNo, "302");
  assert.equal((await Purchase.findById(purchase.source.id)).internalDocumentNumber, "PUR-1001");
  assert.deepEqual(await Invoice.findById(existing._id).lean(), established);
  assert.equal(await Journal.countDocuments({ referenceId: sale.source.id }), 1);
  assert.equal(await Journal.countDocuments({ referenceId: purchase.source.id }), 1);
  assert.equal(await ProvisionalReceipt.countDocuments({ tenantId }), 2);
  const settled = await windows.open(sale.source.id);
  assert.equal(settled.provisionalNumber, sale.provisionalNumber);
  assert.equal(settled.expectedNumber, "301");
  assert.ok(await Notification.exists({ userId: owner._id, message: /301 changed to 302/ }));
  assert.equal(settled.source.number, "302");
  assert.equal((await windows.status("en")).operationalState, "verified");
  assert.deepEqual(await windows.restoreOnline(), { state: "transferred" });
  assert.equal((await windows.status("en")).operationalState, "online-restored");
  assert.equal((await onlineSale()).invoice.billNo, "303");
  if (!archive) await t.test("frozen mixed batch, lost acknowledgement, amendment, rejection and entitlement off", async () => {
    assert.equal(postRequests, 2);
    await windows.prepare(token);
    disconnected = true;
    await windows.startOffline();
    const customer = await windows.draft();
    await windows.save("customer.create", customer, { name: "Offline customer" });
    const invoice = await windows.draft();
    const payload = { partyId: customer.documentId, items: [{ productId: item.id, quantity: 2, price: 12 }] };
    await windows.save("sale.create", invoice, payload);
    const dependent = await windows.draft();
    await windows.save("sale.create", dependent, payload);
    const unchanged = await Invoice.findById(sale.source.id).lean();
    // Simulate a product revision from another workstation on the disposable replica.
    const before = await Product.findById(item.id).lean();
    await Product.updateOne({ _id: item.id }, { $inc: { tradingPostingVersion: 1 } });
    await entitlement(1, false);
    disconnected = false;
    await assert.rejects(windows.sync(), { code: "VERSION_CONFLICT" });
    assert.equal((await windows.status("en")).pending, 2);
    await assert.rejects(onlineSale(), { code: "AUTHORITY_CONFLICT" });
    await assert.rejects(windows.restoreOnline(), { code: "PROVISIONAL_PENDING" });
    await assert.rejects(windows.reviewEntry(dependent.commandId), { code: "PROVISIONAL_REVIEW_STALE" });
    const review = await windows.reviewEntry(invoice.commandId);
    assert.equal(review.type, "sale.create");
    const decision = { action: "amend", revision: review.revision, reason: "Verified stock",
      payload: { ...payload, items: [{ productId: item.id, quantity: 1, price: 12 }] } };
    await assert.rejects(windows.resolveEntry(invoice.commandId, { ...decision, revision: "old" }), { code: "PROVISIONAL_REVIEW_STALE" });
    lostAmendment = true;
    await assert.rejects(windows.resolveEntry(invoice.commandId, decision), /Lost amendment response/);
    await windows.resolveEntry(invoice.commandId, decision);
    await assert.rejects(windows.sync(), { code: "VERSION_CONFLICT" });
    const secondReview = await windows.reviewEntry(dependent.commandId);
    const reject = { action: "reject", revision: secondReview.revision, reason: "Order withdrawn after stock change" };
    await assert.rejects(windows.resolveEntry(dependent.commandId, { ...reject, confirm: "wrong" }), { code: "REVIEW_REQUIRED" });
    await windows.resolveEntry(dependent.commandId, { ...reject, confirm: (await windows.status("en")).conflict.number });
    await windows.sync();
    assert.equal((await windows.status("en")).operationalState, "verified");
    assert.equal(await Invoice.countDocuments({ _id: invoice.documentId, billNo: "304" }), 1);
    assert.equal(await Invoice.exists({ _id: dependent.documentId }), null);
    assert.equal(await Journal.countDocuments({ referenceId: invoice.documentId }), 1);
    const audit = await ProvisionalReceipt.findOne({ tenantId, commandId: invoice.commandId }).lean();
    assert.ok(audit.amendment.authorization.proof && audit.amendment.authorization.challenge);
    assert.equal(audit.amendment.original.payload.items[0].quantity, 2);
    assert.equal(audit.amendment.corrected.payload.items[0].quantity, 1);
    assert.equal((await Product.findById(item.id)).tradingPostingVersion, (before.tradingPostingVersion ?? 0) + 2);
    assert.deepEqual(await Invoice.findById(sale.source.id).lean(), unchanged);
    await windows.restoreOnline();
    assert.equal((await onlineSale()).invoice.billNo, "305");
    await assert.rejects(windows.prepare(token));
  });
  if (!archive) await t.test("re-enter a rejected receipt once without reallocating the original number", async () => {
    await entitlement(2, true);
    await windows.prepare(token);
    const archived = read("batch").archive.find(({ receipt }) => receipt?.outcome === "rejected");
    assert.ok(archived);
    await windows.startOffline();
    const entry = await windows.reentry(archived.draft.documentId);
    const ticket = { ...await windows.draft(), reentryOf: entry.reentryOf };
    const doc = await windows.save(entry.type, ticket, entry.payload);
    assert.deepEqual(await windows.save(entry.type, ticket, entry.payload), doc);
    await assert.rejects(windows.save(entry.type, { ...await windows.draft(), reentryOf: entry.reentryOf }, entry.payload),
      { code: "REENTRY_NOT_ALLOWED" });
    await windows.sync();
    const source = await ProvisionalReceipt.findOne({ tenantId, commandId: entry.reentryOf }).lean();
    assert.equal(source.receipt.data.outcome, "rejected");
    assert.equal(source.reentry.documentId, doc.source.id);
    assert.equal((await windows.open(doc.source.id)).originalReference, archived.invoice.source.number);
    assert.equal(await Invoice.exists({ _id: archived.draft.documentId }), null);
    assert.equal(await Invoice.countDocuments({ _id: doc.source.id, billNo: "306" }), 1);
    await windows.restoreOnline();
  });
  if (!archive) await t.test("independent journal totals, discounts, returns, allocation, balances and stock", async () => {
    await windows.prepare(token);
    const accountBalance = async (account) => {
      const lines = (await Journal.find({ createdBy: tenantId, isDeleted: false, "lines.account": account._id }).lean())
        .flatMap((row) => row.lines).filter((line) => String(line.account) === account.id);
      return lines.reduce((sum, line) => sum + (line.type === account.normalBalance ? line.amount : -line.amount), 0);
    };
    const accounts = [receivable, payable, cash, bank];
    const starting = await Promise.all(accounts.map(accountBalance));
    const stock = async () => (await Inventory.find({ productId: item.id, userId: tenantId }).lean()).reduce(
      (sum, row) => sum + (row.type === "IN" ? row.quantity : -row.quantity), 0);
    const startStock = await stock();
    disconnected = true;
    await windows.startOffline();
    const batch = [];
    async function add(type, payload) {
      const draft = await windows.draft();
      await windows.save(type, draft, payload);
      batch.push(draft.documentId);
    }
    await add("sale.create", { partyId: buyer.id, items: [{ productId: item.id, quantity: 2, price: 12 }], discountAmount: 2 });
    await add("receipt.create", { partyId: buyer.id, entries: [{ accountId: cash.id, amount: 10, tender: "cash" }] });
    await add("transfer.create", { fromAccountId: cash.id, toAccountId: bank.id, amount: 4, notes: "Deposit" });
    await add("pay-bill.create", { partyId: vendor.id, entries: [{ accountId: bank.id, amount: 3, tender: "bank" }] });
    const saleOriginal = await windows.returnSource("sale.create", sale.source.id);
    const purchaseOriginal = await windows.returnSource("purchase.create", purchase.source.id);
    assert.equal(saleOriginal.customerId, buyer.id);
    assert.equal(purchaseOriginal.supplier, vendor.id);
    assert.equal(purchaseOriginal.items[0].price, 4);
    assert.equal(saleOriginal.items[0].price, 12);
    await assert.rejects(windows.returnSource("sale.create", purchase.source.id), { code: "FINANCIAL_STATE_UNAVAILABLE" });
    await add("sale-return.create", { originalId: sale.source.id, items: [{ productId: item.id, quantity: 1 }], notes: "Return one unit" });
    await add("purchase-return.create", { originalId: purchase.source.id, items: [{ productId: item.id, quantity: 1 }], notes: "Return to vendor" });
    await assert.rejects(windows.returnSource("purchase.create", purchase.source.id), { code: "RETURN_POLICY_REQUIRED" });
    disconnected = false;
    const requestsBefore = postRequests;
    const started = Date.now();
    await windows.sync();
    t.diagnostic("six postings: " + (Date.now() - started) + "ms, submission requests: " + (postRequests - requestsBefore));
    assert.equal(postRequests - requestsBefore, 1);
    const closing = await Promise.all(accounts.map(accountBalance));
    // Receivable +24 -2 -10 -12, payable -3 -4, cash +10 -4, bank +4 -3.
    assert.deepEqual(closing.map((amount, index) => amount - starting[index]), [0, -7, 6, 1]);
    assert.equal(await stock(), startStock - 2);
    assert.equal((await Product.findById(item.id)).unitCost, 4);
    const journals = await Journal.find({ createdBy: tenantId, referenceId: { $in: batch } }).lean();
    assert.ok(journals.length >= 6);
    for (const { lines } of journals) {
      assert.equal(lines.reduce((net, line) => net + (line.type === "debit" ? line.amount : -line.amount), 0), 0);
    }
    assert.equal((await Invoice.findById(batch[0])).totalAmount, 22);
    assert.equal((await Counter.findOne({ userId: tenantId, type: "sale_invoice" })).seq, 307);
    assert.deepEqual(await Invoice.findById(existing._id).lean(), established);
    await windows.restoreOnline();
  });
  if (!archive) await t.test("verified incremental accounting refresh reaches the prepared writer before disconnection", async () => {
    await windows.prepare(token);
    const previous = read("batch");
    await assert.rejects(api("/devices/" + device.id, token, { status: "revoked", features: [], days: 1,
      generation: previous.generation }, "PATCH"), { code: "WRITER_RECOVERY_REQUIRED" });
    const product = "products:" + item.id;
    const oldQuantity = previous.baseline[product].quantity;
    await onlineSale();
    const refresh = await replica.refresh(token, false);
    assert.ok(refresh.changed > 0);
    assert.equal((await windows.status("en")).stale, true);
    await assert.rejects(windows.startOffline(), { code: "PROVISIONAL_REFRESH_REQUIRED" });
    windows.stop();
    windows = newClient();
    windows.watch(token);
    const deadline = Date.now() + 6000;
    while ((await windows.status("en")).stale && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const updated = read("batch");
    assert.equal(updated.baseline[product].quantity, oldQuantity - 1000000);
    assert.equal(updated.baseline.metadata.counters["sale.create"], 308);
    assert.equal(updated.baseline["accounts:" + receivable.id].balance, previous.baseline["accounts:" + receivable.id].balance + 12);
    disconnected = true;
    await windows.startOffline();
    assert.equal((await windows.catalogue("Units")).products[0].quantity, oldQuantity - 1000000);
    disconnected = false;
    await windows.sync();
    await windows.restoreOnline();
  });
  if (!archive) await t.test("expired encrypted work requires fresh owner review and blocks automatic posting", async () => {
    await windows.prepare(token);
    disconnected = true;
    await windows.startOffline();
    const id = await windows.draft();
    await windows.save("sale.create", id, { partyId: buyer.id, items: [{ productId: item.id, quantity: 1, price: 12 }] });
    const pending = read("batch");
    const expiresAt = Date.now() - 1;
    const signer = require("../services/offlineReadTokens").offlineSigner(process.env.SMARTKHATA_OFFLINE_READ_PRIVATE_KEY);
    const { chunkSignature } = require("../services/syncProtocol");
    const data = { ...pending.grant.data, expiresAt };
    const batch = await ProvisionalBatch.findOne({ tenantId, batchId: data.batchId }).lean();
    await ProvisionalBatch.updateOne({ _id: batch._id }, { $set: { expiresAt: new Date(expiresAt) } });
    write("batch", { ...pending, grant: chunkSignature("trading-provisional-grant", data, batch.binding, signer) });
    await assert.rejects(windows.save("sale.create", await windows.draft(), pending.entries[0].draft.payload),
      { code: "PROVISIONAL_RECOVERY_REQUIRED" });
    disconnected = false;
    await assert.rejects(windows.sync(), { code: "EXPIRED_BATCH_REVIEW_REQUIRED" });
    assert.equal(await Invoice.exists({ _id: id.documentId }), null);
    const fresh = await login(email, "test-owner");
    windows.watch(fresh);
    await assert.rejects(windows.recoverExpired(), { code: "EXPIRED_ENTRY_REVIEW_REQUIRED" });
    const recoveryAudit = await mongoose.connection.collection("offlinedeviceaudits").findOne({ tenantId, action: "expired-grant-recovery" });
    assert.equal(recoveryAudit.actorId, tenantId);
    assert.equal(recoveryAudit.batch.batchId, pending.grant.data.batchId);
    assert.equal(recoveryAudit.batch.total, 1);
    await assert.rejects(onlineSale(), { code: "AUTHORITY_CONFLICT" });
    assert.equal(await Invoice.exists({ _id: id.documentId }), null);
    const review = await windows.reviewEntry(id.commandId);
    await windows.resolveEntry(id.commandId, { action: "amend", revision: review.revision,
      payload: review.payload, reason: "Owner reviewed the retained invoice after reconnecting." });
    await windows.sync();
    await windows.restoreOnline();
    const entry = await ProvisionalReceipt.findOne({ commandId: id.commandId }).lean();
    assert.equal(entry.receipt.data.number, "309");
    assert.equal(entry.amendment.recovery.actorId, tenantId);
    assert.equal(await Invoice.countDocuments({ _id: id.documentId }), 1);
  });
  if (!archive) await t.test("emergency kill switch reconciles pending work but starts no new offline period", async () => {
    await windows.prepare(token);
    disconnected = true;
    await windows.startOffline();
    const entry = await windows.draft();
    await windows.save("purchase.create", entry, { partyId: vendor.id, supplierReference: "KILL-SWITCH-REF",
      items: [{ productId: item.id, quantity: 1, price: 4, salePrice: 12 }] });
    process.env.SMARTKHATA_OFFLINE_KILL_SWITCH = "on";
    try {
      disconnected = false;
      assert.equal((await api("/status", token, undefined, "GET")).enabled, false);
      await windows.sync();
      await windows.restoreOnline();
      assert.equal(await Purchase.countDocuments({ _id: entry.documentId }), 1);
      await assert.rejects(windows.prepare(token), { code: "OFFLINE_NOT_ENABLED" });
    } finally { delete process.env.SMARTKHATA_OFFLINE_KILL_SWITCH; }
  });
  if (!archive) await t.test("lost device requires explicit acknowledgement and cannot reuse its grant", async () => {
    await windows.prepare(token);
    const prior = await Invoice.findById(sale.source.id).lean();
    const devices = await api("/devices", token, undefined, "GET");
    const selected = devices.devices.find((entry) => entry.id === device.id);
    const request = { confirmNumber: selected.number };
    await assert.rejects(api("/devices/" + device.id + "/lost", token, request), { code: "LOST_DEVICE_UNSYNCED" });
    const result = await api("/devices/" + device.id + "/lost", token, { ...request, acknowledgeUnsynced: true });
    assert.equal(result.chooseReplacement, true);
    assert.equal(result.batch.previousState, "prepared");
    await assert.rejects(api("/challenge", token, { purpose: "trading-provisional", deviceId: device.id }));
    assert.deepEqual(await Invoice.findById(sale.source.id).lean(), prior);
    assert.equal((await Counter.findOne({ userId: tenantId, type: "sale_invoice" })).seq, 309);
  });
  if (archive) await t.test("normal packaged Windows provisional workflow", async () => {
    const env = { ...process.env, SMARTKHATA_OFFLINE_READ_API: origin, SMARTKHATA_OFFLINE_READ_PUBLIC_KEY: anchor,
      SMARTKHATA_SYNTHETIC_REPLICA_EMAIL: email, SMARTKHATA_SYNTHETIC_REPLICA_PASSWORD: password,
      SMARTKHATA_SYNTHETIC_REPLICA_OWNER: tenantId, SMARTKHATA_SYNTHETIC_PROVISIONAL: "1" };
    delete env.SMARTKHATA_OFFLINE_READ_PRIVATE_KEY;
    delete env.JWT_SECRET;
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("../../node_modules/electron"), [path.resolve(__dirname, "../../electron/tradingReplicaSmoke.js")],
      { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    const closed = once(child, "close");
    const pending = Promise.withResolvers();
    let profile;
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    child.on("message", (message) => {
      if (message.event === "profile") profile = message.profile;
      if (message.event === "provisional-pending") pending.resolve(true);
    });
    try {
      assert.equal(await Promise.race([pending.promise, closed.then(() => false)]), true, output);
      const online = (await onlineSale()).invoice;
      assert.equal(online.billNo, "304");
      const original = await Invoice.findById(online._id).lean();
      child.send("sale-committed");
      assert.deepEqual(await closed, [0, null], output);
      assert.match(output, /PASS packaged Windows provisional Sale/);
      assert.deepEqual(await Invoice.findById(online._id).lean(), original);
      assert.equal(await Invoice.countDocuments({ createdBy: owner._id, billNo: "305" }), 1);
      assert.equal(await Purchase.countDocuments({ userId: owner._id, internalDocumentNumber: "PUR-1002" }), 1);
      assert.equal((await onlineSale()).invoice.billNo, "306");
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
      if (profile && process.env.APPDATA && path.dirname(profile).toLowerCase() === path.resolve(process.env.APPDATA).toLowerCase() &&
          path.basename(profile).startsWith("smartkhata-actual-trading-replica-")) await fs.rm(profile, { recursive: true, force: true });
    }
  });
});
