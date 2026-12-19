const assert = require("node:assert/strict");
const { generateKeyPairSync, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { test } = require("node:test");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const express = require("express");
const User = require("../models/User");
const { Authority } = require("../models/FinancialAuthority");
const UserDevice = require("../models/UserDevice");
const Installation = require("../models/Installation");
const Product = require("../models/Product");
const Inventory = require("../models/InventoryTransaction");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Account = require("../models/Account");
const Journal = require("../models/JournalEntry");
const Expense = require("../models/Expense");
const BusinessAsset = require("../models/BusinessAsset");
const { getBusinessDateKey } = require("../utils/businessDate");
const { createOfflineReadRouter } = require("../routes/offlineReadRoutes");
const { accountingRules } = require("../services/tradingCommandCatalogue");
const { manualOrigin } = require("../services/tradingAccountingOperations");
const { generateIdentity, base64, verifySnapshot } = require("../../frontend/src/offline/replica.mjs");

const { isolatedMongo } = require("./isolatedReplica");

const binary = process.env.PURCHASE_TEST_MONGOD;
test("offline read endpoints use enrolled devices and permission-filtered snapshots on an isolated MongoDB replica", {
  skip: !binary && "Set PURCHASE_TEST_MONGOD to the bundled test executable",
}, async (t) => {
  await isolatedMongo(t, binary, "authority");
  const secret = randomUUID();
  process.env.JWT_SECRET = secret;
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pub = key.publicKey.export({ format: "jwk" });
  const anchor = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]).toString("base64url");
  const password = "isolated-test-password";
  const storedPassword = await bcrypt.hash(password, 4);
  const makeUser = (attrs = {}) => User.create({ name: "Offline fixture", email: `${randomUUID()}@example.test`,
    password: storedPassword, enabledModules: { trading: true, travel: true }, ...attrs });
  const owner = await makeUser();
  const outsider = await makeUser();
  const administrator = await makeUser({ role: "admin" });
  const permissions = ["products.view", "inventory.view", "customers.view", "customers.view_ledger", "suppliers.view", "suppliers.view_ledger"];
  const staff = await makeUser({ accountRole: "staff", businessOwnerId: owner._id, permissions });
  const tenantId = String(owner._id);
  const actorId = String(staff._id);
  const signingKey = key.privateKey.export({ type: "pkcs8", format: "pem" });
  const app = express();
  app.use(express.json());
  const mail = require.resolve("../utils/sendEmail");
  require.cache[mail] = { id: mail, filename: mail, loaded: true, exports: async () => { throw new Error("Mail is disabled in offline tests."); } };
  t.after(() => { delete require.cache[mail]; });
  app.use("/api/auth", require("../routes/authRoutes"));
  app.use("/api/offline-read", createOfflineReadRouter({ tenants: [tenantId, String(outsider._id)], signingKey }));
  app.use("/disabled", createOfflineReadRouter({ tenants: [], signingKey: "" }));
  await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).init()));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  async function request(route, token, body, method = body === undefined ? "GET" : "POST", prefix = "/api/offline-read") {
    const result = await fetch(`http://127.0.0.1:${server.address().port}${prefix}${route}`, { method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: result.status, body: await result.json() };
  }
  const ownerToken = jwt.sign({ id: tenantId }, secret);
  const outsiderToken = jwt.sign({ id: outsider._id }, secret);
  const adminToken = jwt.sign({ id: administrator._id }, secret);
  const packagePath = `/admin/users/${tenantId}/offline-package`;
  const packageSettings = { version: 0, enabled: true, suspendWriting: false, chargePaisa: 125050,
    startsOn: "2026-01-01", expiresOn: "2099-12-31", paymentStatus: "paid", paymentMethod: "cash", reference: "isolated payment" };
  await t.test("offline access is default-off, package management is admin-only and history preserves revisions", async () => {
    assert.equal((await request("/status", ownerToken)).body.enabled, false);
    assert.equal((await request(packagePath, ownerToken, packageSettings, "PUT", "/api/auth")).status, 403);
    assert.equal((await request(packagePath, adminToken, { ...packageSettings, startsOn: "2026-02-30" }, "PUT", "/api/auth")).status, 400);
    const granted = await request(packagePath, adminToken, packageSettings, "PUT", "/api/auth");
    assert.equal(granted.status, 200);
    assert.equal(granted.body.access.state, "active");
    assert.equal(granted.body.version, 1);
    assert.equal(granted.body.history[0].chargePaisa, 125050);
    assert.equal((await request(packagePath, adminToken, packageSettings, "PUT", "/api/auth")).status, 409);
    assert.equal((await request("/status", outsiderToken)).body.enabled, false);
  });
  const online = await request("/login", null, { email: staff.email, password }, "POST", "/api/auth");
  assert.equal(online.status, 200, JSON.stringify(online.body));
  assert.equal(online.body.mode, "online");
  const token = online.body.token;
  assert.ok(jwt.decode(token).onlineInstallation);
  const identity = await generateIdentity();
  const enrollment = { purpose: "enroll", platform: "windows", installationId: identity.id, publicKey: identity.publicKey };
  const signProof = async (challenge, device = identity) => base64(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, device.privateKey, new TextEncoder().encode(challenge)));
  let enrolled;
  let previous;

  await t.test("only fresh successful online login and a valid private-key proof can enroll", async () => {
    const old = jwt.sign({ id: actorId }, secret);
    assert.equal((await request("/challenge", old, enrollment)).status, 403);
    // A host without a signing key is a service fault (503, its own code), not an account decision (403): devices must keep their data.
    const unconfigured = await request("/status", ownerToken, undefined, "GET", "/disabled");
    assert.equal(unconfigured.status, 503);
    assert.equal(unconfigured.body.code, "OFFLINE_SERVICE_UNAVAILABLE");
    assert.equal((await request("/status", null)).status, 401);
    const { body: { challenge } } = await request("/challenge", token, enrollment);
    assert.ok(challenge);
    assert.equal((await request("/enroll", token, { challenge, proof: await signProof(challenge, await generateIdentity()) })).status, 403);
    const proof = await signProof(challenge);
    const result = await request("/enroll", token, { challenge, proof });
    assert.equal(result.status, 200);
    enrolled = result.body;
    assert.equal(enrolled.number, "001");
    assert.equal(enrolled.status, "pending");
    assert.equal((await request("/enroll", token, { challenge, proof })).body.id, enrolled.id);
    assert.equal(await UserDevice.countDocuments({ "offlineRead.tenantId": tenantId }), 1);
    assert.equal((await request("/challenge", token, { purpose: "refresh", deviceId: enrolled.id })).status, 409);
  });

  const requested = ["catalog", "stock", "purchaseRates", "customerLedger", "supplierLedger", "customers", "suppliers", "bank", "cash", "accountLedger", "expenses", "assets"];
  const edit = (authorization, id, generation, features, status = "approved") =>
    request(`/devices/${id}`, authorization, { status, generation, features, days: 7 }, "PATCH");

  await t.test("only the owner of this tenant may approve a registered staff device", async () => {
    assert.equal((await request("/devices", token)).status, 403);
    assert.equal((await edit(token, enrolled.id, 1, requested)).status, 403);
    assert.equal((await edit(outsiderToken, enrolled.id, 1, requested)).status, 409);
    assert.equal((await edit(ownerToken, enrolled.id, 1, ["financial.post"])).status, 400);
    assert.equal((await edit(ownerToken, enrolled.id, 1, requested)).status, 200);
    assert.equal((await edit(ownerToken, enrolled.id, 1, requested)).status, 409);
    assert.equal((await request(`/devices/${enrolled.id}/identity`, token, { name: "Rejected" }, "PATCH")).status, 403);
    assert.equal((await request(`/devices/${enrolled.id}/identity`, outsiderToken, { name: "Rejected" }, "PATCH")).status, 404);
    const renamed = await request(`/devices/${enrolled.id}/identity`, ownerToken, { name: "Stockroom Windows" }, "PATCH");
    assert.equal(renamed.body.number, "001");
    assert.equal(renamed.body.generation, 2);
    assert.equal(renamed.body.name, "Stockroom Windows");
    assert.equal((await request(`/devices/${enrolled.id}/identity`, ownerToken, { prefer: true }, "PATCH")).status, 200);
    const devices = await request("/devices", ownerToken);
    assert.equal(devices.body.preferredDeviceId, enrolled.id);
    assert.equal(devices.body.financialAuthority.state, "cloud");
    assert.equal(devices.body.devices[0].accountRole, "staff");
  });

  const money = (dayOffset) => new Date(Date.now() + dayOffset * 86400000);
  const account = (code, normalBalance, type, category) => Account.create({ userId: owner._id, name: code, code, normalBalance, type, category });
  const ar = await account("OFFLINE-AR", "debit", "Asset", "receivable");
  const ap = await account("OFFLINE-AP", "credit", "Liability", "payable");
  const cash = await account("OFFLINE-CASH", "debit", "Asset", "cash");
  await Account.updateOne({ _id: cash._id }, { $set: { moduleScope: "shared" } });
  const product = await Product.create({ userId: owner._id, name: "Synthetic stock", unit: "box", unitCost: 991, salePrice: 0 });
  await Inventory.insertMany([{ userId: owner._id, productId: product._id, quantity: 12, type: "IN" },
    { userId: outsider._id, productId: product._id, quantity: 42, type: "IN" }]);
  await Product.create({ userId: outsider._id, name: "Unrelated confidential product", unitCost: 701 });
  await Customer.create({ createdBy: owner._id, name: "Fixture buyer", phone: "SYNTHETIC PRIVATE PHONE", account: ar._id });
  await Customer.create({ createdBy: owner._id, name: "Travel secret", moduleScope: "travel", account: cash._id });
  await Supplier.create({ userId: owner._id, name: "Fixture supplier", account: ap._id });
  await Journal.collection.insertMany([
    { createdBy: owner._id, moduleScope: "trading", date: money(-100), lines: [{ account: ar._id, amount: 45, type: "debit" }] },
    { createdBy: owner._id, moduleScope: "trading", date: money(-101), lines: [{ account: ap._id, amount: 70, type: "credit" }] },
    { createdBy: owner._id, moduleScope: "trading", date: money(-1), lines: [{ account: ar._id, amount: 10, type: "credit" }, { account: ap._id, amount: 20, type: "debit" }] },
    { createdBy: owner._id, moduleScope: "travel", date: money(-1), lines: [{ account: ar._id, amount: 500, type: "debit" }] },
    { createdBy: outsider._id, moduleScope: "trading", date: money(-1), lines: [{ account: ar._id, amount: 999, type: "debit" }] },
    { createdBy: owner._id, moduleScope: "trading", date: money(-105), lines: [{ account: cash._id, amount: 20, type: "debit" }] },
    { createdBy: owner._id, moduleScope: "trading", date: money(-2), lines: [{ account: cash._id, amount: 5, type: "credit" }] },
    { createdBy: owner._id, moduleScope: "travel", date: money(-2), lines: [{ account: cash._id, amount: 501, type: "credit" }] },
  ]);

  async function snapshot(deviceId = enrolled.id, signer = identity, auth = token) {
    const challenge = await request("/challenge", auth, { purpose: "refresh", deviceId });
    if (challenge.status !== 200) return challenge;
    const proof = { challenge: challenge.body.challenge, proof: await signProof(challenge.body.challenge, signer) };
    return { ...await request("/snapshot", auth, proof), proof };
  }

  await t.test("snapshot filters records, field-level access, history and derived balances", async () => {
    const result = await snapshot();
    assert.equal(result.status, 200, JSON.stringify(result.body));
    previous = await verifySnapshot(result.body, anchor, identity, { id: enrolled.id, tenantId, actorId }, "windows", Date.now());
    const data = previous.snapshot.projections;
    assert.deepEqual(data.products, [{ id: String(product._id), name: "Synthetic stock", unit: "box", sellingRate: 0, quantity: 12 }]);
    assert.equal(data.bank, undefined);
    assert.equal(data.cash, undefined);
    assert.equal(data.expenses, undefined);
    assert.equal(data.assets, undefined);
    assert.equal(data.customers.length, 1);
    assert.equal(data.customers[0].phone, undefined);
    assert.deepEqual([data.customerLedger[0].opening, data.customerLedger[0].closing, data.customerLedger[0].rows.length], [45, 35, 1]);
    assert.deepEqual([data.supplierLedger[0].opening, data.supplierLedger[0].closing, data.supplierLedger[0].rows.length], [70, 50, 1]);
    assert.ok(Date.parse(previous.snapshot.from) >= Date.now() - 90 * 86400000);
    assert.ok(previous.claims.exp - previous.claims.asOf <= 86400000);
    assert.equal((await request("/snapshot", token, result.proof)).status, 403);
    assert.equal((await request("/challenge", outsiderToken, { purpose: "refresh", deviceId: enrolled.id })).status, 403);
    assert.equal((await snapshot(enrolled.id, await generateIdentity())).status, 403);
    await assert.rejects(verifySnapshot({ ...result.body, snapshot: `${result.body.snapshot} ` }, anchor, identity,
      { id: enrolled.id, tenantId, actorId }, "windows", Date.now()), { code: "INVALID_SNAPSHOT" });
    await assert.rejects(verifySnapshot(result.body, anchor, identity,
      { id: enrolled.id, tenantId, actorId }, "windows", previous.claims.exp), { code: "EXPIRED" });
    assert.equal((await request("/status", result.body.grant)).status, 401);
  });

  await t.test("cash on a shared account uses authorized Trading entries and excludes other-module totals", async () => {
    await User.updateOne({ _id: staff._id }, { $set: { permissions: [...permissions, "accounts.view", "accounts.view_transactions"] } });
    const result = await snapshot();
    assert.equal(result.status, 200);
    const view = await verifySnapshot(result.body, anchor, identity, { id: enrolled.id, tenantId, actorId }, "windows", Date.now());
    const row = view.snapshot.projections.cash.find((entry) => entry.id === String(cash._id));
    assert.deepEqual([row.opening, row.closing, row.rows.length], [20, 15, 1]);
    const knownCash = await account("OFFLINE-REVERSED-CASH", "debit", "Asset", "cash");
    const manual = await Journal.collection.insertOne({ createdBy: owner._id, moduleScope: "trading", originModule: manualOrigin,
      sourceType: "manual", date: money(-1), isReversed: true, lines: [{ account: knownCash._id, amount: 9, type: "debit" }] });
    await Journal.collection.insertOne({ createdBy: owner._id, moduleScope: "trading", originModule: manualOrigin, sourceType: "reversal",
      date: money(-1), offlinePostingRule: accountingRules["journal.reverse"].version, isReversal: true, reversalOf: manual.insertedId,
      lines: [{ account: knownCash._id, amount: 9, type: "credit" }] });
    await Journal.collection.insertOne({ createdBy: owner._id, moduleScope: "trading", sourceType: "payroll", date: money(-1),
      lines: [{ account: cash._id, amount: 103, type: "credit" }] });
    await Journal.collection.insertOne({ createdBy: owner._id, moduleScope: "trading", sourceType: "reversal", date: money(-1),
      lines: [{ account: ar._id, amount: 10, type: "debit" }] });
    const withheld = await snapshot();
    assert.equal(withheld.status, 200);
    const { snapshot: restricted } = await verifySnapshot(withheld.body, anchor, identity, { id: enrolled.id, tenantId, actorId }, "windows", Date.now());
    const restrictedRow = restricted.projections.cash.find((entry) => entry.id === String(cash._id));
    assert.equal(restrictedRow.closing, null);
    assert.equal(restrictedRow.rows, undefined);
    const reversed = restricted.projections.cash.find((entry) => entry.id === String(knownCash._id));
    assert.deepEqual([reversed.closing, reversed.rows.length], [0, 2]);
    assert.equal(restricted.projections.customerLedger[0].closing, null);
    assert.equal(restricted.projections.customerLedger[0].rows, undefined);
  });

  await t.test("Windows expense and asset views require permission and omit unrelated and removed records", async () => {
    const when = money(-2);
    const expense = { userId: owner._id, title: "Test electricity", billNo: "EX-1", date: getBusinessDateKey(when),
      time: "12:00", amount: 125.25, paymentType: "Bank" };
    const [posted] = await Expense.create([expense, { ...expense, moduleScope: "both" },
      { ...expense, userId: outsider._id }, { ...expense, isReversed: true },
      { ...expense, date: getBusinessDateKey(money(-100)) }]);
    const asset = { userId: owner._id, categoryId: new mongoose.Types.ObjectId(), name: "Test racks", purchaseDate: when,
      quantity: 3, purchaseCost: 100, currentValue: 85.25 };
    const [active] = await BusinessAsset.create([asset, { ...asset, moduleScope: "travel" },
      { ...asset, userId: outsider._id }, { ...asset, isActive: false, status: "removed" }]);
    await User.updateOne({ _id: staff._id }, { $set: { permissions: [...permissions, "expenses.view", "business_assets.view"] } });
    try {
      const result = await snapshot();
      assert.equal(result.status, 200);
      const view = await verifySnapshot(result.body, anchor, identity, { id: enrolled.id, tenantId, actorId }, "windows", Date.now());
      assert.equal(view.claims.exp - view.claims.asOf, 86400000);
      assert.deepEqual(view.snapshot.projections.expenses, [{ id: String(posted._id), name: "Test electricity",
        reference: "EX-1", date: expense.date, amount: 125.25 }]);
      assert.deepEqual(view.snapshot.projections.assets, [{ id: String(active._id), name: "Test racks",
        quantity: 3, date: when.toISOString(), registeredValue: 255.75 }]);
    } finally { await User.updateOne({ _id: staff._id }, { $set: { permissions } }); }
  });

  await t.test("browser stock requires both permissions and explicit approval while authority remains owner-only", async () => {
    const browser = await generateIdentity();
    const { body: { challenge } } = await request("/challenge", token, {
      purpose: "enroll", platform: "browser", installationId: browser.id, publicKey: browser.publicKey,
    });
    const result = await request("/enroll", token, { challenge, proof: await signProof(challenge, browser) });
    assert.equal(result.status, 200);
    assert.equal(result.body.number, "002");
    assert.equal((await edit(ownerToken, result.body.id, 1, ["catalog", "stock", "purchaseRates"])).status, 400);
    assert.equal((await edit(ownerToken, result.body.id, 1, ["customerLedger"])).status, 400);
    assert.equal((await edit(ownerToken, result.body.id, 1, ["expenses", "assets"])).status, 400);
    assert.equal((await edit(ownerToken, result.body.id, 1, ["catalog", "stock"])).status, 200);
    const binding = { id: result.body.id, tenantId, actorId };
    const grant = await snapshot(result.body.id, browser);
    assert.equal(grant.status, 200);
    const verify = (data) => verifySnapshot(data, anchor, browser, binding, "browser", Date.now());
    const allowed = await verify(grant.body);
    assert.deepEqual(allowed.claims.scope, ["catalog", "stock"]);
    assert.deepEqual(allowed.snapshot.projections, {
      products: [{ id: String(product._id), name: "Synthetic stock", unit: "box", quantity: 12, sellingRate: 0 }],
    });
    await User.updateOne({ _id: staff._id }, { $set: { permissions: ["products.view", "products.view_cost"] } });
    try {
      const reduced = await verify((await snapshot(result.body.id, browser)).body);
      assert.deepEqual(reduced.claims.scope, ["catalog"]);
      assert.equal(reduced.snapshot.projections.products[0].quantity, undefined);
      assert.equal(reduced.snapshot.projections.products[0].purchaseRate, undefined);
    } finally { await User.updateOne({ _id: staff._id }, { $set: { permissions } }); }
    const ownerView = await request("/devices", ownerToken);
    assert.equal(ownerView.status, 200);
    assert.deepEqual(ownerView.body.browserFeatures, ["catalog", "stock"]);
    assert.equal(ownerView.body.financialAuthority.state, "cloud");
    assert.equal(ownerView.body.financialAuthority.productionActivationEnabled, false);
    assert.equal((await request("/devices", token)).status, 403);
    assert.equal((await edit(ownerToken, result.body.id, 2, [], "revoked")).status, 200);
    assert.equal((await snapshot(result.body.id, browser)).status, 403);
  });

  await t.test("package expiry and revocation refuse new grants and retain device history", async () => {
    const before = await UserDevice.countDocuments({ "offlineRead.tenantId": tenantId });
    const expired = await request(packagePath, adminToken, { ...packageSettings, version: 1, startsOn: "2001-01-01",
      expiresOn: "2001-12-31", paymentMethod: "manual" }, "PUT", "/api/auth");
    assert.equal(expired.body.access.state, "expired");
    assert.equal((await request("/status", token)).body.enabled, false);
    assert.equal((await snapshot()).status, 403);
    const revived = await request(packagePath, adminToken, { ...packageSettings, version: 2 }, "PUT", "/api/auth");
    assert.equal(revived.body.access.state, "active");
    assert.equal(revived.body.history.length, 3);
    assert.equal(await UserDevice.countDocuments({ "offlineRead.tenantId": tenantId }), before);
  });

  await t.test("the same owner login can register two separately bound device profiles", async () => {
    const login = await request("/login", null, { email: owner.email, password }, "POST", "/api/auth");
    assert.equal(login.status, 200);
    const devices = [];
    for (const local of [await generateIdentity(), await generateIdentity()]) {
      const challenge = await request("/challenge", login.body.token, { purpose: "enroll", platform: "browser",
        installationId: local.id, publicKey: local.publicKey });
      assert.equal(challenge.status, 200);
      const result = await request("/enroll", login.body.token, { challenge: challenge.body.challenge,
        proof: await signProof(challenge.body.challenge, local) });
      assert.equal(result.status, 200);
      devices.push(result.body);
    }
    assert.deepEqual(devices.map(({ number }) => number), ["003", "004"]);
    assert.notEqual(devices[0].id, devices[1].id);
    const view = await request("/devices", ownerToken);
    assert.deepEqual(view.body.devices.filter(({ accountRole }) => accountRole === "owner").map(({ id }) => id), devices.map(({ id }) => id));
    assert.equal(view.body.devices.filter(({ accountRole }) => accountRole === "staff").length, 2);
  });

  await t.test("Phase 8.4B legacy enrollment retains identity and signed setup and heartbeats leave authority online", async () => {
    const login = await request("/login", null, { email: owner.email, password }, "POST", "/api/auth");
    assert.equal(login.status, 200);
    const ownerSession = login.body.token;
    const identity = await generateIdentity();
    const enroll = async () => {
      const challenge = await request("/challenge", ownerSession, { purpose: "enroll", platform: "windows",
        installationId: identity.id, publicKey: identity.publicKey });
      assert.equal(challenge.status, 200);
      return request("/enroll", ownerSession, { challenge: challenge.body.challenge, proof: await signProof(challenge.body.challenge, identity) });
    };
    const original = await enroll();
    assert.equal(original.status, 200);
    await UserDevice.updateOne({ _id: original.body.id }, { $unset: { "offlineRead.number": 1 } });
    const registered = await enroll();
    assert.equal(registered.status, 200);
    assert.equal(registered.body.id, original.body.id);
    assert.equal(registered.body.firstRegistered, original.body.firstRegistered);
    assert.equal(registered.body.generation, original.body.generation);
    assert.notEqual(registered.body.number, original.body.number);
    assert.equal((await enroll()).body.number, registered.body.number);
    assert.equal((await request(`/devices/${registered.body.id}`, ownerToken,
      { generation: registered.body.generation, status: "approved", features: ["catalog"], days: 1 }, "PATCH")).status, 200);
    const sign = async (purpose) => {
      const response = await request("/challenge", ownerSession, { purpose, deviceId: registered.body.id });
      assert.equal(response.status, 200);
      return { challenge: response.body.challenge, proof: await signProof(response.body.challenge, identity) };
    };
    assert.equal((await request("/challenge", ownerSession, { purpose: "prepare-check", deviceId: registered.body.id })).status, 403);
    assert.equal((await request(`/devices/${registered.body.id}/identity`, ownerToken, { prefer: true }, "PATCH")).status, 200);
    const challenge = await sign("prepare-check");
    const setup = await request("/prepare-check", ownerSession, challenge);
    assert.equal(setup.status, 200);
    assert.equal(setup.body.preparationAvailable, false);
    assert.equal(setup.body.authority, "cloud");
    assert.ok(setup.body.blockers.length);
    assert.equal((await request("/prepare-check", outsiderToken, challenge)).status, 403);
    const beat = await sign("heartbeat");
    const verified = await request("/heartbeat", ownerSession, beat);
    assert.equal(verified.status, 200);
    assert.equal((await request("/heartbeat", ownerSession, beat)).body.verifiedAt, verified.body.verifiedAt);
    const devices = await request("/devices", ownerToken);
    const updated = devices.body.devices.find(({ id }) => id === registered.body.id);
    assert.equal(updated.lastSeen, verified.body.verifiedAt);
    assert.equal(updated.connection, "online");
    assert.equal(devices.body.financialAuthority.state, "cloud");
    const revoke = () => request(`/devices/${updated.id}`, ownerToken,
      { generation: updated.generation, status: "revoked", features: [], days: 1 }, "PATCH");
    await Authority.updateOne({ _id: tenantId }, { $set: { state: "drain_pending", "holder.deviceId": updated.id } });
    try {
      const refused = await revoke();
      assert.equal(refused.status, 409);
      assert.match(refused.body.message, /Reconcile or recover/);
      assert.equal((await UserDevice.findById(updated.id).lean()).offlineRead.generation, updated.generation);
      assert.equal((await request(`/devices/${updated.id}/identity`, ownerToken, { prefer: true }, "PATCH")).status, 409);
    } finally { await Authority.updateOne({ _id: tenantId }, { $set: { state: "cloud" }, $unset: { holder: 1 } }); }
    assert.equal((await revoke()).status, 200);
    assert.equal((await request("/heartbeat", ownerSession, beat)).status, 403);
  });

  await t.test("permission changes, module disablement, blocking and deletion prevent old access from renewing", async () => {
    await User.updateOne({ _id: staff._id }, { $set: { permissions: ["products.view"] } });
    const changed = await snapshot();
    assert.equal(changed.status, 200);
    const verified = await verifySnapshot(changed.body, anchor, identity, { id: enrolled.id, tenantId, actorId }, "windows", Date.now());
    assert.deepEqual(verified.claims.scope, ["catalog"]);
    assert.notEqual(verified.claims.permissionRevision, previous.claims.permissionRevision);
    assert.equal(verified.snapshot.projections.products[0].quantity, undefined);
    assert.equal(verified.claims.exp - verified.claims.asOf, 7 * 86400000);
    await User.updateOne({ _id: owner._id }, { $set: { "enabledModules.trading": false } });
    assert.equal((await snapshot()).status, 403);
    await User.updateOne({ _id: owner._id }, { $set: { "enabledModules.trading": true } });
    for (const [changes, undo, status] of [
      [{ staffStatus: "blocked" }, { staffStatus: "active" }, 403],
      [{ offlineReadUntil: money(-1) }, { offlineReadUntil: null }, 403],
      [{ isDeleted: true }, { isDeleted: false }, 401],
    ]) {
      await User.updateOne({ _id: staff._id }, { $set: changes });
      assert.equal((await snapshot()).status, status);
      await User.updateOne({ _id: staff._id }, { $set: undo });
    }
    const installation = jwt.decode(token).onlineInstallation;
    await Installation.updateOne({ _id: installation }, { $set: { isActive: false } });
    assert.equal((await snapshot()).status, 403);
    await Installation.updateOne({ _id: installation }, { $set: { isActive: true } });
    assert.equal((await edit(ownerToken, enrolled.id, 2, [], "revoked")).status, 200);
    assert.equal((await snapshot()).status, 403);
  });

  await t.test("Super Admin summary is scoped and offline disable preserves existing online access", async () => {
    const summaryPath = "/admin/offline-summary";
    assert.equal((await request(summaryPath, ownerToken, undefined, "GET", "/api/auth")).status, 403);
    const summary = await request(summaryPath, adminToken, undefined, "GET", "/api/auth");
    assert.equal(summary.status, 200);
    assert.equal(summary.body.packages.find(({ id }) => id === tenantId).enabled, true);
    assert.ok(summary.body.devices.find(({ id }) => id === tenantId).count > 0);
    const record = await request(packagePath, adminToken, undefined, "GET", "/api/auth");
    for (const device of record.body.devices) {
      assert.ok(!Object.hasOwn(device.offlineRead, "publicKey"));
      assert.ok(!Object.hasOwn(device.offlineRead, "installationId"));
    }
    const disabled = await request(packagePath, adminToken, { ...record.body.settings, enabled: false, version: record.body.version }, "PUT", "/api/auth");
    assert.equal(disabled.status, 200);
    assert.equal(disabled.body.settings.enabled, false);
    assert.equal(disabled.body.history.length, record.body.history.length + 1);
    assert.equal((await request("/status", ownerToken)).body.enabled, false);
    const signedIn = await request("/login", null, { email: owner.email, password }, "POST", "/api/auth");
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.body.mode, "online");
  });
});
