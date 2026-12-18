const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const { sign } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { app, session } = require("electron");
const { createTradingDevelopmentHost } = require("./tradingDevelopmentIpc");
const { openProtectedDatabase, generateRecoveryKey } = require("../backend/services/protectedDatabase");
const { beginNumberClock, createSyntheticNumberLedger, openNumberedSyncStore } = require("../backend/services/localFinancialNumbers");
const { offlineSigner } = require("../backend/services/offlineReadTokens");
const { createTradingLocalPosting } = require("../backend/services/tradingLocalPosting");
const { createFinancialOutbox } = require("../backend/services/financialSyncOutbox");
const { createFinancialSyncWorker } = require("../backend/services/financialSyncWorker");
const { createManualFinancialMode } = require("../backend/services/manualFinancialMode");
const { createFixtureSyncTransport } = require("../backend/services/financialSyncTransport");
const { APP_URL } = require("./runtimeIpc");

const f = JSON.parse(fs.readFileSync(0, "utf8"));
assert.equal(path.dirname(f.root), path.resolve(os.tmpdir()));
assert.match(path.basename(f.root), /^smartkhata-sync-test-/);
const profile = fs.mkdtempSync(path.join(app.getPath("appData"), "smartkhata-phase6-ui-"));
app.setPath("userData", profile);
const options = { rootKey: Buffer.from(f.rootKey, "hex"), scope: f.scope };
const database = openProtectedDatabase(path.join(f.root, "database"), options);
const continuity = openProtectedDatabase(path.join(f.root, "continuity"), options);
const hello = beginNumberClock(f.publicKey);
const signed = offlineSigner(f.testSigningKey).issue({ type: "synthetic-write-time", ...f.identity, at: f.now, challenge: hello.challenge });
const clock = hello.establish(signed, f.identity);
const store = openNumberedSyncStore(database, continuity, f.identity);
const posting = createTradingLocalPosting({ store, publicKey: f.publicKey, identity: f.identity, clock: () => clock.now() });
const numbering = createSyntheticNumberLedger({ database, continuity, publicKey: f.publicKey, context: f.identity, clock });
const outbox = createFinancialOutbox({ store, posting, numbering, identity: f.identity, publicKey: f.publicKey });

if (["before-commit", "after-commit"].includes(f.stage)) {
  const hold = () => { fs.writeSync(1, "PHASE6_DB_HELD\n"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); };
  outbox.enqueue(f.command, f.stage === "before-commit" ? hold : undefined);
  hold();
}

