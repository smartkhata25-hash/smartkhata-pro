const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const test = require("node:test");
const mongoose = require("mongoose");
const parityFixtures = require("./purchaseParityFixtures");

const binary = process.env.PURCHASE_TEST_MONGOD;

async function startTestReplica(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "smartkhata-purchase-test-"));
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  const mongod = spawn(binary, [
    "--dbpath", dir, "--port", String(port), "--bind_ip", "127.0.0.1",
    "--replSet", "purchaseTest", "--logpath", path.join(dir, "mongod.log"),
  ], { windowsHide: true, stdio: "ignore" });
  let launchError;
  const stopped = new Promise((resolve) => {
    mongod.once("error", (error) => { launchError = error; resolve(); });
    mongod.once("exit", (code) => { launchError = new Error("mongod exit " + code); resolve(); });
  });
  t.after(async () => {
    await mongoose.disconnect();
    mongod.kill();
    await stopped;
    const relative = path.relative(os.tmpdir(), dir);
    assert.match(relative, /^smartkhata-purchase-test-[^/\\]+$/);
    await fs.rm(dir, { recursive: true, force: true });
  });

  const uri = `mongodb://127.0.0.1:${port}/smartkhata_purchase_test?directConnection=true`;
  const bootstrap = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 500 });
  try {
    for (let attempt = 0;; attempt++) {
      if (launchError) throw launchError;
      try {
        await bootstrap.connect();
        break;
      } catch (error) {
        if (attempt === 19) throw error;
        await delay(200);
      }
    }
    await bootstrap.db("admin").command({
      replSetInitiate: { _id: "purchaseTest", members: [{ _id: 0, host: `127.0.0.1:${port}` }] },
    });
    for (let attempt = 0;; attempt++) {
      if ((await bootstrap.db("admin").command({ hello: 1 })).isWritablePrimary) break;
      if (attempt === 59) throw new Error("Test replica set did not elect a primary");
      await delay(200);
    }
  } finally {
    await bootstrap.close();
  }
  await mongoose.connect(uri + "&replicaSet=purchaseTest", { serverSelectionTimeoutMS: 3000 });
}

