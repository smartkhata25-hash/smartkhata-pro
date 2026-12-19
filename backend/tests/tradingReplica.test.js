const assert = require("node:assert/strict");
const { test } = require("node:test");
const mongoose = require("mongoose");
const { generateKeyPairSync, randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const bcrypt = require("bcryptjs");
const { isolatedMongo } = require("./isolatedReplica");
const User = require("../models/User");
const Product = require("../models/Product");
const Account = require("../models/Account");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Inventory = require("../models/InventoryTransaction");
const Journal = require("../models/JournalEntry");
const Counter = require("../models/Counter");
const { Authority } = require("../models/FinancialAuthority");
const { ReplicaChange } = require("../models/FinancialSync");
const { withConnectedFinancialExclusion } = require("../services/financialFence");
const { offlineVerifier, offlineSigner, publicDeviceKey } = require("../services/offlineReadTokens");
const { openProtectedDatabase } = require("../services/protectedDatabase");
const { postingBaseline, accountingRecords, applyAccountingChanges, changesBetween } = require("../services/tradingReplicaProtocol");
const { hashPayload } = require("../services/accountingCommand");
const { createAccountingReplicaClient } = require("../../electron/tradingReplicaClient");

test("a delta installs only into its exact accounting snapshot and detects missing values", () => {
  const id = "100000000000000000000000";
  const before = accountingRecords({ state: { products: { [id]: { id, quantity: 5 } } } }, { sale: 1500 });
  const after = accountingRecords({ state: { products: { [id]: { id, quantity: 3 } } } }, { sale: 1501 });
  const packet = { from: hashPayload(before), to: hashPayload(after), ...changesBetween(before, after) };
  assert.deepEqual(applyAccountingChanges(before, packet), after);
  assert.throws(() => applyAccountingChanges(after, packet), { code: "REPLICA_INTEGRITY" });
  assert.throws(() => applyAccountingChanges(before, { ...packet, upsert: packet.upsert.slice(1) }), { code: "REPLICA_INTEGRITY" });
});

test("actual online Sale from a second installation advances a signed encrypted accounting replica without taking authority", { timeout: 145000 }, async (t) => {
  const binary = path.resolve(__dirname, "../../resources/mongodb", process.platform === "win32" ? "mongod.exe" : "mongod");
  const archive = process.env.SMARTKHATA_REPLICA_SMOKE_ASAR;
  await isolatedMongo(t, binary, "authority", { monitorCommands: true });
  await ReplicaChange.createIndexes();
  let metrics;
  const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
  const dataCollections = new Set([Product, Inventory, Account, Journal, ReplicaChange,
    require("../models/FinancialSync").Bootstrap].map(({ collection }) => collection.name));
  const writes = new Set(["insert", "update", "delete", "findAndModify", "bulkWrite"]);
  const mongo = mongoose.connection.getClient();
  mongo.on("commandStarted", ({ commandName, command }) => {
    if (!metrics) return;
    metrics.mongoCommands++;
    const name = command.collection ?? (typeof command[commandName] === "string" ? command[commandName] : commandName);
    metrics.mongoByCollection[name] = (metrics.mongoByCollection[name] ?? 0) + 1;
    metrics.mongoWrites += Number(writes.has(commandName));
    if (dataCollections.has(name)) metrics.projectionCommands++;
  });
  async function measure(label, action) {
    metrics = { httpCalls: 0, requestBytes: 0, responseBytes: 0, mongoCommands: 0, mongoWrites: 0,
      projectionCommands: 0, mongoByCollection: {} };
    try { return await action(); }
    finally {
      console.log("ACCOUNTING_REPLICA_METRICS", JSON.stringify({ label, ...metrics }));
      metrics = null;
    }
  }
  const adminEmail = "replica-admin@example.test";
  const ownerEmail = "replica-owner@example.test";
  const password = randomBytes(18).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  const owner = await User.create({ name: "Replica test owner", email: ownerEmail, password: passwordHash,
    fullName: "Replica Test Owner", cnic: "0000000000000", mobile: "03000000000", address: "Synthetic test address",
    businessName: "Synthetic Trading Store", businessType: "Retail", currency: "PKR" });
  await User.create({ name: "Replica test admin", email: adminEmail, password: passwordHash, role: "admin" });
  const tenantId = owner.id;
  const keyPair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = keyPair.publicKey.export({ format: "jwk" });
  const anchor = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  const previousEnv = {};
  for (const [name, value] of Object.entries({ JWT_SECRET: randomBytes(32).toString("hex"), RESEND_API_KEY: "re_isolated_fixture",
    SMARTKHATA_OFFLINE_READ_TENANTS: tenantId, SMARTKHATA_TRADING_OFFLINE_TENANTS: tenantId,
    SMARTKHATA_OFFLINE_READ_PRIVATE_KEY: keyPair.privateKey.export({ type: "pkcs8", format: "pem" }),
    R2_ENDPOINT: "http://127.0.0.1:1", R2_BUCKET: "isolated-fixture", R2_ACCESS_KEY: "isolated-fixture", R2_SECRET_KEY: "isolated-fixture",
    SMARTKHATA_CORS_ORIGINS: "app://smart-khata,http://localhost:5000" })) {
    previousEnv[name] = process.env[name];
    process.env[name] = value;
  }
  t.after(() => {
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  const host = archive ? "localhost" : "127.0.0.1";
  const server = require("../app").listen(archive ? 5000 : 0, host);
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://${host}:${server.address().port}`;
  async function http(route, { body, token, method, agent } = {}) {
    return fetch(origin + route, { method: method || (body === undefined ? "GET" : "POST"), headers: {
      ...(token && { Authorization: `Bearer ${token}` }), ...(agent && { "User-Agent": agent }),
      ...(body !== undefined && { "Content-Type": "application/json" }),
    }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  }
  async function send(route, options, status = 200) {
    const reply = await http(route, options);
    assert.equal(reply.status, status, await reply.clone().text());
    return reply.json();
  }
  async function login(email, agent) {
    return (await send("/api/auth/login", { body: { email, password }, agent })).token;
  }
  const admin = await login(adminEmail, "synthetic-admin");
  const windows = await login(ownerEmail, "synthetic-windows");
  const second = await login(ownerEmail, "synthetic-second-online");
  const utcDay = (delta) => new Date(Date.now() + delta * 86400000).toISOString().slice(0, 10);
  await send(`/api/auth/admin/users/${tenantId}/offline-package`, { token: admin, method: "PUT", body: {
    version: 0, enabled: true, suspendWriting: false, chargePaisa: 2000, startsOn: utcDay(-1), expiresOn: utcDay(2),
    paymentStatus: "paid", paymentMethod: "manual", reference: "synthetic receipt",
  } });
  const deviceKey = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const identity = { id: crypto.randomUUID(), privateKey: deviceKey.privateKey,
    publicKey: Buffer.from(await crypto.subtle.exportKey("raw", deviceKey.publicKey)).toString("base64url") };
  let accountingPages = 0;
  async function readApi(route, token, body, method) {
    if (route === "/trading-replica") accountingPages++;
    if (metrics) {
      metrics.httpCalls++;
      metrics.requestBytes += bytes(body);
    }
    const reply = await send("/api/offline-read" + route, { token, body, method });
    if (metrics) metrics.responseBytes += bytes(reply);
    return reply;
  }
  const { challenge } = await readApi("/challenge", windows, {
    purpose: "enroll", platform: "windows", publicKey: identity.publicKey, installationId: identity.id,
  });
  const proof = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey,
    Buffer.from(challenge))).toString("base64url");
  const device = await readApi("/enroll", windows, { challenge, proof });
  await readApi(`/devices/${device.id}`, windows, { status: "approved", features: ["catalog"], days: 1, generation: device.generation }, "PATCH");
  await readApi(`/devices/${device.id}/identity`, windows, { prefer: true }, "PATCH");
  assert.equal((await http("/api/offline-read/challenge", { token: second,
    body: { purpose: "trading-replica", deviceId: device.id } })).status, 403);
  assert.equal((await http("/api/offline-read/challenge", { token: admin,
    body: { purpose: "trading-replica", deviceId: device.id } })).status, 403);
  const replicaChallenge = (await readApi("/challenge", windows, { purpose: "trading-replica", deviceId: device.id })).challenge;
  const replicaProof = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey,
    Buffer.from(`${replicaChallenge}.${hashPayload({ checkpoint: null })}`))).toString("base64url");
  assert.equal((await http("/api/offline-read/trading-replica", { token: windows,
    body: { challenge: replicaChallenge, proof: replicaProof, request: { page: 1 } } })).status, 403);

  const product = await Product.create({ name: "Replica stock test", unit: "piece", unitCost: 4, salePrice: 10, userId: owner._id });
  const untouched = await Product.create({ name: "Unchanged product", unitCost: 2, salePrice: 5, userId: owner._id });
  const secondProduct = await Product.create({ name: "Second sold product", unit: "piece", unitCost: 2, salePrice: 10, userId: owner._id });
  await Product.insertMany(Array.from({ length: 1700 }, (_, number) => ({ name: `Synthetic catalogue ${number}`, unit: "each",
    unitCost: 4, salePrice: 10, userId: owner._id })));
  await Inventory.create({ userId: owner._id, productId: product._id, type: "IN", quantity: 10, rate: 4, date: new Date() });
  await Inventory.create({ userId: owner._id, productId: secondProduct._id, type: "IN", quantity: 5, rate: 2, date: new Date() });
  const account = await Account.create({ userId: owner._id, name: "Replica customer ledger", code: "REPLICA_CUSTOMER_LEDGER",
    type: "Asset", category: "receivable", normalBalance: "debit", moduleScope: "trading" });
  const customer = await Customer.create({ account: account._id, createdBy: owner._id, name: "Replica customer", creditLimit: 1000 });
  const payable = await Account.create({ userId: owner._id, name: "Replica supplier ledger", code: "REPLICA_SUPPLIER_LEDGER",
    type: "Liability", category: "supplier", normalBalance: "credit", moduleScope: "trading" });
  const supplier = await Supplier.create({ userId: owner._id, name: "Replica vendor", account: payable._id });
  await Counter.create({ type: "sale_invoice", userId: owner._id, seq: 1500 });

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "smartkhata-actual-accounting-replica-"));
  const rootKey = randomBytes(32);
  const db = openProtectedDatabase(dir, { create: true, rootKey, scope: { tenantId, installationId: identity.id } });
  t.after(async () => {
    db.close();
    rootKey.fill(0);
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith("smartkhata-actual-accounting-replica-"));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const read = () => JSON.parse(db.readRecord("accounting-checkpoint")?.toString() || "null");
  let disconnected = false;
  const makeClient = () => createAccountingReplicaClient({ api: (...args) => {
    if (disconnected) throw new Error("Synthetic link interruption");
    return readApi(...args);
  }, anchor, store: {
    owner: async () => ({ identity, binding: { tenantId, actorId: tenantId, id: device.id } }),
    read,
    publish(_profile, checkpoint) {
      db.transact(db.metadata().revision, (tx) => tx.put("accounting-checkpoint", Buffer.from(JSON.stringify(checkpoint))));
    },
  } });
  let client = makeClient();
  const wireVerifier = offlineVerifier(publicDeviceKey(anchor));
  async function legacyRefresh(checkpoint) {
    const request = { checkpoint };
    const { challenge } = await readApi("/challenge", windows, { purpose: "trading-replica", deviceId: device.id });
    const proof = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey,
      Buffer.from(`${challenge}.${hashPayload(request)}`))).toString("base64url");
    return readApi("/trading-replica", windows, { request, challenge, proof });
  }
  assert.equal((await client.refresh(windows)).state, "preparation-required");
  const bootstrap = await measure("v2_initial", () => client.refresh(windows, true));
  assert.equal(bootstrap.state, "data-ready");
  assert.ok(accountingPages > 1, "A large accounting snapshot must arrive in multiple signed pages");
  const baseline = postingBaseline(read().records);
  assert.equal(baseline.state.products[product.id].quantity, 10000000);
  assert.equal(baseline.counters["sale.create"], 1500);
  assert.equal((await Authority.findById(tenantId)).state, "cloud");

  const legacy = await legacyRefresh(null);
  const legacyCheckpoint = { id: legacy.data.id, digest: legacy.data.digest };
  assert.equal(wireVerifier.read((await measure("v1_idle", () => legacyRefresh(legacyCheckpoint))).token).type,
    "trading-accounting-unchanged");
  accountingPages = 0;
  assert.equal((await measure("v2_idle", () => client.refresh(windows))).changed, 0);
  assert.equal(accountingPages, 0);

  const postSale = () => send("/api/invoices", { token: second, body: { customerName: customer.name, customerId: customer.id,
    invoiceDate: utcDay(0), totalAmount: 20, subTotal: 20, discountAmount: 0, paidAmount: 0, paymentType: "cash",
    items: [{ productId: product.id, quantity: 2, price: 5 }, { productId: secondProduct.id, quantity: 1, price: 10 }] } }, 201);
  const sale = await postSale();
  assert.equal(sale.invoice?.billNo ?? sale.billNo, "1501");
  accountingPages = 0;
  const refresh = await measure("v2_sale_two_products", () => client.refresh(windows));
  assert.equal(accountingPages, 1);
  assert.ok(refresh.changed > 0 && refresh.changed < bootstrap.changed);
  const latest = postingBaseline(read().records);
  assert.equal(latest.state.products[product.id].quantity, 8000000);
  assert.equal(latest.state.products[secondProduct.id].quantity, 4000000);
  assert.deepEqual(latest.state.products[untouched.id], baseline.state.products[untouched.id]);
  assert.equal(latest.state.accounts[account.id].balance, 20);
  assert.equal(latest.counters["sale.create"], 1501);
  // The incremental packet also carries the document-series counters (online RCV-/PB-/R- continue from their own business floors).
  assert.equal(latest.counters["receipt.create"], 1000);
  assert.equal(latest.counters["pay-bill.create"], 1000);
  assert.equal(latest.counters["sale-return.create"], 1000);
  // A device prepared before the series counters existed holds an older cursor and stale counters: it receives them once, in a
  // counters-only packet (no records), and its new cursor then continues incrementally with no further transfer.
  {
    const signer = offlineSigner(keyPair.privateKey.export({ type: "pkcs8", format: "pem" }));
    const current = read();
    const { floors, ...older } = signer.read(current.cursor);
    assert.equal(floors, 2);
    const stale = { ...current, cursor: signer.issue(older), records: { ...current.records,
      metadata: { ...current.records.metadata, counters: { ...current.records.metadata.counters, "receipt.create": 0, "sale-return.create": 0 } } } };
    delete stale.records.metadata.counters["pay-bill.create"];
    db.transact(db.metadata().revision, (tx) => tx.put("accounting-checkpoint", Buffer.from(JSON.stringify(stale))));
    accountingPages = 0;
    const repaired = await measure("v2_legacy_cursor_counters", () => client.refresh(windows));
    assert.equal(repaired.changed, 0);
    assert.equal(accountingPages, 1);
    const counters = read().records.metadata.counters;
    assert.equal(counters["receipt.create"], 1000);
    assert.equal(counters["pay-bill.create"], 1000);
    assert.equal(counters["sale-return.create"], 1000);
    assert.equal(signer.read(read().cursor).floors, 2);
    accountingPages = 0;
    assert.equal((await measure("v2_after_counters", () => client.refresh(windows))).changed, 0);
    assert.equal(accountingPages, 0);
  }
  const legacySale = await measure("v1_sale_two_products", () => legacyRefresh(legacyCheckpoint));
  assert.equal(wireVerifier.read(legacySale.token).type, "trading-accounting-page");
  assert.equal((await client.refresh(windows)).changed, 0);
  assert.equal((await Authority.findById(tenantId)).state, "cloud");
  const sharedCash = await Account.findOne({ userId: owner._id, code: "HANDCASH", moduleScope: "shared" });
  assert.ok(sharedCash);
  const receipt = await send("/api/receive-payments", { token: second, body: { customer: customer.id, date: utcDay(0),
    paymentType: "cash", paymentEntries: [{ paymentType: "cash", account: sharedCash.id, amount: 4 }] } }, 201);
  await measure("v2_receive_payment", () => client.refresh(windows));
  assert.equal(read().records["receipts:" + receipt.data._id].amount, 4);
  assert.equal(postingBaseline(read().records).state.accounts[account.id].balance, 16);

  const purchase = await send("/api/purchase-invoices", { token: second, body: { billNo: "INCREMENTAL-PURCHASE", invoiceDate: utcDay(0),
    supplierId: supplier.id, supplierName: supplier.name, totalAmount: 12, grandTotal: 12, paidAmount: 0, paymentType: "credit",
    items: [{ productId: product.id, quantity: 3, price: 4, salePrice: 10, total: 12 }] } }, 201);
  disconnected = true;
  const beforeLoss = read();
  await assert.rejects(client.refresh(windows), /Synthetic link interruption/);
  assert.equal(read().digest, beforeLoss.digest);
  const payment = await send("/api/pay-bill", { token: second, body: { supplier: supplier.id, date: utcDay(0),
    paymentType: "cash", paymentEntries: [{ paymentType: "cash", account: sharedCash.id, amount: 2 }] } }, 201);
  client = makeClient();
  assert.equal((await client.status()).state, "data-ready");
  disconnected = false;
  await measure("v2_purchase_and_pay_bill_after_restart", () => client.refresh(windows));
  const afterPurchase = postingBaseline(read().records);
  assert.equal(afterPurchase.state.products[product.id].quantity, 11000000);
  assert.equal(afterPurchase.state.accounts[payable.id].balance, 10);
  assert.equal(read().records["payments:" + payment.data._id].amount, 2);
  assert.ok(read().records["originals:" + purchase.data._id]);

  const id = sale.invoice._id;
  await send("/api/invoices/" + id, { token: second, method: "DELETE" });
  await measure("v2_sale_cancellation", () => client.refresh(windows));
  const corrected = postingBaseline(read().records);
  assert.equal(corrected.state.products[product.id].quantity, 13000000);
  assert.equal(corrected.state.products[secondProduct.id].quantity, 5000000);
  assert.equal(corrected.state.accounts[account.id].balance, -4);
  assert.equal(corrected.counters["sale.create"], 1501);
  assert.equal(read().records["originals:" + id], undefined);

  const travel = await Account.create({ userId: owner._id, name: "Travel scope example", code: "TRAVEL_REPLICA_TEST",
    type: "Income", category: "other", normalBalance: "credit", moduleScope: "travel" });
  await withConnectedFinancialExclusion(tenantId, () => Journal.create({ createdBy: owner._id, moduleScope: "travel",
    originModule: "travel.test", date: new Date(), sourceType: "manual",
    lines: [{ account: sharedCash._id, type: "debit", amount: 3 }, { account: travel._id, type: "credit", amount: 3 }] }));
  await measure("v2_unclassified_shared_rebaseline", () => client.refresh(windows));
  const scoped = postingBaseline(read().records).state.accounts;
  assert.equal(scoped[sharedCash.id].balance, corrected.state.accounts[sharedCash.id].balance + 3);
  assert.equal(scoped[travel.id], undefined);
  assert.equal(read().records["receipts:" + receipt.data._id].amount, 4);
  assert.equal(read().records["payments:" + payment.data._id].amount, 2);
  if (archive) await t.test("normal packaged Windows Dashboard maintains the selected accounting data", async () => {
    const env = { ...process.env, SMARTKHATA_OFFLINE_READ_API: origin, SMARTKHATA_OFFLINE_READ_PUBLIC_KEY: anchor,
      SMARTKHATA_SYNTHETIC_REPLICA_EMAIL: ownerEmail, SMARTKHATA_SYNTHETIC_REPLICA_PASSWORD: password,
      SMARTKHATA_SYNTHETIC_REPLICA_OWNER: tenantId };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.SMARTKHATA_OFFLINE_READ_PRIVATE_KEY;
    delete env.JWT_SECRET;
    const { promise: ready, resolve: markReady } = Promise.withResolvers();
    const executable = require("../../node_modules/electron");
    const smoke = path.resolve(__dirname, "../../electron/tradingReplicaSmoke.js");
    const child = spawn(executable, [smoke], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    const done = once(child, "close");
    let diagnostics = "";
    let profile;
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { diagnostics += chunk; });
    child.on("message", (message) => {
      if (message?.event === "profile") profile = message.profile;
      if (message?.event === "ready") markReady();
    });
    try {
      assert.equal(await Promise.race([ready.then(() => true), done.then(() => false)]), true, diagnostics);
      assert.equal((await Authority.findById(tenantId)).state, "cloud");
      assert.equal((await postSale()).invoice.billNo, "1502");
      child.send("sale-committed");
      assert.deepEqual(await done, [0, null], diagnostics);
      assert.match(diagnostics, /automatically refreshed the encrypted accounting replica/);
      assert.doesNotMatch(diagnostics, /Accounting renderer:|Uncaught Exception/);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await done;
      if (profile && process.env.APPDATA && path.dirname(profile).toLowerCase() === path.resolve(process.env.APPDATA).toLowerCase() &&
          path.basename(profile).startsWith("smartkhata-actual-trading-replica-")) await fs.rm(profile, { recursive: true, force: true });
    }
  });
});

