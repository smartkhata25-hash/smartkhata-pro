const assert = require("node:assert/strict");
const { generateKeyPairSync, randomUUID, sign } = require("node:crypto");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const { isolatedMongo } = require("./isolatedReplica");
const { protectFixtureRecovery, readFixtureRecovery } = require("./windowsFixtureRecovery");
const authenticate = require("../middleware/authMiddleware");
const User = require("../models/User");
const Device = require("../models/UserDevice");
const Installation = require("../models/Installation");
const authorityModels = require("../models/FinancialAuthority");
const syncModels = require("../models/FinancialSync");
const { createFinancialAuthority, expiryWindow, finalSequenceProof } = require("../services/financialAuthority");
const { Package } = require("../services/offlinePackage");
const { createFinancialSyncInbox, readSyncDrainEvidence } = require("../services/financialSyncInbox");
const { createFixtureSyncTransport } = require("../services/financialSyncTransport");
const { openProtectedDatabase, inspectProtectedBackup, generateRecoveryKey } = require("../services/protectedDatabase");
const { beginNumberClock, initializeNumberContinuity, openNumberedSyncStore, createSyntheticNumberLedger } = require("../services/localFinancialNumbers");
const { createFinancialOutbox } = require("../services/financialSyncOutbox");
const { createFinancialSyncWorker, describeFinancialSync } = require("../services/financialSyncWorker");
const { resumeWriterBootstrap } = require("../services/writerBootstrap");
const { createTradingDevelopmentHost } = require("../../electron/tradingDevelopmentIpc");
const { createManualFinancialMode } = require("../services/manualFinancialMode");
const { nextOnlinePaymentNumber } = require("../services/onlinePaymentNumbers");
const { inspectFinancialRecovery } = require("../services/financialSyncRecovery");
const { createOfflinePolicy } = require("../services/offlineCapabilities");
const { hashPayload } = require("../services/accountingCommand");
const { protocol, rules, chunkSignature } = require("../services/syncProtocol");
const { offlineSigner } = require("../services/offlineReadTokens");
const { createTradingMongoPosting } = require("../services/tradingMongoPosting");
const { createTradingLocalPosting } = require("../services/tradingLocalPosting");
const { SALE_RULE, PURCHASE_RULE, accountIds, extendedRules, balanceValue } = require("../services/tradingPostingRules");
const { fenceCloudFinancialWrite, touchCloudAuthority, withConnectedFinancialExclusion, withLegacyFinancialFence } = require("../services/financialFence");
const ReceivePayment = require("../models/ReceivePayment");
const PayBill = require("../models/PayBill");
const Expense = require("../models/Expense");
const RefundInvoice = require("../models/RefundInvoice");
const PurchaseReturn = require("../models/PurchaseReturn");
const receiveController = require("../controllers/receivePaymentController");
const payBillController = require("../controllers/payBillController");
const refundController = require("../controllers/refundInvoiceController");
const purchaseReturnController = require("../controllers/purchaseReturnController");
const expenseController = require("../controllers/expenseController");
const accountController = require("../controllers/accountController");
const journalController = require("../controllers/journalEntryController");
const mongoose = require("mongoose");
const Account = require("../models/Account");
const Counter = require("../models/Counter");
const WeavingParty = require("../models/WeavingParty");
const WeavingPurchaseInvoice = require("../models/WeavingPurchaseInvoice");
const WeavingMoneyTransaction = require("../models/WeavingMoneyTransaction");
const weavingCommercial = require("../services/weaving/weavingCommercialService");
const weavingSizing = require("../services/weaving/weavingSizingService");
const WeavingSizingBill = require("../models/WeavingSizingBill");
const BusinessLiability = require("../models/BusinessLiability");
const UserDeletion = require("../models/UserDeletion");
const { execute: executeDeletion } = require("../services/permanentDeletion");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Product = require("../models/Product");
const Category = require("../models/Category");
const { masterRules } = require("../services/tradingMasterRecords");
const { accountingRules } = require("../services/tradingCommandCatalogue");
const Party = require("../models/Party");
const BusinessAsset = require("../models/BusinessAsset");
const BusinessAssetCategory = require("../models/BusinessAssetCategory");
const BusinessAssetTransaction = require("../models/BusinessAssetTransaction");
const Sales = require("../models/Invoice");
const Purchases = require("../models/PurchaseInvoice");
const Journal = require("../models/JournalEntry");
const Inventory = require("../models/InventoryTransaction");
const PeriodLock = require("../models/PeriodLock");
const PrintSetting = require("../models/PrintSetting");
const { getMultipleProductsStock } = require("../utils/stockHelper");
const { tradingOfflineSnapshot } = require("../services/tradingOfflineSnapshot");
const { createOfflineReadRouter } = require("../routes/offlineReadRoutes");
const { verifySnapshot } = require("../../frontend/src/offline/replica.mjs");
const { createInvoice } = require("../controllers/invoiceController");
const { requirePermission } = require("../middleware/permissionMiddleware");
const { restoreBackup } = require("../services/restoreService");
const { createFinancialBackupSchedule, interval: backupInterval } = require("../services/financialBackupSchedule");

const binary = process.env.PURCHASE_TEST_MONGOD;
const capacityRun = process.env.SMARTKHATA_PHASE8_CAPACITY === "1";
const continuousCapacity = process.env.SMARTKHATA_PHASE83_CONTINUOUS === "1";
const scopes = Object.entries(rules).map(([key, rule]) => {
  const [module, operation] = key.split(":");
  return { module, operation, ruleVersion: rule.version, series: { module, type: rule.series, series: `TEST-${module}` } };
});
const trading = [
  { module: "trading", operation: "purchase.create", ruleVersion: PURCHASE_RULE, series: { module: "trading", type: "purchase-internal", series: "DEV-P" } },
  { module: "trading", operation: "sale.create", ruleVersion: SALE_RULE, series: { module: "trading", type: "sale-invoice", series: "DEV-S" } },
];
const extraTrading = Object.entries(extendedRules).map(([operation, rule]) => ({
  module: "trading", operation, ruleVersion: rule.version, series: { module: "trading", type: rule.series, series: `DEV-${rule.series.toUpperCase()}` },
}));
const masters = Object.entries(masterRules).map(([operation, rule]) => ({
  module: "trading", operation, ruleVersion: rule.version,
  series: { module: "trading", type: rule.series, series: `DEV-${rule.entity}-${rule.action}` },
}));
const accounting = Object.entries(accountingRules).map(([operation, rule]) => ({
  module: "trading", operation, ruleVersion: rule.version, series: { module: "trading", type: rule.series, series: `DEV-${rule.series}` },
}));
const mixOperations = [...trading, ...extraTrading, ...masters.filter(({ operation }) => operation.endsWith(".create"))];

function mixPayload(type, index, { first, customer, supplier, cash, bank, expense }, { sale, purchase }) {
  return {
    "purchase.create": () => ({ partyId: supplier, items: [{ productId: first, quantity: 3, price: 10 }] }),
    "sale.create": () => ({ partyId: customer, items: [{ productId: first, quantity: 2, price: 20 }] }),
    "receipt.create": () => ({ partyId: customer, entries: [{ accountId: cash, tender: "cash", amount: 5 }] }),
    "pay-bill.create": () => ({ partyId: supplier, entries: [{ accountId: cash, tender: "cash", amount: 4 }] }),
    "transfer.create": () => ({ fromAccountId: cash, toAccountId: bank, amount: 2 }),
    "expense.post": () => ({ categoryId: expense, entries: [{ accountId: cash, tender: "cash", amount: 1 }] }),
    "sale-return.create": () => ({ originalId: sale, items: [{ productId: first, quantity: 1 }] }),
    "purchase-return.create": () => ({ originalId: purchase, items: [{ productId: first, quantity: 1 }] }),
    "customer.create": () => ({ name: `Capacity customer ${index}` }),
    "supplier.create": () => ({ name: `Capacity supplier ${index}` }),
    "product.create": () => ({ name: `Capacity item ${index}`, unit: "ea", unitCost: 0 }),
    "party.create": () => ({ name: `Capacity party ${index}`, role: "both" }),
  }[type]();
}

function spawnElectron(script, payload) {
  const app = path.resolve(__dirname, "../../node_modules/electron/dist/electron.exe");
  const runner = path.resolve(__dirname, "../../electron", script);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "ELECTRON_RUN_AS_NODE"));
  const child = spawn(app, [runner], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify(payload));
  return child;
}

async function verifyElectron(script, payload) {
  const child = spawnElectron(script, payload);
  const exited = once(child, "close");
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (bytes) => { stdout += bytes; });
  child.stderr.on("data", (bytes) => { stderr += bytes; });
  const timer = setTimeout(() => child.kill(), script === "tradingDevelopmentSmoke.js" ? 60000 : 30000);
  try {
    const [code] = await exited;
    assert.equal(code, 0, stderr || stdout || `${script} failed`);
    for (const line of stdout.trim().split(/\r?\n/)) console.log(line);
  } finally { clearTimeout(timer); }
}

async function terminateTrading(payload) {
  const child = spawnElectron("tradingDevelopmentSmoke.js", payload);
  const exited = once(child, "close");
  let errors = "";
  let output = "";
  child.stderr.on("data", (value) => { errors += value; });
  const timer = setTimeout(() => child.kill(), 15000);
  try {
    const held = new Promise((resolve) => child.stdout.on("data", (value) => {
      output += value.toString();
      if (output.includes("PHASE6_DB_HELD\n")) resolve(true);
    }));
    const reached = await Promise.race([held, exited.then(() => false)]);
    assert.ok(reached, errors || output || "The child did not reach the Trading transaction boundary.");
  } finally { clearTimeout(timer); child.kill(); await exited; }
}

async function seedTrading(userId) {
  const account = (name, type, normalBalance, category = "other", code = name) => Account.create({ userId, name, type, normalBalance, category, code });
  const ids = {};
  for (const [role, code] of Object.entries(accountIds)) {
    const type = role === "inventory" ? "Asset" : role === "sales" ? "Income" : "Expense";
    ids[role] = String((await account(role === "sales" ? "sales" : code, type, type === "Income" ? "credit" : "debit", "other", code))._id);
  }
  ids.cash = String((await account("cash", "Asset", "debit", "cash"))._id);
  ids.bank = String((await account("bank", "Asset", "debit", "bank"))._id);
  ids.bankSecond = String((await account("second bank", "Asset", "debit", "bank"))._id);
  ids.expense = String((await account("rent", "Expense", "debit", "other"))._id);
  ids.saleReturn = String((await account("sales return", "Income", "credit", "other", "SALES_RETURN"))._id);
  ids.receiveDiscount = String((await account("receipt discount", "Expense", "debit", "discount", "RECEIVE_PAYMENT_DISCOUNT"))._id);
  ids.customerBalance = String((await account("customer", "Asset", "debit", "customer"))._id);
  ids.supplierBalance = String((await account("supplier", "Liability", "credit", "supplier"))._id);
  ids.customer = String((await Customer.create({ createdBy: userId, name: "Test Existing Customer", account: ids.customerBalance }))._id);
  ids.supplier = String((await Supplier.create({ userId, name: "Test Existing Supplier", account: ids.supplierBalance }))._id);
  ids.first = String((await Product.create({ userId, name: "Basmati", unit: "kg", unitCost: 10, salePrice: 18 }))._id);
  ids.second = String((await Product.create({ userId, name: "Chana", unit: "kg", unitCost: 7.75, salePrice: 12 }))._id);
  await Inventory.create({ productId: ids.second, type: "IN", quantity: 10, rate: 7.75, userId });
  return ids;
}