test("Purchase create on isolated MongoDB replica set through the authenticated API", {
  skip: !binary && "Set PURCHASE_TEST_MONGOD to a local MongoDB executable",
}, async (t) => {
  await startTestReplica(t);
  const express = require("express");
  const jwt = require("jsonwebtoken");
  const User = require("../models/User");
  const Account = require("../models/Account");
  const Supplier = require("../models/Supplier");
  const Party = require("../models/Party");
  const Product = require("../models/Product");
  const Invoice = require("../models/PurchaseInvoice");
  const Inventory = require("../models/InventoryTransaction");
  const Journal = require("../models/JournalEntry");
  const PeriodLock = require("../models/PeriodLock");
  const ActivityLog = require("../models/ActivityLog");
  const { getSupplierBalanceFromJournal } = require("../utils/balanceHelper");
  const routes = require("../routes/purchaseInvoiceRoutes");
  process.env.JWT_SECRET = randomUUID();
  const app = express();
  app.use(express.json());
  app.use("/purchases", routes);
  app.use("/supplier-ledger", require("../routes/supplierLedgerRoutes"));
  app.use("/returns", require("../routes/purchaseRefundRoutes"));
  app.use("/inventory", require("../routes/inventoryTransactionRoutes"));
  app.use("/pay-bill", require("../routes/payBillRoutes"));
  app.use(require("../routes/stockValueRoutes"));
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).init()));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const makeUser = (attrs = {}) => User.create({
    name: "Purchase Test", email: randomUUID() + "@example.test",
    password: "test-only", enabledModules: { trading: true }, ...attrs,
  });
  async function fixture() {
    const owner = await makeUser();
    const userId = owner._id;
    const newAccount = (code, type, normalBalance, category) =>
      Account.create({ userId, name: code, code, type, normalBalance, category });
    const [inventory, opening, cash, payable, product, secondProduct] = await Promise.all([
      newAccount("INVENTORY", "Asset", "debit", "inventory"),
      newAccount("OPENING_BALANCE", "Equity", "credit", "other"),
      newAccount("CASH", "Asset", "debit", "cash"),
      newAccount("SUP", "Liability", "credit", "supplier"),
      Product.create({ userId, name: "Yarn", unitCost: 2, salePrice: 4 }),
      Product.create({ userId, name: "Cloth", unitCost: 3, salePrice: 6 }),
    ]);
    const supplier = await Supplier.create({ userId, name: "Vendor", account: payable._id });
    const body = {
      billNo: "SUP-01", invoiceDate: "2026-10-21", invoiceTime: "14:15",
      supplierName: supplier.name, supplierId: String(supplier._id),
      totalAmount: 100, grandTotal: 100, paidAmount: 0, paymentType: "credit",
      items: [{ productId: String(product._id), quantity: 2, price: 50, salePrice: 55, total: 100 }],
    };
    return { owner, userId, supplier, payable, inventory, opening, cash, product, secondProduct, body };
  }

  async function post(user, body, key = randomUUID(), { multipart = false, attachment } = {}) {
    const headers = { Authorization: "Bearer " + jwt.sign({ id: user._id }, process.env.JWT_SECRET) };
    if (key) headers["Idempotency-Key"] = key;
    let payload = JSON.stringify(body);
    if (multipart) {
      payload = new FormData();
      for (const [name, value] of Object.entries(body)) {
        payload.append(name, Array.isArray(value) ? JSON.stringify(value) : String(value));
      }
      if (attachment) payload.append("attachments", new Blob([attachment], { type: "application/pdf" }), "receipt.pdf");
    } else headers["Content-Type"] = "application/json";
    const response = await fetch(`http://127.0.0.1:${server.address().port}/purchases`, {
      method: "POST", headers, body: payload,
    });
    return { status: response.status, body: await response.json() };
  }

  async function reconcile(f, counts, expectedBalances) {
    const invoices = await Invoice.find({ userId: f.userId, isDeleted: false }).lean();
    const journals = await Journal.find({ createdBy: f.userId, isDeleted: false }).lean();
    const movements = await Inventory.find({ userId: f.userId }).lean();
    assert.deepEqual([invoices.length, journals.length, movements.length], counts);
    const invoiceIds = new Set(invoices.map((row) => String(row._id)));
    for (const journal of journals) {
      assert.ok(invoiceIds.has(String(journal.referenceId)));
      const signed = journal.lines.reduce((sum, line) =>
        sum + (line.type === "debit" ? line.amount : -line.amount), 0);
      assert.ok(Math.abs(signed) < 1e-9);
    }
    for (const movement of movements) assert.ok(invoiceIds.has(String(movement.invoiceId)));
    const accounts = await Account.collection.find({ userId: f.userId }).toArray();
    for (const account of accounts) {
      const debitBalance = journals.flatMap((journal) => journal.lines)
        .filter((line) => String(line.account) === String(account._id))
        .reduce((sum, line) => sum + (line.type === "debit" ? line.amount : -line.amount), 0);
      const expected = account.normalBalance === "debit" ? debitBalance : 0 - debitBalance;
      assert.ok(Math.abs(Number(account.balance || 0) - expected) < 1e-9, account.code);
    }
    for (const [code, value] of Object.entries(expectedBalances)) {
      assert.equal(accounts.find((account) => account.code === code)?.balance, value, code);
    }
    if (Object.hasOwn(expectedBalances, "SUP")) {
      assert.equal(await getSupplierBalanceFromJournal(f.supplier._id, f.userId), expectedBalances.SUP);
    }
    return movements;
  }

  await t.test("actual Purchase transactions touch the shared fence and direct writes are denied during a reservation", async () => {
    const { Authority } = require("../models/FinancialAuthority");
    const { DOMAIN } = require("../services/financialCoverage");
    const f = await fixture();
    const id = String(f.userId);
    await Authority.create({ _id: id, domain: DOMAIN, state: "cloud", epoch: 1, version: 0, fence: 0 });
    const saved = await post(f.owner, f.body, "fenced-receipt");
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal((await Authority.findById(id)).fence, 1);
    await Authority.updateOne({ _id: id }, { $set: { epoch: 2, state: "active" } });
    const replay = await post(f.owner, f.body, "fenced-receipt");
    assert.deepEqual(replay, saved);
    for (const method of ["POST", "PUT", "DELETE"]) {
      const suffix = method === "POST" ? "" : `/${saved.body.data._id}`;
      const reply = await fetch(`http://127.0.0.1:${server.address().port}/purchases${suffix}`, {
        method, headers: { Authorization: `Bearer ${jwt.sign({ id }, process.env.JWT_SECRET)}`, "Content-Type": "application/json" },
        ...(method !== "DELETE" && { body: JSON.stringify(f.body) }),
      });
      const body = await reply.json();
      assert.equal(reply.status, 409, JSON.stringify(body));
      assert.equal(body.code, "AUTHORITY_CONFLICT");
    }
    assert.equal(await Invoice.countDocuments({ userId: f.userId, isDeleted: false }), 1);
    assert.equal(await Inventory.countDocuments({ userId: f.userId }), 1);
    assert.equal((await Authority.findById(id)).fence, 1);
    assert.equal((await Invoice.findById(saved.body.data._id)).billNo, f.body.billNo);
    await Authority.updateOne({ _id: id }, { $set: { epoch: 3, state: "cloud" } });
    assert.equal((await request(f.owner, `/purchases/${saved.body.data._id}`, "PUT", f.body)).status, 200);
    assert.equal((await request(f.owner, `/purchases/${saved.body.data._id}`, "DELETE")).status, 200);
    assert.equal((await Authority.findById(id)).fence, 3);
  });

  for (const variant of parityFixtures) {
    await t.test(variant.name, async () => {
      const f = await fixture();
      const products = { first: f.product, second: f.secondProduct };
      const result = await post(f.owner, {
        ...f.body,
        ...(variant.opening ? { billNo: "OPENING", isOpening: true } : {}),
        totalAmount: Number(variant.gross), grandTotal: Number(variant.net),
        discountAmount: Number(variant.discount), paidAmount: Number(variant.paid), paymentType: variant.tender,
        ...(variant.discountPercent ? { discountPercent: Number(variant.discountPercent) } : {}),
        ...(variant.tender === "cash" ? { accountId: f.cash._id } : {}),
        items: variant.lines.map(({ item, quantity, price, salePrice, total }) => ({
          productId: products[item]._id, quantity: Number(quantity), price: Number(price),
          salePrice: Number(salePrice), total: Number(total),
        })),
      }, randomUUID(), {
        multipart: variant.name === "partial payment",
      });
      assert.equal(result.status, 201, JSON.stringify(result.body));
      assert.equal(result.body.data.grandTotal, Number(variant.net));
      assert.equal(result.body.data.discountAmount, Number(variant.effectiveDiscount ?? variant.discount));
      if (variant.name === "partial payment") assert.equal(result.body.data.status, "Partial");
      const balances = Object.fromEntries(Object.entries(variant.balances).map(([code, amount]) => [code, Number(amount)]));
      const movements = await reconcile(f, variant.counts, balances);
      if (variant.name.startsWith("discount")) {
        assert.deepEqual(movements.map((m) => m.quantity).sort(), [0.675, 1.25]);
        assert.equal((await Product.findById(f.product._id)).unitCost, 20.01);
        const headers = { Authorization: "Bearer " + jwt.sign({ id: f.owner._id }, process.env.JWT_SECRET) };
        const base = `http://127.0.0.1:${server.address().port}`;
        const [purchaseReport, supplierLedger, stockValue] = await Promise.all([
          fetch(base + "/purchases", { headers }),
          fetch(base + "/supplier-ledger/" + f.supplier._id, { headers }),
          fetch(base + "/stock-value-report", { headers }),
        ]);
        assert.equal(purchaseReport.status, 200);
        assert.equal(supplierLedger.status, 200);
        assert.equal((await purchaseReport.json()).summary.totalPurchases, 50.04);
        assert.equal((await supplierLedger.json()).ledger.at(-1).balance, 50.04);
        assert.equal(stockValue.status, 200);
        assert.equal((await stockValue.json()).summary.totalCostValue, 52.04);
        const { buildPurchaseInvoicePrint } = require("../services/printBuilder");
        const print = buildPurchaseInvoicePrint(result.body.data, {
          purchase: { settings: { showBalance: true }, header: {} },
        });
        assert.equal(print.totals.grandTotal, 50.04);
        assert.equal(print.totals.balance, 50.04);
        assert.equal(print.totals.discountAmount, 2);
      }
    });
  }

  async function request(user, path, method, body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}` + path, {
      method,
      headers: {
        Authorization: "Bearer " + jwt.sign({ id: user._id }, process.env.JWT_SECRET),
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  const discountBody = (f, fields = {}) => ({
    ...f.body, totalAmount: 52.04, grandTotal: 50.04, discountAmount: 2,
    items: [
      { productId: f.product._id, quantity: 1.25, price: 20.01, salePrice: 24, total: 25.01 },
      { productId: f.secondProduct._id, quantity: 0.675, price: 40.04, salePrice: 52, total: 27.03 },
    ],
    ...fields,
  });

  await t.test("discounted full payment, edit, delete and same-key receipt keep the original response", async () => {
    const f = await fixture();
    const key = randomUUID();
    const body = discountBody(f, { paidAmount: 50.04, paymentType: "cash", accountId: f.cash._id });
    const created = await post(f.owner, body, key);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.data.status, "Paid");
    await reconcile(f, [1, 3, 2], { SUP: 0, CASH: -50.04, INVENTORY: 52.04, PURCHASE_DISCOUNT: -2 });
    const path = "/purchases/" + created.body.data._id;
    const edited = await request(f.owner, path, "PUT", discountBody(f, { grandTotal: 49.04, discountAmount: 3 }));
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    await reconcile(f, [1, 2, 2], { SUP: 49.04, CASH: 0, INVENTORY: 52.04, PURCHASE_DISCOUNT: -3 });
    const deleted = await request(f.owner, path, "DELETE");
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
    await reconcile(f, [0, 0, 0], { SUP: 0, CASH: 0, INVENTORY: 0, PURCHASE_DISCOUNT: 0 });
    assert.deepEqual(await post(f.owner, body, key), created);
  });

  await t.test("rounds fractional lines on the existing boundary and rejects unverified totals", async () => {
    const f = await fixture();
    const item = { productId: f.product._id, quantity: 1.005, price: 1, salePrice: 2, total: 1.01 };
    const body = { ...f.body, totalAmount: 1.01, grandTotal: 1, discountPercent: 1, items: [item] };
    assert.equal((await post(f.owner, { ...body, grandTotal: 0.98 })).status, 400);
    assert.equal((await post(f.owner, { ...body, items: [{ ...item, total: 2 }] })).status, 400);
    await reconcile(f, [0, 0, 0], {});
    const result = await post(f.owner, body);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    await reconcile(f, [1, 2, 1], { SUP: 1, INVENTORY: 1.01, PURCHASE_DISCOUNT: -0.01 });
  });

  await t.test("untagged historical purchase edit stays on its existing posting rule", async () => {
    const f = await fixture();
    const body = discountBody(f);
    const invoice = await Invoice.create({
      ...body, userId: f.userId, supplier: f.supplier._id,
    });
    const edited = await request(f.owner, "/purchases/" + invoice._id, "PUT", body);
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.data.accountingRuleVersion, undefined);
    await reconcile(f, [1, 2, 2], { SUP: 48.04, INVENTORY: 50.04, PURCHASE_DISCOUNT: -2 });
  });

  await t.test("full linked return reverses gross stock GL and discount GL using the invoice net credit", async (st) => {
    const f = await fixture();
    await Account.create({
      userId: f.userId, name: "Returns", code: "PURCHASE_RETURN", type: "Income",
      normalBalance: "credit", category: "other",
    });
    const body = discountBody(f);
    const bought = await post(f.owner, body);
    assert.equal(bought.status, 201, JSON.stringify(bought.body));
    const search = await request(f.owner, "/purchases/search?query=billNo%3ASUP-01", "GET");
    assert.equal(search.status, 200);
    const source = search.body.find((row) => row._id === bought.body.data._id);
    assert.equal(source.accountingRuleVersion, "trading-purchase-gross-discount-v2");
    assert.equal(source.grandTotal, 50.04);
    const returning = {
      billNo: "RET-001", returnDate: body.invoiceDate, supplierId: f.supplier._id,
      originalInvoiceId: bought.body.data._id, items: JSON.stringify(body.items), totalAmount: 50.04, paidAmount: 0,
    };
    const { Authority } = require("../models/FinancialAuthority");
    const { DOMAIN } = require("../services/financialCoverage");
    const tenant = String(f.userId);
    await Authority.create({ _id: tenant, domain: DOMAIN, epoch: 2, version: 0, fence: 0, state: "active" });
    const reservedReturn = await request(f.owner, "/returns", "POST", returning);
    assert.equal(reservedReturn.status, 409);
    assert.equal(reservedReturn.body.code, "AUTHORITY_CONFLICT");
    await Authority.updateOne({ _id: tenant }, { $set: { epoch: 3, state: "cloud" } });
    assert.equal((await request(f.owner, "/returns", "POST", {
      ...returning, items: JSON.stringify([body.items[0]]), totalAmount: 24,
    })).status, 409);
    assert.equal((await request(f.owner, "/returns", "POST", { ...returning, totalAmount: 52.04 })).status, 409);
    const saveJournal = Journal.prototype.save;
    const failure = st.mock.method(Journal.prototype, "save", async function (...args) {
      const result = await saveJournal.apply(this, args);
      if (this.description === "Reverse invoice discount on full purchase return") {
        throw new Error("injected return reversal failure");
      }
      return result;
    });
    assert.equal((await request(f.owner, "/returns", "POST", returning)).status, 500);
    failure.mock.restore();
    await reconcile(f, [1, 2, 2], { SUP: 50.04, INVENTORY: 52.04, PURCHASE_DISCOUNT: -2 });
    const attempts = await Promise.all([
      request(f.owner, "/returns", "POST", returning),
      request(f.owner, "/returns", "POST", returning),
    ]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [201, 409]);
    const posted = attempts.find(({ status }) => status === 201);
    assert.equal((await Authority.findById(tenant)).fence, 1);
    assert.equal(await getSupplierBalanceFromJournal(f.supplier._id, f.userId), 0);
    const accounts = await Account.collection.find({ userId: f.userId }).toArray();
    assert.equal(accounts.find((a) => a.code === "INVENTORY").balance, 0);
    assert.equal(accounts.find((a) => a.code === "PURCHASE_DISCOUNT").balance, 0);
    const movements = await Inventory.find({ userId: f.userId }).lean();
    assert.deepEqual(movements.filter((m) => m.type === "OUT").map((m) => [m.quantity, m.rate]),
      [[1.25, 20.01], [0.675, 40.04]]);
    assert.equal((await request(f.owner, "/purchases/" + bought.body.data._id, "DELETE")).status, 409);
    await Authority.updateOne({ _id: tenant }, { $set: { epoch: 4, state: "active" } });
    const reservedDelete = await request(f.owner, "/returns/" + posted.body.purchaseReturn._id, "DELETE");
    assert.equal(reservedDelete.status, 409);
    assert.equal(reservedDelete.body.code, "AUTHORITY_CONFLICT");
    await Authority.updateOne({ _id: tenant }, { $set: { epoch: 5, state: "cloud" } });
    assert.equal((await request(f.owner, "/returns/" + posted.body.purchaseReturn._id, "DELETE")).status, 200);
    assert.equal((await Authority.findById(tenant)).fence, 2);
    await reconcile(f, [1, 2, 2], { SUP: 50.04, INVENTORY: 52.04, PURCHASE_DISCOUNT: -2 });
  });

  await t.test("subsequent Pay Bill keeps its independent settlement discount", async () => {
    const f = await fixture();
    assert.equal((await post(f.owner, discountBody(f))).status, 201);
    const paid = await request(f.owner, "/pay-bill", "POST", {
      supplier: f.supplier._id, date: f.body.invoiceDate, paymentType: "cash", discountAmount: 1,
      paymentEntries: [{ paymentType: "cash", account: f.cash._id, amount: 49.04 }],
    });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.equal(await getSupplierBalanceFromJournal(f.supplier._id, f.userId), 0);
    const discount = await Account.findOne({ userId: f.userId, code: "PURCHASE_DISCOUNT" }).lean();
    assert.equal((await Account.collection.findOne({ _id: discount._id })).balance, -3);
    assert.equal(await Journal.countDocuments({ createdBy: f.userId, sourceType: "purchase_discount" }), 1);
    assert.equal(await Journal.countDocuments({ createdBy: f.userId, description: "Pay Bill Discount" }), 1);
  });

  await t.test("inventory mutations enforce tenant, staff and module ownership without altering source postings", async () => {
    const a = await fixture();
    const b = await fixture();
    const manual = await request(b.owner, "/inventory", "POST", { productId: b.product._id, type: "IN", quantity: 3 });
    assert.equal(manual.status, 201, JSON.stringify(manual.body));
    assert.equal(manual.body.userId, String(b.userId));
    const id = manual.body._id;
    const without = await makeUser({ accountRole: "staff", businessOwnerId: b.userId });
    const allowed = await makeUser({
      accountRole: "staff", businessOwnerId: b.userId, permissions: ["inventory.delete_transaction"],
    });
    const travelOnly = await makeUser({ enabledModules: { trading: false, travel: true } });
    assert.equal((await request(a.owner, "/inventory/" + id, "DELETE")).status, 404);
    assert.equal((await request(without, "/inventory/" + id, "DELETE")).status, 403);
    assert.equal((await request(travelOnly, "/inventory/" + id, "DELETE")).status, 403);
    assert.equal((await request(b.owner, "/inventory/not-an-id", "DELETE")).status, 400);
    assert.equal((await request(b.owner, "/inventory/" + encodeURIComponent('{"$ne":null}'), "DELETE")).status, 400);
    assert.equal((await request(a.owner, "/inventory", "POST", { productId: b.product._id, type: "IN", quantity: 2 })).status, 404);
    assert.equal((await request(a.owner, "/inventory/adjust", "POST", { productId: b.product._id, newQty: 10 })).status, 404);
    assert.equal((await request(a.owner, "/inventory/adjust/bulk", "POST", { rows: [{ productId: b.product._id, newQty: 10 }] })).status, 400);
    assert.equal((await request(a.owner, "/inventory", "POST", {
      productId: a.product._id, type: "IN", quantity: 2, invoiceId: id, invoiceModel: "Invoice",
    })).status, 400);
    assert.equal(await Inventory.countDocuments({ userId: b.userId }), 1);
    assert.equal(await Inventory.countDocuments({ userId: a.userId }), 0);
    assert.equal(await Journal.countDocuments({ createdBy: b.userId }), 0);
    assert.equal((await request(allowed, "/inventory/" + id, "DELETE")).status, 200);
    assert.equal(await Inventory.countDocuments({ userId: b.userId }), 0);
    const mismatched = await Inventory.create({ userId: a.userId, productId: b.product._id, type: "IN", quantity: 1 });
    assert.equal((await request(a.owner, "/inventory/" + mismatched._id, "DELETE")).status, 404);
    assert.ok(await Inventory.exists({ _id: mismatched._id, userId: a.userId }));
    await post(b.owner, b.body);
    const linked = await Inventory.findOne({ userId: b.userId });
    assert.equal((await request(allowed, "/inventory/" + linked._id, "DELETE")).status, 409);
    await reconcile(b, [1, 1, 1], { SUP: 100, INVENTORY: 100 });
  });

  await t.test("creates a missing supplier and posts a linked party opening without stock", async () => {
    const f = await fixture();
    const created = await post(f.owner, { ...f.body, supplierId: null, supplierName: "New (Vendor)" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const supplier = await Supplier.findById(created.body.data.supplier);
    assert.equal(supplier.name, "New (Vendor)");
    const party = await Party.create({ userId: f.userId, name: "Dual party", account: f.payable._id });
    const opening = await post(f.owner, {
      ...f.body, partyId: party._id, supplierName: party.name, isOpening: true, billNo: "",
    });
    assert.equal(opening.status, 201, JSON.stringify(opening.body));
    assert.equal(opening.body.data.partyId, String(party._id));
    await reconcile(f, [2, 2, 1], { INVENTORY: 100, OPENING_BALANCE: -100 });
  });

  await t.test("concurrent same-key requests, HTTP replay and changed-payload conflict", async () => {
    const f = await fixture();
    const key = randomUUID();
    const [first, concurrent] = await Promise.all([post(f.owner, f.body, key), post(f.owner, f.body, key)]);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.deepEqual(concurrent, first);
    await Invoice.updateOne({ _id: first.body.data._id }, { $set: { billNo: "LATER-EDIT" } });
    assert.deepEqual(await post(f.owner, f.body, key), first);
    const conflict = await post(f.owner, { ...f.body, billNo: "CHANGED" }, key);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, "PURCHASE_REQUEST_CONFLICT");
    await reconcile(f, [1, 1, 1], { SUP: 100, INVENTORY: 100 });
  });

  await t.test("distinct concurrent purchases on shared accounts and stock reconcile", async () => {
    const f = await fixture();
    const body = { ...f.body, paidAmount: 9, paymentType: "cash", accountId: f.cash._id };
    const results = await Promise.all([post(f.owner, body), post(f.owner, body)]);
    assert.deepEqual(results.map((r) => r.status), [201, 201]);
    assert.equal(results.filter((r) => r.body.warnings?.length).length, 1);
    const movements = await reconcile(f, [2, 4, 2], { SUP: 182, INVENTORY: 200, CASH: -18 });
    assert.equal(movements.reduce((sum, line) => sum + line.quantity, 0), 4);
  });

  await t.test("legacy requests, repeated references and tenant/request-key isolation", async () => {
    const a = await fixture();
    const b = await fixture();
    const key = randomUUID();
    assert.equal((await post(a.owner, a.body, key)).status, 201);
    assert.equal((await post(b.owner, b.body, key)).status, 201);
    const legacy = await post(a.owner, a.body, null, { multipart: true });
    assert.equal(legacy.status, 201);
    assert.equal(legacy.body.warnings[0].code, "PURCHASE_SUPPLIER_REFERENCE_REPEATED");
    assert.equal((await post(a.owner, { ...a.body, supplierId: b.supplier._id })).status, 400);
    assert.equal((await post(a.owner, {
      ...a.body, paidAmount: 10, accountId: b.cash._id, paymentType: "cash",
    })).status, 400);
    assert.equal((await post(a.owner, { ...a.body, items: b.body.items })).status, 409);
    await reconcile(a, [2, 2, 2], { SUP: 200, INVENTORY: 200 });
    await reconcile(b, [1, 1, 1], { SUP: 100, INVENTORY: 100 });
  });

  await t.test("staff create permission, payment permission and locked periods", async () => {
    const f = await fixture();
    const noCreate = await makeUser({ accountRole: "staff", businessOwnerId: f.userId });
    assert.equal((await post(noCreate, f.body)).status, 403);
    const staff = await makeUser({
      accountRole: "staff", businessOwnerId: f.userId, permissions: ["purchases.create"],
    });
    assert.equal((await post(staff, {
      ...f.body, paidAmount: 10, accountId: f.cash._id, paymentType: "cash",
    })).status, 403);
    assert.equal((await post(staff, f.body)).status, 201);
    await PeriodLock.create({ userId: f.userId, year: 2026, month: 9 });
    const result = await post(f.owner, f.body);
    assert.equal(result.status, 403);
    assert.equal(result.body.code, "PURCHASE_PERIOD_LOCKED");
    await reconcile(f, [1, 1, 1], { SUP: 100, INVENTORY: 100 });
  });

  await t.test("bank payment and repeated blank or opening references", async () => {
    const f = await fixture();
    const bank = await Account.create({
      userId: f.userId, name: "Bank", code: "BANK", type: "Asset",
      normalBalance: "debit", category: "bank",
    });
    const payment = await post(f.owner, {
      ...f.body, billNo: "", paidAmount: 30, paymentType: "bank", accountId: bank._id,
    });
    assert.equal(payment.status, 201, JSON.stringify(payment.body));
    assert.equal(payment.body.data.paymentType, "bank");
    const journal = await Journal.findOne({ referenceId: payment.body.data._id, sourceType: "purchase_payment" });
    assert.ok(journal.lines.every((line) => line.paymentType === "online"));
    const blank = await post(f.owner, { ...f.body, billNo: "" });
    assert.equal(blank.status, 201);
    assert.equal(blank.body.warnings, undefined);
    for (let i = 0; i < 2; i++) {
      const opening = await post(f.owner, { ...f.body, billNo: "OPENING", isOpening: true });
      assert.equal(opening.status, 201);
      assert.equal(opening.body.warnings, undefined);
    }
    await reconcile(f, [4, 5, 2], { INVENTORY: 200, OPENING_BALANCE: -200, SUP: 370, BANK: -30 });
  });

  await t.test("unavailable transaction session is retryable using the original key", async (st) => {
    const f = await fixture();
    const key = randomUUID();
    const unavailable = st.mock.method(mongoose, "startSession", async () => {
      throw new mongoose.mongo.MongoNetworkError("injected transaction connection failure");
    });
    const failed = await post(f.owner, f.body, key);
    assert.equal(failed.status, 503);
    assert.equal(failed.body.code, "PURCHASE_CREATE_UNRESOLVED");
    assert.equal(failed.body.retryable, true);
    await reconcile(f, [0, 0, 0], {});
    unavailable.mock.restore();
    assert.equal((await post(f.owner, f.body, key)).status, 201);
    await reconcile(f, [1, 1, 1], { INVENTORY: 100, SUP: 100 });
  });

  const failures = [
    ["after supplier and account", Supplier.prototype, "save", () => true],
    ["after invoice", Invoice.prototype, "save", () => true],
    ["after purchase journal", Journal.prototype, "save", (doc) => doc.sourceType === "purchase_invoice"],
    ["after invoice discount", Journal.prototype, "save", (doc) => doc.sourceType === "purchase_discount"],
    ["after initial payment", Journal.prototype, "save", (doc) => doc.sourceType === "purchase_payment"],
    ["after inventory movement", Inventory, "insertMany", () => true],
    ["after stored balance update", Account, "bulkWrite", () => true],
    ["immediately before commit (receipt written)", Invoice.prototype, "save", (doc) => Boolean(doc.createReceipt)],
  ];
  for (const [name, target, method, shouldFail] of failures) {
    await t.test("rolls back " + name, async (st) => {
      const f = await fixture();
      const original = target[method];
      const injector = st.mock.method(target, method, async function (...args) {
        const result = await original.apply(this, args);
        if (shouldFail(this)) throw new Error("injected failure");
        return result;
      });
      const key = randomUUID();
      const body = discountBody(f, {
        supplierName: "Rollback Vendor", supplierId: null,
        paidAmount: 9, accountId: f.cash._id, paymentType: "cash",
      });
      const failed = await post(f.owner, body, key);
      assert.equal(failed.status, 503, JSON.stringify(failed.body));
      assert.equal(failed.body.code, "PURCHASE_CREATE_UNRESOLVED");
      assert.equal(await Account.countDocuments({ userId: f.userId }), 4);
      assert.equal(await Supplier.countDocuments({ userId: f.userId }), 1);
      assert.equal((await Product.findById(f.product._id)).unitCost, 2);
      await reconcile(f, [0, 0, 0], {});
      injector.mock.restore();
      assert.equal((await post(f.owner, body, key)).status, 201);
      await reconcile(f, [1, 3, 2], { INVENTORY: 52.04, CASH: -9, PURCHASE_DISCOUNT: -2 });
    });
  }

  await t.test("durable receipt resolves an error after the server committed", async (st) => {
    const f = await fixture();
    const startSession = mongoose.startSession;
    const injected = st.mock.method(mongoose, "startSession", async (...args) => {
      const session = await startSession.apply(mongoose, args);
      const commit = session.commitTransaction.bind(session);
      session.commitTransaction = async () => {
        await commit();
        throw new Error("simulated lost acknowledgement");
      };
      return session;
    });
    const key = randomUUID();
    const first = await post(f.owner, f.body, key);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    injected.mock.restore();
    const receipt = await fetch(`http://127.0.0.1:${server.address().port}/purchases/create-receipt`, {
      headers: {
        Authorization: "Bearer " + jwt.sign({ id: f.owner._id }, process.env.JWT_SECRET),
        "Idempotency-Key": key,
      },
    });
    assert.equal(receipt.status, 200);
    assert.deepEqual(await receipt.json(), first.body);
    assert.deepEqual(await post(f.owner, f.body, key), first);
    await reconcile(f, [1, 1, 1], { SUP: 100, INVENTORY: 100 });
  });

  await t.test("attachment upload stays outside transaction retries; sweeper only removes orphan objects", async (st) => {
    const { S3Client } = require("@aws-sdk/client-s3");
    const { cleanExpiredPurchaseFiles } = require("../services/purchaseAttachmentStaging");
    const Stage = require("../models/PurchaseAttachmentStage");
    const objects = new Set();
    let uploads = 0;
    st.mock.method(S3Client.prototype, "send", async (command) => {
      if (command.constructor.name === "PutObjectCommand") {
        uploads++;
        objects.add(command.input.Key);
      } else if (command.constructor.name === "DeleteObjectCommand") {
        objects.delete(command.input.Key);
      } else {
        assert.fail("Unexpected R2 operation");
      }
    });
    const f = await fixture();
    const original = Journal.prototype.save;
    let retry = true;
    const transient = st.mock.method(Journal.prototype, "save", async function (...args) {
      const result = await original.apply(this, args);
      if (retry) {
        retry = false;
        const error = new mongoose.mongo.MongoServerError({ message: "transient test" });
        error.addErrorLabel("TransientTransactionError");
        throw error;
      }
      return result;
    });
    const key = randomUUID();
    const form = { multipart: true, attachment: "%PDF test bytes" };
    const accepted = await post(f.owner, f.body, key, form);
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    assert.equal(uploads, 1);
    transient.mock.restore();
    assert.deepEqual(await post(f.owner, f.body, key, form), accepted);
    assert.equal((await post(f.owner, f.body, key, { ...form, attachment: "changed" })).status, 409);
    assert.equal(uploads, 1);

    const failure = st.mock.method(Journal.prototype, "save", async function (...args) {
      await original.apply(this, args);
      throw new Error("test orphan");
    });
    assert.equal((await post(f.owner, f.body, randomUUID(), form)).status, 503);
    failure.mock.restore();
    assert.equal(objects.size, 2);
    const committedKey = accepted.body.data.attachment;
    const stage = await Stage.findOne({ userId: f.userId });
    assert.ok(stage);
    assert.notEqual(stage.keys[0], committedKey);
    await Stage.updateOne({ _id: stage._id }, { $set: { cleanupAfter: new Date(0) } });
    await cleanExpiredPurchaseFiles();
    assert.deepEqual([...objects], [committedKey]);
    assert.equal(await Stage.countDocuments({ userId: f.userId }), 0);
    await reconcile(f, [1, 1, 1], { SUP: 100, INVENTORY: 100 });
  });

  await t.test("activity logging failure cannot report an uncommitted purchase", async (st) => {
    const f = await fixture();
    st.mock.method(ActivityLog, "create", async () => { throw new Error("simulated activity outage"); });
    assert.equal((await post(f.owner, f.body)).status, 201);
    await reconcile(f, [1, 1, 1], { SUP: 100, INVENTORY: 100 });
  });
});
