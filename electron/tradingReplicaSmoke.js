const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { app, safeStorage, session } = require("electron");

const archive = process.env.SMARTKHATA_REPLICA_SMOKE_ASAR;
const api = new URL(process.env.SMARTKHATA_OFFLINE_READ_API);
const email = process.env.SMARTKHATA_SYNTHETIC_REPLICA_EMAIL;
const password = process.env.SMARTKHATA_SYNTHETIC_REPLICA_PASSWORD;
const actor = process.env.SMARTKHATA_SYNTHETIC_REPLICA_OWNER;
const provisional = process.env.SMARTKHATA_SYNTHETIC_PROVISIONAL === "1";
assert.ok(archive && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(api.origin) && typeof process.send === "function");
assert.match(archive, /practical(?:-final)?-windows-verification\.asar$/i);
assert.ok(email?.endsWith("@example.test") && password && /^[a-f0-9]{24}$/.test(actor));
const profile = fs.mkdtempSync(path.join(app.getPath("appData"), "smartkhata-actual-trading-replica-"));
app.setPath("userData", profile);
process.send({ event: "profile", profile });

async function until(work, detail, timeout = 18000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await work();
    if (result) return result;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(detail);
}
const json = JSON.stringify;
let step = "startup";
let nativeOffline = false;
if (provisional) {
  const realFetch = global.fetch;
  global.fetch = (...args) => nativeOffline ? Promise.reject(new Error("Synthetic Windows network disconnect")) : realFetch(...args);
}
const windowReady = new Promise((resolve) => app.once("browser-window-created", (_event, window) => {
  window.setOpacity(0);
  window.webContents.once("did-finish-load", () => resolve(window));
}));
require(path.join(archive, "electron", "main.js"));

