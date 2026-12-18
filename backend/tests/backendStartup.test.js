const assert = require("node:assert/strict");
const { fork, spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

if (process.argv.includes("--backend-child")) {
  require("../server").startServer().then((server) => {
    process.send({ port: server.port });
    process.once("message", async () => {
      await server.close();
      process.disconnect();
    });
  }).catch((error) => {
    console.error(error.code || error.name, error.message);
    process.exitCode = 1;
    process.disconnect();
  });
} else {
  const test = require("node:test");
  const { isolatedMongo } = require("./isolatedReplica");
  const bcrypt = require("bcryptjs");
  const User = require("../models/User");
  const Counter = require("../models/Counter");
  const Account = require("../models/Account");
  const { Authority } = require("../models/FinancialAuthority");
  const Invoice = require("../models/Invoice");
  const PurchaseInvoice = require("../models/PurchaseInvoice");
  const binary = path.resolve(process.env.PURCHASE_TEST_MONGOD ||
    path.join(__dirname, "../../resources/mongodb", process.platform === "win32" ? "mongod.exe" : "mongod"));
  const processEnvironment = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => /^(PATH|SystemRoot|windir|COMSPEC|TEMP|TMP|LOCALAPPDATA|USERPROFILE)$/i.test(key)));
  const backend = path.resolve(__dirname, "../server.js");

  test("invalid backend config exits nonzero without trying to connect", async (t) => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "smartkhata-api-config-"));
    t.after(() => fs.rmdir(cwd));
    const child = spawn(process.execPath, [backend], { cwd, env: processEnvironment, stdio: ["ignore", "ignore", "pipe"] });
    let errors = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => { errors += chunk; });
    assert.deepEqual(await once(child, "close"), [1, null]);
    assert.match(errors, /Configure MONGO_URI/);
  });

  test("actual API starts, authenticates and stops on an isolated replica", { timeout: 60000 }, async (t) => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "smartkhata-api-start-"));
    t.after(() => fs.rmdir(cwd));
    const uri = await isolatedMongo(t, binary, "authority");
    const ownerEmail = "trading-owner@example.test";
    const adminEmail = "trading-admin@example.test";
    const password = randomBytes(18).toString("hex");
    const passwordHash = await bcrypt.hash(password, 4);
    const owner = await User.create({ name: "Trading test owner", email: ownerEmail, password: passwordHash });
    await User.create({ name: "Trading test admin", email: adminEmail, password: passwordHash, role: "admin" });
    await Promise.all([Counter.init(), Invoice.init(), PurchaseInvoice.init()]);
    assert.ok((await Counter.listIndexes()).some(({ key, unique }) => key.type === 1 && key.userId === 1 && unique));
    assert.ok((await Invoice.listIndexes()).some(({ key, unique }) => key.createdBy === 1 && key.billNo === 1 && unique));
    assert.ok((await PurchaseInvoice.listIndexes()).some(({ name, unique }) => name === "purchase_create_request_unique" && unique));
    const child = fork(__filename, ["--backend-child"], {
      cwd,
      env: { ...processEnvironment, MONGO_URI: uri, JWT_SECRET: randomBytes(32).toString("hex"), HOST: "127.0.0.1", PORT: "0",
        RESEND_API_KEY: "re_isolated_fixture", R2_ENDPOINT: "http://127.0.0.1:1", R2_BUCKET: "smartkhata-isolated-fixture",
        R2_ACCESS_KEY: "isolated-fixture", R2_SECRET_KEY: "isolated-fixture",
        SMARTKHATA_CORS_ORIGINS: "https://trading.example.test,app://smart-khata" },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      windowsHide: true,
    });
    let diagnostics = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8").on("data", (chunk) => { diagnostics += chunk; });
    }
    const stopped = once(child, "close");
    const startup = Promise.race([
      once(child, "message").then(([result]) => result),
      stopped.then(() => { throw new Error(`Backend stopped during startup. ${diagnostics}`); }),
    ]);
    try {
      const { port } = await startup;
      const api = `http://127.0.0.1:${port}`;
      const health = await fetch(`${api}/healthz`, { headers: { Origin: "https://trading.example.test" } });
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: "ready" });
      assert.equal(health.headers.get("Access-Control-Allow-Origin"), "https://trading.example.test");
      const denied = await fetch(`${api}/healthz`, { headers: { Origin: "https://unapproved.example.test" } });
      assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
      const desktop = await fetch(`${api}/healthz`, { headers: { Origin: "app://smart-khata" } });
      assert.equal(desktop.headers.get("Access-Control-Allow-Origin"), "app://smart-khata");
      assert.equal((await fetch(`${api}/api/products`)).status, 401);
      async function login(email) {
        const reply = await fetch(`${api}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }) });
        assert.equal(reply.status, 200);
        const { token } = await reply.json();
        assert.ok(token);
        return token;
      }
      const token = await login(ownerEmail);
      const products = await fetch(`${api}/api/products`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(products.status, 200, await products.text());

      const packageUrl = `${api}/api/auth/admin/users/${owner.id}/offline-package`;
      assert.equal((await fetch(packageUrl)).status, 401);
      assert.equal((await fetch(packageUrl, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
      const admin = await login(adminEmail);
      const headers = { Authorization: `Bearer ${admin}`, "Content-Type": "application/json" };
      const details = await fetch(packageUrl, { headers });
      assert.equal(details.status, 200);
      assert.equal((await details.json()).access.state, "disabled");
      const utcDay = (delta) => new Date(Date.now() + delta * 86400000).toISOString().slice(0, 10);
      const plan = { version: 0, enabled: true, suspendWriting: false, chargePaisa: 10000, paymentStatus: "paid",
        paymentMethod: "manual", reference: "test receipt", startsOn: utcDay(-1), expiresOn: utcDay(2) };
      const enable = await fetch(packageUrl, { method: "PUT", headers, body: JSON.stringify(plan) });
      assert.equal(enable.status, 200, await enable.clone().text());
      const enabled = await enable.json();
      assert.equal(enabled.access.state, "active");
      assert.equal(enabled.access.write, true);
      assert.equal(enabled.authority.state, "cloud");
      const suspend = await fetch(packageUrl, { method: "PUT", headers,
        body: JSON.stringify({ ...plan, version: enabled.version, suspendWriting: true }) });
      assert.equal(suspend.status, 200);
      const suspended = await suspend.json();
      assert.equal(suspended.access.read, true);
      assert.equal(suspended.access.write, false);
      assert.equal(suspended.history.length, 2);
      const seededSales = { userId: owner._id, code: "SALES" };
      assert.equal((await Account.deleteOne(seededSales)).deletedCount, 1);
      await Authority.updateOne({ _id: owner.id }, { $set: { state: "activation_pending" } });
      try {
        await login(ownerEmail);
        assert.equal(await Account.countDocuments(seededSales), 0);
      } finally {
        await Authority.updateOne({ _id: owner.id }, { $set: { state: "cloud" } });
      }
      await login(ownerEmail);
      assert.equal(await Account.countDocuments(seededSales), 1);
      child.send("shutdown");
      assert.deepEqual(await stopped, [0, null], diagnostics);
      assert.match(diagnostics, /Auto Backup Scheduler Started/);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await stopped;
    }
  });
}