const proof = (value) => sign("sha256", Buffer.from(value), { key: f.manual.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
const transport = f.manual ? createFixtureSyncTransport({ origin: f.manual.origin, deviceId: f.identity.clientDeviceId,
  sign: proof, getToken: () => f.manual.token }) : { health: async () => ({ ok: false, code: "NETWORK_UNAVAILABLE" }) };
const worker = createFinancialSyncWorker({ outbox, transport });
async function manualRequest(operation, body = {}) {
  const response = await fetch(new URL(`/fixture-manual/${operation}`, f.manual.origin), { method: "POST", redirect: "error",
    signal: AbortSignal.timeout(10000), headers: { Authorization: `Bearer ${f.manual.token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(), { code: result.code });
  return result;
}
const manualMode = f.manual && createManualFinancialMode({ authority: {
  status: () => manualRequest("status"), challenge: () => manualRequest("challenge"), step: (_req, action, body) => manualRequest(action, body),
}, transport, ownerRequest: () => ({}), sign: proof, outbox, worker, epoch: f.identity.epoch });
const recoveryKey = f.manual ? generateRecoveryKey() : null;
const backupFile = recoveryKey && database.createBackup(path.join(f.root, "manual-smoke-backup"), recoveryKey);
const backup = backupFile ? { status: () => ({ configured: true,
  ready: database.securityReadiness({ backupDirectory: backupFile.directory, recoveryKey }).prerequisitesMet, lastVerifiedAt: Date.now() }),
  start() {}, stop() {} } : null;
let authorized = true;
const host = createTradingDevelopmentHost({ outbox, posting, numbering, worker, authorized: () => authorized,
  certificates: f.certificates, grant: f.grant, backup, manualMode, clock: () => clock.now() });

const opened = once(app, "browser-window-created");
require("./main").configureDevelopmentTrading(host, f.assets);

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (_details, callback) => callback({ cancel: true }));
  const [, window] = await opened;
  window.hide();
  await window.loadURL(`${APP_URL}#${f.route?.path ?? f.operations?.[0]?.path ?? f.path ?? "/offline-read"}`);
  const script = (source) => window.webContents.executeJavaScript(source);
  const page = (expression) => script(`(() => { const root = document.querySelector('[data-trading-writer]'); return root && (${expression}); })()`);
  async function until(expression) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) { if (await page(expression)) return; await delay(40); }
    assert.fail(`Development Trading control did not load: ${expression}`);
  }
  async function press(label) {
    const control = `Array.from(root.querySelectorAll('button')).find((button) => button.textContent === ${JSON.stringify(label)} && !button.disabled)`;
    await until(`Boolean(${control})`);
    await page(`(${control}).click()`);
  }
  if (f.manual) {
    await script(`localStorage.setItem('token', ${JSON.stringify(f.manual.token)});
      localStorage.setItem('userId', ${JSON.stringify(f.identity.actorId)});
      localStorage.setItem('user', JSON.stringify({ accountRole: 'owner', isActive: true }));
      location.hash = '#/dashboard';`);
    await until("root.innerText.includes('Offline Ready')");
    assert.equal(await page("Boolean(root.querySelector('form'))"), false);
    await press("Start Offline Mode");
    await until("!root.innerText.includes('Offline Ready')");
    await script("location.hash = '#/create-sale'");
  }
  await until(`Boolean(root.querySelector('form'))`);
  const choose = async (label, value, index = 0) => {
    const control = `Array.from(root.querySelectorAll('form label')).filter((label) => label.firstChild.textContent.trim() === ${JSON.stringify(label)})[${index}]`;
    const literal = JSON.stringify(value);
    await until(`(() => { const field = (${control})?.querySelector('input,select');
      return field && (field.tagName !== 'SELECT' || Array.from(field.options).some((option) => option.value === ${literal})); })()`);
    await page(`(() => { const field = (${control}).querySelector('input,select');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${literal});
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
  };
  if (f.route) {
    for (const [label, value] of Object.entries(f.route.fields)) await choose(label, value);
    await page("root.querySelector('form button[type=submit]').click()");
    await until("root.innerText.includes('Saved locally') || root.innerText.includes('Retry scheduled')");
    const [saved] = posting.findInvoices();
    assert.equal(saved.source.type, f.route.operation);
    assert.equal(saved.source.partyName, f.route.fields.Name);
    authorized = false;
    assert.equal(await script("window.smartKhataTradingDevelopment.draft().then((r) => r.error)"), "DENIED");
    console.log(`PASS normal Trading route ${f.route.path} saved ${f.route.operation} through the trusted Windows host`);
    return;
  }
  if (f.operations) {
    let previousSource;
    for (const { tab, type, fields, tender, quantity, path: normalRoute, previousField, printable = true } of f.operations) {
      if (normalRoute) await window.loadURL(`${APP_URL}#${normalRoute}`);
      const tabControl = `Array.from(root.querySelectorAll('button')).find((button) => button.textContent === ${JSON.stringify(tab)})`;
      await until(`Boolean((${tabControl}) && !(${tabControl}).disabled)`);
      await page(`(${tabControl}).click()`);
      await until(`Boolean(root.querySelector('form button[type=submit]'))`);
      if (tender) await choose("Tender", tender);
      const controls = Array.isArray(fields) ? fields : Object.entries(fields);
      for (const [label, value, index] of controls) await choose(label, value, index);
      if (previousField) await choose(previousField, previousSource);
      if (quantity) {
        await until("Boolean(root.querySelector('form input[type=number]'))");
        await page(`(() => { const field = root.querySelector('form input[type=number]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(quantity)});
          field.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      }
      await page("root.querySelector('form button[type=submit]').click()");
      await until(`root.innerText.includes('Saved locally') || root.innerText.includes('Retry scheduled')`);
      const [saved] = posting.findInvoices();
      assert.equal(saved.source.type, type);
      previousSource = saved.source.id;
      if (printable) {
        const bytes = await script(`window.smartKhataTradingDevelopment.render(${JSON.stringify(saved.source.id)}, 'en', 'pdf')
          .then((result) => result.value?.length || 0)`);
        assert.ok(bytes > 1000);
      }
      if (normalRoute) console.log(`PASS normal Trading route ${normalRoute} saved ${type}${printable ? ' and printed the record' : ''}`);
    }
    authorized = false;
    assert.equal(await script("window.smartKhataTradingDevelopment.draft().then((r) => r.error)"), "DENIED");
    return;
  }
  await choose("Customer", f.customer);
  await choose("Product", f.product);
  await choose("Quantity", "0.5");
  await choose("Rate", "12");
  await page(`Array.from(root.querySelectorAll('button')).find((b) => b.textContent === 'Save invoice').click()`);
  await until(`root.innerText.includes('DEV-S-') && root.innerText.includes('Saved locally')`);
  const invoice = posting.findInvoices()[0];
  assert.equal(invoice.source.partyId, f.customer);
  assert.equal(invoice.source.net, 6);
  assert.equal(invoice.source.lines[0].quantity, 0.5);
  assert.equal(posting.invoice(invoice.source.id).state, "pending");
  assert.equal(await script(`window.smartKhataTradingDevelopment.open(${JSON.stringify(invoice.source.id)}).then((r) => r.value.source.id)`), invoice.source.id);
  if (f.manual) {
    await script("location.hash = '#/dashboard'");
    await press("Go Online & Sync");
    await until("root.innerText.includes('Synchronization complete. Confirm online restoration.')");
    await press("Restore Online Mode");
    const deadline = Date.now() + 10000;
    let state;
    do {
      state = (await manualRequest("status")).state;
      if (state === "transferred") break;
      await delay(50);
    } while (Date.now() < deadline);
    assert.equal(state, "transferred");
    console.log("PASS normal Trading Dashboard explicitly started, synchronized and restored the prepared Windows writer");
  }
  authorized = false;
  assert.equal(await script("window.smartKhataTradingDevelopment.draft().then((r) => r.error)"), "DENIED");
  console.log(`PASS normal Trading route ${f.path} selected an existing customer and product and saved a durable Sale`);
}

run().then(() => finish(0), (error) => { console.error(error); finish(1); });

function finish(code) {
  worker.stop();
  database.close();
  continuity.close();
  options.rootKey.fill(0);
  recoveryKey?.fill(0);
  app.exit(code);
}