async function run() {
  const window = await windowReady;
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] },
    ({ url }, done) => done({ cancel: new URL(url).origin !== api.origin }));
  const contents = window.webContents;
  contents.on("console-message", (event) => {
    if (event.level === "error") console.error("Accounting renderer:", event.message);
  });
  const evaluate = (source) => contents.executeJavaScript(source);
  const text = (value) => evaluate(`document.body.innerText.includes(${json(value)})`);
  const replica = () => evaluate("window.smartKhataTradingReplica.status()");
  await until(() => evaluate("Boolean(document.querySelector('input[type=password]'))"), "The normal sign-in form did not load.");
  step = "sign-in";
  await evaluate(`(() => {
    window.replicaSmokeAlerts = [];
    window.alert = (message) => window.replicaSmokeAlerts.push(String(message));
    const password = document.querySelector('input[type=password]');
    const email = [...password.form.querySelectorAll('input')].find((field) => field.type !== 'password' && field.type !== 'checkbox');
    for (const [field, value] of [[email, ${json(email)}], [password, ${json(password)}]]) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    password.form.requestSubmit();
  })()`);
  const token = await until(() => evaluate("localStorage.getItem('token')"), "The isolated owner could not sign in normally.");
  assert.equal(await evaluate("localStorage.getItem('userId')"), actor);
  await until(() => evaluate("window.replicaSmokeAlerts.some((message) => /success/i.test(message))"),
    "The normal login confirmation was missing.");
  step = "device registration";
  const passphrase = "synthetic replica verification only";
  const enrolled = await evaluate(`window.smartKhataOfflineRead.enroll(${json(token)}, ${json(passphrase)})`);
  assert.match(enrolled.deviceId || JSON.stringify(enrolled), /^[a-f0-9]{24}$/);
  const registry = await evaluate(`window.smartKhataOfflineRead.devices(${json(token)})`);
  const device = registry.devices.find(({ id }) => id === enrolled.deviceId);
  assert.ok(device);
  const approved = await evaluate(`window.smartKhataOfflineRead.policy(${json(token)}, ${json(device.id)}, ${json({
    status: "approved", features: ["catalog"], days: 1, generation: device.generation,
  })})`);
  assert.equal(approved.status, "approved");
  const chosen = await evaluate(`window.smartKhataOfflineRead.prefer(${json(token)}, ${json(device.id)})`);
  assert.equal(chosen.preferredDeviceId, device.id);
  step = "dashboard preparation";
  await evaluate("location.hash = '#/dashboard'");
  await until(() => text("Prepare Offline"), "The ordinary Dashboard did not show Prepare Offline.");
  await evaluate("[...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Prepare Offline').click()");
  try {
    await until(() => text("Offline accounting data ready"), "The Dashboard did not confirm its accounting data.");
  } catch (error) {
    console.error("Accounting state", await replica());
    console.error("Dashboard accounting messages", await evaluate(`[...document.querySelectorAll('section [role="status"], section [role="alert"], section [aria-live]')]
      .map((element) => element.innerText.slice(0,300)).filter((line) => /offline|account|storage/i.test(line)).slice(-6)`));
    const diagnostic = await evaluate(`window.smartKhataTradingReplica.prepare(${json(token)})`);
    console.error("Direct protected preparation diagnostic", diagnostic);
    throw error;
  }
  const initial = await replica();
  assert.equal(initial.state, "data-ready");
  assert.equal(await evaluate("typeof window.smartKhataTradingDevelopment"), "undefined");
  const file = path.join(profile, "offline-runtime", "protected", "trading", actor, device.id, "database", "protected.sqlite");
  const first = fs.statSync(file);
  assert.ok(first.size > 0 && !fs.readFileSync(file).subarray(0, 16).includes(Buffer.from("SQLite format")));
  if (provisional) {
    const click = (label) => evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent.trim() === ${json(label)})?.click()`);
    const status = async () => (await evaluate("window.smartKhataTradingProvisional.status('en')")).value;
    step = "secure provisional preparation";
    await until(() => text("Offline Ready"), "The normal Dashboard could not prepare the provisional writer.");
    nativeOffline = true;
    contents.session.enableNetworkEmulation({ offline: true });
    // Session throttling blocks requests but may leave Chromium's OS connectivity signal online.
    await evaluate("Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }); window.dispatchEvent(new Event('offline'))");
    await until(() => evaluate("!navigator.onLine"), "The Windows renderer did not observe the disconnect.");
    await until(() => text("Start Offline Mode"), "The Dashboard lost the prepared writer while disconnected.");
    await click("Start Offline Mode");
    await until(async () => (await status())?.operationalState === "active", "Manual offline start did not activate the local writer.");
    async function saveInvoice(route, purchase) {
      step = purchase ? "offline Purchase" : "offline Sale";
      await evaluate(`location.hash = ${json(route)}`);
      await until(() => evaluate(`[...document.querySelectorAll('[data-trading-writer] form select')].slice(0, 2).filter((field) => field.options.length > 1).length === 2`),
        "The normal invoice screen did not load its local catalogue.");
      await evaluate(`(() => {
        const form = document.querySelector('[data-trading-writer] form');
        const [party, product] = form.querySelectorAll('select');
        for (const field of [party, product]) {
          field.value = field.options[1].value;
          field.dispatchEvent(new Event('change', { bubbles: true }));
        }
      })()`);
      await evaluate(`(() => {
        const form = document.querySelector('[data-trading-writer] form');
        const set = (field, value) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
          field.dispatchEvent(new Event('input', { bubbles: true }));
        };
        if (${purchase}) set(form.querySelector('input[maxlength="128"]'), 'WINDOWS-PROVISIONAL');
        set(form.querySelector('input[min="0.000001"]'), '1');
        form.requestSubmit();
      })()`);
      await until(() => text("Saved provisionally"), "The normal invoice screen did not save a provisional invoice offline.");
    }
    await saveInvoice("#/create-sale", false);
    await saveInvoice("#/purchase-invoice", true);
    step = "offline invoice PDF";
    const output = path.join(profile, "provisional-purchase.pdf");
    const downloaded = new Promise((resolve, reject) => contents.session.once("will-download", (_event, item) => {
      item.setSavePath(output);
      item.once("done", (_event, state) => state === "completed" ? resolve() : reject(new Error("The offline PDF download failed.")));
    }));
    await click("Save PDF");
    await downloaded;
    assert.equal(fs.readFileSync(output).subarray(0, 4).toString(), "%PDF");
    assert.equal((await status()).pending, 2);
    const saleCommitted = new Promise((resolve) => process.once("message", resolve));
    process.send({ event: "provisional-pending" });
    assert.equal(await saleCommitted, "sale-committed");
    await evaluate("location.hash = '#/dashboard'");
    step = "automatic reconnect and signed reconciliation";
    nativeOffline = false;
    contents.session.disableNetworkEmulation();
    await evaluate("delete navigator.onLine; window.dispatchEvent(new Event('online'))");
    await until(async () => (await status())?.operationalState === "verified", "The packaged runtime did not automatically reconcile after reconnect.", 45000);
    assert.equal((await status()).numberMappings.length, 2);
    step = "online restoration";
    await click("Restore Online Mode");
    await until(async () => (await status())?.operationalState === "online-restored", "The normal Dashboard did not restore online mode.");
    console.log("PASS packaged Windows provisional Sale, Purchase, offline PDF, automatic reconciliation and online restoration");
    app.quit();
    return;
  }
  const runtime = path.join(profile, "offline-runtime");
  const { windowsReadStore } = require(path.join(archive, "electron", "offlineReadStore.js"));
  const { windowsAccountingStore } = require(path.join(archive, "electron", "tradingReplicaIpc.js"));
  const { postingBaseline } = require(path.join(archive, "backend", "services", "tradingReplicaProtocol.js"));
  const store = windowsAccountingStore(runtime, safeStorage, windowsReadStore(runtime, safeStorage));
  async function savedCounter() {
    return postingBaseline((await store.read(await store.owner())).records).counters["sale.create"];
  }
  const initialCounter = await savedCounter();
  step = "automatic refresh";
  const afterSale = new Promise((resolve) => process.once("message", resolve));
  process.send({ event: "ready" });
  assert.equal(await afterSale, "sale-committed");
  const updated = await until(async () => {
    const value = await replica();
    return value.state === "data-ready" && value.asOf > initial.asOf && await savedCounter() === initialCounter + 1 && value;
  }, "The packaged runtime did not refresh the signed accounting data automatically.", 55000);
  assert.ok(updated.asOf > initial.asOf);
  const rendererStatus = await replica();
  assert.deepEqual(Object.keys(rendererStatus).sort(), ["asOf", "state", "validUntil"]);
  assert.equal(await evaluate("window.replicaSmokeAlerts.length"), 1);
  console.log("PASS packaged Windows Dashboard prepared and automatically refreshed the encrypted accounting replica through the normal API");
  app.quit();
}

const deadline = setTimeout(() => { console.error("Windows accounting replica smoke timed out during", step); app.exit(1); }, provisional ? 125000 : 95000);
run().then(() => clearTimeout(deadline), (error) => { clearTimeout(deadline); console.error(error); app.exit(1); });