test("Windows encrypted outbox and loopback MongoDB financial synchronization", {
  skip: !binary && "Set PURCHASE_TEST_MONGOD to the bundled executable",
  timeout: capacityRun ? 90 * 60000 : 9 * 60000,
}, async (t) => {
  await isolatedMongo(t, binary, "authority");
  for (const model of [...Object.values(authorityModels), ...Object.values(syncModels), User, Device, Installation, Account, Customer,
    Supplier, Party, Product, Category, BusinessAsset, BusinessAssetCategory, BusinessAssetTransaction, BusinessLiability, Sales, Purchases, Package,
    Journal, Inventory, PeriodLock, PrintSetting, ReceivePayment, PayBill, Expense, RefundInvoice, PurchaseReturn, Counter,
    WeavingParty, WeavingPurchaseInvoice, WeavingMoneyTransaction, UserDeletion]) {
    await model.createCollection();
    await model.createIndexes();
  }
  const serverKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signingKey = serverKey.privateKey.export({ type: "pkcs8", format: "pem" });
  const publicKey = serverKey.publicKey.export({ type: "spki", format: "pem" });
  const secret = process.env.JWT_SECRET = randomUUID();
  let now = Date.now();
  let failCloud;
  let cutReply;
  let cutOnlinePaymentReply;
  let cutRecovery = false;
  let outage = false;
  let delayRequest = false;
  const phase7Prints = [];
  const authority = createFinancialAuthority({ signingKey, clock: () => now,
    ...(capacityRun ? { ranges: { standard: 1200, maximum: 2400 } } : {}),
    approvedSeries: new Map([...scopes, ...trading, ...extraTrading, ...masters, ...accounting].map(({ series }) =>
    [JSON.stringify([series.module, series.type, series.series]), { fiscal: false, onlineFloor: series.type === "sale-invoice" ? 1500 : 1000 }])), syntheticEvidence: {
    async baseline(tenantId, activationId, session) {
      const row = await authorityModels.Authority.findById(tenantId).session(session).lean();
      return { runtime: true, encrypted: true, backup: true, snapshotId: activationId, checkpointId: "fixture-baseline",
        digest: hashPayload({ tenantId, activationId }), fence: row.fence };
    },
    drain: readSyncDrainEvidence,
  } });
  const cloud = createFinancialSyncInbox({ signingKey, clock: () => now, posting: createTradingMongoPosting(), hooks: {
    beforeCommit(id) { if (failCloud === id) throw new Error("synthetic server failure before commit"); },
  } });
  const app = express();
  app.use(express.json({ limit: "48kb" }));
  const reminderMail = require.resolve("../services/travel/travelReminderEmailService");
  const previousMail = require.cache[reminderMail];
  require.cache[reminderMail] = { id: reminderMail, filename: reminderMail, loaded: true, exports: {
    async sendTravelReminderEmail() { throw new Error("Email delivery is disabled in the financial integration fixture."); },
  } };
  t.after(() => {
    if (previousMail) require.cache[reminderMail] = previousMail;
    else delete require.cache[reminderMail];
  });
  app.post("/fixture-online-sale", authenticate, requirePermission("sales.create"), createInvoice);
  app.post("/fixture-manual/:operation", authenticate, async (req, res) => {
    try {
      if (req.params.operation === "status") return res.json(await authority.status(req));
      if (req.params.operation === "challenge") return res.json(await authority.challenge(req));
      if (!["freeze", "drain", "verifyDrain", "surrender"].includes(req.params.operation)) return res.sendStatus(404);
      return res.json(await authority.step(req, req.params.operation, req.body));
    } catch (cause) { return res.status(cause.statusCode || 503).json({ code: cause.code || "API_UNAVAILABLE" }); }
  });
  for (const [prefix, router] of [
    ["customers", require("../routes/customerRoutes")], ["suppliers", require("../routes/supplierRoutes")],
    ["products", require("../routes/productRoutes")], ["inventory", require("../routes/inventoryTransactionRoutes")],
    ["accounts", require("../routes/accountRoutes")], ["assets", require("../routes/businessAssetRoutes")],
    ["parties", require("../routes/partyRoutes")], ["import", require("../routes/importRoutes")],
    ["travel-bookings", require("../routes/travelBookingRoutes")], ["travel-payments", require("../routes/travelPaymentRoutes")],
    ["weaving-sales", require("../routes/weavingSalesRoutes")], ["weaving-commercial", require("../routes/weavingCommercialRoutes")],
    ["weaving-yarn", require("../routes/weavingYarnStockRoutes")], ["weaving-folding", require("../routes/weavingFoldingRoutes")],
    ["weaving-beams", require("../routes/weavingBeamRoutes")],
    ["weaving-operations", require("../routes/weavingOperationsRoutes")], ["weaving-attendance", require("../routes/weavingAttendanceRoutes")],
    ["employee", require("../routes/employeeRoutes")],
    ["installment-invoices", require("../routes/installmentsInvoiceRoutes")], ["installment-payments", require("../routes/installmentsPaymentRoutes")],
    ["installment-members", require("../routes/installmentsMemberRoutes")], ["installment-suppliers", require("../routes/installmentsSupplierRoutes")],
    ["travel-parties", require("../routes/travelPartyRoutes")],
    ["liabilities", require("../routes/businessLiabilityRoutes")], ["loans", require("../routes/businessReceivableLoanRoutes")],
    ["backup", require("../routes/backupRoutes")],
  ]) app.use(`/fixture-connected/${prefix}`, router);
  for (const [path, handlers] of [["receipt", [receiveController.createReceivePayment, receiveController.updateReceivePayment, receiveController.deleteReceivePayment]],
    ["pay-bill", [payBillController.createPayBill, payBillController.updatePayBill, payBillController.deletePayBill]],
    ["sale-return", [refundController.createRefundInvoice, refundController.updateRefundInvoice, refundController.deleteRefundInvoice]],
    ["purchase-return", [purchaseReturnController.createPurchaseReturn, purchaseReturnController.updatePurchaseReturn, purchaseReturnController.deletePurchaseReturn]],
    ["expense", [expenseController.createExpense, expenseController.updateExpense, expenseController.deleteExpense]],
    ["transfer", [accountController.transferBetweenAccounts, accountController.updateAccountTransfer]],
    ["journal", [journalController.createEntry, journalController.updateEntry, journalController.deleteEntry]]]) {
    app.post(`/fixture-legacy/${path}`, authenticate, (req, res, next) => {
      if (cutOnlinePaymentReply && req.get("Idempotency-Key") === cutOnlinePaymentReply) {
        const json = res.json.bind(res);
        res.json = (body) => {
          if (res.statusCode !== 201) return json(body);
          cutOnlinePaymentReply = undefined;
          return res.destroy();
        };
      }
      next();
    }, handlers[0]);
    app.put(`/fixture-legacy/${path}/:id`, authenticate, handlers[1]);
    if (handlers[2]) app.delete(`/fixture-legacy/${path}/:id`, authenticate, handlers[2]);
  }
  app.post("/fixture-sync/:operation", authenticate, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (outage) return res.status(503).json({ code: "API_UNAVAILABLE" });
    if (req.body.v !== protocol) return res.status(400).json({ code: "UNSUPPORTED_VERSION" });
    const operation = req.params.operation;
    try {
      if (operation === "challenge") return res.json({ challenge: await cloud.challenge(req, req.body.deviceId, req.body.purpose) });
      if (delayRequest && operation === "upload") { await delay(180); return res.status(503).json({ code: "API_UNAVAILABLE" }); }
      const handlers = { upload: cloud.commit, baseline: cloud.baseline, feed: cloud.feed, drain: cloud.sealDrain, recovery: cloud.recovery,
        "trading-start": cloud.tradingStart, review: cloud.review };
      if (!Object.hasOwn(handlers, operation)) return res.sendStatus(404);
      const handler = handlers[operation];
      const result = await handler(req, req.body);
      if (operation === "upload" && cutReply === result.receipt.data.commandId) {
        cutReply = undefined;
        return res.destroy();
      }
      if (operation === "recovery" && cutRecovery) {
        cutRecovery = false;
        return res.destroy();
      }
      return res.json(result);
    } catch (error) { return res.status(error.statusCode || 503).json({ code: error.code || "API_UNAVAILABLE" }); }
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const enabledModules = { trading: true, travel: true, weaving: true, installments: true };

  async function fixture(sub, modules = [scopes[0]], { existingOwner, permissions, setup, onlineOnly = false, platform = "windows", readFeatures = [], continuous = false, deferBootstrap = false } = {}) {
    const owner = existingOwner || await User.create({ name: "Synthetic owner", email: `${randomUUID()}@example.test`, password: "unused", enabledModules });
    const tenantId = String(owner._id);
    const actor = permissions ? await User.create({ name: "Synthetic staff", email: `${randomUUID()}@example.test`, password: "unused",
      accountRole: "staff", businessOwnerId: owner._id, permissions }) : owner;
    const actorId = String(actor._id);
    const ownerInstallation = await Installation.create({ userId: tenantId, deviceId: randomUUID() });
    const ownerRequest = () => ({ user: { id: tenantId, accountRole: "owner" }, actorId: tenantId,
      onlineAuthentication: { installationId: String(ownerInstallation._id), at: now } });
    const actorInstallation = actorId === tenantId ? ownerInstallation : await Installation.create({ userId: actorId, deviceId: randomUUID() });
    const deviceKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = deviceKey.publicKey.export({ format: "jwk" });
    const publicPoint = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
    const installationId = randomUUID();
    const client = await Device.create({ userId: actorId, deviceId: randomUUID(), offlineRead: {
      tenantId, loginInstallation: actorInstallation._id, installationId, publicKey: publicPoint, platform, status: "approved", generation: 1,
      features: ["synthetic-financial-feed", ...(setup ? ["development-trading-writer"] : []), ...readFeatures], days: 7,
    } });
    const proof = (value) => sign("sha256", Buffer.from(value), { key: deviceKey.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
    const getToken = () => jwt.sign({ id: actorId, onlineInstallation: String(actorInstallation._id), onlineAuthenticatedAt: now }, secret);
    const transport = createFixtureSyncTransport({ origin, deviceId: String(client._id), sign: proof, getToken });
    if (existingOwner) return { transport, client, getToken, proof, platform, readerIdentity: { id: installationId, publicKey: publicPoint },
      readerBinding: { id: String(client._id), tenantId, actorId } };
    const seeded = await setup?.(tenantId);
    const onlineSale = (body = {}) => fetch(`${origin}/fixture-online-sale`, { method: "POST", headers: { Authorization: `Bearer ${getToken()}`,
      "Content-Type": "application/json" }, body: JSON.stringify({ customerName: "Test Existing Customer", customerId: seeded.customer,
      invoiceDate: "2026-11-01", totalAmount: 11, subTotal: 12, discountAmount: 1, paidAmount: 4, paymentType: "cash", accountId: seeded.cash,
      items: [{ productId: seeded.second, quantity: 1, price: 12 }], ...body }) });
    if (onlineOnly) return { seeded, tenantId, onlineSale, ownerRequest, client, getToken };
    if (continuous) {
      await Package.create({ _id: tenantId, settings: { enabled: true, paymentStatus: "paid", startsAt: 1, expiresAt: now + 10 * 86400000 } });
      await User.updateOne({ _id: tenantId }, { $set: { preferredOfflineDevice: client._id } });
    }
    const initial = await authority.initialize(ownerRequest());
    const prepared = await authority.step(ownerRequest(), "prepare", { version: initial.version, deviceId: String(client._id),
      installationGeneration: 1, operations: modules.map(({ series, ...entry }) => entry), continuous });
    const pending = await authority.step(ownerRequest(), "barrier", { version: prepared.version });
    const active = await authority.step(ownerRequest(), "activate", { version: pending.version, challenge: pending.challenge,
      proof: proof(pending.challenge), series: modules.map(({ series }) => series) });
    const who = { tenantId, actorId, clientDeviceId: String(client._id), domain: "connected-financial", holderId: active.holder.id,
      installationId, installationGeneration: 1, epoch: active.epoch };
    const handshake = beginNumberClock(publicKey);
    const clock = handshake.establish(await authority.fixtureWriteTime(ownerRequest(), { epoch: who.epoch, challenge: handshake.challenge }), who);
    const grant = await authority.fixtureWriteGrant(ownerRequest(), { epoch: who.epoch });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "smartkhata-sync-test-"));
    const options = { rootKey: generateRecoveryKey(), scope: { tenantId, installationId } };
    if (capacityRun && process.platform === "win32") protectFixtureRecovery(root, { identity: who, scope: options.scope,
      rootKey: options.rootKey.toString("hex"), publicKey });
    const database = openProtectedDatabase(path.join(root, "database"), { ...options, create: true });
    const journal = openProtectedDatabase(path.join(root, "continuity"), { ...options, create: true });
    sub.after(() => {
      database.close(); journal.close(); options.rootKey.fill(0);
      assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
      assert.ok(path.basename(root).startsWith("smartkhata-sync-test-"));
      fs.rmSync(root, { recursive: true, force: true });
    });
    initializeNumberContinuity(database, journal, who, clock);
    const store = openNumberedSyncStore(database, journal, who);
    const posting = setup && createTradingLocalPosting({ store, identity: who, publicKey, clock: () => now });
    if (posting && !deferBootstrap) posting.bootstrap(await transport.tradingStart(who.epoch));
    const open = (write = true) => createFinancialOutbox({ store, identity: who, publicKey, posting,
      numbering: write ? createSyntheticNumberLedger({ database, continuity: journal, publicKey, context: who, clock }) : undefined, clock: () => now });
    const outbox = open();
    const worker = (overrides = {}) => createFinancialSyncWorker({ outbox, transport, clock: () => now, random: () => 0,
      retryBase: 4, retryCap: 50, timeout: 5000, ...overrides });
    function enqueue(id, { m = 0, dependencies = [], stockId = `stock-${id}`, quantity = 1, version = 0, tombstone = false, hook } = {}) {
      const entry = modules[m];
      const draft = { commandId: id, documentId: `document-${id}`, idempotencyKey: id, module: entry.module, type: entry.operation,
        ruleVersion: entry.ruleVersion, protocolVersion: 1, schemaVersion: 1, businessDate: "2026-11-01", dependencies,
        expectedVersions: [{ recordId: stockId, version }], payload: { stockId, quantity, amount: 100, paid: 15, voidProjection: tombstone } };
      return outbox.enqueue({ draft, grant, certificate: active.ranges[m].certificate }, hook);
    }
    function offlineDraft(id, mode, payload) {
      const selected = modules[mode];
      return { draft: { commandId: id, idempotencyKey: id, documentId: new mongoose.Types.ObjectId().toString(), module: selected.module,
        type: selected.operation, ruleVersion: selected.ruleVersion, protocolVersion: 1, schemaVersion: 1,
        businessDate: "2026-11-01", payload }, grant, certificate: active.ranges[mode].certificate };
    }
    return { owner, tenantId, who, active, client, proof, ownerRequest, open, outbox, worker, enqueue, transport, root, database, options, journal,
      posting, offlineDraft, seeded, grant, onlineSale, getToken,
      devicePrivateKey: () => deviceKey.privateKey.export({ type: "pkcs8", format: "pem" }) };
  }

  async function freezeContinuous(f) {
    const info = await authority.status(f.ownerRequest());
    const { finalSequence } = f.outbox.freezeForSync();
    const proof = f.proof(finalSequenceProof({ tenantId: f.tenantId, epoch: info.epoch, version: info.version, finalSequence }));
    const frozen = await authority.step(f.ownerRequest(), "freeze", { version: info.version, finalSequence, proof });
    return authority.step(f.ownerRequest(), "drain", { version: frozen.version });
  }

  await t.test("Phase 7B Trading master records use stable identities, guarded updates, balanced dependencies and repeat-safe synchronization", async (sub) => {
    const modules = [...masters, ...trading, ...extraTrading.slice(0, 2)];
    const f = await fixture(sub, modules, { setup: async (tenantId) => {
      const seeded = await seedTrading(tenantId);
      const category = await Category.create({ userId: tenantId, name: "Groceries" });
      await Product.create({ userId: tenantId, name: "Archived", unitCost: 0, isDeleted: true });
      return { ...seeded, category: String(category._id) };
    } });
    const options = (operation, payload, tag = operation.replace(".", "-")) => f.offlineDraft(`phase7b-${tag}`,
      modules.findIndex((entry) => entry.operation === operation), payload);
    const issue = (operation, payload, tag) => f.outbox.enqueue(options(operation, payload, tag));
    const customerOptions = options("customer.create", { name: "New Buyer", phone: "03000000000", email: "BUYER@example.test" });
    const customer = f.outbox.enqueue(customerOptions);
    assert.equal(f.outbox.enqueue(customerOptions).identityHash, customer.identityHash);
    const collision = options("customer.create", { name: "Other Buyer" }, "document-identity-conflict");
    collision.draft.documentId = customer.effects.source.id;
    assert.throws(() => f.outbox.enqueue(collision), { code: "NUMBER_DUPLICATE" });
    const collidingProduct = options("product.create", { name: "Conflicting Rice", unit: "kg", unitCost: 11 }, "existing-product-id");
    collidingProduct.draft.documentId = f.seeded.second;
    assert.throws(() => f.outbox.enqueue(collidingProduct), { code: "DOCUMENT_IDENTITY_CONFLICT" });
    assert.throws(() => issue("customer.create", { name: "new buyer" }, "duplicate"), { code: "DUPLICATE_MASTER_RECORD" });
    assert.throws(() => issue("product.create", { name: "Archived", unit: "kg", unitCost: 0 }, "archived"), { code: "DUPLICATE_MASTER_RECORD" });
    assert.throws(() => issue("supplier.create", { name: "Invalid", openingBalance: 1 }, "opening"), { code: "INVALID_ENVELOPE" });
    const supplier = issue("supplier.create", { name: "New Supplier", notes: "Delivery only" });
    const productOptions = options("product.create", { name: "New Rice", unit: "kg", unitCost: 11, salePrice: 20, categoryId: f.seeded.category });
    assert.throws(() => f.outbox.enqueue(productOptions, () => { throw new Error("local rollback"); }), /local rollback/);
    assert.equal(f.posting.product(productOptions.draft.documentId), undefined);
    const product = f.outbox.enqueue(productOptions);
    const customerId = customer.effects.master.record.id;
    const supplierId = supplier.effects.master.record.id;
    const productId = product.effects.master.record.id;
    assert.equal(f.posting.product(productId).quantity, 0);
    assert.ok(f.posting.catalogue().parties.some(({ id }) => id === customerId));
    const purchase = issue("purchase.create", { partyId: supplierId, items: [{ productId, quantity: 3.5, price: 11 }] });
    const sale = issue("sale.create", { partyId: customerId, items: [{ productId, quantity: 1.25, price: 20 }] });
    issue("receipt.create", { partyId: customerId, entries: [{ accountId: f.seeded.cash, tender: "cash", amount: 10 }] });
    issue("pay-bill.create", { partyId: supplierId, entries: [{ accountId: f.seeded.cash, tender: "cash", amount: 15 }] });
    assert.throws(() => issue("product.update", { recordId: productId, unit: "pack" }, "stocked-unit"), { code: "FINANCIAL_INVARIANT" });
    issue("customer.update", { recordId: customerId, name: "Renamed Buyer" });
    issue("supplier.update", { recordId: supplierId, phone: "03110000000" });
    issue("product.update", { recordId: productId, name: "Updated Rice", salePrice: 23 });
    assert.equal(f.posting.printData(sale.effects.source.id).products[productId].name, "New Rice");
    assert.equal(f.posting.printData(sale.effects.source.id).source.partyName, "New Buyer");
    assert.equal(f.posting.product(productId).quantity, 2250000);
    const worker = f.worker();
    failCloud = customer.commandId;
    try { assert.equal((await worker.run()).uploaded, 0); }
    finally { failCloud = undefined; }
    assert.equal(await Customer.findById(customerId), null);
    assert.equal(await Account.findById(customer.effects.master.account.id), null);
    assert.equal((await worker.run({ reconnect: true })).uploaded, 10);
    assert.equal((await worker.run({ manual: true })).uploaded, 0);
    assert.equal(f.outbox.list().filter((entry) => entry.reconciled).length, 10);
    const cloudCustomer = await Customer.findById(customerId).lean();
    assert.equal(cloudCustomer.name, "Renamed Buyer");
    assert.equal(cloudCustomer.email, "buyer@example.test");
    assert.equal(String(cloudCustomer.account), customer.effects.master.account.id);
    const cloudSupplier = await Supplier.findById(supplierId).lean();
    assert.equal(cloudSupplier.phone, "03110000000");
    assert.equal(cloudSupplier.notes, "Delivery only");
    const cloudProduct = await Product.findById(productId).lean();
    assert.equal(cloudProduct.name, "Updated Rice");
    assert.equal(String(cloudProduct.categoryId), f.seeded.category);
    assert.equal(cloudProduct.unitCost, 11);
    assert.equal((await getMultipleProductsStock([cloudProduct._id], f.tenantId))[productId], 2.25);
    const recordedSale = await Sales.findById(sale.effects.source.id);
    const recordedPurchase = await Purchases.findById(purchase.effects.source.id);
    assert.equal(recordedSale.customerName, "New Buyer");
    assert.equal(recordedSale.items[0].postedProduct.name, "New Rice");
    assert.equal(recordedPurchase.items[0].postedProduct.name, "New Rice");
    assert.equal(recordedPurchase.grandTotal, 38.5);
    for (const entry of [customer, supplier]) {
      const id = entry.effects.master.account.id;
      const account = await Account.findById(id).lean();
      assert.equal(account.balance, f.posting.account(id).balance);
    }
  });

  await t.test("Phase 7B zero-value stock adjustments, owner cash opening, manual journals and reversals reconcile atomically", async (sub) => {
    const f = await fixture(sub, accounting, { setup: async (tenantId) => {
      const seeded = await seedTrading(tenantId);
      const item = await Product.create({ name: "Free packaging", userId: tenantId, unit: "bag", unitCost: 0 });
      const rent = await Account.create({ name: "Trading Rent", userId: tenantId, category: "rent", code: "rent-general",
        type: "Expense", normalBalance: "debit" });
      const equity = await Account.create({ name: "opening balance equity", userId: tenantId, category: "other", code: "OPENING_BALANCE",
        type: "Equity", normalBalance: "credit", isSystem: true });
      const fixed = await Account.create({ name: "Business Fixed Assets", userId: tenantId, category: "fixed", code: "BUSINESS_FIXED_ASSETS",
        type: "Asset", normalBalance: "debit", isSystem: true });
      const assetCategory = await BusinessAssetCategory.create({ userId: tenantId, name: "Office equipment" });
      await PeriodLock.create({ userId: tenantId, month: 9, year: 2026 });
      return { ...seeded, packaging: String(item._id), rent: String(rent._id), equity: String(equity._id), fixed: String(fixed._id),
        assetCategory: String(assetCategory._id) };
    } });
    const { cash, bank, bankSecond, rent, equity, fixed, assetCategory, inventory, packaging, second } = f.seeded;
    const start = performance.now();
    function draft(operation, payload, tag = operation.replace(".", "-")) {
      return f.offlineDraft(`phase7b-${tag}`, accounting.findIndex((rule) => rule.operation === operation), payload);
    }
    const issue = (...args) => f.outbox.enqueue(draft(...args));
    const stockIn = issue("stock.adjust", { productId: packaging, newQuantity: 4.125, notes: "Counted free packaging" }, "stock-in");
    const stockOut = issue("stock.adjust", { productId: packaging, newQuantity: 0.75, notes: "Packaging used" }, "stock-out");
    assert.throws(() => issue("stock.adjust", { productId: second, newQuantity: 9, notes: "Valued item" }, "valuation"),
      { code: "STOCK_VALUATION_POLICY_REQUIRED" });
    const locked = draft("opening.post", { accountId: bank, amount: 5, notes: "Old balance" }, "locked");
    locked.draft.businessDate = "2026-10-15";
    assert.throws(() => f.outbox.enqueue(locked), { code: "ACCOUNTING_PERIOD_LOCKED" });
    const opening = issue("opening.post", { accountId: cash, amount: 50, notes: "Initial till balance" });
    assert.throws(() => issue("opening.post", { accountId: cash, amount: 20, notes: "Second opening" }, "second-opening"),
      { code: "OPENING_BALANCE_POLICY_REQUIRED" });
    const lines = [{ account: rent, type: "debit", amount: 0.1 }, { account: rent, type: "debit", amount: 0.2 },
      { account: cash, type: "credit", amount: 0.3 }];
    assert.throws(() => issue("journal.create", { lines: lines.slice(1), notes: "Unbalanced" }, "unbalanced"), { code: "FINANCIAL_INVARIANT" });
    assert.throws(() => issue("journal.create", { lines: [{ ...lines[0], account: inventory }, ...lines.slice(1)], notes: "Control account" }, "protected"),
      { code: "FORBIDDEN" });
    const manual = issue("journal.create", { lines, notes: "Test general journal" });
    assert.equal(f.posting.account(cash).balance, 49.7);
    const reversal = issue("journal.reverse", { originalId: manual.effects.source.id, notes: "Duplicate entry correction" });
    assert.throws(() => issue("journal.reverse", { originalId: manual.effects.source.id, notes: "Repeat correction" }, "duplicate-reversal"),
      { code: "REVERSAL_POLICY_REQUIRED" });
    assert.equal(f.posting.account(cash).balance, 50);
    assert.equal(f.posting.account(rent).balance, 0);
    assert.equal(f.posting.account(equity).balance, 50);
    const assetInput = { name: "Shop Racks", categoryId: assetCategory, quantity: 2, purchaseCost: 8, currentValue: 8,
      paymentAccountId: cash, paymentMethod: "cash", notes: "Paid from till" };
    assert.throws(() => issue("asset.post", { ...assetInput, paymentMethod: "bank" }, "asset-wrong-tender"),
      { code: "FINANCIAL_STATE_UNAVAILABLE" });
    const asset = issue("asset.post", assetInput);
    assert.equal(f.posting.account(cash).balance, 34);
    assert.equal(f.posting.account(fixed).balance, 16);
    issue("opening.post", { accountId: bankSecond, amount: 21, notes: "Initial bank deposit" }, "bank-opening");
    const bankAsset = issue("asset.post", { ...assetInput, name: "Bank-financed shelf", purchaseCost: 3, currentValue: 3,
      paymentAccountId: bankSecond, paymentMethod: "bank", notes: "Paid from bank" }, "bank-asset");
    assert.equal(f.posting.account(bankSecond).balance, 15);
    assert.equal(f.posting.account(fixed).balance, 22);
    const saveDuration = Math.round(performance.now() - start);
    const syncStart = performance.now();
    const worker = f.worker();
    failCloud = opening.commandId;
    try { assert.equal((await worker.run()).uploaded, 2); }
    finally { failCloud = undefined; }
    assert.equal(await Journal.findById(opening.effects.source.id), null);
    assert.equal((await Account.findById(cash)).openingBalance, 0);
    assert.equal((await worker.run({ reconnect: true })).uploaded, 6);
    assert.equal((await worker.run({ manual: true })).uploaded, 0);
    assert.equal(f.outbox.list().filter((entry) => entry.reconciled).length, 8);
    for (const entry of [stockIn, stockOut]) {
      const movement = await Inventory.findById(entry.effects.source.id);
      assert.equal(movement.offlineNumber, entry.effects.source.number);
      assert.equal(movement.type, entry.effects.stock[0].direction);
    }
    assert.equal((await getMultipleProductsStock([packaging], f.tenantId))[packaging], 0.75);
    assert.equal((await Journal.findById(manual.effects.source.id)).isReversed, true);
    assert.equal(String((await Journal.findById(reversal.effects.source.id)).reversalOf), manual.effects.source.id);
    assert.equal((await Account.findById(cash)).openingBalance, 50);
    const assetId = asset.effects.source.id;
    assert.equal((await BusinessAsset.findById(assetId)).originalQuantity, 2);
    assert.equal((await BusinessAssetTransaction.findById(assetId)).carryingValue, 16);
    assert.equal((await Journal.findById(assetId)).billNo, asset.effects.source.number);
    assert.equal((await BusinessAssetTransaction.findById(bankAsset.effects.source.id)).paymentMethod, "bank");
    assert.equal((await Account.findById(bankSecond)).openingBalance, 21);
    for (const id of [cash, bankSecond, rent, equity, fixed]) assert.equal((await Account.findById(id).lean()).balance, f.posting.account(id).balance);
    console.log(`Phase 7B isolated mix: 8 encrypted commands and validation ${saveDuration}ms; HTTP rollback, retry and reconciliation ${Math.round(performance.now() - syncStart)}ms.`);
    const printable = [[stockIn, "Inventory Adjustment"], [manual, "Manual Journal"], [reversal, "Journal Reversal"],
      [opening, "Opening Balance"], [asset, "Business Asset Purchase"]];
    await verifyElectron("tradingInvoicePrintSmoke.js", printable.map(([entry, heading]) =>
      ({ invoice: f.posting.printData(entry.effects.source.id), lang: "en", pagesAtLeast: 1, heading })));
    const late = issue("opening.post", { accountId: bank, amount: 12, notes: "Late approval" }, "late-lock");
    await PeriodLock.create({ userId: f.tenantId, month: 10, year: 2026 });
    assert.equal((await worker.run({ reconnect: true })).uploaded, 0);
    assert.equal(f.outbox.list().at(-1).lastError, "ACCOUNTING_PERIOD_LOCKED");
    assert.equal(f.outbox.list().at(-1).state, "quarantined");
    assert.equal(await Journal.findById(late.effects.source.id), null);
    const recoveryKey = generateRecoveryKey();
    try {
      let backupClock = Date.now();
      const destination = path.join(f.root, "phase7b-backup");
      const schedule = createFinancialBackupSchedule({ database: f.database, destination, recoveryKey, clock: () => backupClock });
      assert.equal(schedule.runDue().ready, false);
      backupClock += backupInterval;
      assert.equal(schedule.runDue().ready, true);
      const [directory] = fs.readdirSync(destination).map((name) => path.join(destination, name));
      const audit = (key) => inspectProtectedBackup(directory, { scope: f.options.scope, recoveryKey: key,
        recordIds: ["sync-trading-head", "sync-q-1", "sync-q-9", "sync-head"] });
      const backup = audit(recoveryKey);
      assert.equal(backup.revision, f.database.metadata().revision);
      assert.equal(JSON.parse(backup.records["sync-trading-head"]).epoch, f.who.epoch);
      assert.equal(JSON.parse(backup.records["sync-q-1"]).receipt.data.number, stockIn.effects.source.number);
      assert.equal(JSON.parse(backup.records["sync-q-9"]).state, "quarantined");
      assert.ok(JSON.parse(backup.records["sync-head"]).checkpoint.position >= 8);
      const review = await inspectFinancialRecovery({ directory, scope: f.options.scope, recoveryKey, identity: f.who, publicKey, transport: f.transport });
      assert.equal(review.mode, "recovery-only");
      assert.equal(review.entries.filter(({ result }) => result === "receipt-verified").length, 8);
      const wrong = generateRecoveryKey();
      try { assert.throws(() => audit(wrong), { code: "LOCAL_BACKUP_INVALID" }); }
      finally { wrong.fill(0); }
      assert.throws(() => openProtectedDatabase(directory, f.options), { code: "LOCAL_BACKUP_READ_ONLY" });
      backupClock += backupInterval;
      assert.equal(schedule.runDue().ready, true);
      assert.equal(fs.readdirSync(destination).length, 1);
      const blocked = path.join(f.root, "blocked-backup-target");
      fs.writeFileSync(blocked, "fixture");
      const failure = createFinancialBackupSchedule({ database: f.database, destination: blocked, recoveryKey, clock: () => backupClock });
      backupClock += backupInterval;
      assert.equal(failure.runDue().failed, true);
      fs.unlinkSync(blocked);
      backupClock += backupInterval;
      assert.equal(failure.runDue().ready, true);
    } finally { recoveryKey.fill(0); }
  });

  await t.test("Phase 8.1 large signed baseline resumes and publishes one revision atomically", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading });
    const document = (index) => ({ _id: `large-${String(index).padStart(5, "0")}`, tenantId: f.tenantId,
      module: index === 50 ? "travel" : "trading", permission: index === 50 ? "offline.fixture.denied" : "sales.view",
      entityId: `large-document-${index}`, version: 1, tombstone: false,
      value: { number: `SYNTHETIC-${index}` }, summary: { quantity: 1 } });
    await syncModels.Document.insertMany(Array.from({ length: 4095 }, (_, index) => document(index)));
    assert.equal((await f.transport.baseline()).data.records.length, 8188);
    await syncModels.Document.create(document(4095));
    assert.equal((await f.transport.baseline()).data.records.length, 8190);
    await syncModels.Document.insertMany(Array.from({ length: 5904 }, (_, index) => document(index + 4096)));
    await assert.rejects(f.transport.baseline(), { code: "BASELINE_LIMIT" });
    const pending = f.outbox.enqueue(f.offlineDraft("pending-through-large-baseline", 1, { partyId: f.seeded.customer,
      items: [{ productId: f.seeded.second, quantity: 1, price: 12 }] }));
    const first = await f.transport.baselinePage();
    f.outbox.apply(first, "financial-baseline-page");
    assert.equal(f.outbox.checkpoint(), null);
    assert.equal(f.outbox.readProjection("trading", "large-document-0"), undefined);
    await syncModels.Cursor.create({ _id: f.tenantId, tenantId: f.tenantId, sequence: 1 });
    await assert.rejects(f.transport.baselinePage(f.outbox.baselineProgress().continuation), { code: "BASELINE_RESTART_REQUIRED" });
    f.outbox.discardBaseline();
    f.outbox.apply(await f.transport.baselinePage(), "financial-baseline-page");
    const progress = f.outbox.baselineProgress();
    const second = await f.transport.baselinePage(progress.continuation);
    assert.throws(() => f.outbox.apply({ ...second, data: { ...second.data, to: 10 } }, "financial-baseline-page"), { code: "SYNC_INTEGRITY" });
    const interrupted = { ...f.transport, baselinePage: async () => { throw Object.assign(new Error(), { code: "NETWORK_UNAVAILABLE" }); } };
    assert.equal((await f.worker({ transport: interrupted }).run()).code, "NETWORK_UNAVAILABLE");
    assert.deepEqual(f.outbox.baselineProgress(), progress);
    assert.equal(f.outbox.entry(pending.commandId).state, "pending");
    const reopened = f.open(false);
    const start = performance.now();
    const resumed = await f.worker({ outbox: reopened, timeout: 20000 }).run({ reconnect: true });
    assert.equal(resumed.uploaded, 1, JSON.stringify(resumed));
    assert.equal(reopened.baselineProgress(), null);
    assert.equal(reopened.readProjection("trading", "large-document-9999").number, "SYNTHETIC-9999");
    assert.equal(reopened.readProjection("travel", "large-document-50"), undefined);
    assert.equal(reopened.entry(pending.commandId).receipt.data.number, pending.effects.source.number);
    if (process.platform === "win32") {
      if (!capacityRun) protectFixtureRecovery(f.root, { identity: f.who, scope: f.options.scope, rootKey: f.options.rootKey.toString("hex"), publicKey });
      const stored = readFixtureRecovery(f.root);
      const key = Buffer.from(stored.rootKey, "hex");
      const data = openProtectedDatabase(path.join(f.root, "database"), { rootKey: key, scope: stored.scope });
      try { assert.equal(JSON.parse(data.readRecord("sync-q-1").toString()).receipt.data.number, pending.effects.source.number); }
      finally { data.close(); key.fill(0); }
    }
    console.log(`Phase 8.1 synchronized previously interrupted 10,000-document baseline in ${Math.round(performance.now() - start)} ms`);
  });

  await t.test("Phase 8.5 initial writer bootstrap resumes a large legacy Mongo snapshot into encrypted SQLite atomically", async (sub) => {
    const f = await fixture(sub, trading, { continuous: true, deferBootstrap: true, setup: async (tenantId) => {
      const seeded = await seedTrading(tenantId);
      const owner = new mongoose.Types.ObjectId(tenantId);
      const saleId = new mongoose.Types.ObjectId();
      const purchaseId = new mongoose.Types.ObjectId();
      const date = new Date("2026-10-15T00:00:00.000Z");
      const ids = { first: new mongoose.Types.ObjectId(seeded.first), second: new mongoose.Types.ObjectId(seeded.second) };
      const originalProducts = Array.from({ length: 4200 }, (_, index) => ({ _id: new mongoose.Types.ObjectId(), userId: owner,
        name: `Historic catalogue product ${String(index).padStart(5, "0")}`, unit: "box", unitCost: 7, salePrice: 12 }));
      await Product.collection.insertMany(originalProducts);
      await Sales.collection.insertOne({ _id: saleId, createdBy: owner, invoiceDate: date, billNo: "LEGACY-1500",
        customer: new mongoose.Types.ObjectId(seeded.customer), totalAmount: 24, items: [{ productId: ids.second, price: 12, quantity: 2 }] });
      await Purchases.collection.insertOne({ _id: purchaseId, userId: owner, invoiceDate: date, billNo: "SUPPLIER-LEGACY-35",
        supplier: new mongoose.Types.ObjectId(seeded.supplier), grandTotal: 60, items: [{ productId: ids.first, price: 10, quantity: 6 }] });
      await Inventory.create([{ userId: tenantId, productId: ids.second, type: "OUT", quantity: 2, rate: 7.75 },
        { userId: tenantId, productId: ids.first, type: "IN", quantity: 6, rate: 10 }]);
      const line = (account, type, amount) => ({ account, type, amount });
      const equity = await Account.create({ userId: tenantId, name: "Legacy stock opening", code: "LEGACY_OPENING_BOOTSTRAP",
        type: "Equity", normalBalance: "credit", openingBalance: 0 });
      const fixedAsset = await Account.create({ userId: tenantId, name: "Historical fixed assets", code: "LEGACY_FIXED_ASSET",
        type: "Asset", normalBalance: "debit" });
      const liability = await Account.create({ userId: tenantId, name: "Historical financing", code: "LEGACY_LIABILITY",
        type: "Liability", normalBalance: "credit" });
      const assetId = new mongoose.Types.ObjectId();
      const liabilityId = new mongoose.Types.ObjectId();
      await BusinessAsset.collection.insertOne({ _id: assetId, userId: owner, name: "Legacy equipment", quantity: 4,
        purchaseCost: 80, purchaseDate: date, status: "active", isDeleted: false });
      await BusinessLiability.collection.insertOne({ _id: liabilityId, userId: owner, name: "Legacy loan", amount: 110,
        account: liability._id, date, isDeleted: false });
      await Journal.create([
        { createdBy: owner, date, sourceType: "opening_balance", lines: [line(seeded.inventory, "debit", 77.5), line(equity._id, "credit", 77.5)] },
        { createdBy: owner, date, referenceId: purchaseId, sourceType: "purchase_invoice", lines: [line(seeded.inventory, "debit", 60), line(seeded.supplierBalance, "credit", 60)] },
        { createdBy: owner, date, referenceId: saleId, sourceType: "sale_invoice", lines: [line(seeded.customerBalance, "debit", 24), line(seeded.sales, "credit", 24),
          line(seeded.cogs, "debit", 15.5), line(seeded.inventory, "credit", 15.5)] },
        { createdBy: owner, date, referenceId: saleId, sourceType: "receive_payment", lines: [line(seeded.cash, "debit", 10), line(seeded.customerBalance, "credit", 10)] },
        { createdBy: owner, date, referenceId: assetId, sourceType: "opening_balance", lines: [line(fixedAsset._id, "debit", 80), line(equity._id, "credit", 80)] },
        { createdBy: owner, date, referenceId: liabilityId, sourceType: "opening_balance", lines: [line(equity._id, "debit", 80),
          line(seeded.bank, "debit", 30), line(liability._id, "credit", 110)] },
      ]);
      return { ...seeded, lastProduct: String(originalProducts.at(-1)._id), saleId, purchaseId, assetId, liabilityId,
        fixedAsset: String(fixedAsset._id), liability: String(liability._id) };
    } });
    assert.throws(() => f.outbox.startOffline(f.grant), { code: "FINANCIAL_STATE_UNAVAILABLE" });
    const page = await f.transport.tradingStartPage(f.who.epoch, 0, null);
    assert.ok(page.data.manifest.total > 1);
    assert.equal(f.posting.applyBootstrapPage(page), false);
    assert.throws(() => f.posting.applyBootstrapPage({ ...page, data: { ...page.data, bytes: "changed" } }), { code: "SYNC_INTEGRITY" });
    assert.throws(() => f.posting.catalogue(), { code: "FINANCIAL_STATE_UNAVAILABLE" });
    const secondDevice = await fixture(sub, [], { existingOwner: f.owner });
    await assert.rejects(secondDevice.transport.tradingStartPage(f.who.epoch, 1, page.data.manifest.id), { code: "STALE_AUTHORITY" });
    await assert.rejects(f.transport.tradingStartPage(f.who.epoch, 1, randomUUID().replace(/-/g, "")), { code: "BASELINE_RESTART_REQUIRED" });

    protectFixtureRecovery(f.root, { identity: f.who, scope: f.options.scope, rootKey: f.options.rootKey.toString("hex"), publicKey });
    f.database.close();
    f.journal.close();
    f.options.rootKey.fill(0);
    const protectedKey = readFixtureRecovery(f.root);
    const rootKey = Buffer.from(protectedKey.rootKey, "hex");
    delete protectedKey.rootKey;
    using database = { [Symbol.dispose]() { this.handle?.close(); }, handle: null };
    using continuity = { [Symbol.dispose]() { this.handle?.close(); rootKey.fill(0); }, handle: null };
    database.handle = openProtectedDatabase(path.join(f.root, "database"), { rootKey, scope: protectedKey.scope });
    continuity.handle = openProtectedDatabase(path.join(f.root, "continuity"), { rootKey, scope: protectedKey.scope });
    const store = openNumberedSyncStore(database.handle, continuity.handle, protectedKey.identity);
    const posting = createTradingLocalPosting({ store, identity: f.who, publicKey: protectedKey.publicKey, clock: () => now });
    const abortFinalStore = { ...store, transact: (work) => store.transact((tx) => {
      const result = work(tx);
      if (result === true) throw new Error("synthetic bootstrap publish interruption");
      return result;
    }) };
    const abortFinal = createTradingLocalPosting({ store: abortFinalStore, identity: f.who, publicKey, clock: () => now });
    assert.equal(posting.bootstrapProgress().next, 1);
    await assert.rejects(resumeWriterBootstrap({ posting: abortFinal, transport: f.transport, epoch: f.who.epoch, clock: () => now }), /publish interruption/);
    assert.equal(posting.bootstrapProgress().next, page.data.manifest.total - 1);
    assert.throws(() => posting.catalogue(), { code: "FINANCIAL_STATE_UNAVAILABLE" });
    await resumeWriterBootstrap({ posting, transport: f.transport, epoch: f.who.epoch, clock: () => now });
    assert.equal(posting.bootstrapProgress(), null);
    const { first, second, lastProduct, customerBalance, supplierBalance, cash, bank, inventory, cogs, saleId, purchaseId,
      assetId, liabilityId, fixedAsset, liability } = f.seeded;
    assert.equal(posting.product(first).quantity, 6000000);
    assert.equal(posting.product(second).quantity, 8000000);
    assert.equal(posting.product(lastProduct).unitCost, 7);
    for (const [account, expected] of [[customerBalance, 14], [supplierBalance, 60], [cash, 10], [bank, 30],
      [inventory, 122], [cogs, 15.5], [fixedAsset, 80], [liability, 110]]) {
      assert.equal(balanceValue(posting.account(account).balance), expected);
    }
    assert.equal((await Sales.findById(saleId).lean()).billNo, "LEGACY-1500");
    assert.equal((await Purchases.findById(purchaseId).lean()).billNo, "SUPPLIER-LEGACY-35");
    assert.equal((await BusinessAsset.findById(assetId).lean()).quantity, 4);
    assert.equal((await BusinessLiability.findById(liabilityId).lean()).amount, 110);
    const handshake = beginNumberClock(publicKey);
    const clock = handshake.establish(await authority.fixtureWriteTime(f.ownerRequest(), { epoch: f.who.epoch, challenge: handshake.challenge }), f.who);
    const numbering = createSyntheticNumberLedger({ database: database.handle, continuity: continuity.handle, publicKey, context: f.who, clock });
    const outbox = createFinancialOutbox({ store, identity: f.who, publicKey, posting, numbering, clock: () => now });
    outbox.startOffline(f.grant);
    const saved = outbox.enqueue(f.offlineDraft("resumed-bootstrap-sale", 1, { partyId: f.seeded.customer,
      items: [{ productId: second, price: 12, quantity: 1 }] }));
    assert.equal(Number(saved.effects.source.number.split("-").at(-1)), 1501);
    assert.throws(() => posting.applyBootstrapPage(page), { code: "WRITER_BASELINE_UNAVAILABLE" });
    const mode = createManualFinancialMode({ authority, transport: f.transport, ownerRequest: f.ownerRequest,
      sign: f.proof, outbox, worker: f.worker({ outbox }), epoch: f.who.epoch });
    assert.equal((await mode.synchronize()).verified, true);
    assert.equal((await mode.restore()).state, "transferred");
    assert.equal((await getMultipleProductsStock([second], f.tenantId))[second], 7);
  });

  await t.test("Phase 8.5 Windows staff can post without receiving restricted costs, ledger balances or conflict evidence", {
    skip: process.platform !== "win32" && "Requires Windows writer IPC",
  }, async (sub) => {
    const f = await fixture(sub, [trading[1]], { setup: seedTrading, permissions: ["sales.create", "sales.view", "products.view"],
      continuous: true, deferBootstrap: true });
    await resumeWriterBootstrap({ posting: f.posting, transport: f.transport, epoch: f.who.epoch, clock: () => now });
    assert.equal(f.outbox.startOffline(f.grant), "active");
    assert.deepEqual(f.posting.displayPermissions(), { owner: false, cost: false, customerLedger: false, supplierLedger: false, accountLedger: false });
    const { customer, second } = f.seeded;
    const host = createTradingDevelopmentHost({ posting: f.posting, outbox: f.outbox, worker: f.worker(), grant: f.grant,
      certificates: { "sale.create": f.active.ranges[0].certificate }, numbering: {}, authorized: () => true, clock: () => now });
    assert.ok(f.posting.product(second).unitCost > 0);
    const catalogue = host.catalogue();
    assert.ok(catalogue.products.some(({ id }) => id === second));
    assert.ok(catalogue.products.every((product) => !Object.hasOwn(product, "unitCost")));
    assert.equal(catalogue.parties.find(({ id }) => id === customer).balance, null);
    assert.ok(catalogue.paymentAccounts.every(({ balance }) => balance === null));
    const payload = { partyId: customer, items: [{ productId: second, quantity: 1, price: 12 }] };
    const save = () => host.save("sale.create", { ...host.draft(), businessDate: "2026-11-01" }, payload);
    save();
    const { source } = save();
    assert.ok(f.posting.invoice(source.id).source.cogs > 0);
    assert.ok(!Object.hasOwn(source, "cogs"));
    assert.ok(!Object.hasOwn(host.open(source.id).source.lines[0], "costPrice"));
    assert.ok(host.invoices().every(({ source }) => !Object.hasOwn(source, "cogs")));
    const [duplicate] = host.conflicts();
    assert.equal(duplicate.number, source.number);
    assert.equal(duplicate.reviewAction, null);
    assert.ok(!Object.hasOwn(duplicate, "journal"));
    assert.ok(duplicate.stock.every((movement) => !Object.hasOwn(movement, "rate")));
  });

  await t.test("Phase 8.3 manual freeze and reconciliation transfer continuous counters without gaps", async (sub) => {
    const modules = [...trading, ...extraTrading.slice(0, 2)];
    const f = await fixture(sub, modules, { setup: seedTrading, continuous: true });
    const { customer, supplier, cash, first, second } = f.seeded;
    const sale = (id) => f.offlineDraft(id, 1, { partyId: customer, items: [{ productId: second, quantity: 1, price: 12 }] });
    const firstSale = sale("continuous-sale-1");
    assert.throws(() => f.outbox.enqueue(firstSale), { code: "OFFLINE_NOT_READY" });
    assert.equal((await f.onlineSale()).status, 409);
    assert.equal(await authorityModels.NumberAllocation.countDocuments({ tenantId: f.tenantId }), 0);
    assert.equal(f.outbox.startOffline(f.grant), "active");
    assert.throws(() => f.outbox.enqueue(firstSale, () => { throw new Error("synthetic rollback"); }), /synthetic rollback/);
    const sales = [firstSale, sale("continuous-sale-2"), sale("continuous-sale-3")].map((draft) => f.outbox.enqueue(draft));
    assert.deepEqual(sales.map(({ effects }) => Number(effects.source.number.split("-").at(-1))), [1501, 1502, 1503]);
    assert.equal(f.outbox.conflicts().length, 2);
    assert.equal(f.outbox.conflicts()[0].originalNumber, sales[1].effects.source.number);
    assert.equal(f.outbox.enqueue(firstSale).effects.source.number, sales[0].effects.source.number);
    const purchase = f.outbox.enqueue(f.offlineDraft("continuous-purchase", 0, { partyId: supplier, supplierReference: "MANUAL-TEST-REFERENCE",
      items: [{ productId: first, quantity: 2, price: 10 }] }));
    const recv = f.outbox.enqueue(f.offlineDraft("continuous-receipt", 2, { partyId: customer, entries: [{ accountId: cash, tender: "cash", amount: 1 }] }));
    const bill = f.outbox.enqueue(f.offlineDraft("continuous-paybill", 3, { partyId: supplier, entries: [{ accountId: cash, tender: "cash", amount: 1 }] }));
    assert.equal(purchase.effects.source.supplierReference, "MANUAL-TEST-REFERENCE");
    assert.equal(Number(recv.effects.source.number.split("-").at(-1)), 1001);
    assert.equal(Number(bill.effects.source.number.split("-").at(-1)), 1001);
    assert.equal((await f.worker().run({ reconnect: true })).awaitingManualSync, true);
    await assert.rejects(f.transport.upload(sales[0].envelope), { code: "STALE_AUTHORITY" });
    await Package.updateOne({ _id: f.tenantId }, { $set: { "settings.suspendWriting": true } });
    await assert.rejects(authority.fixtureWriteGrant(f.ownerRequest(), { epoch: f.who.epoch }), { code: "OFFLINE_PACKAGE_REQUIRED" });
    const modeOptions = { authority, transport: f.transport, ownerRequest: f.ownerRequest, sign: f.proof, epoch: f.who.epoch };
    const initialMode = createManualFinancialMode({ ...modeOptions, outbox: f.outbox, worker: f.worker() });
    await assert.rejects(initialMode.restore(), { code: "DRAIN_UNVERIFIED" });
    cutReply = sales[0].commandId;
    assert.equal((await initialMode.synchronize()).uploaded, 0);
    assert.throws(() => f.outbox.enqueue(sale("refused-while-frozen")), { code: "OFFLINE_NOT_READY" });
    assert.equal((await f.onlineSale()).status, 409);
    assert.equal(f.outbox.status().pending, 6);
    const reopened = f.open(false);
    assert.equal(reopened.status().manual, "frozen");
    const mode = createManualFinancialMode({ ...modeOptions, outbox: reopened, worker: f.worker({ outbox: reopened }),
      authority: { ...authority, async step(req, action, args) {
        const result = await authority.step(req, action, args);
        if (action === "surrender") throw Object.assign(new Error(), { code: "NETWORK_UNAVAILABLE" });
        return result;
      } } });
    assert.deepEqual(await mode.synchronize(), { verified: true });
    assert.equal(reopened.status().reconciled, 6);
    assert.equal(reopened.status().manual, "verified");
    const review = reopened.reviewRequest(sales[2].commandId, "confirmed-distinct");
    const staff = await fixture(sub, [], { existingOwner: f.owner, permissions: ["sales.view"] });
    await assert.rejects(staff.transport.review(review), { code: "FORBIDDEN" });
    await assert.rejects(f.transport.review({ ...review, originalCommandId: "another-business-document" }), { code: "SYNC_REVIEW_INVALID" });
    await assert.rejects(f.transport.review({ ...review, originalCommandId: purchase.commandId }), { code: "SYNC_REVIEW_INVALID" });
    const checked = (await mode.review(sales[2].commandId, "confirmed-distinct"))[0];
    assert.equal(checked.original.number, sales[1].effects.source.number);
    assert.equal(checked.receipt.number, sales[2].effects.source.number);
    assert.equal(checked.receipt.sequence, sales[2].sequence);
    assert.deepEqual(checked.stock, sales[2].effects.stock);
    assert.deepEqual(checked.journal, sales[2].effects.journal);
    assert.equal(checked.review.decision, "confirmed-distinct");
    await mode.review(sales[2].commandId, "confirmed-distinct");
    assert.equal(reopened.entry(sales[2].commandId).history.filter((event) => event.reviewId).length, 1);
    assert.equal(await syncModels.Conflict.countDocuments({ tenantId: f.tenantId, code: "OWNER_REVIEW" }), 1);
    assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), 3);
    const restored = await mode.restore();
    assert.equal(restored.state, "transferred");
    assert.equal((await mode.restore()).epoch, restored.epoch);
    await assert.rejects(authority.fixtureOnlinePost(f.ownerRequest(), trading[1].series, () => { throw new Error("synthetic cloud rollback"); }), /synthetic cloud rollback/);
    const onlineNumber = await authority.fixtureOnlinePost(f.ownerRequest(), trading[1].series, (number) => number);
    assert.equal(Number(onlineNumber.split("-").at(-1)), 1504);
    assert.equal((await f.transport.upload(sales[0].envelope)).receipt.data.number, sales[0].effects.source.number);

    const replacement = await fixture(sub, [], { existingOwner: f.owner, readFeatures: ["development-trading-writer"] });
    const operation = { module: trading[1].module, operation: trading[1].operation, ruleVersion: trading[1].ruleVersion };
    const initial = await authority.status(f.ownerRequest());
    await assert.rejects(authority.step(f.ownerRequest(), "prepare", { version: initial.version, deviceId: f.who.clientDeviceId,
      installationGeneration: 1, operations: [operation], continuous: true }), { code: "WRITER_INSTALLATION_RETIRED" });
    await Package.updateOne({ _id: f.tenantId }, { $set: { "settings.suspendWriting": false } });
    await withConnectedFinancialExclusion(f.tenantId, () => User.updateOne({ _id: f.tenantId },
      { $set: { preferredOfflineDevice: replacement.client._id } }));
    const prepared = await authority.step(f.ownerRequest(), "prepare", { version: initial.version, deviceId: String(replacement.client._id),
      installationGeneration: 1, operations: [operation], continuous: true });
    const barrier = await authority.step(f.ownerRequest(), "barrier", { version: prepared.version });
    const active = await authority.step(f.ownerRequest(), "activate", { version: barrier.version, challenge: barrier.challenge,
      proof: replacement.proof(barrier.challenge), series: [trading[1].series] });
    assert.equal(active.ranges[0].start, 1505);
    assert.equal(active.holder.deviceId, String(replacement.client._id));
    assert.equal((await f.onlineSale()).status, 409);
    assert.throws(() => f.outbox.enqueue(sale("retired-profile-sale")), { code: "SYNC_QUEUE_CLOSED" });
  });

  if (process.env.SMARTKHATA_MEASURE_LOCAL_SAVES === "1") await t.test("representative encrypted save latency at normal pace and under sustained load", async (sub) => {
    const f = await fixture(sub, mixOperations, { setup: seedTrading, continuous: true });
    f.outbox.startOffline(f.grant);
    const references = {};
    let count = 0;
    for (const [label, size, pause] of [["normal", 80, 35], ["sustained", 400, 0]]) {
      const samples = [];
      for (let sample = 0; sample < size; sample++, count++) {
        const index = count % mixOperations.length;
        const type = mixOperations[index].operation;
        const draft = f.offlineDraft(`save-latency-${count}`, index, mixPayload(type, count, f.seeded, references));
        const before = performance.now();
        const saved = f.outbox.enqueue(draft);
        samples.push(performance.now() - before);
        if (type === "sale.create") references.sale = saved.effects.source.id;
        if (type === "purchase.create") references.purchase = saved.effects.source.id;
        await delay(pause);
      }
      samples.sort((a, b) => a - b);
      const quantile = (fraction) => Number(samples[Math.ceil(size * fraction) - 1].toFixed(2));
      console.log(JSON.stringify({ saveLatency: label, samples: size, medianMs: quantile(0.5), p95Ms: quantile(0.95), maxMs: quantile(1) }));
    }
    assert.equal(f.outbox.status().pending, 480);
    assert.equal(f.outbox.status().quarantined, 0);
  });

  await t.test("authenticated automatic reconnect freezes the original writer and resumes after a lost receipt", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, continuous: true });
    const makeDraft = (id) => f.offlineDraft(id, 1, { partyId: f.seeded.customer,
      items: [{ productId: f.seeded.second, quantity: 1, price: 12 }] });
    const waitFor = async (predicate) => {
      const deadline = performance.now() + 15000;
      while (performance.now() < deadline) { if (await predicate()) return; await delay(25); }
      assert.fail("Automatic synchronization did not reach the expected durable checkpoint");
    };
    const settings = { authority, ownerRequest: f.ownerRequest, sign: f.proof, epoch: f.who.epoch, checkInterval: 50 };
    const live = createManualFinancialMode({ ...settings, outbox: f.outbox, worker: f.worker(), transport: f.transport });
    sub.after(() => { live.stop(); outage = false; cutReply = undefined; });
    live.start();
    await delay(125);
    assert.equal(f.outbox.status().manual, null);
    f.outbox.startOffline(f.grant);
    const first = f.outbox.enqueue(makeDraft("auto-sync-first"));
    const second = f.outbox.enqueue(makeDraft("auto-sync-second"));
    await delay(150);
    assert.equal(f.outbox.status().manual, "active");
    assert.equal(await syncModels.Inbox.countDocuments({ tenantId: f.tenantId }), 0);
    outage = true;
    live.notifyConnectivity();
    await waitFor(() => f.outbox.status().observedDisconnection);
    live.stop();
    const recovered = f.open(false);
    assert.equal(recovered.status().observedDisconnection, true);
    cutReply = first.commandId;
    const transport = { ...f.transport, async upload(envelope, signal) {
      try { return await f.transport.upload(envelope, signal); }
      catch (cause) { outage = true; throw cause; }
    } };
    const restarted = createManualFinancialMode({ ...settings, outbox: recovered, worker: f.worker({ outbox: recovered, transport }), transport });
    sub.after(() => restarted.stop());
    restarted.start();
    outage = false;
    await waitFor(() => outage && restarted.progress().barrierConfirmed);
    assert.equal(recovered.status().manual, "frozen");
    assert.equal(await syncModels.Inbox.countDocuments({ tenantId: f.tenantId }), 1);
    assert.equal((await f.onlineSale()).status, 409);
    assert.throws(() => f.outbox.enqueue(makeDraft("auto-frozen")), { code: "OFFLINE_NOT_READY" });
    await assert.rejects(restarted.restore(), { code: "DRAIN_UNVERIFIED" });
    outage = false;
    await waitFor(async () => (await authority.status(f.ownerRequest())).state === "surrender_pending");
    assert.equal(recovered.status().reconciled, 2);
    assert.equal(recovered.entry(first.commandId).receipt.data.number, first.effects.source.number);
    assert.equal(recovered.entry(second.commandId).receipt.data.number, second.effects.source.number);
    assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), 2);
    assert.equal(await syncModels.Consumed.countDocuments({ tenantId: f.tenantId }), 2);
    assert.equal((await f.onlineSale()).status, 409);
    assert.equal((await restarted.restore()).state, "transferred");
    const next = await authority.fixtureOnlinePost(f.ownerRequest(), trading[1].series, (number) => number);
    assert.equal(Number(next.split("-").at(-1)), 1503);
  });

  await t.test("Weaving direct payments and purchase replacement keep source, journal and numbers in one transaction", async (sub) => {
    const f = await fixture(sub, [], { onlineOnly: true });
    const userId = f.tenantId;
    const party = await WeavingParty.create({ userId, name: "Replacement test party", normalizedName: "replacement test party", role: "both" });
    const expense = await weavingCommercial.ensureAccount(userId, "WEAVING_OTHER_EXP");
    const cash = await Account.create({ userId, name: "Replacement test cash", code: "REPLACEMENT_TEST_CASH",
      type: "Asset", category: "cash", normalBalance: "debit", moduleScope: "weaving" });
    const purchase = { requestKey: randomUUID(), partyId: party._id, purchaseType: "other", purchaseDate: "2026-11-01",
      quickAmount: 80, quickNature: "expense", quickDebitAccountId: expense._id, paidNow: 5,
      paymentAccountId: cash._id, paymentMethod: "cash" };
    const original = await weavingCommercial.createPurchase(userId, purchase);
    const pay = { requestKey: randomUUID(), type: "pay", date: "2026-11-01", amount: 9, partyId: party._id,
      paymentAccountId: cash._id, purchaseInvoiceId: original._id };
    const receive = { ...pay, type: "receive", requestKey: randomUUID(), purchaseInvoiceId: null };
    let interrupt;
    const insert = Journal.collection.insertOne;
    sub.mock.method(Journal.collection, "insertOne", async function (record, options) {
      const result = await insert.call(this, record, options);
      if (record.originModule === interrupt) throw new Error("Synthetic journal interruption");
      return result;
    });
    interrupt = "weaving.pay_bill";
    const post = (payload) => weavingCommercial.postMoneyTransaction({ userId, payload });
    await assert.rejects(post(pay), /Synthetic journal interruption/);
    assert.equal(await WeavingMoneyTransaction.countDocuments({ userId }), 1);
    assert.equal((await WeavingPurchaseInvoice.findById(original._id)).paidAmount, 5);
    interrupt = null;
    const direct = await post(pay);
    assert.equal(direct.transactionNo, "PAY-00002");
    assert.equal((await post(pay)).id, direct.id);
    assert.equal((await WeavingPurchaseInvoice.findById(original._id)).paidAmount, 14);
    await weavingCommercial.voidMoneyTransaction(userId, direct._id, "Test reversal");
    assert.equal((await WeavingPurchaseInvoice.findById(original._id)).paidAmount, 5);
    const receipt = await post(receive);
    assert.equal(receipt.transactionNo, "RCV-00001");
    assert.equal((await post(receive)).id, receipt.id);
    interrupt = "weaving.reversal";
    await assert.rejects(weavingCommercial.updatePurchase(userId, original._id, { ...purchase, quickAmount: 90 }, userId),
      /Synthetic journal interruption/);
    assert.equal(await WeavingPurchaseInvoice.countDocuments({ userId }), 1);
    assert.equal((await WeavingPurchaseInvoice.findById(original._id)).status, "posted");
    assert.equal((await Journal.findById(original.purchaseJournalId)).isReversed, false);
    assert.equal(await WeavingMoneyTransaction.countDocuments({ userId, status: "posted" }), 2);
    interrupt = null;
    const replacement = await weavingCommercial.updatePurchase(userId, original._id, { ...purchase, quickAmount: 90 }, userId);
    assert.equal(replacement.purchaseNo, "WP-00002");
    assert.equal(String(replacement.replacesPurchaseId), original.id);
    const retired = await WeavingPurchaseInvoice.findById(original._id);
    assert.equal(retired.status, "void");
    assert.equal(String(retired.activeReplacementId), replacement.id);
    assert.equal((await WeavingMoneyTransaction.findOne({ userId, purchaseInvoiceId: replacement._id })).transactionNo, "PAY-00003");
    const { Authority } = authorityModels;
    const authority = await Authority.findById(userId).lean();
    await Authority.updateOne({ _id: userId }, { $set: { state: "activation_pending" } });
    try {
      await assert.rejects(post({ ...receive, requestKey: randomUUID() }), { code: "AUTHORITY_CONFLICT" });
      await assert.rejects(weavingCommercial.updatePurchase(userId, replacement._id, purchase, userId), { code: "AUTHORITY_CONFLICT" });
    } finally {
      await Authority.updateOne({ _id: userId }, { $set: { state: authority.state } });
    }
  });

  await t.test("Weaving Sizing uses the legacy floor and rolls back its bill, payment, void and counters", async (sub) => {
    const f = await fixture(sub, [], { onlineOnly: true });
    const userId = f.tenantId;
    const party = await WeavingParty.create({ userId, name: "Sizing test party", normalizedName: "sizing test party",
      role: "supplier", serviceTypes: ["sizing"] });
    const cash = await Account.create({ userId, name: "Sizing cash", code: "SIZING_TEST_CASH", type: "Asset",
      category: "cash", normalBalance: "debit", moduleScope: "weaving" });
    const bill = { sizingPartyId: party._id, billDate: "2026-11-01", billableWeightKg: 10, ratePerKg: 4,
      paidNow: 7, paymentAccountId: cash._id, paymentMethod: "cash" };
    await WeavingSizingBill.create({ userId, billNo: "SB-00400", billDate: bill.billDate, sizingPartyId: party._id,
      billableWeightKg: 10, ratePerKg: 4, grossAmount: 40, billAmount: 40, status: "void" });
    let interrupt = "weaving.pay_bill";
    const insert = Journal.collection.insertOne;
    sub.mock.method(Journal.collection, "insertOne", async function (record, options) {
      const result = await insert.call(this, record, options);
      if (record.originModule === interrupt) throw new Error("Synthetic Sizing rollback");
      return result;
    });
    await assert.rejects(weavingSizing.createBill(userId, bill), /Synthetic Sizing rollback/);
    assert.equal(await Counter.countDocuments({ userId }), 0);
    assert.equal(await WeavingSizingBill.countDocuments({ userId }), 1);
    assert.equal(await Journal.countDocuments({ createdBy: userId }), 0);
    interrupt = null;
    const posted = await weavingSizing.createBill(userId, bill);
    assert.equal(posted.billNo, "SB-00401");
    assert.equal(posted.balanceDue, 33);
    const storedPayment = await WeavingMoneyTransaction.findById(posted.paymentTransactionIds[0]);
    assert.equal(storedPayment.transactionNo, "PAY-00001");
    interrupt = "weaving.reversal";
    await assert.rejects(weavingSizing.voidBill(userId, posted._id), /Synthetic Sizing rollback/);
    assert.equal((await WeavingSizingBill.findById(posted._id)).status, "posted");
    assert.equal((await WeavingMoneyTransaction.findById(storedPayment._id)).status, "posted");
    interrupt = null;
    const { Authority } = authorityModels;
    await Authority.updateOne({ _id: userId }, { $set: { state: "activation_pending" } });
    try {
      await assert.rejects(weavingSizing.createBill(userId, bill), { code: "AUTHORITY_CONFLICT" });
      await assert.rejects(weavingSizing.voidBill(userId, posted._id), { code: "AUTHORITY_CONFLICT" });
    } finally {
      await Authority.updateOne({ _id: userId }, { $set: { state: "cloud" } });
    }
    const voided = await weavingSizing.voidBill(userId, posted._id);
    assert.equal(voided.bill.status, "void");
    assert.equal(voided.payments[0].status, "void");
    assert.equal((await weavingSizing.createBill(userId, bill)).billNo, "SB-00402");
  });

  await t.test("Weaving purchase and side-effecting ledger services roll back their numbers and respect reserved authority", async (sub) => {
    const f = await fixture(sub, [], { onlineOnly: true });
    const userId = f.tenantId;
    const party = await WeavingParty.create({ userId, name: "Test Weaving Supplier", normalizedName: "test weaving supplier", role: "supplier" });
    const account = (name, type, category) => Account.create({ userId, name, code: name, type, category, normalBalance: "debit", moduleScope: "weaving" });
    const expense = await account("weaving-test-expense", "Expense", "other_expense");
    const cash = await account("weaving-test-cash", "Asset", "cash");
    const payload = { requestKey: randomUUID(), partyId: party._id, purchaseType: "other", purchaseDate: "2026-11-01", quickAmount: 25,
      quickNature: "expense", quickDebitAccountId: expense._id, paidNow: 5, paymentAccountId: cash._id, paymentMethod: "cash" };
    let failPurchase = true;
    let failOpening = false;
    const originalInsert = Journal.collection.insertOne;
    sub.mock.method(Journal.collection, "insertOne", async function (document, options) {
      const saved = await originalInsert.call(this, document, options);
      if (failPurchase && document.originModule === "weaving.pay_bill") throw new Error("Synthetic Weaving journal interruption");
      if (failOpening && document.originModule === "weaving.party.opening") throw new Error("Synthetic opening voucher interruption");
      return saved;
    });
    await assert.rejects(weavingCommercial.createPurchase(userId, payload), /Synthetic Weaving journal interruption/);
    assert.equal(await Counter.countDocuments({ userId }), 0);
    assert.equal(await WeavingPurchaseInvoice.countDocuments({ userId }), 0);
    assert.equal(await Journal.countDocuments({ createdBy: userId }), 0);
    failPurchase = false;
    const document = await weavingCommercial.createPurchase(userId, payload);
    assert.equal(document.purchaseNo, "WP-00001");
    assert.equal((await WeavingMoneyTransaction.findOne({ userId }).lean()).transactionNo, "PAY-00001");
    assert.equal((await weavingCommercial.createPurchase(userId, payload)).id, document.id);
    const storedParty = await WeavingParty.findById(party._id);
    const opening = { openingBalance: 9, balanceType: "payable", openingDate: "2026-10-12" };
    failOpening = true;
    await assert.rejects(weavingCommercial.reconcileOpeningBalance(userId, storedParty, opening), /Synthetic opening voucher interruption/);
    assert.equal(await Counter.countDocuments({ userId, type: "weaving_opening_balance" }), 0);
    assert.equal((await WeavingParty.findById(party.id).lean()).openingBalance, 0);
    failOpening = false;
    await weavingCommercial.reconcileOpeningBalance(userId, storedParty, opening);
    assert.equal(storedParty.openingBalance, 9);
    assert.equal((await Journal.findById(storedParty.openingJournalId).lean()).billNo, "WOB-00001");
    const partyAccount = (await WeavingParty.findById(party._id).lean()).accountId;
    const posted = await Journal.create({ createdBy: userId, moduleScope: "weaving", originModule: "weaving.fixture", date: new Date("2026-11-02"),
      sourceType: "manual", referenceId: new mongoose.Types.ObjectId(), lines: [{ account: expense._id, type: "debit", amount: 6 },
        { account: partyAccount, type: "credit", amount: 6 }] });
    let failLedger = true;
    const bulkWrite = Journal.bulkWrite;
    sub.mock.method(Journal, "bulkWrite", async function (operations, options) {
      const result = await bulkWrite.call(this, operations, options);
      if (failLedger) throw new Error("Synthetic ledger voucher interruption");
      return result;
    });
    await assert.rejects(weavingCommercial.getPartyLedger(userId, party.id), /Synthetic ledger voucher interruption/);
    assert.equal(await Counter.countDocuments({ userId, type: "weaving_journal_voucher" }), 0);
    assert.ok(!(await Journal.findById(posted._id).lean()).billNo);
    failLedger = false;
    async function ledger(token, id) {
      return fetch(`${origin}/fixture-connected/weaving-commercial/parties/${id}/ledger`, { headers: { Authorization: `Bearer ${token}` } });
    }
    const online = await ledger(f.getToken(), party.id);
    assert.equal(online.status, 200);
    assert.equal((await online.json()).data.rows.find(({ _id }) => _id === posted.id).reference, "WJV-00001");
    await Counter.create({ userId, type: "weaving_opening_voucher", seq: 6 });
    const oldOpening = await Journal.create({ createdBy: userId, moduleScope: "weaving", originModule: "weaving.party.opening",
      sourceType: "opening_balance", date: new Date("2026-10-15"), referenceId: new mongoose.Types.ObjectId(),
      lines: [{ account: expense._id, type: "debit", amount: 7 }, { account: partyAccount, type: "credit", amount: 7 }] });
    const result = await weavingCommercial.getPartyLedger(userId, party.id);
    assert.equal(result.rows.find(({ _id }) => String(_id) === oldOpening.id).reference, "WOB-00007");
    assert.equal((await Journal.findById(storedParty.openingJournalId).lean()).billNo, "WOB-00001");
    const held = await fixture(sub);
    await assert.rejects(weavingCommercial.createPurchase(held.tenantId, payload), { code: "AUTHORITY_CONFLICT" });
    assert.equal((await ledger(held.getToken(), party.id)).status, 409);
    assert.equal((await Journal.findById(posted._id).lean()).billNo, "WJV-00001");
  });

  await t.test("background administrative deletion holds financial exclusion after the HTTP acknowledgement", async (sub) => {
    const f = await fixture(sub, [], { onlineOnly: true });
    const staff = await User.create({ name: "Test blocked staff", email: randomUUID() + "@example.test", password: "unused", role: "staff",
      accountRole: "staff", businessOwnerId: f.tenantId, staffStatus: "blocked" });
    const administrator = await User.create({ name: "Test administrator", email: randomUUID() + "@example.test", password: "unused", role: "admin" });
    let releaseStorage;
    const waiting = new Promise((resolve) => { releaseStorage = resolve; });
    try {
      const accepted = await executeDeletion({ targetId: staff.id, email: staff.email, tenantId: f.tenantId, adminId: administrator.id, background: true }, {
        async cleanStorage() { await waiting; throw new Error("Synthetic storage failure"); },
      });
      assert.equal(accepted.status, "deleting");
      assert.ok((await authorityModels.Authority.findById(f.tenantId).lean()).legacyWriter);
      await assert.rejects(mongoose.connection.transaction((session) => touchCloudAuthority(f.tenantId, session)), { code: "AUTHORITY_CONFLICT" });
    } finally { releaseStorage(); }
    const until = performance.now() + 10000;
    while ((await authorityModels.Authority.findById(f.tenantId).lean()).legacyWriter && performance.now() < until) await delay(25);
    assert.equal((await authorityModels.Authority.findById(f.tenantId).lean()).legacyWriter, undefined);
    assert.equal((await UserDeletion.findById(staff.id).lean()).status, "failed");
    assert.ok(await User.exists({ _id: staff._id, deletionPending: true }));
  });

  await t.test("Phase 8.3 reviewed accounting conflicts remain quarantined and prevent restoration", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, continuous: true });
    f.outbox.startOffline(f.grant);
    const entry = f.outbox.enqueue(f.offlineDraft("retained-lock-conflict", 1, { partyId: f.seeded.customer,
      items: [{ productId: f.seeded.second, quantity: 1, price: 12 }] }));
    await PeriodLock.create({ userId: f.tenantId, month: 10, year: 2026 });
    const mode = createManualFinancialMode({ authority, transport: f.transport, ownerRequest: f.ownerRequest,
      sign: f.proof, outbox: f.outbox, worker: f.worker(), epoch: f.who.epoch });
    await assert.rejects(mode.synchronize(), { code: "REVIEW_REQUIRED" });
    const [reviewed] = await mode.review(entry.commandId, "retained");
    assert.equal(reviewed.review.code, "ACCOUNTING_PERIOD_LOCKED");
    assert.equal(reviewed.state, "quarantined");
    assert.equal(reviewed.number, entry.effects.source.number);
    assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), 0);
    await assert.rejects(mode.restore(), { code: "DRAIN_UNVERIFIED" });
    assert.equal((await authority.status(f.ownerRequest())).state, "drain_pending");
  });

  await t.test("Phase 8.3 Windows DPAPI reopening resumes a frozen continuous outbox with no key in memory", {
    skip: process.platform !== "win32" && "Windows DPAPI is required",
  }, async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, continuous: true });
    protectFixtureRecovery(f.root, { identity: f.who, scope: f.options.scope, rootKey: f.options.rootKey.toString("hex"), publicKey });
    const recoveryStarted = performance.now();
    f.outbox.startOffline(f.grant);
    const drafts = ["accepted-recovery-sale", "pending-recovery-sale"].map((id) => f.offlineDraft(id, 1, { partyId: f.seeded.customer,
      items: [{ productId: f.seeded.second, quantity: 1, price: 12 }] }));
    const saved = drafts.map((draft) => f.outbox.enqueue(draft));
    const original = saved.map((item) => [item.commandId, item.identityHash, item.effects.source.number]);
    const options = { authority, transport: f.transport, ownerRequest: f.ownerRequest, sign: f.proof, epoch: f.who.epoch };
    const first = createManualFinancialMode({ ...options, outbox: f.outbox, worker: f.worker() });
    cutReply = saved[0].commandId;
    assert.equal((await first.synchronize()).uploaded, 0);
    assert.equal(await syncModels.Inbox.countDocuments({ tenantId: f.tenantId }), 1);
    f.database.close();
    f.journal.close();
    f.options.rootKey.fill(0);

    const recovery = readFixtureRecovery(f.root);
    const rootKey = Buffer.from(recovery.rootKey, "hex");
    delete recovery.rootKey;
    let database;
    let continuity;
    try {
      database = openProtectedDatabase(path.join(f.root, "database"), { rootKey, scope: recovery.scope });
      continuity = openProtectedDatabase(path.join(f.root, "continuity"), { rootKey, scope: recovery.scope });
      const store = openNumberedSyncStore(database, continuity, recovery.identity);
      const outbox = createFinancialOutbox({ store, identity: recovery.identity, publicKey: recovery.publicKey, clock: () => now });
      assert.equal(outbox.status().manual, "frozen");
      assert.equal(outbox.status().pending, 2);
      assert.deepEqual(outbox.list().map((item) => [item.commandId, item.identityHash, item.effects.source.number]), original);
      const mode = createManualFinancialMode({ ...options, outbox, worker: f.worker({ outbox }) });
      assert.deepEqual(await mode.synchronize(), { verified: true });
      assert.equal((await mode.restore()).state, "transferred");
      assert.deepEqual(outbox.list().map((item) => [item.commandId, item.receipt.data.identityHash, item.receipt.data.number]), original);
      assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), 2);
      assert.equal(await syncModels.Consumed.countDocuments({ tenantId: f.tenantId }), 2);
      console.log(`Phase 8.3 Windows DPAPI reopen and two-command frozen-outbox recovery took ${Math.round(performance.now() - recoveryStarted)} ms.`);
    } finally {
      continuity?.close();
      database?.close();
      rootKey.fill(0);
    }
  });

  await t.test("Phase 8.3 package expiry recovers an accepted receipt and preserves unseen commands for review", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, continuous: true });
    const initialTime = now;
    const expiresAt = offlineSigner(signingKey).read(f.grant).exp;
    await Package.updateOne({ _id: f.tenantId }, { $set: { "settings.expiresAt": expiresAt } });
    f.outbox.startOffline(f.grant);
    const entries = ["before-expiry-receipt", "before-expiry-unseen"].map((id) => f.outbox.enqueue(f.offlineDraft(id, 1, {
      partyId: f.seeded.customer, items: [{ productId: f.seeded.second, quantity: 1, price: 12 }],
    })));
    const mode = createManualFinancialMode({ authority, transport: f.transport, ownerRequest: f.ownerRequest,
      sign: f.proof, outbox: f.outbox, worker: f.worker(), epoch: f.who.epoch });
    cutReply = entries[0].commandId;
    assert.equal((await mode.synchronize()).uploaded, 0);
    try {
      now = expiresAt + 1;
      const replay = await f.transport.upload(entries[0].envelope);
      assert.equal(replay.replayed, true);
      assert.equal(replay.receipt.data.number, entries[0].effects.source.number);
      await assert.rejects(f.transport.upload(entries[1].envelope), { code: "ISSUANCE_UNVERIFIED" });
      await assert.rejects(mode.synchronize(), { code: "REVIEW_REQUIRED" });
      const unseen = f.outbox.entry(entries[1].commandId);
      assert.equal(unseen.state, "quarantined");
      assert.equal(unseen.lastError, "ISSUANCE_UNVERIFIED");
      assert.equal(unseen.effects.source.number, entries[1].effects.source.number);
      assert.equal(await syncModels.Inbox.countDocuments({ tenantId: f.tenantId }), 1);
      assert.equal((await authority.status(f.ownerRequest())).state, "drain_pending");
      await assert.rejects(mode.restore(), { code: "DRAIN_UNVERIFIED" });
    } finally { now = initialTime; }
  });

  await t.test("Phase 8.3 mounted online receipt and Pay Bill preserve deleted and existing receipt numbers", async (sub) => {
    const { tenantId, getToken, seeded } = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const business = new mongoose.Types.ObjectId(tenantId);
    const other = new mongoose.Types.ObjectId();
    await ReceivePayment.collection.insertMany([{ userId: business, billNo: "RCV-1172", isDeleted: true },
      { userId: business, billNo: "RCV-1050" }, { userId: other, billNo: "RCV-3422" }]);
    await PayBill.collection.insertOne({ userId: business, billNo: "PB-1099", isDeleted: true });
    const orders = await Promise.all(Array.from({ length: 8 }, () => nextOnlinePaymentNumber("receipt", business)));
    assert.deepEqual(orders.sort(), Array.from({ length: 8 }, (_, i) => `RCV-${1173 + i}`));
    assert.equal(await nextOnlinePaymentNumber("payment", business), "PB-1100");
    assert.equal(await nextOnlinePaymentNumber("receipt", other), "RCV-3423");
    assert.equal((await ReceivePayment.findOne({ userId: business, billNo: "RCV-1172" }).lean()).isDeleted, true);
    const post = async (type, fields) => {
      const response = await fetch(`${origin}/fixture-legacy/${type}`, { method: "POST", headers: { Authorization: `Bearer ${getToken()}`,
        "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, date: "2026-11-01", paymentType: "cash",
        paymentEntries: [{ account: seeded.cash, amount: 10, paymentType: "cash" }] }) });
      assert.equal(response.status, 201, (await response.json()).error);
    };
    await post("receipt", { customer: seeded.customer });
    await post("pay-bill", { supplier: seeded.supplier });
    const newReceipt = await ReceivePayment.findOne({ userId: business, billNo: "RCV-1181" }).lean();
    const newBill = await PayBill.findOne({ userId: business, billNo: "PB-1101" }).lean();
    assert.equal(newReceipt.amount, 10);
    assert.equal(newBill.amount, 10);
    for (const document of [newReceipt, newBill]) {
      const journal = await Journal.findOne({ createdBy: business, referenceId: document._id }).lean();
      assert.equal(journal.billNo, document.billNo);
      assert.deepEqual(journal.lines.map(({ amount }) => amount), [10, 10]);
    }
  });

  await t.test("Phase 8.4A online payment numbers, source and journals roll back and replay together", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const { customer, supplier, cash, customerBalance, supplierBalance } = f.seeded;
    const owner = new mongoose.Types.ObjectId(f.tenantId);
    await ReceivePayment.collection.insertOne({ userId: owner, billNo: "RCV-1199", isDeleted: true });
    await PayBill.collection.insertOne({ userId: owner, billNo: "PB-1299", isDeleted: true });
    const entry = (amount, account = cash) => ({ account, amount, paymentType: "cash" });
    const request = async (path, key, data) => {
      const response = await fetch(`${origin}/fixture-legacy/${path}`, { method: "POST", headers: { Authorization: `Bearer ${f.getToken()}`,
        "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify({ date: "2026-11-01", paymentType: "cash", ...data }) });
      return { status: response.status, ...(await response.json()) };
    };
    for (const rule of [{ path: "receipt", party: { customer }, model: ReceivePayment, prefix: "RCV", start: 1200 },
      { path: "pay-bill", party: { supplier }, model: PayBill, prefix: "PB", start: 1300 }]) {
      const key = randomUUID();
      const body = { ...rule.party, paymentEntries: [entry(10)], discountAmount: 1 };
      const failing = await request(rule.path, key, { ...body, paymentEntries: [entry(10), entry(-1)] });
      assert.equal(failing.status, 500);
      assert.equal(await rule.model.countDocuments({ userId: owner, isDeleted: { $ne: true } }), 0);
      assert.equal(await Journal.countDocuments({ createdBy: owner, billNo: `${rule.prefix}-${rule.start}` }), 0);
      const results = await Promise.all([request(rule.path, key, body), request(rule.path, key, body)]);
      assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201], JSON.stringify(results));
      assert.equal(results[0].data._id, results[1].data._id);
      assert.equal(results[0].data.billNo, `${rule.prefix}-${rule.start}`);
      assert.equal((await request(rule.path, key, body)).status, 200);
      assert.equal((await request(rule.path, key, { ...body, paymentEntries: [entry(11)] })).code, "PAYMENT_IDENTITY_CONFLICT");
      assert.equal(await Journal.countDocuments({ createdBy: owner, billNo: `${rule.prefix}-${rule.start}` }), 2);
      const lostKey = randomUUID();
      cutOnlinePaymentReply = lostKey;
      const distinct = await Promise.allSettled([request(rule.path, lostKey, body), request(rule.path, randomUUID(), body)]);
      cutOnlinePaymentReply = undefined;
      assert.equal(distinct[0].status, "rejected");
      assert.equal(distinct[1].value.status, 201);
      const recovered = await request(rule.path, lostKey, body);
      assert.equal(recovered.status, 200);
      assert.deepEqual([recovered.data.billNo, distinct[1].value.data.billNo].sort(), [1, 2].map((offset) => `${rule.prefix}-${rule.start + offset}`));
      assert.equal(await rule.model.countDocuments({ userId: owner, isDeleted: { $ne: true } }), 3);
    }
    for (const [id, balance] of [[cash, 0], [customerBalance, -33], [supplierBalance, -33]]) {
      assert.equal((await Account.findById(id).lean()).balance, balance);
    }
    await PeriodLock.create({ userId: owner, year: 2026, month: 10 });
    const blocked = await request("receipt", randomUUID(), { customer, paymentEntries: [entry(10)] });
    assert.equal(blocked.code, "ACCOUNTING_PERIOD_LOCKED");
    const unrelated = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const foreign = await request("pay-bill", randomUUID(), { supplier, date: "2026-12-01", paymentEntries: [entry(10, unrelated.seeded.cash)] });
    assert.equal(foreign.code, "PAYMENT_ACCOUNT_INVALID");
  });

  await t.test("Phase 8.5 mounted Travel receipt and vendor counter roll back with the financial posting", async (sub) => {
    const f = await fixture(sub, [], { onlineOnly: true });
    const userId = f.tenantId;
    const owner = new mongoose.Types.ObjectId(userId);
    const openAccount = (name, type, normalBalance, category) => Account.create({ userId, name, code: name,
      type, normalBalance, category, moduleScope: "travel" });
    const cash = await openAccount("travel-cash-test", "Asset", "debit", "cash");
    const receivable = await openAccount("travel-customer-test", "Asset", "debit", "customer");
    const payable = await openAccount("travel-vendor-test", "Liability", "credit", "supplier");
    const customer = await Customer.create({ createdBy: userId, name: "Travel customer fixture", moduleScope: "travel", account: receivable._id });
    const supplier = await Supplier.create({ userId, name: "Travel vendor fixture", moduleScope: "travel", account: payable._id });
    let fault = true;
    const saveJournal = Journal.prototype.save;
    sub.mock.method(Journal.prototype, "save", async function (options) {
      const result = await saveJournal.call(this, options);
      if (fault && String(this.createdBy) === userId && /^(?:TRP|TVP)-2026-/.test(this.billNo)) throw new Error("Interrupted Travel posting");
      return result;
    });
    const post = async (path, party, method = "POST", amount = 17) => {
      const response = await fetch(`${origin}/fixture-connected/travel-payments/${path}`, { method, headers: {
        Authorization: `Bearer ${f.getToken()}`, "Content-Type": "application/json",
      }, body: JSON.stringify({ ...party, date: "2026-11-01", paymentType: "cash", accountId: cash._id, amount }) });
      return { status: response.status, body: await response.json() };
    };
    for (const route of [{ create: "receive", update: "received", party: { customerId: customer._id }, prefix: "TRP",
      model: ReceivePayment, counter: "travel_receive_payment_2026" }, { create: "vendor", update: "vendors", party: { vendorId: supplier._id },
      prefix: "TVP", model: PayBill, counter: "travel_vendor_payment_2026" }]) {
      const filter = { userId, type: route.counter };
      await Counter.create({ ...filter, seq: 40 });
      fault = true;
      assert.equal((await post(route.create, route.party)).status, 500);
      assert.equal((await Counter.findOne(filter).lean()).seq, 40);
      assert.equal(await route.model.countDocuments({ userId }), 0);
      const billNo = `${route.prefix}-2026-00041`;
      assert.equal(await Journal.countDocuments({ createdBy: owner, billNo }), 0);
      fault = false;
      const created = await post(route.create, route.party);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.payment.billNo, billNo);
      assert.deepEqual((await Journal.findById(created.body.journalEntryId).lean()).lines.map(({ amount }) => amount), [17, 17]);
      const edited = await post(`${route.update}/${created.body.payment._id}`, route.party, "PUT", 19);
      assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.equal(edited.body.payment.billNo, billNo);
      assert.equal((await Counter.findOne(filter).lean()).seq, 41);
    }
  });

  await t.test("Phase 8.4A upload reuses a short-lived challenge while binding each financial payload", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, continuous: true });
    const { customer, second } = f.seeded;
    f.outbox.startOffline(f.grant);
    const entries = ["challenge-one", "challenge-two", "challenge-three"].map((id) => f.outbox.enqueue(f.offlineDraft(id, 1,
      { partyId: customer, items: [{ productId: second, quantity: 1, price: 12 }] })));
    await freezeContinuous(f);
    let challenges = 0;
    let uploads = 0;
    const transport = createFixtureSyncTransport({ origin, deviceId: f.who.clientDeviceId, getToken: f.getToken, sign: f.proof,
      fetcher: (url, request) => {
        if (url.pathname.endsWith("/challenge")) challenges++;
        if (url.pathname.endsWith("/upload")) uploads++;
        return fetch(url, request);
      } });
    const started = performance.now();
    for (const entry of entries.slice(0, 2)) assert.equal((await transport.upload(entry.envelope)).receipt.data.commandId, entry.commandId);
    assert.deepEqual([challenges, uploads], [1, 2]);
    const original = now;
    try {
      now = original + 61000;
      assert.equal((await transport.upload(entries[2].envelope)).receipt.data.commandId, entries[2].commandId);
      assert.deepEqual([challenges, uploads], [2, 4]);
    } finally { now = original; }
    const replay = await transport.upload(entries[0].envelope);
    assert.equal(replay.replayed, true);
    assert.equal(await syncModels.Inbox.countDocuments({ tenantId: f.tenantId }), 3);
    console.log(`Phase 8.4A three signed uploads with an imposed proof expiry and one replay took ${Math.round(performance.now() - started)} ms.`);
  });

  await t.test("Phase 8.3 real Windows screens start, sync and restore the prepared writer", {
    skip: !process.env.SMARTKHATA_PHASE6_WEB && "Set the path to the isolated verification frontend",
  }, async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, continuous: true });
    await verifyElectron("tradingDevelopmentSmoke.js", { root: f.root, rootKey: f.options.rootKey.toString("hex"), scope: f.options.scope,
      publicKey, identity: f.who, testSigningKey: signingKey, now, grant: f.grant,
      certificates: Object.fromEntries(trading.map(({ operation }, index) => [operation, f.active.ranges[index].certificate])),
      assets: process.env.SMARTKHATA_PHASE6_WEB, path: "/create-sale", customer: f.seeded.customer, product: f.seeded.second,
      manual: { origin, token: f.getToken(), privateKey: f.devicePrivateKey() } });
    assert.equal((await authority.status(f.ownerRequest())).state, "transferred");
    assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), 1);
    assert.equal(Number((await syncModels.Inbox.findOne({ tenantId: f.tenantId }).lean()).receipt.data.number.split("-").at(-1)), 1501);
  });

  await t.test("Phase 8.3 all eleven sampled series reconcile and resume at their own next number", async (sub) => {
    const f = await fixture(sub, mixOperations, { setup: seedTrading, continuous: true });
    f.outbox.startOffline(f.grant);
    const references = {};
    const posted = [];
    for (let index = 0; index < 2 * mixOperations.length; index++) {
      const step = index % mixOperations.length;
      const type = mixOperations[step].operation;
      const draft = f.offlineDraft(`series-sample-${index}`, step, mixPayload(type, index, f.seeded, references));
      if (index === 0) assert.throws(() => f.outbox.enqueue(draft, () => { throw new Error("rollback before number commitment"); }), /rollback/);
      const saved = f.outbox.enqueue(draft);
      if (type === "sale.create") references.sale = saved.effects.source.id;
      if (type === "purchase.create") references.purchase = saved.effects.source.id;
      posted.push(saved);
    }
    assert.equal(await authorityModels.NumberAllocation.countDocuments({ tenantId: f.tenantId }), 0);
    const mode = createManualFinancialMode({ authority, transport: f.transport, ownerRequest: f.ownerRequest,
      sign: f.proof, outbox: f.outbox, worker: f.worker(), epoch: f.who.epoch });
    assert.deepEqual(await mode.synchronize(), { verified: true });
    assert.equal((await mode.restore()).state, "transferred");
    const receipts = await syncModels.Inbox.find({ tenantId: f.tenantId }).sort({ sequence: 1 }).lean();
    assert.equal(new Set(receipts.map(({ receipt }) => receipt.data.documentId)).size, posted.length);
    assert.deepEqual(receipts.map(({ receipt }) => receipt.data.number), posted.map(({ effects }) => effects.source.number));
    const series = await authorityModels.DocumentSeries.find({ tenantId: f.tenantId }).lean();
    assert.equal(series.length, mixOperations.length);
    for (const { series: spec, operation } of mixOperations) {
      const row = series.find((record) => record.module === spec.module && record.type === spec.type && record.series === spec.series);
      assert.ok(row, operation);
      const issued = await syncModels.Consumed.find({ tenantId: f.tenantId, seriesId: row._id }).sort({ number: 1 }).lean();
      const floor = operation === "sale.create" ? 1500 : 1000;
      assert.deepEqual(issued.map(({ number }) => number), [floor + 1, floor + 2], operation);
      assert.equal(row.highWater, floor + 2, operation);
      const next = await authority.fixtureOnlinePost(f.ownerRequest(), spec, (number) => number);
      assert.equal(Number(next.split("-").at(-1)), floor + 3, operation);
    }
  });

  if (capacityRun) await t.test(`${continuousCapacity ? "Phase 8.3 continuous" : "Phase 8B"} actual 10,000 Trading commands reach the protected queue limit and reconcile`, async (sub) => {
    const modules = mixOperations;
    const f = await fixture(sub, modules, { setup: seedTrading, continuous: continuousCapacity, deferBootstrap: continuousCapacity });
    if (continuousCapacity) {
      await resumeWriterBootstrap({ posting: f.posting, transport: f.transport, epoch: f.who.epoch, clock: () => now });
    }
    assert.equal((await f.worker().run()).uploaded, 0);
    assert.equal(f.outbox.checkpoint().position, 0);
    if (continuousCapacity) f.outbox.startOffline(f.grant);
    const { first, supplier, cash, bank, expense, customerBalance, supplierBalance, inventory, cogs } = f.seeded;
    const size = 10000;
    const start = performance.now();
    let maxSave = 0;
    let maxYieldInterval = 0;
    let lastYield = start;
    let lastDraft;
    let sale;
    let purchase;
    for (let index = 0; index < size; index++) {
      const step = index % modules.length;
      const type = modules[step].operation;
      const payload = mixPayload(type, index, f.seeded, { sale, purchase });
      lastDraft = f.offlineDraft(`capacity-${index}`, step, payload);
      const began = performance.now();
      const saved = f.outbox.enqueue(lastDraft);
      maxSave = Math.max(maxSave, performance.now() - began);
      if (type === "sale.create") sale = saved.effects.source.id;
      if (type === "purchase.create") purchase = saved.effects.source.id;
      await new Promise((resolve) => setImmediate(resolve));
      maxYieldInterval = Math.max(maxYieldInterval, performance.now() - lastYield);
      lastYield = performance.now();
      if ((index + 1) % 1000 === 0) console.log(`Capacity locally committed ${index + 1}/${size} · ${Math.round(performance.now() - start)} ms`);
    }
    const elapsed = Math.round(performance.now() - start);
    const bytes = (directory) => fs.readdirSync(directory).reduce((sum, name) => sum + fs.statSync(path.join(directory, name)).size, 0);
    const storageBytes = bytes(path.join(f.root, "database")) + bytes(path.join(f.root, "continuity"));
    assert.equal(f.outbox.status().pending, size);
    assert.equal(f.outbox.enqueue(lastDraft).sequence, size);
    assert.throws(() => f.outbox.enqueue(f.offlineDraft("capacity-overflow", 0, { partyId: supplier,
      items: [{ productId: first, quantity: 1, price: 10 }] })), { code: "SYNC_QUEUE_CLOSED" });
    const drain = continuousCapacity ? await freezeContinuous(f) : null;
    console.log(JSON.stringify({ phase8CapacityLocal: size, elapsed, storageBytes, maxSaveMs: Math.round(maxSave),
      maxYieldIntervalMs: Math.round(maxYieldInterval), queueCapacityEnforced: true }));
    const restartAt = performance.now();
    let activeOutbox = f.open(false);
    const restartMs = performance.now() - restartAt;
    let worker = f.worker({ outbox: activeOutbox, batch: 100, timeout: 15000 });
    let peakRss = process.memoryUsage.rss();
    const syncAt = performance.now();
    let iteration = 0;
    let finishedAt;
    const slowNetwork = { ...f.transport, async upload(...args) { await delay(20); return f.transport.upload(...args); } };
    while (activeOutbox.status().pending) {
      if ([0, 10, 35].includes(iteration)) {
        outage = true;
        try { assert.equal((await worker.run({ reconnect: true })).uploaded, 0); }
        finally { outage = false; }
        activeOutbox = f.open(false);
        worker = f.worker({ outbox: activeOutbox, batch: 100, timeout: 15000 });
      }
      if (iteration === 2) cutReply = "capacity-230";
      const runner = iteration === 1 ? f.worker({ outbox: activeOutbox, transport: slowNetwork, batch: 100, timeout: 15000 }) : worker;
      await runner.run({ reconnect: true });
      iteration++;
      peakRss = Math.max(peakRss, process.memoryUsage.rss());
      const status = activeOutbox.status();
      assert.equal(status.quarantined, 0);
      if (iteration % 10 === 0) console.log(`Capacity authoritative receipts ${status.accepted}/${size} · ${Math.round(performance.now() - syncAt)} ms`);
      if (iteration > 200) assert.fail("The capacity fixture exceeded its bounded upload passes.");
    }
    finishedAt = performance.now();
    for (let pages = 0; activeOutbox.checkpoint().position < size; pages++) {
      assert.ok(pages < 410, "The queue must fully reconcile within the bounded feed pages.");
      await worker.run({ reconnect: true });
    }
    const cycles = Math.floor(size / modules.length);
    assert.equal(size % modules.length, 1);
    for (const [id, balance] of [[cash, -2 * cycles], [bank, 2 * cycles], [expense, cycles],
      [customerBalance, 15 * cycles], [supplierBalance, 16 * cycles + 30], [inventory, 10 * cycles + 30], [cogs, 10 * cycles]]) {
      assert.equal(f.posting.account(id).balance, balance);
      assert.equal((await Account.findById(id).lean()).balance, balance);
    }
    assert.equal((await getMultipleProductsStock([first], f.tenantId))[first], cycles + 3);
    assert.equal(f.posting.product(first).quantity, (cycles + 3) * 1000000);
    assert.equal(await syncModels.Inbox.countDocuments({ tenantId: f.tenantId }), size);
    assert.equal(await syncModels.Consumed.countDocuments({ tenantId: f.tenantId }), size);
    const journalOwner = new mongoose.Types.ObjectId(f.tenantId);
    assert.equal(await Journal.countDocuments({ createdBy: journalOwner }), cycles * (trading.length + extraTrading.length) + 1);
    const unbalanced = await Journal.aggregate([
      { $match: { createdBy: journalOwner } }, { $unwind: "$lines" },
      { $group: { _id: "$_id", cents: { $sum: { $multiply: [
        { $cond: [{ $eq: ["$lines.type", "debit"] }, 1, -1] }, { $round: [{ $multiply: ["$lines.amount", 100] }, 0] },
      ] } } } },
      { $match: { cents: { $ne: 0 } } }, { $limit: 1 },
    ]);
    assert.deepEqual(unbalanced, []);
    assert.equal(activeOutbox.status().reconciled, size);
    assert.equal(activeOutbox.status().quarantined, 0);
    if (drain) {
      await f.transport.drain(activeOutbox.seal());
      const verified = await authority.step(f.ownerRequest(), "verifyDrain", { version: drain.version });
      const restored = await authority.step(f.ownerRequest(), "surrender", { version: verified.version, challenge: verified.challenge,
        proof: f.proof(verified.challenge) });
      assert.equal(restored.state, "transferred");
    }
    console.log(JSON.stringify({ capacity: size, elapsed, maxSaveMs: Math.round(maxSave), maxYieldIntervalMs: Math.round(maxYieldInterval),
      storageBytes, restartMs: Number(restartMs.toFixed(1)), loopbackUploadMs: Math.round(finishedAt - syncAt),
      reconcileMs: Math.round(performance.now() - finishedAt), peakRss, physicalInternet: false }));
  });

  await t.test("Phase 8A asset gain and loss, first account opening and zero-value opening stock match expected effects", async (sub) => {
    const modules = accounting.filter(({ operation }) => ["asset.post", "asset.sell", "opening.account", "stock.opening",
      "journal.create", "journal.reverse"].includes(operation));
    const f = await fixture(sub, modules, { setup: async (tenantId) => {
      const seeded = await seedTrading(tenantId);
      const add = async (name, code, type, normalBalance, category, isSystem) => String((await Account.create({
        userId: tenantId, name, code, type, normalBalance, category, isSystem,
      }))._id);
      const packageProduct = await Product.create({ userId: tenantId, name: "Empty boxes", unit: "box", unitCost: 0 });
      const uiPackage = await Product.create({ userId: tenantId, name: "Free packaging rolls", unit: "roll", unitCost: 0 });
      const usedProduct = await Product.create({ userId: tenantId, name: "Previously used packaging", unit: "box", unitCost: 0 });
      await Inventory.insertMany(["IN", "OUT"].map((type) => ({ userId: tenantId, productId: usedProduct._id, quantity: 1, rate: 0, type })));
      return { ...seeded, packageProduct: String(packageProduct._id), uiPackage: String(uiPackage._id), usedProduct: String(usedProduct._id),
        fixed: await add("Fixed Assets", "BUSINESS_FIXED_ASSETS", "Asset", "debit", "fixed", true),
        gain: await add("Disposal gain", "ASSET_DISPOSAL_GAIN", "Income", "credit", "other_income", true),
        loss: await add("Disposal loss", "ASSET_DISPOSAL_LOSS", "Expense", "debit", "other_expense", true),
        opening: await add("Opening Balance", "OPENING_BALANCE", "Equity", "credit", "other", true),
        prepaid: await add("Prepaid services", "PREPAID", "Asset", "debit", "prepaid", false),
        liability: await add("Deferred revenue", "DEFERRED", "Liability", "credit", "other", false),
        capital: await add("Additional capital", "EXTRA_CAPITAL", "Equity", "credit", "capital", false),
        category: String((await BusinessAssetCategory.create({ userId: tenantId, name: "Shop furniture" }))._id) };
    } });
    const issue = (type, suffix, payload) => f.outbox.enqueue(f.offlineDraft(`phase8a-${suffix}`, modules.findIndex(({ operation }) => operation === type), payload));
    const { cash, bank, prepaid, liability, opening, fixed, gain, loss, category, customerBalance } = f.seeded;
    const asset = issue("asset.post", "acquisition", { name: "Racks", categoryId: category, quantity: 3, purchaseCost: 100,
      currentValue: 250, paymentAccountId: cash, paymentMethod: "cash", notes: "Cash acquisition" });
    const sell = (suffix, quantity, unitAmount, paymentAccountId, paymentMethod) => issue("asset.sell", suffix,
      { assetId: asset.effects.source.id, quantity, unitAmount, paymentAccountId, paymentMethod, notes: "Dispose original racks" });
    const openedAsset = issue("opening.account", "prepaid", { accountId: prepaid, amount: 25, notes: "First general opening" });
    const openedLiability = issue("opening.account", "liability", { accountId: liability, amount: 35, notes: "First deferred revenue opening" });
    assert.throws(() => issue("opening.account", "duplicate-opening", { accountId: prepaid, amount: 1, notes: "Second opening" }),
      { code: "OPENING_BALANCE_POLICY_REQUIRED" });
    assert.throws(() => issue("opening.account", "party-account", { accountId: customerBalance, amount: 1, notes: "Party control account" }),
      { code: "OPENING_BALANCE_POLICY_REQUIRED" });
    const atGain = sell("gain", 1, 130, bank, "bank");
    assert.throws(() => sell("oversell", 3, 130, bank, "bank"), { code: "ASSET_DISPOSAL_REQUIRES_REVIEW" });
    const atLoss = sell("loss", 2, 80, cash, "cash");
    const expectedLines = [
      [openedAsset, [[prepaid, "debit", 25], [opening, "credit", 25]]],
      [openedLiability, [[liability, "credit", 35], [opening, "debit", 35]]],
      [atGain, [[bank, "debit", 130], [fixed, "credit", 100], [gain, "credit", 30]]],
      [atLoss, [[cash, "debit", 160], [fixed, "credit", 200], [loss, "debit", 40]]],
    ];
    const toLine = ({ account, type, amount }) => [String(account), type, amount];
    failCloud = atGain.commandId;
    try { assert.equal((await f.worker().run()).uploaded, 3); }
    finally { failCloud = undefined; }
    assert.equal((await BusinessAsset.findById(asset.effects.source.id)).quantity, 3);
    assert.equal(await Journal.findById(atGain.effects.source.id), null);
    assert.equal((await f.worker().run({ reconnect: true })).uploaded, 2);
    assert.equal(f.outbox.list().filter(({ reconciled }) => reconciled).length, 5);
    for (const [entry, lines] of expectedLines) {
      assert.deepEqual(entry.effects.journal[0].lines.map(toLine), lines);
      const stored = await Journal.findById(entry.effects.source.id);
      assert.equal(stored.billNo, entry.effects.source.number);
      assert.deepEqual(stored.lines.map(toLine), lines);
    }
    for (const [account, balance] of [[cash, -140], [bank, 130], [fixed, 0], [gain, 30], [loss, 40], [opening, -10], [prepaid, 25], [liability, 35]]) {
      assert.equal(f.posting.account(account).balance, balance);
      assert.equal((await Account.findById(account).lean()).balance, balance);
    }
    assert.equal((await BusinessAsset.findById(asset.effects.source.id)).status, "sold");
    assert.equal((await BusinessAssetTransaction.findById(atLoss.effects.source.id)).carryingValue, 200);
    const openingProduct = issue("stock.opening", "new-stock", { productId: f.seeded.packageProduct, newQuantity: 4.25, notes: "Counted free packaging" });
    for (const productId of [f.seeded.packageProduct, f.seeded.usedProduct]) {
      assert.throws(() => issue("stock.opening", `repeat-${productId}`, { productId, newQuantity: 8, notes: "Repeat opening" }),
        { code: "OPENING_BALANCE_POLICY_REQUIRED" });
    }
    assert.throws(() => issue("stock.opening", "valued-opening", { productId: f.seeded.first, newQuantity: 4, notes: "Valued opening" }),
      { code: "STOCK_VALUATION_POLICY_REQUIRED" });
    assert.equal((await f.worker().run({ reconnect: true })).uploaded, 1);
    const recordedStock = await Inventory.findById(openingProduct.effects.source.id);
    assert.equal(recordedStock.note, "Opening Stock");
    assert.equal(recordedStock.type, "IN");
    assert.equal(recordedStock.offlineNumber, openingProduct.effects.source.number);
    assert.equal(recordedStock.quantity, 4.25);
    assert.equal(f.posting.product(f.seeded.packageProduct).quantity, 4250000);
    assert.equal(await Journal.countDocuments({ referenceId: recordedStock._id, createdBy: f.tenantId }), 0);
    const salePrint = f.posting.printData(atGain.effects.source.id);
    const queueBeforePrint = f.outbox.status();
    const company = "Synthetic Trading Company";
    const localLogo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    await verifyElectron("tradingInvoicePrintSmoke.js", [
      ...[["standard", [595, 842]], ["narrow", [420, 595]], ["wide", [842, 595]], ["thermal", [227, null]]]
        .map(([pageWidth, expectedSize]) => ({ invoice: { ...salePrint, printing: { sales: {
          header: { showLogo: true, companyName: company }, layout: { pageWidth },
        } } }, lang: "en", pagesAtLeast: 1, heading: "Business Asset Sale", company, localLogo, expectedSize })),
      { invoice: f.posting.printData(openedLiability.effects.source.id), lang: "ur", pagesAtLeast: 1 },
      { invoice: f.posting.printData(openingProduct.effects.source.id), lang: "en", pagesAtLeast: 1, heading: "Opening Stock" },
    ]);
    assert.deepEqual(f.outbox.status(), queueBeforePrint);
    assert.equal(f.posting.printData(atGain.effects.source.id).source.number, salePrint.source.number);
    if (process.env.SMARTKHATA_PHASE6_WEB) {
      const notes = "Synthetic entry from normal Trading route";
      await verifyElectron("tradingDevelopmentSmoke.js", { root: f.root, rootKey: f.options.rootKey.toString("hex"), scope: f.options.scope,
        publicKey, identity: f.who, testSigningKey: signingKey, now, grant: f.grant,
        certificates: Object.fromEntries(modules.map(({ operation }, index) => [operation, f.active.ranges[index].certificate])),
        assets: process.env.SMARTKHATA_PHASE6_WEB,
        operations: [
          { path: "/business-value", tab: "Buy business asset", type: "asset.post", fields: { Name: "Synthetic cabinet", "Asset category": category,
            Quantity: "1", "Purchase cost per unit": "100", "Current value per unit": "100", "Payment type": "cash", "Payment account": cash, "Reason or description": notes } },
          { path: "/business-value", tab: "Sell business asset", type: "asset.sell", previousField: "Purchased asset", fields: {
            Quantity: "1", "Proceeds per unit": "120", "Payment type": "bank", "Payment account": bank, "Reason or description": notes } },
          { path: "/accounts", tab: "General account opening", type: "opening.account", fields: {
            "Eligible unused account": f.seeded.capital, Amount: "15", "Reason or description": notes } },
          { path: "/inventory-adjust", tab: "Opening stock", type: "stock.opening", fields: {
            "Zero-cost product": f.seeded.uiPackage, "Counted quantity": "2.50", "Reason or description": notes } },
          { path: "/journal-entries", tab: "Manual journal", type: "journal.create", fields: [
            ["Account", bank, 0], ["Amount", "3", 0], ["Account", cash, 1], ["Amount", "3", 1], ["Reason or description", notes],
          ] },
          { path: "/journal-entries", tab: "Reverse journal", type: "journal.reverse", previousField: "Original journal",
            fields: { "Reason or description": notes } },
        ],
      });
      assert.equal((await f.worker().run({ reconnect: true })).uploaded, 6);
      assert.equal((await Account.findById(f.seeded.capital).lean()).balance, 15);
      assert.equal((await Account.findById(prepaid).lean()).balance, 25);
      assert.equal((await Account.findById(liability).lean()).balance, 35);
      assert.equal((await Account.findById(cash).lean()).balance, -240);
      assert.equal((await Account.findById(bank).lean()).balance, 250);
      assert.equal((await getMultipleProductsStock([f.seeded.uiPackage], f.tenantId))[f.seeded.uiPackage], 2.5);
    }
  });

  await t.test("Phase 8B owner period locking shares the transactional fence and refuses reservation and active writer races", async (sub) => {
    const online = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const req = online.ownerRequest();
    const initial = await authority.initialize(req);
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const legacy = withLegacyFinancialFence(async () => { started.resolve(); await release.promise; });
    const task = legacy(req, { headersSent: false, status: () => ({ json: ({ error }) => started.reject(new Error(error)) }) });
    try {
      await started.promise;
      await assert.rejects(authority.fixtureLockPeriod(req, { year: 2026, month: 11 }), { code: "AUTHORITY_CONFLICT" });
      assert.equal(await PeriodLock.countDocuments({ userId: online.tenantId }), 0);
    } finally { release.resolve(); await task; }
    assert.deepEqual(await authority.fixtureLockPeriod(req, { year: 2026, month: 11 }), { year: 2026, month: 11, locked: true });
    assert.equal((await online.onlineSale()).status, 403);
    assert.equal(await Sales.countDocuments({ createdBy: online.tenantId }), 0);
    const prepared = await authority.step(req, "prepare", { version: initial.version, deviceId: String(online.client._id),
      installationGeneration: 1, operations: trading.map(({ series, ...operation }) => operation) });
    const barrier = await authority.step(req, "barrier", { version: prepared.version });
    assert.equal(barrier.state, "activation_pending");
    await assert.rejects(authority.fixtureLockPeriod(req, { year: 2026, month: 12 }), { code: "AUTHORITY_CONFLICT" });
    const offline = await fixture(sub, trading, { setup: async (tenantId) => {
      await PeriodLock.create({ userId: tenantId, year: 2026, month: 10 });
      return seedTrading(tenantId);
    } });
    for (const [mode, partyId, productId] of [[0, offline.seeded.supplier, offline.seeded.first], [1, offline.seeded.customer, offline.seeded.second]]) {
      assert.throws(() => offline.outbox.enqueue(offline.offlineDraft(`locked-phase8-${mode}`, mode, { partyId,
        items: [{ productId, quantity: 1, price: 12 }] })), { code: "ACCOUNTING_PERIOD_LOCKED" });
    }
    assert.equal(offline.outbox.status().pending, 0);
    await assert.rejects(authority.fixtureLockPeriod(offline.ownerRequest(), { year: 2026, month: 12 }), { code: "AUTHORITY_CONFLICT" });
    await assert.rejects(createFinancialAuthority().fixtureLockPeriod(req, { year: 2026, month: 12 }), { code: "AUTHORITY_ACTIVATION_UNAVAILABLE" });
  });

  await t.test("Phase 8B a terminated legacy lease holder still fences period changes and activation", async (sub) => {
    const offline = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const req = offline.ownerRequest();
    const initial = await authority.initialize(req);
    const prepared = await authority.step(req, "prepare", { version: initial.version, deviceId: String(offline.client._id),
      installationGeneration: 1, operations: trading.map(({ series, ...operation }) => operation) });
    const child = spawn(process.execPath, ["-e", `
      const mongoose = require('mongoose');
      const { withConnectedFinancialExclusion } = require('./services/financialFence');
      const { port, tenantId } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      const uri = 'mongodb://127.0.0.1:' + port + '/smartkhata_authority_test?directConnection=true&replicaSet=authorityTest';
      mongoose.connect(uri).then(() => withConnectedFinancialExclusion(tenantId, async () => {
        process.stdout.write('LEASE_ACQUIRED\\n');
        await new Promise(() => {});
      })).catch(() => process.exit(1));
    `], { cwd: path.resolve(__dirname, ".."), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const closed = once(child, "close");
    let acquired = "";
    child.stdout.on("data", (chunk) => { acquired += chunk; });
    child.stdin.end(JSON.stringify({ port: mongoose.connection.port, tenantId: offline.tenantId }));
    try {
      const deadline = Date.now() + 10000;
      while (!acquired.includes("LEASE_ACQUIRED") && child.exitCode === null && Date.now() < deadline) await delay(40);
      assert.match(acquired, /LEASE_ACQUIRED/);
      assert.ok((await authorityModels.Authority.findById(offline.tenantId).lean()).legacyWriter);
    } finally { child.kill("SIGKILL"); await closed; }
    await assert.rejects(authority.fixtureLockPeriod(req, { year: 2026, month: 12 }), { code: "AUTHORITY_CONFLICT" });
    await assert.rejects(authority.step(req, "barrier", { version: prepared.version }), { code: "AUTHORITY_CONFLICT" });
    assert.equal((await authorityModels.Authority.findById(offline.tenantId).lean()).state, "preparing");
    assert.equal(await PeriodLock.countDocuments({ userId: offline.tenantId }), 0);
  });

  await t.test("Phase 8B mounted cross-module writers and side-effecting reads reject a reserved financial domain", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading });
    const headers = { Authorization: `Bearer ${f.getToken()}`, "Content-Type": "application/json" };
    for (const [path, method] of [
      ["travel-bookings", "POST"], ["travel-payments/receive", "POST"], ["weaving-sales/invoices/direct", "POST"],
      ["weaving-commercial/purchases", "POST"], [`weaving-commercial/parties/${f.seeded.customer}/balance`, "GET"],
      ["weaving-commercial/parties", "GET"], ["weaving-commercial/outstanding", "GET"],
      ["weaving-commercial/sizing/issues", "POST"], ["weaving-yarn/weft-consumption", "POST"],
      ["weaving-folding/entries", "POST"], ["weaving-beams/sync", "POST"],
      ["weaving-operations/masters/yarn", "POST"], ["weaving-operations/contracts", "POST"],
      ["weaving-attendance/session", "POST"], ["weaving-attendance/work-period/start", "POST"], ["employee/payroll/range/finalize", "POST"],
      ["installment-invoices/posted", "POST"], ["installment-payments/receive", "POST"], ["installment-members/quick", "POST"],
      [`installment-members/${f.seeded.customer}/opening-balance`, "PUT"], ["installment-suppliers", "POST"], ["travel-parties", "POST"],
      ["liabilities", "POST"], ["loans", "POST"],
    ]) {
      const response = await fetch(`${origin}/fixture-connected/${path}`, { method, headers, ...(method !== "GET" ? { body: "{}" } : {}) });
      const payload = await response.json();
      assert.equal(response.status, 409, `${path}: ${JSON.stringify(payload)}`);
      assert.equal(payload.code, "AUTHORITY_CONFLICT");
    }
    const cloudOwner = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    await authority.initialize(cloudOwner.ownerRequest());
    const write = (route, body, method = "POST") => fetch(`${origin}/fixture-connected/${route}`, { method,
      headers: { Authorization: `Bearer ${cloudOwner.getToken()}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const memberResponse = await write("installment-members/quick", { fullName: "Synthetic approved online member" });
    assert.equal(memberResponse.status, 201);
    const { member } = await memberResponse.json();
    const memberOpening = await write(`installment-members/${member._id}/opening-balance`, { openingBalanceAmount: 40, openingBalanceType: "receivable" }, "PUT");
    assert.equal(memberOpening.status, 200);
    assert.equal((await memberOpening.json()).member.openingBalanceSigned, 40);
    const supplierResponse = await write("installment-suppliers", { name: "Synthetic approved online supplier", openingBalanceAmount: 25 });
    assert.equal(supplierResponse.status, 201);
    assert.equal((await supplierResponse.json()).supplier.openingBalanceSigned, 25);
    const deadline = Date.now() + 5000;
    while (await User.exists({ _id: { $in: [f.tenantId, cloudOwner.tenantId] }, "activeOperations.0": { $exists: true } }) ||
        await authorityModels.Authority.exists({ _id: cloudOwner.tenantId, legacyWriter: { $type: "string" } })) {
      assert.ok(Date.now() < deadline, "Online request activity and its durable lease must both finish before the replica stops.");
      await delay(25);
    }
    assert.equal((await authorityModels.Authority.findById(cloudOwner.tenantId).lean()).legacyWriter, undefined);
  });

  await t.test("Phase 8B one writer, two Windows readers and two browser readers keep independent scopes through verified transfer", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading });
    const readerSetup = { existingOwner: f.owner, readFeatures: ["catalog", "stock", "sales"] };
    const staff = ["products.view"];
    const readers = [];
    for (const platform of ["windows", "browser"]) {
      readers.push(await fixture(sub, [], { ...readerSetup, platform }));
      readers.push(await fixture(sub, [], { ...readerSetup, platform, permissions: staff }));
    }
    app.use("/phase8-read", createOfflineReadRouter({ tenants: [f.tenantId], signingKey }));
    await Package.create({ _id: f.tenantId, settings: { enabled: true, paymentStatus: "paid", startsAt: 1, expiresAt: now + 10 * 86400000 } });
    const refresh = async (reader) => {
      const post = (route, body) => fetch(`${origin}/phase8-read/${route}`, { method: "POST",
        headers: { Authorization: `Bearer ${reader.getToken()}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const proofRequest = await post("challenge", { purpose: "refresh", deviceId: reader.readerBinding.id });
      assert.equal(proofRequest.status, 200);
      const { challenge } = await proofRequest.json();
      const result = await post("snapshot", { challenge, proof: reader.proof(challenge) });
      assert.equal(result.status, 200);
      return (await verifySnapshot(await result.json(), publicAnchor,
        reader.readerIdentity, reader.readerBinding, reader.platform, Date.now())).snapshot.projections;
    };
    const keyPoint = serverKey.publicKey.export({ format: "jwk" });
    const publicAnchor = Buffer.concat([Buffer.from([4]), Buffer.from(keyPoint.x, "base64url"), Buffer.from(keyPoint.y, "base64url")]).toString("base64url");
    const previous = [];
    for (const reader of readers) previous.push(await refresh(reader));
    const product = (projection) => projection.products.find(({ id }) => id === f.seeded.second);
    assert.deepEqual(previous.map((projection) => product(projection).quantity), [10, undefined, 10, undefined]);
    assert.deepEqual(previous.map((projection) => Boolean(projection.sales)), [true, false, false, false]);
    const options = f.offlineDraft("phase8-multi-sale", 1, { partyId: f.seeded.customer,
      items: [{ productId: f.seeded.second, quantity: 2, price: 12 }] });
    const committed = f.outbox.enqueue(options);
    for (const reader of readers) {
      await assert.rejects(reader.transport.tradingStart(f.who.epoch), { code: reader.platform === "windows" ? "STALE_AUTHORITY" : "DEVICE_REVOKED" });
    }
    assert.equal((await f.onlineSale()).status, 409);
    assert.deepEqual(previous.map((projection) => product(projection).quantity), [10, undefined, 10, undefined]);
    assert.equal((await f.worker().run({ reconnect: true })).uploaded, 1);
    const refreshed = [];
    for (const reader of readers) refreshed.push(await refresh(reader));
    assert.deepEqual(refreshed.map((projection) => product(projection).quantity), [8, undefined, 8, undefined]);
    assert.equal(refreshed[0].sales.some(({ id }) => id === committed.effects.source.id), true);
    assert.deepEqual(refreshed.slice(1).map((projection) => projection.sales), [undefined, undefined, undefined]);
    const pendingCommand = f.outbox.enqueue(f.offlineDraft("phase8-multi-drain", 1, { partyId: f.seeded.customer,
      items: [{ productId: f.seeded.second, quantity: 1, price: 12 }] }));
    assert.throws(() => f.outbox.seal(), { code: "DRAIN_UNVERIFIED" });
    assert.equal((await f.worker().run({ reconnect: true })).uploaded, 1);
    const sealed = f.outbox.seal();
    const req = f.ownerRequest();
    const frozen = await authority.step(req, "freeze", { version: f.active.version });
    const drained = await authority.step(req, "drain", { version: frozen.version });
    await f.transport.drain(sealed);
    const ready = await authority.step(req, "verifyDrain", { version: drained.version });
    const surrendered = await authority.step(req, "surrender", { version: ready.version, challenge: ready.challenge, proof: f.proof(ready.challenge) });
    await Device.updateOne({ _id: readers[0].readerBinding.id }, { $addToSet: { "offlineRead.features": "development-trading-writer" } });
    const prepare = await authority.step(req, "prepare", { version: surrendered.version, deviceId: readers[0].readerBinding.id,
      installationGeneration: 1, operations: trading.map(({ series, ...entry }) => entry) });
    const activation = await authority.step(req, "barrier", { version: prepare.version });
    const transferred = await authority.step(req, "activate", { version: activation.version, challenge: activation.challenge,
      proof: readers[0].proof(activation.challenge), series: trading.map(({ series }) => series) });
    assert.equal(transferred.holder.deviceId, readers[0].readerBinding.id);
    assert.ok(transferred.epoch > f.who.epoch);
    const nextBaseline = await readers[0].transport.tradingStart(transferred.epoch);
    assert.equal(nextBaseline.data.state.products[f.seeded.second].quantity, 7000000);
    assert.equal((await f.transport.upload(pendingCommand.envelope)).replayed, true);
    await assert.rejects(f.transport.tradingStart(f.who.epoch), { code: "STALE_AUTHORITY" });
  });

  await t.test("Phase 7B mounted connected routes and restore service exclude active offline authority", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading });
    for (const [route, body, expectedCode] of [
      ["customers", { name: "Blocked buyer" }, "AUTHORITY_CONFLICT"],
      ["suppliers", { name: "Blocked supplier" }, "AUTHORITY_CONFLICT"],
      ["products", { name: "Blocked product" }, "AUTHORITY_CONFLICT"],
      ["inventory/adjust", { productId: f.seeded.second, newQty: 12 }, "AUTHORITY_CONFLICT"],
      ["accounts", { name: "Blocked account" }, "AUTHORITY_CONFLICT"],
      ["assets", { name: "Blocked asset" }, "AUTHORITY_CONFLICT"],
      ["parties", { name: "Blocked party" }, "AUTHORITY_CONFLICT"],
      ["import/customers", [{ name: "Blocked import customer" }], "AUTHORITY_CONFLICT"],
      ["import/suppliers", [{ name: "Blocked import supplier" }], "AUTHORITY_CONFLICT"],
      ["import/products", [{ name: "Blocked import product" }], "AUTHORITY_CONFLICT"],
      ["backup/restore", { fileName: "isolated-test.zip" }, null],
    ]) {
      const response = await fetch(`${origin}/fixture-connected/${route}`, { method: "POST",
        headers: { Authorization: `Bearer ${f.getToken()}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json();
      assert.equal(response.status, 409, route + ": " + JSON.stringify(payload));
      if (expectedCode) assert.equal(payload.code, expectedCode, route);
    }
    assert.equal((await restoreBackup(f.tenantId, { localFilePath: "unused-test.zip" })).code, "AUTHORITY_CONFLICT");
    assert.equal(await Customer.countDocuments({ createdBy: f.tenantId }), 1);
    assert.equal(await Supplier.countDocuments({ userId: f.tenantId }), 1);
    assert.equal(await Product.countDocuments({ userId: f.tenantId }), 2);
    assert.equal(await Inventory.countDocuments({ userId: f.tenantId }), 1);
    assert.equal(await BusinessAsset.countDocuments({ userId: f.tenantId }), 0);
    assert.equal(await Party.countDocuments({ userId: f.tenantId }), 0);
    const other = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const response = await fetch(`${origin}/fixture-connected/products`, { method: "POST",
      headers: { Authorization: `Bearer ${other.getToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Normal online product", unitCost: 2, unit: "kg" }) });
    assert.equal(response.status, 201, await response.text());
    assert.equal(await Product.countDocuments({ userId: other.tenantId }), 3);
  });

  await t.test("Phase 8A normal Trading customer, supplier and product routes use the trusted Windows writer", {
    skip: !process.env.SMARTKHATA_PHASE6_WEB && "Set SMARTKHATA_PHASE6_WEB to the isolated frontend build",
  }, async (sub) => {
    const f = await fixture(sub, masters, { setup: seedTrading });
    await verifyElectron("tradingDevelopmentSmoke.js", {
      root: f.root, rootKey: f.options.rootKey.toString("hex"), scope: f.options.scope, publicKey, identity: f.who, now,
      testSigningKey: signingKey, grant: f.grant,
      certificates: Object.fromEntries(masters.map(({ operation }, index) => [operation, f.active.ranges[index].certificate])),
      assets: path.resolve(process.env.SMARTKHATA_PHASE6_WEB),
      operations: [
        { path: "/add-product", tab: "New product", type: "product.create", printable: false,
          fields: { Name: "Normal route offline rice", "Base unit": "kg", "Unit cost": "11", "Selling rate": "22" } },
        { path: "/add-product", tab: "Update product", type: "product.update", printable: false,
          previousField: "Record to update", fields: { "Selling rate": "24" } },
        { path: "/customers", tab: "New customer", type: "customer.create", printable: false, fields: { Name: "Offline screen buyer" } },
        { path: "/customers", tab: "Update customer", type: "customer.update", printable: false,
          previousField: "Record to update", fields: { Address: "Synthetic buyer address" } },
        { path: "/suppliers", tab: "New supplier", type: "supplier.create", printable: false, fields: { Name: "Offline screen vendor" } },
        { path: "/suppliers", tab: "Update supplier", type: "supplier.update", printable: false,
          previousField: "Record to update", fields: { Address: "Synthetic vendor address" } },
      ],
    });
    const [saved] = f.outbox.list();
    assert.equal(saved.effects.master.record.name, "Normal route offline rice");
    assert.equal((await f.worker().run({ reconnect: true })).uploaded, 6);
    assert.equal((await Product.findById(saved.effects.source.id)).salePrice, 24);
    assert.equal((await Customer.findOne({ createdBy: f.tenantId, name: "Offline screen buyer" })).address, "Synthetic buyer address");
    assert.equal((await Supplier.findOne({ userId: f.tenantId, name: "Offline screen vendor" })).address, "Synthetic vendor address");
  });

  await t.test("Phase 7A receipt and Pay Bill use authoritative outstanding, settlement discounts, and durable sync", async (sub) => {
    const f = await fixture(sub, [...trading, ...extraTrading.slice(0, 2)], { setup: seedTrading });
    const { customer, supplier, cash, bank, customerBalance, supplierBalance, second, first, receiveDiscount, purchaseDiscount } = f.seeded;
    const sale = f.outbox.enqueue(f.offlineDraft("phase7-sale", 1, { partyId: customer, items: [{ productId: second, price: 20, quantity: 1 }] }));
    const purchase = f.outbox.enqueue(f.offlineDraft("phase7-purchase", 0, { partyId: supplier, discountPercent: 10,
      items: [{ productId: first, price: 100, quantity: 1 }] }));
    const receipt = f.offlineDraft("phase7-partial-receipt", 2, { partyId: customer, entries: [
      { accountId: cash, amount: 4, tender: "cash" }, { accountId: bank, amount: 5, tender: "bank" }], discountAmount: 1 });
    const partial = f.outbox.enqueue(receipt);
    assert.equal(f.outbox.enqueue(receipt).identityHash, partial.identityHash);
    assert.equal(f.posting.account(customerBalance).balance, 10);
    assert.equal(f.posting.account(receiveDiscount).balance, 1);
    assert.equal(partial.effects.source.net, 10);
    assert.equal(partial.effects.payments.length, 2);
    const settle = (id, i, partyId, amount, discountAmount = 0, advance = false) =>
      f.offlineDraft(id, i, { partyId, entries: [{ accountId: cash, amount, tender: "cash" }], discountAmount, advance });
    assert.throws(() => f.outbox.enqueue(settle("phase7-too-much", 2, customer, 10.01)), { code: "FINANCIAL_INVARIANT" });
    assert.throws(() => f.outbox.enqueue(settle("phase7-atomic-fail", 2, customer, 10), () => { throw new Error("interrupted settlement"); }), /interrupted settlement/);
    assert.equal(f.posting.account(customerBalance).balance, 10);
    const full = f.outbox.enqueue(settle("phase7-full-receipt", 2, customer, 10));
    const partBill = f.outbox.enqueue(settle("phase7-partial-bill", 3, supplier, 40));
    const fullBill = f.outbox.enqueue(settle("phase7-full-bill", 3, supplier, 48, 2));
    assert.equal(f.posting.account(supplierBalance).balance, 0);
    assert.equal(fullBill.effects.source.net, 50);
    assert.equal(f.posting.account(purchaseDiscount).balance, -12);
    assert.equal(f.posting.account(customerBalance).balance, 0);
    const advance = f.outbox.enqueue(settle("phase7-advance", 2, customer, 2, 0, true));
    assert.equal(f.posting.account(customerBalance).balance, -2);
    await assert.rejects(f.transport.upload(partial.envelope), { code: "MISSING_DEPENDENCY" });
    for (const operation of ["receipt", "pay-bill"]) for (const method of ["POST", "PUT", "DELETE"]) {
      const suffix = method === "POST" ? "" : "/" + full.effects.source.id;
      const response = await fetch(`${origin}/fixture-legacy/${operation}${suffix}`, { method, headers: { Authorization: `Bearer ${f.getToken()}` } });
      assert.equal(response.status, 409);
    }
    const worker = f.worker();
    cutReply = partial.commandId;
    await worker.run({ manual: true });
    assert.equal((await ReceivePayment.findById(partial.effects.source.id)).finalAmount, 10);
    assert.deepEqual(await Promise.all([f.transport.upload(partial.envelope), f.transport.upload(partial.envelope)])
      .then((results) => results.map(({ replayed }) => replayed)), [true, true]);
    assert.equal((await worker.run({ manual: true })).uploaded, 5);
    assert.equal(await ReceivePayment.countDocuments({ userId: f.tenantId }), 3);
    assert.equal(await PayBill.countDocuments({ userId: f.tenantId }), 2);
    assert.equal((await PayBill.findById(fullBill.effects.source.id)).billNo, fullBill.effects.source.number);
    assert.equal(f.outbox.checkpoint().position, advance.sequence);
    for (const entry of [partial, full, partBill, fullBill, advance]) {
      const rows = await Journal.find({ createdBy: f.tenantId, referenceId: entry.effects.source.id }).sort({ _id: 1 }).lean();
      assert.deepEqual(rows.map(({ sourceType, lines }) => ({ kind: sourceType, lines: lines.map(({ account, type, amount, paymentType }) =>
        ({ account: String(account), type, amount, ...(paymentType ? { paymentType } : {}) })) })), entry.effects.journal);
    }
    for (const id of [customerBalance, supplierBalance, cash, bank, receiveDiscount, purchaseDiscount]) {
      assert.equal(balanceValue((await Account.findById(id).lean()).balance), f.posting.account(id).balance);
    }
    assert.equal(await Sales.countDocuments({ _id: sale.effects.source.id }), 1);
    assert.equal(await Purchases.countDocuments({ _id: purchase.effects.source.id }), 1);
    phase7Prints.push({ invoice: f.posting.printData(partial.effects.source.id), lang: "en", pagesAtLeast: 1, heading: "Receive Payment" },
      { invoice: f.posting.printData(fullBill.effects.source.id), lang: "ur", pagesAtLeast: 1, heading: "سپلائر کی ادائیگی" });
  });

  await t.test("Phase 7A transfers and cash or bank expenses post balanced journals with rollback and dependencies", async (sub) => {
    const modules = [...trading, ...extraTrading.slice(0, 4)];
    const f = await fixture(sub, modules, { setup: seedTrading });
    const { cash, bank, bankSecond, expense } = f.seeded;
    const saveTransfer = (name, from, to, amount, currency) => f.offlineDraft(name, 4, { fromAccountId: from, toAccountId: to, amount,
      ...(currency ? { currency } : {}) });
    const saveExpense = (name, accountId, tender, amount) => f.offlineDraft(name, 5, { categoryId: expense,
      entries: [{ accountId, tender, amount }], notes: "Authorized reference" });
    assert.throws(() => f.outbox.enqueue(saveTransfer("phase7-self-transfer", cash, cash, 4)), { code: "FINANCIAL_INVARIANT" });
    assert.throws(() => f.outbox.enqueue(saveTransfer("phase7-fx-transfer", cash, bank, 4, "USD")), { code: "INVALID_ENVELOPE" });
    const capital = f.outbox.enqueue(saveTransfer("phase7-cash-to-bank", cash, bank, 10));
    const bankTransfer = f.outbox.enqueue(saveTransfer("phase7-bank-to-bank", bank, bankSecond, 6));
    const cashBill = f.outbox.enqueue(saveExpense("phase7-cash-expense", cash, "cash", 2));
    const bankBill = f.outbox.enqueue(saveExpense("phase7-bank-expense", bank, "bank", 1.5));
    assert.equal(f.posting.account(cash).balance, -12);
    assert.equal(f.posting.account(bank).balance, 2.5);
    assert.equal(f.posting.account(bankSecond).balance, 6);
    assert.equal(f.posting.account(expense).balance, 3.5);
    assert.equal(f.posting.catalogue().expenseCategories.some(({ id }) => id === expense), true);
    await assert.rejects(f.transport.upload(bankBill.envelope), { code: "MISSING_DEPENDENCY" });
    failCloud = capital.commandId;
    try { await assert.rejects(f.transport.upload(capital.envelope), { code: "COMMIT_UNRESOLVED" }); }
    finally { failCloud = undefined; }
    assert.equal(await Journal.countDocuments({ createdBy: f.tenantId }), 0);
    const worker = f.worker();
    assert.equal((await worker.run({ manual: true })).uploaded, 4);
    assert.equal((await f.transport.upload(bankTransfer.envelope)).replayed, true);
    for (const entry of [capital, bankTransfer, cashBill, bankBill]) {
      const stored = await Journal.findOne({ createdBy: f.tenantId, referenceId: entry.effects.source.id }).lean();
      assert.equal(stored.billNo, entry.effects.source.number);
      assert.deepEqual(stored.lines.map(({ account, type, amount, paymentType }) => ({ account: String(account), type, amount,
        ...(paymentType ? { paymentType } : {}) })), entry.effects.journal[0].lines);
    }
    for (const id of [cash, bank, bankSecond, expense]) {
      assert.equal(balanceValue((await Account.findById(id).lean()).balance), f.posting.account(id).balance);
    }
    assert.equal(await Expense.countDocuments({ userId: f.tenantId }), 2);
    assert.equal((await Expense.findById(bankBill.effects.source.id)).paymentType, "Bank");
    for (const operation of ["transfer", "expense", "journal"]) {
      const response = await fetch(`${origin}/fixture-legacy/${operation}`, { method: "POST", headers: { Authorization: `Bearer ${f.getToken()}` } });
      assert.equal(response.status, 409);
    }
    phase7Prints.push({ invoice: f.posting.printData(bankTransfer.effects.source.id), lang: "en", pagesAtLeast: 1, heading: "Account Transfer" },
      { invoice: f.posting.printData(bankBill.effects.source.id), lang: "en", pagesAtLeast: 1, heading: "Expense" });
    const rejected = f.outbox.enqueue(saveTransfer("phase7-rejected-transfer", bank, cash, 1));
    const dependent = f.outbox.enqueue(saveExpense("phase7-dependent-expense", cash, "cash", 1));
    const tampered = { ...f.transport, upload: (body, signal) => f.transport.upload({ ...body, effectsHash: hashPayload(null) }, signal) };
    assert.equal((await f.worker({ transport: tampered }).run({ manual: true })).uploaded, 0);
    assert.equal(f.outbox.list().find((entry) => entry.commandId === rejected.commandId).lastError, "EFFECTS_MISMATCH");
    assert.equal(f.outbox.list().find((entry) => entry.commandId === dependent.commandId).lastError, "FAILED_DEPENDENCY");
    assert.equal(await Expense.countDocuments({ userId: f.tenantId }), 2);
  });

  await t.test("Phase 7A a running legacy writer excludes the financial activation barrier", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const legacy = withLegacyFinancialFence(async () => { entered.resolve(); await release.promise; });
    const write = legacy(f.ownerRequest(), { headersSent: false, status: () => ({ json: (body) => entered.reject(new Error(body.error)) }) });
    try {
      await entered.promise;
      const initial = await authority.initialize(f.ownerRequest());
      const pending = await authority.step(f.ownerRequest(), "prepare", { version: initial.version, deviceId: String(f.client._id),
        installationGeneration: 1, operations: trading.map(({ series, ...operation }) => operation) });
      await assert.rejects(authority.step(f.ownerRequest(), "barrier", { version: pending.version }), { code: "AUTHORITY_CONFLICT" });
      release.resolve();
      await write;
      assert.equal((await authority.step(f.ownerRequest(), "barrier", { version: pending.version })).state, "activation_pending");
    } finally { release.resolve(); await write; }
  });

  await t.test("Phase 7A linked Sale and Purchase Returns retain source valuation and refuse unresolved discount allocations", async (sub) => {
    const f = await fixture(sub, [...trading, ...extraTrading], { setup: seedTrading });
    const { first, second, customer, supplier, cash, bank, customerBalance, supplierBalance, purchaseDiscount, inventory, cogs } = f.seeded;
    const sell = (name, quantity, price = 20, discountAmount = 0) => f.outbox.enqueue(f.offlineDraft(name, 1, {
      partyId: customer, discountAmount, items: [{ productId: second, quantity, price }],
    }));
    const buy = (name, quantity, price, discountPercent = 0) => f.outbox.enqueue(f.offlineDraft(name, 0, {
      partyId: supplier, supplierReference: "VENDOR-7A", discountPercent, items: [{ productId: first, quantity, price }],
    }));
    const returned = (name, index, original, productId, quantity, refundAmount = 0, paymentAccountId, tender) =>
      f.offlineDraft(name, index, { originalId: original.effects.source.id, items: [{ productId, quantity }],
        ...(refundAmount ? { refundAmount, paymentAccountId, tender } : {}) });
    const sale = sell("return-sale-source", 4);
    f.outbox.enqueue(f.offlineDraft("return-sale-receipt", 2, { partyId: customer, entries: [{ accountId: cash, amount: 40, tender: "cash" }] }));
    const small = f.outbox.enqueue(returned("return-sale-small", 6, sale, second, 1));
    assert.equal(f.posting.account(customerBalance).balance, 20);
    assert.throws(() => f.outbox.enqueue(returned("return-sale-too-much", 6, sale, second, 3.5)), { code: "FINANCIAL_INVARIANT" });
    assert.throws(() => f.outbox.enqueue(returned("return-sale-over-refund", 6, sale, second, 3, 41, cash, "cash")), { code: "FINANCIAL_INVARIANT" });
    const rest = f.outbox.enqueue(returned("return-sale-rest", 6, sale, second, 3, 40, cash, "cash"));
    assert.equal(f.posting.account(customerBalance).balance, 0);
    assert.equal(f.posting.product(second).quantity, 10000000);
    const discountedSale = sell("return-sale-discounted", 2, 15, 5);
    assert.throws(() => f.outbox.enqueue(returned("return-sale-partial-discounted", 6, discountedSale, second, 1)), { code: "RETURN_POLICY_REQUIRED" });
    const fullSale = f.outbox.enqueue(returned("return-sale-full-discounted", 6, discountedSale, second, 2));
    assert.equal(fullSale.effects.source.net, 25);
    assert.equal(f.posting.account(cogs).balance, 0);
    const invoice = buy("return-purchase-discounted", 2, 50, 10);
    assert.throws(() => f.outbox.enqueue(returned("return-buy-unsupported", 7, invoice, first, 1)), { code: "RETURN_POLICY_REQUIRED" });
    f.outbox.enqueue(f.offlineDraft("return-supplier-paid", 3, { partyId: supplier, entries: [{ accountId: bank, amount: 20, tender: "bank" }] }));
    const fullInput = returned("return-buy-discount-full", 7, invoice, first, 2, 20, bank, "bank");
    const fullPurchase = f.outbox.enqueue(fullInput);
    assert.equal(f.outbox.enqueue(fullInput).identityHash, fullPurchase.identityHash);
    assert.throws(() => f.outbox.enqueue(returned("return-buy-duplicated", 7, invoice, first, 2)), { code: "FINANCIAL_INVARIANT" });
    assert.deepEqual([fullPurchase.effects.source.gross, fullPurchase.effects.source.discount, fullPurchase.effects.source.net], [100, 10, 90]);
    assert.equal(fullPurchase.effects.source.supplierReference, "VENDOR-7A");
    assert.equal(f.posting.account(purchaseDiscount).balance, 0);
    assert.equal(f.posting.account(supplierBalance).balance, 0);
    assert.equal(f.posting.account(inventory).balance, 0);
    const plain = buy("return-purchase-plain", 2, 6);
    const plainPart = f.outbox.enqueue(returned("return-buy-plain-part", 7, plain, first, 1));
    const plainRest = f.outbox.enqueue(returned("return-buy-plain-rest", 7, plain, first, 1));
    const zero = buy("return-purchase-zero", 1, 18, 100);
    assert.throws(() => f.outbox.enqueue(returned("return-buy-zero-net", 7, zero, first, 1)), { code: "RETURN_POLICY_REQUIRED" });
    assert.equal(f.posting.product(first).quantity, 1000000);
    await assert.rejects(f.transport.upload(fullPurchase.envelope), { code: "MISSING_DEPENDENCY" });
    const worker = f.worker();
    assert.equal((await worker.run({ manual: true })).uploaded, 13);
    assert.equal((await f.transport.upload(fullPurchase.envelope)).replayed, true);
    for (const entry of [small, rest, fullSale, fullPurchase, plainPart, plainRest]) {
      const expected = entry.effects;
      const kind = entry.envelope.draft.type;
      const model = kind === "purchase-return.create" ? PurchaseReturn : RefundInvoice;
      const row = await model.findById(expected.source.id).lean();
      assert.equal(row.billNo, expected.source.number);
      assert.equal(row.originalInvoiceNumber, expected.source.originalNumber);
      assert.equal(row.totalAmount, expected.source.net);
      const journal = await Journal.find({ createdBy: f.tenantId, referenceId: row._id }).sort({ _id: 1 }).lean();
      assert.deepEqual(journal.map(({ sourceType, lines }) => ({ kind: sourceType, lines: lines.map(({ account, type, amount, paymentType }) =>
        ({ account: String(account), type, amount, ...(paymentType ? { paymentType } : {}) })) })), expected.journal);
      const stock = await Inventory.find({ userId: f.tenantId, invoiceId: row._id }).lean();
      assert.deepEqual(stock.map(({ productId, type, quantity, rate }) => ({ productId: String(productId), direction: type, quantity, rate })), expected.stock);
    }
    for (const id of [customerBalance, supplierBalance, cash, bank, purchaseDiscount, inventory, cogs]) {
      assert.equal(balanceValue((await Account.findById(id).lean()).balance), f.posting.account(id).balance);
    }
    for (const operation of ["sale-return", "purchase-return"]) for (const method of ["POST", "PUT", "DELETE"]) {
      const suffix = method === "POST" ? "" : "/" + fullPurchase.effects.source.id;
      const response = await fetch(`${origin}/fixture-legacy/${operation}${suffix}`, { method, headers: { Authorization: `Bearer ${f.getToken()}` } });
      assert.equal(response.status, 409);
    }
    phase7Prints.push({ invoice: f.posting.printData(rest.effects.source.id), lang: "en", pagesAtLeast: 1, heading: "Sale Return" },
      { invoice: f.posting.printData(fullPurchase.effects.source.id), lang: "ur", pagesAtLeast: 1, heading: "خرید واپسی" });
  });

  await t.test("Phase 7A renders all six financial document types offline", async () => {
    assert.equal(phase7Prints.length, 6);
    await verifyElectron("tradingInvoicePrintSmoke.js", phase7Prints);
  });

  await t.test("Phase 7A development Windows UI posts all six operations", {
    skip: !process.env.SMARTKHATA_PHASE6_WEB && "Set SMARTKHATA_PHASE6_WEB to the isolated frontend build",
  }, async (sub) => {
    const modules = [...trading, ...extraTrading];
    const f = await fixture(sub, modules, { setup: seedTrading });
    const { customer, supplier, cash, bank, expense, first, second } = f.seeded;
    const sale = f.outbox.enqueue(f.offlineDraft("phase7-ui-sale", 1, { partyId: customer, items: [{ productId: second, quantity: 3, price: 20 }] }));
    const bill = f.outbox.enqueue(f.offlineDraft("phase7-ui-purchase", 0, { partyId: supplier, items: [{ productId: first, quantity: 3, price: 10 }] }));
    const operations = [
      { path: "/receive-payments/new", tab: "Receive payment", type: "receipt.create", fields: { Customer: customer, "Payment account": cash, Amount: "10" } },
      { path: "/pay-bills/new", tab: "Pay bill", type: "pay-bill.create", tender: "bank", fields: { Supplier: supplier, "Payment account": bank, Amount: "8" } },
      { path: "/accounts", tab: "Account transfer", type: "transfer.create", fields: { "From account": cash, "To account": bank, Amount: "3" } },
      { path: "/add-expense", tab: "Expense", type: "expense.post", fields: { "Expense category": expense, "Payment account": cash, Amount: "2" } },
      { path: "/refunds/new", tab: "Sale return", type: "sale-return.create", fields: { "Original invoice": sale.effects.source.id }, quantity: "1" },
      { path: "/purchase-returns/new", tab: "Purchase return", type: "purchase-return.create", fields: { "Original invoice": bill.effects.source.id }, quantity: "1" },
    ];
    await verifyElectron("tradingDevelopmentSmoke.js", { root: f.root, rootKey: f.options.rootKey.toString("hex"), scope: f.options.scope,
      publicKey, identity: f.who, testSigningKey: signingKey, now, grant: f.grant,
      certificates: Object.fromEntries(modules.map(({ operation }, index) => [operation, f.active.ranges[index].certificate])),
      operations, assets: process.env.SMARTKHATA_PHASE6_WEB });
    assert.equal(f.outbox.status().pending, 8);
    assert.equal((await f.worker().run({ reconnect: true })).uploaded, 8);
    assert.equal(await Expense.countDocuments({ userId: f.tenantId }), 1);
    assert.equal(await RefundInvoice.countDocuments({ createdBy: f.tenantId }), 1);
    assert.equal(await PurchaseReturn.countDocuments({ createdBy: f.tenantId }), 1);
  });

  await t.test("Phase 7A actual transfer and expense survive the appropriate side of a Windows process interruption", async (sub) => {
    const modules = [...trading, ...extraTrading];
    for (const stage of ["before-commit", "after-commit"]) {
      const f = await fixture(sub, modules, { setup: seedTrading });
      const { cash, bank, expense } = f.seeded;
      const input = stage === "before-commit" ?
        f.offlineDraft("phase7-crash-transfer", 4, { fromAccountId: cash, toAccountId: bank, amount: 15 }) :
        f.offlineDraft("phase7-crash-expense", 5, { categoryId: expense, entries: [{ accountId: cash, amount: 15, tender: "cash" }] });
      const checkpoint = f.database.metadata().revision;
      await terminateTrading({ root: f.root, rootKey: f.options.rootKey.toString("hex"), scope: f.options.scope, identity: f.who, publicKey,
        testSigningKey: signingKey, now, stage, command: input });
      if (stage === "before-commit") {
        assert.equal(f.database.metadata().revision, checkpoint);
        assert.equal(f.database.readRecord(`sync-trading-invoice-${input.draft.documentId}`), undefined);
        assert.throws(() => f.outbox.list(), { code: "LOCAL_NUMBER_RECOVERY_REQUIRED" });
        assert.equal(await Journal.countDocuments({ createdBy: f.tenantId }), 0);
      } else {
        assert.ok(f.database.metadata().revision > checkpoint);
        const restored = f.open(false);
        assert.equal(restored.list()[0].commandId, input.draft.commandId);
        assert.equal(f.posting.account(cash).balance, -15);
        assert.equal((await f.worker({ outbox: restored }).run({ reconnect: true })).uploaded, 1);
        assert.equal((await Expense.findById(input.draft.documentId)).billNo, f.posting.invoice(input.draft.documentId).source.number);
      }
    }
  });

  await t.test("Phase 7A bounded transfer backlog exhausts its reserved numbers, reconnects and reconciles", async (sub) => {
    const f = await fixture(sub, [...trading, ...extraTrading], { setup: seedTrading });
    const { cash, bank } = f.seeded;
    const start = performance.now();
    let command;
    for (let i = 0; i < 100; i++) {
      command = f.offlineDraft(`phase7-batch-transfer-${i}`, 4, { fromAccountId: i % 2 ? bank : cash, toAccountId: i % 2 ? cash : bank, amount: 1 });
      f.outbox.enqueue(command);
    }
    const localMs = performance.now() - start;
    assert.throws(() => f.outbox.enqueue(f.offlineDraft("phase7-exhausted-transfer", 4, command.draft.payload)), { code: "NUMBER_RANGE_EXHAUSTED" });
    const worker = f.worker();
    outage = true;
    try { assert.equal((await worker.run({ manual: true })).uploaded, 0); }
    finally { outage = false; }
    const uploadAt = performance.now();
    worker.start();
    worker.notifyConnectivity();
    try {
      const deadline = Date.now() + 20000;
      while (f.outbox.checkpoint()?.position !== 20 && Date.now() < deadline) await delay(25);
      assert.equal(f.outbox.checkpoint()?.position, 20);
    } finally { worker.stop(); }
    const restarted = f.worker({ outbox: f.open(false) });
    for (let i = 0; i < 4; i++) assert.equal((await restarted.run({ reconnect: true })).uploaded, 20);
    assert.equal(f.outbox.checkpoint().position, 100);
    assert.equal(await Journal.countDocuments({ createdBy: f.tenantId, sourceType: "account_transfer" }), 100);
    assert.equal(balanceValue((await Account.findById(cash).lean()).balance), 0);
    assert.equal(balanceValue((await Account.findById(bank).lean()).balance), 0);
    console.log(`Phase 7A benchmark: 100 encrypted transfers ${localMs.toFixed(0)}ms; verified loopback sync after outage/restart ${(performance.now() - uploadAt).toFixed(0)}ms.`);
  });

  await t.test("Phase 7A staff permissions, unrelated tenant accounts and stale epoch fail closed", async (sub) => {
    const modules = [...trading, ...extraTrading];
    const f = await fixture(sub, modules, { setup: seedTrading, permissions: ["receive_payments.create", "receive_payments.view"] });
    const other = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const { cash, customer, supplier } = f.seeded;
    const entry = (accountId) => [{ accountId, amount: 1, tender: "cash" }];
    assert.throws(() => f.outbox.enqueue(f.offlineDraft("phase7-staff-pay-bill", 3, { partyId: supplier, entries: entry(cash), advance: true })), { code: "FORBIDDEN" });
    assert.throws(() => f.outbox.enqueue(f.offlineDraft("phase7-foreign-tender", 2, { partyId: customer, entries: entry(other.seeded.cash), advance: true })),
      { code: "FINANCIAL_STATE_UNAVAILABLE" });
    const original = f.outbox.enqueue(f.offlineDraft("phase7-stale-receipt", 2, { partyId: customer, entries: entry(cash), advance: true }));
    await authorityModels.Authority.updateOne({ _id: f.tenantId }, { $inc: { epoch: 1 } });
    await assert.rejects(f.transport.upload(original.envelope), { code: "STALE_AUTHORITY" });
    assert.equal(await ReceivePayment.countDocuments({ userId: f.tenantId }), 0);
  });

  await t.test("the actual online Sale controller preserves journals, totals and the existing counter", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    const response = await f.onlineSale();
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.equal(body.invoice.billNo, "1");
    assert.equal(body.invoice.paidAmount, 4);
    assert.equal(body.invoice.totalAmount, 11);
    assert.equal((await Account.findById(f.seeded.customerBalance).lean()).balance, 7);
    assert.equal((await Account.findById(f.seeded.cogs).lean()).balance, 7.75);
    assert.equal(await Journal.countDocuments({ createdBy: f.tenantId }), 3);
  });

  await t.test("real Trading invoice posting reconciles encrypted SQLite with authoritative Mongo invoices and journals", async (sub) => {
    let localSaveMs;
    const f = await fixture(sub, trading, { setup: seedTrading });
    const ids = f.seeded;
    const lookupAt = performance.now();
    assert.equal(f.posting.catalogue({ query: "basm" }).products[0].id, ids.first);
    const lookupMs = performance.now() - lookupAt;
    const stockAt = performance.now();
    assert.equal(f.posting.product(ids.first).quantity, 0);
    const stockMs = performance.now() - stockAt;
    const buy = f.offlineDraft("real-purchase-credit", 0, { partyId: ids.supplier, supplierReference: "SUP-601", discountPercent: 5,
      items: [{ productId: ids.first, quantity: 3.5, price: 12.68 }, { productId: ids.second, quantity: 1.25, price: 6.12 }] });
    const sell = f.offlineDraft("real-sale-partial", 1, { partyId: ids.customer, discountAmount: 1.5, paidAmount: 12,
      paymentAccountId: ids.cash, paymentType: "cash", items: [{ productId: ids.first, quantity: 1.25, price: 20 },
        { productId: ids.second, quantity: 0.5, price: 12 }] });
    const uploadAt = Date.now();
    outage = true;
    let purchase;
    let sale;
    try {
      assert.throws(() => f.outbox.enqueue(sell), { code: "FINANCIAL_INVARIANT" });
      assert.throws(() => f.outbox.enqueue(buy, () => { throw new Error("local Trading rollback"); }), /local Trading rollback/);
      assert.equal(f.posting.product(ids.first).quantity, 0);
      const saveAt = performance.now();
      purchase = f.outbox.enqueue(buy);
      sale = f.outbox.enqueue(sell);
      localSaveMs = performance.now() - saveAt;
      assert.equal(f.outbox.enqueue(buy).identityHash, purchase.identityHash);
      assert.throws(() => f.outbox.enqueue({ ...buy, draft: { ...buy.draft, payload: { ...buy.draft.payload, discountPercent: 10 } } }),
        { code: "COMMAND_IDENTITY_CONFLICT" });
      assert.deepEqual(purchase.effects.source.lines.map(({ total }) => total), [44.38, 7.65]);
      assert.deepEqual([purchase.effects.source.gross, purchase.effects.source.discount, purchase.effects.source.net], [52.03, 2.6, 49.43]);
      assert.deepEqual([sale.effects.source.gross, sale.effects.source.net, sale.effects.source.outstanding, sale.effects.source.cogs], [31, 29.5, 17.5, 18.91]);
      assert.equal(f.posting.product(ids.first).quantity, 2250000);
      assert.equal(f.posting.account(ids.customerBalance).balance, 17.5);
      assert.equal(f.posting.account(ids.supplierBalance).balance, 49.43);
      assert.equal(f.posting.account(ids.cash).balance, 12);
      assert.equal(f.posting.findInvoices("SUP-601")[0].source.id, purchase.effects.source.id);
      assert.equal(f.posting.printData(purchase.effects.source.id).state, "pending");
      assert.equal((await f.worker().run()).uploaded, 0);
    } finally { outage = false; }
    await assert.rejects(f.transport.upload(sale.envelope), { code: "MISSING_DEPENDENCY" });
    failCloud = purchase.commandId;
    try { await assert.rejects(f.transport.upload(purchase.envelope), { code: "COMMIT_UNRESOLVED" }); }
    finally { failCloud = undefined; }
    assert.equal(await Purchases.countDocuments({ userId: f.tenantId }), 0);
    assert.equal(await Journal.countDocuments({ createdBy: f.tenantId }), 0);
    cutReply = purchase.commandId;
    const recoveryAt = performance.now();
    const reopened = f.open(false);
    const restartMs = performance.now() - recoveryAt;
    const worker = f.worker({ outbox: reopened });
    await worker.run({ reconnect: true });
    assert.equal(await Purchases.countDocuments({ userId: f.tenantId }), 1);
    assert.equal(reopened.list()[0].state, "awaiting-acknowledgement");
    const replay = await Promise.all([f.transport.upload(purchase.envelope), f.transport.upload(purchase.envelope)]);
    assert.ok(replay.every(({ replayed }) => replayed));
    assert.deepEqual(replay[0].receipt, replay[1].receipt);
    const changedPayload = { ...purchase.envelope.draft.payload, discountPercent: 8 };
    await assert.rejects(f.transport.upload({ ...purchase.envelope, draft: { ...purchase.envelope.draft,
      payload: changedPayload, payloadHash: hashPayload(changedPayload) } }), { code: "COMMAND_IDENTITY_CONFLICT" });
    await assert.rejects(f.transport.upload({ ...purchase.envelope, draft: { ...purchase.envelope.draft,
      commandId: "duplicated-final-purchase-number", localSequence: 1000, documentId: String(new mongoose.Types.ObjectId()) } }), { code: "DUPLICATE_NUMBER" });
    const repeated = await worker.run({ manual: true });
    assert.equal(repeated.uploaded, 2);
    assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), 1);
    assert.equal(await Purchases.countDocuments({ userId: f.tenantId }), 1);
    const purchaseRow = await Purchases.findById(purchase.effects.source.id).lean();
    assert.equal(purchaseRow.billNo, "SUP-601");
    assert.equal(purchaseRow.internalDocumentNumber, purchase.effects.source.number);
    assert.equal((await Sales.findById(sale.effects.source.id)).billNo, sale.effects.source.number);
    for (const entry of [purchase, sale]) {
      const cloudJournals = await Journal.find({ createdBy: f.tenantId, referenceId: entry.effects.source.id }).sort({ _id: 1 }).lean();
      assert.deepEqual(cloudJournals.map(({ sourceType, lines }) => ({ kind: sourceType, lines: lines.map(({ account, type, amount, paymentType }) =>
        ({ account: String(account), type, amount, ...(paymentType ? { paymentType } : {}) })) })), entry.effects.journal);
      const movements = await Inventory.find({ userId: f.tenantId, invoiceId: entry.effects.source.id }).sort({ _id: 1 }).lean();
      assert.deepEqual(movements.map(({ productId, type, quantity, rate }) => ({ productId: String(productId), direction: type, quantity, rate })), entry.effects.stock);
    }
    for (const id of [ids.customerBalance, ids.supplierBalance, ids.cash, ids.inventory, ids.cogs, ids.sales]) {
      assert.equal(balanceValue((await Account.findById(id).lean()).balance), f.posting.account(id).balance);
    }
    assert.equal((await getMultipleProductsStock([ids.first], f.tenantId))[ids.first], 2.25);
    assert.equal((await Product.findById(ids.first)).unitCost, 12.68);
    assert.equal(reopened.readProjection("trading", sale.effects.source.id).number, sale.effects.source.number);
    await assert.rejects(f.transport.tradingStart(f.who.epoch), { code: "WRITER_BASELINE_UNAVAILABLE" });
    const readSession = await mongoose.startSession();
    try {
      const { projections } = await readSession.withTransaction(() => tradingOfflineSnapshot(f.tenantId,
        ["stock", "sales", "purchases", "cash", "receivables", "payables"], now, readSession));
      assert.equal(projections.products.find(({ id }) => id === ids.first).quantity, 2.25);
      assert.equal(projections.products.find(({ id }) => id === ids.first).purchaseRate, undefined);
      assert.equal(projections.sales[0].reference, sale.effects.source.number);
      assert.equal(projections.purchases[0].total, undefined);
      assert.equal(projections.cash.find(({ id }) => id === ids.cash).closing, 12);
      assert.equal(balanceValue(projections.receivables[0].balance), 17.5);
      assert.equal(balanceValue(projections.payables[0].balance), 49.43);
    } finally { await readSession.endSession(); }
    const beforeChange = await f.transport.baseline();
    const buyAgain = f.offlineDraft("real-purchase-cash", 0, { partyId: ids.supplier, supplierReference: "sup-601", discountAmount: 1,
      paidAmount: 7, paymentType: "bank", paymentAccountId: ids.bank, items: [{ productId: ids.first, quantity: 1, price: 8 }] });
    const bankBuy = f.outbox.enqueue(buyAgain);
    assert.deepEqual(f.posting.invoice(bankBuy.effects.source.id).warnings, ["PURCHASE_SUPPLIER_REFERENCE_REPEATED"]);
    reopened.apply(beforeChange, "financial-baseline");
    assert.equal(f.posting.invoice(bankBuy.effects.source.id).state, "pending");
    const cashSale = f.outbox.enqueue(f.offlineDraft("real-sale-cash", 1, { partyId: ids.customer, paidAmount: 20,
      paymentAccountId: ids.cash, paymentType: "cash", items: [{ productId: ids.first, quantity: 1, price: 20 }] }));
    assert.equal((await worker.run({ manual: true })).uploaded, 2);
    assert.equal(f.posting.invoice(cashSale.effects.source.id).state, "resolved");
    assert.equal((await Account.findById(ids.bank).lean()).balance, -7);
    const longPurchase = f.outbox.enqueue(f.offlineDraft("real-purchase-multipage", 0, { partyId: ids.supplier, supplierReference: "SUP-LONG-9",
      items: Array.from({ length: 80 }, () => ({ productId: ids.second, quantity: 0.25, price: 10 })) }));
    await verifyElectron("tradingInvoicePrintSmoke.js", [
      { invoice: f.posting.printData(longPurchase.effects.source.id), lang: "en", pagesAtLeast: 2 },
      { invoice: f.posting.printData(sale.effects.source.id), lang: "ur", pagesAtLeast: 1 },
    ]);
    assert.equal(await Purchases.countDocuments({ userId: f.tenantId }), 2);
    assert.equal((await worker.run({ manual: true })).uploaded, 1);
    assert.equal(await Purchases.countDocuments({ userId: f.tenantId }), 3);
    let salesCount = 2;
    if (process.env.SMARTKHATA_PHASE6_WEB) {
      await verifyElectron("tradingDevelopmentSmoke.js", { root: f.root, rootKey: f.options.rootKey.toString("hex"), scope: f.options.scope,
        publicKey, identity: f.who, testSigningKey: signingKey, now, grant: f.grant,
        certificates: Object.fromEntries(trading.map(({ operation }, index) => [operation, f.active.ranges[index].certificate])),
        assets: process.env.SMARTKHATA_PHASE6_WEB,
        operations: [
          { path: "/create-sale", tab: "Sale invoice", type: "sale.create", fields: { Customer: ids.customer, Product: ids.second, Quantity: "0.5", Rate: "12" } },
          { path: "/purchase-invoice", tab: "Purchase invoice", type: "purchase.create", fields: { Supplier: ids.supplier, Product: ids.first,
            Quantity: "0.25", Rate: "10", "Supplier reference": "P-GUI-8" } },
        ] });
      assert.equal((await worker.run({ manual: true })).uploaded, 2);
      const purchaseFromScreen = await Purchases.findOne({ userId: f.tenantId, billNo: "P-GUI-8" }).lean();
      assert.equal(purchaseFromScreen.grandTotal, 2.5);
      salesCount++;
    }
    const mismatch = f.outbox.enqueue(f.offlineDraft("real-sale-mismatch", 1, { partyId: ids.customer,
      items: [{ productId: ids.second, quantity: 1, price: 12 }] }));
    await assert.rejects(f.transport.upload({ ...mismatch.envelope, effectsHash: hashPayload(null) }), { code: "EFFECTS_MISMATCH" });
    const tampered = { ...f.transport, upload: (body, signal) => f.transport.upload({ ...body, effectsHash: hashPayload(null) }, signal) };
    assert.equal((await f.worker({ transport: tampered }).run({ manual: true })).uploaded, 0);
    assert.equal(f.posting.invoice(mismatch.effects.source.id).state, "quarantined");
    assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), salesCount);
    assert.equal((await f.onlineSale()).status, 409);
    const session = await mongoose.startSession();
    try { await assert.rejects(session.withTransaction(() => fenceCloudFinancialWrite(f.tenantId, "trading.sale.create", session)), { code: "AUTHORITY_CONFLICT" }); }
    finally { await session.endSession(); }
    console.log(`Real Trading fixture: two SQLite saves ${localSaveMs.toFixed(1)}ms; product lookup ${lookupMs.toFixed(1)}ms; stock query ${stockMs.toFixed(1)}ms; writer reopen ${restartMs.toFixed(1)}ms; failure and sync scenarios ${Date.now() - uploadAt}ms.`);
  });

  await t.test("real Trading staff, tenant, grant, installation and accounting period restrictions", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading, permissions: ["sales.create", "sales.view"] });
    const ids = f.seeded;
    assert.deepEqual(f.posting.catalogue().paymentAccounts, []);
    const credit = { partyId: ids.customer, items: [{ productId: ids.second, quantity: 1, price: 12 }] };
    assert.throws(() => f.outbox.enqueue(f.offlineDraft("unauthorized-cash", 1, { ...credit, paidAmount: 12,
      paymentType: "cash", paymentAccountId: ids.cash })), { code: "FORBIDDEN" });
    assert.throws(() => f.outbox.enqueue(f.offlineDraft("unauthorized-purchase", 0, { ...credit, partyId: ids.supplier })), { code: "FORBIDDEN" });
    const other = await fixture(sub, trading, { setup: seedTrading, onlineOnly: true });
    assert.throws(() => f.outbox.enqueue(f.offlineDraft("foreign-stock", 1, { ...credit,
      items: [{ productId: other.seeded.second, quantity: 1, price: 12 }] })), { code: "FINANCIAL_STATE_UNAVAILABLE" });
    const sale = f.outbox.enqueue(f.offlineDraft("eligible-credit", 1, credit));
    const session = await mongoose.startSession();
    try {
      const [authorizedResult, periodResult] = await Promise.allSettled([f.transport.upload(sale.envelope), session.withTransaction(async () => {
        await touchCloudAuthority(f.tenantId, session, { provisioned: true });
        await PeriodLock.create([{ userId: f.tenantId, year: 2026, month: 10 }], { session });
      })]);
      assert.equal(authorizedResult.status, "fulfilled");
      assert.equal(periodResult.reason.code, "AUTHORITY_CONFLICT");
    } finally { await session.endSession(); }
    const expired = f.outbox.enqueue(f.offlineDraft("expired-credit", 1, credit));
    now += expiryWindow + 1;
    await assert.rejects(f.transport.upload(expired.envelope), { code: "ISSUANCE_UNVERIFIED" });
    await authorityModels.Authority.updateOne({ _id: f.tenantId }, { $inc: { epoch: 1 } });
    await assert.rejects(f.transport.upload(expired.envelope), { code: "STALE_AUTHORITY" });
    await Device.updateOne({ _id: f.client._id }, { $set: { "offlineRead.status": "revoked" } });
    await assert.rejects(f.transport.upload(expired.envelope), { code: "DEVICE_REVOKED" });
  });

  await t.test("actual Trading rollback and restart after forced Windows process termination", async (sub) => {
    for (const stage of ["before-commit", "after-commit"]) {
      const f = await fixture(sub, trading, { setup: seedTrading });
      const recoveryKey = generateRecoveryKey();
      const backup = f.database.createBackup(path.join(f.root, "backup"), recoveryKey);
      const stock = f.seeded.second;
      const command = f.offlineDraft(`crash-${stage}`, 1, { partyId: f.seeded.customer, items: [{ productId: stock, quantity: 1.5, price: 12 }] });
      const revision = f.database.metadata().revision;
      await terminateTrading({ root: f.root, rootKey: f.options.rootKey.toString("hex"), scope: f.options.scope, identity: f.who, publicKey,
        testSigningKey: signingKey, now, stage, command });
      try {
        assert.equal(inspectProtectedBackup(backup.directory, { scope: f.options.scope, recoveryKey, recordId: "sync-q-1" }).content, undefined);
        assert.throws(() => openProtectedDatabase(backup.directory, f.options), { code: "LOCAL_BACKUP_READ_ONLY" });
      } finally { recoveryKey.fill(0); }
      if (stage === "before-commit") {
        assert.equal(f.database.metadata().revision, revision);
        assert.equal(f.database.readRecord(`sync-trading-invoice-${command.draft.documentId}`), undefined);
        assert.throws(() => f.outbox.list(), { code: "LOCAL_NUMBER_RECOVERY_REQUIRED" });
        assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), 0);
      } else {
        assert.ok(f.database.metadata().revision > revision);
        const restartAt = performance.now();
        const reopened = f.open(false);
        const invoice = f.posting.invoice(command.draft.documentId);
        assert.equal(invoice.state, "pending");
        assert.equal(invoice.source.number, "DEV-S-000001");
        assert.equal(f.posting.product(stock).quantity, 8500000);
        console.log(`Trading restart after forced termination: ${(performance.now() - restartAt).toFixed(1)}ms to inspect pending invoice and stock.`);
        assert.equal((await f.worker({ outbox: reopened }).run({ reconnect: true })).uploaded, 1);
        assert.equal((await Sales.findById(invoice.source.id).lean()).billNo, invoice.source.number);
      }
    }
  });

  await t.test("actual Trading bounded queue, repeated outages and exhausted final purchase numbers", async (sub) => {
    const f = await fixture(sub, trading, { setup: seedTrading });
    const started = performance.now();
    const purchase = { partyId: f.seeded.supplier, items: [{ productId: f.seeded.first, quantity: 0.1, price: 10 }] };
    const sale = { partyId: f.seeded.customer, items: [{ productId: f.seeded.first, quantity: 0.25, price: 12 }] };
    for (let index = 0; index < 100; index++) {
      const initial = index < 2 ? { paidAmount: index === 0 ? 1 : 0.5, paymentType: "cash", paymentAccountId: f.seeded.cash } : {};
      f.outbox.enqueue(f.offlineDraft(`queue-purchase-${index}`, 0, { ...purchase, ...initial }));
    }
    assert.throws(() => f.outbox.enqueue(f.offlineDraft("exhausted-purchase", 0, purchase)), { code: "NUMBER_RANGE_EXHAUSTED" });
    for (let index = 0; index < 20; index++) f.outbox.enqueue(f.offlineDraft(`queue-sale-${index}`, 1, sale));
    assert.equal(f.posting.product(f.seeded.first).quantity, 5000000);
    const saveMs = performance.now() - started;
    const uploadAt = performance.now();
    let worker = f.worker();
    for (let batch = 0; batch < 6; batch++) {
      if (batch % 2 === 0) {
        outage = true;
        try { assert.equal((await worker.run({ manual: true })).uploaded, 0); } finally { outage = false; }
        worker = f.worker({ outbox: f.open(false) });
      }
      if (batch === 0) {
        worker.start();
        worker.notifyConnectivity();
        try {
          const deadline = Date.now() + 10000;
          while (f.outbox.checkpoint()?.position !== 20 && Date.now() < deadline) await delay(25);
          assert.equal(f.outbox.checkpoint()?.position, 20);
          assert.equal(f.outbox.status().accepted, 20);
        } finally { worker.stop(); }
      } else assert.equal((await worker.run({ reconnect: true })).uploaded, 20);
    }
    assert.equal(f.outbox.checkpoint().position, 120);
    assert.equal(f.outbox.status().accepted, 120);
    assert.equal(await Purchases.countDocuments({ userId: f.tenantId }), 100);
    assert.equal(await Sales.countDocuments({ createdBy: f.tenantId }), 20);
    assert.equal(balanceValue((await Account.findById(f.seeded.supplierBalance).lean()).balance), 98.5);
    assert.equal(balanceValue((await Account.findById(f.seeded.cash).lean()).balance), -1.5);
    assert.equal(balanceValue((await Account.findById(f.seeded.customerBalance).lean()).balance), 60);
    console.log(`Actual Trading queue: 120 local invoices ${saveMs.toFixed(0)}ms; bounded HTTP sync with three outages and reopens ${(performance.now() - uploadAt).toFixed(0)}ms.`);
  });

  await t.test("atomic local outbox, online rollout disabled, cloud rollback, lost ack and duplicate HTTP delivery", async (sub) => {
    const f = await fixture(sub);
    assert.throws(() => f.enqueue("rollback", { hook: () => { throw new Error("local before commit"); } }), /local before commit/);
    assert.equal(f.database.metadata().revision, 0);
    assert.equal(f.outbox.status().pending, 0);
    assert.throws(() => f.enqueue("cycle-a", { dependencies: ["cycle-b"] }), { code: "INVALID_DEPENDENCY_GRAPH" });
    assert.equal(f.database.metadata().revision, 0);
    const entry = f.enqueue("lost-ack");
    assert.equal(entry.sequence, 1);
    assert.match(entry.envelope.printedNumber, /000001$/);
    assert.equal(f.open(false).list()[0].commandId, "lost-ack");
    failCloud = "lost-ack";
    const worker = f.worker();
    assert.equal((await worker.run()).code, "COMMIT_UNRESOLVED");
    assert.equal(await syncModels.Document.countDocuments({ tenantId: f.tenantId }), 0);
    assert.equal(await syncModels.Consumed.countDocuments({ tenantId: f.tenantId }), 0);
    assert.equal(await syncModels.Effects.countDocuments({ tenantId: f.tenantId }), 0);
    failCloud = undefined;
    cutReply = "lost-ack";
    assert.equal((await worker.run({ manual: true })).uploaded, 0);
    assert.equal(f.outbox.list()[0].state, "awaiting-acknowledgement");
    assert.equal(await syncModels.Effects.countDocuments({ tenantId: f.tenantId }), 1);
    assert.equal((await worker.run({ reconnect: true })).uploaded, 1);
    const repeated = await Promise.all([f.transport.upload(entry.envelope), f.transport.upload(entry.envelope)]);
    assert.ok(repeated.every((reply) => reply.replayed));
    assert.deepEqual(repeated[0].receipt, repeated[1].receipt);
    assert.equal(await syncModels.Stock.countDocuments({ tenantId: f.tenantId }), 1);
    const changed = { ...entry.envelope, draft: { ...entry.envelope.draft, payload: { ...entry.envelope.draft.payload, amount: 101 } } };
    changed.draft.payloadHash = hashPayload(changed.draft.payload);
    await assert.rejects(f.transport.upload(changed), { code: "COMMAND_IDENTITY_CONFLICT" });
    const duplicate = { ...entry.envelope, draft: { ...entry.envelope.draft, commandId: "second", documentId: "second", localSequence: 2 } };
    await assert.rejects(f.transport.upload(duplicate), { code: "DUPLICATE_NUMBER" });
    assert.equal(await syncModels.Conflict.countDocuments({ tenantId: f.tenantId, code: "COMMAND_IDENTITY_CONFLICT" }), 1);
    assert.equal(f.outbox.status().accepted, 1);
    const fresh = f.enqueue("fresh-concurrent");
    const pair = await Promise.all([f.transport.upload(fresh.envelope), f.transport.upload(fresh.envelope)]);
    assert.equal(pair.filter((result) => result.replayed).length, 1);
    assert.deepEqual(pair[0].receipt, pair[1].receipt);
    const fixtureEffects = await syncModels.Effects.findOne({ tenantId: f.tenantId, commandId: "fresh-concurrent" }).lean();
    assert.deepEqual(fixtureEffects.journal, fresh.effects.journal);
    assert.deepEqual(fixtureEffects.inventory, fresh.effects.stock);
    assert.deepEqual(fixtureEffects.payments, fresh.effects.payments);
    assert.deepEqual(fixtureEffects.accounts, fresh.effects.account);
    assert.deepEqual(fixtureEffects.parties, fresh.effects.party);
    assert.equal(createOfflinePolicy({ enabled: true }).assess({}, "trading", "purchase.create").allowed, false);
  });

  await t.test("unsupported command and scope, stale allocation, effects mismatch and append-only review", async (sub) => {
    const f = await fixture(sub);
    const original = f.enqueue("verify-conflicts");
    const { envelope } = original;
    await assert.rejects(f.transport.upload({ ...envelope, draft: { ...envelope.draft, protocolVersion: 2 } }), { code: "UNSUPPORTED_VERSION" });
    await assert.rejects(f.transport.upload({ ...envelope, draft: { ...envelope.draft, schemaVersion: 2 } }), { code: "UNSUPPORTED_VERSION" });
    await assert.rejects(f.transport.upload({ ...envelope, draft: { ...envelope.draft, ruleVersion: "changed-rule" } }), { code: "UNSUPPORTED_RULE" });
    await assert.rejects(f.transport.upload({ ...envelope, draft: { ...envelope.draft, module: scopes[1].module,
      type: scopes[1].operation, ruleVersion: scopes[1].ruleVersion } }), { code: "FORBIDDEN" });
    await assert.rejects(f.transport.upload({ ...envelope, allocation: "stale-certificate" }), { code: "STALE_NUMBER_ALLOCATION" });
    await assert.rejects(f.transport.upload({ ...envelope, draft: { ...envelope.draft,
      expectedVersions: [{ recordId: envelope.draft.payload.stockId, version: 9 }] } }), { code: "VERSION_CONFLICT" });
    const alteredTransport = { ...f.transport, upload: (body, signal) => f.transport.upload({ ...body, effectsHash: hashPayload({ mismatch: true }) }, signal) };
    assert.equal((await f.worker({ transport: alteredTransport }).run()).uploaded, 0);
    const [conflict] = f.outbox.list();
    assert.equal(conflict.state, "quarantined");
    assert.equal(conflict.response.code, "EFFECTS_MISMATCH");
    assert.deepEqual(conflict.envelope, envelope);
    assert.deepEqual(conflict.effects, original.effects);
    assert.equal(await syncModels.Inbox.countDocuments({ tenantId: f.tenantId }), 0);
    const report = chunkSignature("financial-conflict-review", { commandId: original.commandId, identityHash: original.identityHash,
      reviewId: "fixture-review", decision: "retained" }, { tenantId: f.tenantId, actorId: f.who.actorId, deviceId: f.who.clientDeviceId,
      installationId: f.who.installationId, generation: f.who.installationGeneration }, offlineSigner(signingKey));
    f.outbox.recordReview(report);
    f.outbox.recordReview(report);
    assert.deepEqual(f.outbox.list()[0].history, [report.data]);
    assert.equal(f.outbox.list()[0].state, "quarantined");
  });

  await t.test("failed dependency quarantines descendants, independent commands continue and stale grants are withheld", async (sub) => {
    const f = await fixture(sub);
    const bad = f.enqueue("insufficient-stock", { quantity: -1 });
    f.enqueue("child", { dependencies: ["insufficient-stock"] });
    f.enqueue("independent");
    assert.equal((await f.worker().run()).uploaded, 1);
    assert.deepEqual(f.outbox.list().map(({ state, lastError }) => [state, lastError]),
      [["quarantined", "FINANCIAL_INVARIANT"], ["quarantined", "FAILED_DEPENDENCY"], ["accepted", null]]);
    assert.equal(f.outbox.list()[0].envelope.effectsHash, bad.envelope.effectsHash);
    assert.throws(() => f.outbox.seal(), { code: "DRAIN_UNVERIFIED" });
    const fresh = f.enqueue("expired");
    now += expiryWindow + 1;
    await assert.rejects(f.transport.upload(fresh.envelope), { code: "ISSUANCE_UNVERIFIED" });
    await authorityModels.Authority.updateOne({ _id: f.tenantId }, { $inc: { epoch: 1 } });
    await assert.rejects(f.transport.upload(fresh.envelope), { code: "STALE_AUTHORITY" });
    await Device.updateOne({ _id: f.client._id }, { $set: { "offlineRead.status": "revoked" } });
    await assert.rejects(f.transport.upload(fresh.envelope), { code: "DEVICE_REVOKED" });
  });

  await t.test("causal order, atomic feed, duplicates, tombstone, permission change and rebaseline preserve pending work", async (sub) => {
    const f = await fixture(sub, [scopes[0], scopes[1]]);
    f.outbox.apply(await f.transport.baseline(), "financial-baseline");
    const first = f.enqueue("first", { stockId: "shared-stock" });
    const child = f.enqueue("child", { stockId: "shared-stock", version: 1, dependencies: ["first"], tombstone: true });
    f.enqueue("travel", { m: 1 });
    await assert.rejects(f.transport.upload(child.envelope), { code: "MISSING_DEPENDENCY" });
    const receipt = await f.transport.upload(first.envelope);
    const sent = f.outbox.claim(1);
    assert.equal(sent.state, "sending");
    f.outbox.acknowledge(1, receipt.receipt);
    assert.equal(await f.worker().run().then((result) => result.uploaded), 2);
    const head = f.outbox.checkpoint();
    assert.equal(head.position, 3);
    assert.equal(f.outbox.readProjection("trading", "document-child"), undefined);
    assert.equal(f.outbox.list()[0].state, "resolved");
    const independent = f.enqueue("pull-rollback");
    await f.transport.upload(independent.envelope);
    const changes = await f.transport.feed(head.cursor);
    assert.equal(changes.data.groups[0].changes.length, 2);
    assert.throws(() => f.outbox.apply(changes, "financial-feed", () => { throw new Error("pull interrupted"); }), /pull interrupted/);
    assert.equal(f.outbox.checkpoint().position, 3);
    assert.equal(f.outbox.readProjection("trading", "document-pull-rollback"), undefined);
    assert.equal(f.outbox.readProjection("trading", "document-pull-rollback", "posting-summary"), undefined);
    f.outbox.apply(changes, "financial-feed");
    f.outbox.apply(changes, "financial-feed");
    assert.equal(f.outbox.checkpoint().position, 4);
    assert.ok(f.outbox.readProjection("trading", "document-pull-rollback"));
    assert.deepEqual(f.outbox.readProjection("trading", "document-pull-rollback", "posting-summary"), { stockVersion: 1, journalLines: 4, paymentCount: 1 });
    const staff = await fixture(sub, [], { existingOwner: f.owner, permissions: ["purchases.view"] });
    const restricted = await staff.transport.baseline();
    assert.ok(restricted.data.records.length > 0);
    assert.ok(restricted.data.records.every(({ module }) => module === "trading"));
    await assert.rejects(staff.transport.feed(head.cursor), { code: "CURSOR_REBASELINE" });
    await assert.rejects(staff.transport.upload(first.envelope), { code: "INVALID_GRANT" });
    const other = await fixture(sub);
    assert.deepEqual((await other.transport.baseline()).data.records, []);
    await assert.rejects(other.transport.feed(head.cursor), { code: "CURSOR_REBASELINE" });
    const older = await f.transport.baseline();
    now += 1000;
    await Device.updateOne({ _id: f.client._id }, { $set: { "offlineRead.features": [] } });
    await assert.rejects(f.transport.feed(f.outbox.checkpoint().cursor), { code: "SYNC_PERMISSION_CHANGED" });
    f.outbox.suspendProjection();
    assert.equal(f.outbox.readProjection("trading", "document-pull-rollback"), undefined);
    f.outbox.apply(await f.transport.baseline(), "financial-baseline");
    assert.throws(() => f.outbox.apply(older, "financial-baseline"), { code: "CURSOR_REBASELINE" });
    now += 8 * 86400000;
    await assert.rejects(f.transport.feed(f.outbox.checkpoint().cursor), { code: "CURSOR_REBASELINE" });
    f.outbox.apply(await f.transport.baseline(), "financial-baseline");
    assert.equal(f.outbox.list().at(-1).commandId, "pull-rollback");
    assert.equal(f.outbox.list().at(-1).state, "pending");
  });

  await t.test("temporary outage and restart, automatic/manual retries, sealed receipts and synthetic surrender", async (sub) => {
    const f = await fixture(sub);
    f.enqueue("recover");
    f.outbox.claim(1);
    const reopened = f.open(false);
    const worker = f.worker({ outbox: reopened, timeout: 5000 });
    outage = true;
    const failed = await worker.run();
    assert.equal(failed.code, "API_UNAVAILABLE");
    assert.equal(reopened.list()[0].state, "awaiting-acknowledgement");
    outage = false;
    delayRequest = true;
    const short = f.worker({ outbox: reopened, timeout: 65 });
    await short.run({ manual: true });
    assert.ok(["awaiting-acknowledgement", "retry-scheduled"].includes(reopened.list()[0].state));
    delayRequest = false;
    now += 1000;
    worker.start();
    worker.notifyConnectivity();
    try {
      const start = Date.now();
      while ((!reopened.status().accepted || reopened.checkpoint()?.position !== 1) && Date.now() - start < 7000) await delay(30);
      assert.equal(reopened.status().accepted, 1);
      assert.equal(reopened.checkpoint().position, 1);
    } finally { worker.stop(); }
    assert.match(describeFinancialSync(worker.status(), "ur").message, /رسید/);
    const sealed = reopened.seal();
    const frozen = await authority.step(f.ownerRequest(), "freeze", { version: f.active.version });
    const draining = await authority.step(f.ownerRequest(), "drain", { version: frozen.version });
    await assert.rejects(f.transport.drain({ ...sealed, finalSequence: 0, pending: 0 }), { code: "DRAIN_UNVERIFIED" });
    const proof = await f.transport.drain(sealed);
    assert.equal(proof.data.serverReceiptThrough, 1);
    const pending = await authority.step(f.ownerRequest(), "verifyDrain", { version: draining.version });
    const surrendered = await authority.step(f.ownerRequest(), "surrender", { version: pending.version,
      challenge: pending.challenge, proof: f.proof(pending.challenge) });
    assert.equal(surrendered.epoch, f.active.epoch + 1);
    await assert.rejects(f.transport.upload({ ...reopened.list()[0].envelope, printedNumber: "changed" }), { code: "COMMAND_IDENTITY_CONFLICT" });
    assert.equal((await f.transport.upload(reopened.list()[0].envelope)).replayed, true);
  });

  await t.test("encrypted backup carries pending commands and large queues retain work during intermittent networking", async (sub) => {
    const f = await fixture(sub, scopes);
    const volume = 240;
    const entered = Date.now();
    for (let i = 0; i < volume; i++) f.enqueue(`batch-${i}`, { m: i % scopes.length });
    const enqueueMs = Date.now() - entered;
    const recoveryKey = generateRecoveryKey();
    sub.after(() => recoveryKey.fill(0));
    const backup = f.database.createBackup(path.join(f.root, "backup"), recoveryKey);
    const recover = (start) => inspectFinancialRecovery({ directory: backup.directory, scope: f.options.scope, recoveryKey,
      identity: f.who, publicKey, transport: f.transport, start });
    const record = inspectProtectedBackup(backup.directory, { scope: f.options.scope, recoveryKey, recordId: "sync-q-1" });
    assert.equal(JSON.parse(record.content).commandId, "batch-0");
    assert.equal(fs.readFileSync(path.join(backup.directory, "protected.sqlite")).includes("batch-0"), false);
    assert.throws(() => openProtectedDatabase(backup.directory, f.options), { code: "LOCAL_BACKUP_READ_ONLY" });
    cutRecovery = true;
    const initial = await recover();
    assert.equal(cutRecovery, false);
    assert.equal(initial.mode, "recovery-only");
    assert.equal(initial.currentEpoch, f.who.epoch);
    assert.equal(initial.next, 51);
    assert.ok(initial.entries.every((entry) => entry.result === "unconfirmed"));
    let worker = f.worker();
    const uploadAt = Date.now();
    outage = true;
    try { assert.equal((await worker.run()).uploaded, 0); } finally { outage = false; }
    assert.equal(f.outbox.status().pending, volume);
    const [busy1, busy2] = await Promise.all([worker.run({ reconnect: true }), f.worker().run({ reconnect: true })]);
    assert.equal([busy1, busy2].filter(({ busy }) => busy).length, 1);
    for (let i = 0; i < 16 && f.outbox.status().pending; i++) {
      if (i === 2 || i === 6) {
        outage = true;
        try { assert.equal((await worker.run()).uploaded, 0); } finally { outage = false; }
        worker = f.worker({ outbox: f.open(false) });
      }
      assert.ok((await worker.run({ manual: true })).uploaded <= 20);
    }
    assert.equal(f.outbox.status().accepted, volume);
    assert.equal(f.outbox.checkpoint().position, volume);
    assert.equal(await syncModels.Effects.countDocuments({ tenantId: f.tenantId }), volume);
    assert.match(f.outbox.list()[1].envelope.printedNumber, /TEST-travel/);
    console.log(`Synthetic sync baseline: ${volume} encrypted enqueues ${enqueueMs}ms; verified HTTP batches after repeated outages ${Date.now() - uploadAt}ms.`);
    await authorityModels.Authority.updateOne({ _id: f.tenantId }, { $inc: { epoch: 1 } });
    const outdated = await recover();
    assert.equal(outdated.mode, "recovery-only");
    assert.equal(outdated.currentEpoch, f.who.epoch + 1);
    assert.ok(outdated.entries.every((entry) => entry.state === "pending" && entry.result === "receipt-verified"));
    const last = await recover(201);
    assert.equal(last.next, null);
    assert.equal(last.entries.length, 40);
    assert.ok(last.entries.every((entry) => entry.result === "receipt-verified"));
    assert.equal(await syncModels.Effects.countDocuments({ tenantId: f.tenantId }), volume);
  });
});
