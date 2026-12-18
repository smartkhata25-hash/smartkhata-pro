// Run only with the synthetic verification frontend and matching temporary fixture key.
const assert = require("node:assert/strict");
const { app, BrowserWindow, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { offlineSigner, verifyProof, nonce } = require("../backend/services/offlineReadTokens");
const { digest } = require("../backend/services/offlineReadPolicy");

const browser = process.argv.includes("--browser");
const mobileViewport = browser && process.argv.includes("--mobile-viewport");
const checkOwnerPreparation = !browser && process.argv.includes("--prepare-check");
const root = process.env.SMARTKHATA_PHASE3_WEB;
const fixture = process.env.SMARTKHATA_TEST_SIGNING_DIR;
const screenshotRoot = process.env.SMARTKHATA_PHASE83_SCREENSHOTS && fs.realpathSync.native(process.env.SMARTKHATA_PHASE83_SCREENSHOTS);
if (!fixture || !root) throw new Error("A synthetic build and fixture key are required.");
if (screenshotRoot && (!browser || path.dirname(screenshotRoot).toLowerCase() !== fs.realpathSync.native(os.tmpdir()).toLowerCase() ||
    !/^smartkhata-phase83-screens-[\w-]+$/.test(path.basename(screenshotRoot)))) throw new Error("A disposable screenshot directory is required.");
const profile = fs.mkdtempSync(path.join(app.getPath("appData"), "smartkhata-phase3-smoke-"));
app.setPath("userData", profile);
const signer = offlineSigner(fs.readFileSync(path.join(fixture, "sign-fixture.pem")));
const anchor = fs.readFileSync(path.join(fixture, "verify-public.txt"), "utf8");
process.env.SMARTKHATA_OFFLINE_READ_PUBLIC_KEY = anchor;
process.env.SMARTKHATA_OFFLINE_READ_API = "http://localhost:5000";
const origin = "http://localhost:5000";
const tenantId = "100000000000000000000001";
const actorId = checkOwnerPreparation ? tenantId : "100000000000000000000002";
const deviceId = "100000000000000000000003";
const authorization = "synthetic-offline-smoke-token";
const syntheticName = "SYNTHETIC TRADING 9193";
const mime = { ".js": "application/javascript", ".html": "text/html", ".css": "text/css", ".json": "application/json",
  ".ttf": "font/ttf", ".png": "image/png", ".svg": "image/svg+xml" };
let device;
let generation = 0;
let revoked = false;
let interrupted = false;
const issuedChallenges = new Set();
let preparationChecks = 0;
let deviceRequests = 0;
let transportOffline = false;
let removedDeviceChecks = 0;
let webVersion = 1;

const respond = (res, status, value) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
const sampleBusiness = { _id: tenantId, name: "Synthetic Trading Business", email: "business@example.test", accountRole: "owner", isActive: true };
const sampleSettings = { enabled: true, suspendWriting: false, chargePaisa: 250000, startsOn: "2026-12-01", expiresOn: "2026-12-31",
  paymentStatus: "paid", paymentMethod: "cash", reference: "Synthetic receipt reference" };
const sampleAccess = { state: "active", read: true, write: true, expiresAt: Date.UTC(2026, 11, 31, 19) };
const server = http.createServer(async (req, res) => {
  try {
    if (transportOffline) return req.socket.destroy();
    const url = new URL(req.url, origin);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Access-Control-Allow-Origin", browser ? origin : "app://smart-khata");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (checkOwnerPreparation && req.method === "GET") {
      if (url.pathname === "/api/auth/check-device") return respond(res, 200, {});
      if (["/api/notifications/my", "/api/dashboard-alerts"].includes(url.pathname)) {
        return respond(res, req.headers.authorization === `Bearer ${authorization}` ? 200 : 401, []);
      }
    }
    if (screenshotRoot && req.headers.authorization === `Bearer ${authorization}`) {
      if (url.pathname === "/api/auth/admin/users") return respond(res, 200, [sampleBusiness]);
      if (url.pathname === `/api/auth/admin/users/${tenantId}/offline-package`) return respond(res, 200, {
        business: sampleBusiness, settings: sampleSettings, access: sampleAccess, authority: { state: "cloud" },
        history: [{ ...sampleSettings, version: 1, at: Date.UTC(2026, 11, 1, 12) }], version: 1,
      });
    }
    if (url.pathname.startsWith("/api/offline-read/")) {
      if (req.headers.authorization !== `Bearer ${authorization}`) return respond(res, 401, {});
      const action = url.pathname.split("/").at(-1);
      if (action === "status") return respond(res, 200, { tenantId, actorId, enabled: true,
        ...((screenshotRoot || checkOwnerPreparation) && { owner: true, package: sampleAccess, enrolled: Boolean(device) }) });
      if (action === "devices" && screenshotRoot) {
        const profiles = [
          { id: deviceId, actorId: tenantId, accountRole: "owner", accountName: "Synthetic Owner", platform: "windows", number: "001",
            name: "Windows till", eligible: true, connection: "online" },
          { id: "100000000000000000000004", actorId, accountRole: "staff", accountName: "Synthetic Staff", platform: "browser", number: "002",
            name: "Stockroom browser", eligible: false, connection: "recent" },
        ].map((entry) => ({ ...entry, days: 1, features: ["catalog", "stock"], status: "approved", generation: 2,
          firstRegistered: new Date(Date.UTC(2026, 11, 1)), lastSeen: new Date(), lastSuccessfulSync: new Date() }));
        return respond(res, 200, { devices: profiles, package: sampleAccess, preferredDeviceId: deviceId,
          features: ["catalog", "stock", "sales"], browserFeatures: ["catalog", "stock"], financialAuthority: { state: "cloud" } });
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (action === "challenge") {
        if (revoked) { removedDeviceChecks++; return respond(res, 403, {}); }
        const data = body.purpose === "enroll" ? body : device;
        if (!data) return respond(res, 403, {});
        const issuedChallenge = signer.issue({ tenantId, actorId, deviceId, type: body.purpose, installationId: data.installationId,
          publicKey: data.publicKey, platform: data.platform, revision: "fixture-policy", exp: Date.now() + 120000, nonce: nonce() });
        issuedChallenges.add(issuedChallenge);
        return respond(res, 200, { challenge: issuedChallenge });
      }
      const challenge = signer.read(body.challenge);
      if (!challenge || !issuedChallenges.delete(body.challenge) || !verifyProof(challenge.publicKey, body.challenge, body.proof)) return respond(res, 403, {});
      if (action === "enroll" && challenge.type === "enroll") {
        device = challenge;
        return respond(res, 200, { id: deviceId, actorId, status: "approved", platform: device.platform });
      }
      if (action === "heartbeat" && challenge.type === "heartbeat") return respond(res, 200, { verifiedAt: new Date() });
      if (checkOwnerPreparation && action === "prepare-check" && challenge.type === "prepare-check" && device.platform === "windows") {
        preparationChecks++;
        return respond(res, 200, { package: "active", device: { id: deviceId, platform: device.platform, number: "001" },
          authority: "cloud", preparationAvailable: false, blockers: ["shared.period-lock-writers", "shared.jobs-provisioning-read-side-effects"] });
      }
      if (action !== "snapshot" || revoked || challenge.type !== "refresh") return respond(res, 403, {});
      deviceRequests++;
      if (interrupted) return respond(res, 503, {});
      generation++;
      const asOf = Date.now();
      const snapshot = JSON.stringify({ module: "trading", from: new Date(asOf - 86400000).toISOString(), asOf: new Date(asOf).toISOString(),
        projections: { products: [{ id: "product", name: `${syntheticName} ${generation}`, unit: "box", sellingRate: 0, quantity: 8 }] } });
      const grant = signer.issue({ tenantId, actorId, deviceId, type: "offline-read", version: 1, generation: 1,
        platform: device.platform, installationId: device.installationId, publicKey: device.publicKey, permissionRevision: "fixture-policy",
        snapshotId: nonce(), asOf, exp: asOf + 86400000, scope: ["catalog", "stock"], hash: digest(snapshot) });
      return respond(res, 200, { snapshot, grant });
    }
    if (!browser || req.method !== "GET") return res.writeHead(404).end();
    if (["/", "/index.html"].includes(url.pathname)) {
      const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end(index.replace("</head>", `<meta name="phase3-fixture-release" content="${webVersion}"></head>`));
    }
    const file = path.resolve(root, `.${url.pathname === "/" ? "/index.html" : url.pathname}`);
    if (!file.startsWith(path.resolve(root) + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end();
    res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  } catch { res.writeHead(400).end(); }
});

async function until(check, label, timeout = 50000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(200);
  }
  throw new Error(`Smoke test timed out: ${label}`);
}

async function verify(window) {
  if (!screenshotRoot) window.setOpacity(0);
  const contents = window.webContents;
  contents.on("console-message", (event) => {
    if (event.level === "error") console.error("Renderer:", event.message);
  });
  const evaluate = (code) => contents.executeJavaScript(code);
  const text = (value) => evaluate(`document.body.innerText.includes(${JSON.stringify(value)})`);
  const button = (name) => evaluate(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(name)} && !x.disabled)?.click()`);
  async function screenshot(file) {
    await evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
    await delay(650);
    contents.debugger.attach("1.3");
    try {
      const { data } = await contents.debugger.sendCommand("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(file, Buffer.from(data, "base64"), { flag: "wx" });
    } finally { contents.debugger.detach(); }
  }
  const passphrase = "synthetic phase three only";
  const shellVersion = () => evaluate(`(async () => {
    const cache = await caches.open('smartkhata-public-shell:/:active');
    const response = await cache.match(location.origin + '/__offline_public_shell_version');
    return response && response.text();
  })()`);
  async function enterPassphrase() {
    await evaluate(`(() => {
      const field = document.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(passphrase)});
      field.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
    await evaluate("document.querySelector('input[type=password]').form.requestSubmit()");
  }
  const location = browser ? `${origin}/#/offline-read` : "app://smart-khata/index.html#/offline-read";
  if (browser) await window.loadURL(location);
  await evaluate(`localStorage.setItem('token', ${JSON.stringify(authorization)}); localStorage.setItem('userId', ${JSON.stringify(actorId)});`);
  if (browser) await window.loadURL(location);
  else await evaluate("location.hash = '#/offline-read'");
  if (mobileViewport) {
    const width = await evaluate("window.innerWidth");
    assert.ok(width >= 375 && width <= 410, `Expected a mobile layout, got ${width} CSS pixels`);
    console.log(`Verified mobile layout at ${width} CSS pixels in Chromium`);
  }
  try { await until(() => text("Enrol this device"), "enrollment form", 20000); } catch (cause) {
    console.error("Enrollment page:", await evaluate(`({ text: document.body.innerText.slice(0, 500), hash: location.hash,
      online: navigator.onLine, secure: isSecureContext, locks: !!navigator.locks, storage: !!window.indexedDB,
      bridge: !!window.smartKhataOfflineRead, tokenPresent: !!localStorage.getItem('token') })`));
    throw cause;
  }
  await enterPassphrase();
  await until(() => text("Refresh data"), "device proof and local passphrase");
  await button("Refresh data");
  await until(() => text(`${syntheticName} 1`), "first snapshot and projection screen");
  assert.equal(await text("Selling rate"), true);
  assert.equal(await text("Quantity"), true);
  if (checkOwnerPreparation) {
    await evaluate("location.hash = '#/dashboard'");
    await until(() => text("Prepare Offline"), "ordinary Windows owner Dashboard");
    await button("Prepare Offline");
    try {
      await until(() => text("Accounting period locks"), "specific signed financial preparation blocker", 15000);
    } catch (cause) {
      console.error("Preparation checks already accepted:", preparationChecks);
      console.error("Dashboard:", await evaluate(`document.body.innerText.slice(0, 850)`));
      throw cause;
    }
    assert.equal(await text("Automatic tasks and record setup"), true);
    assert.equal(await text("Preferred Windows device verified"), true);
    assert.equal(await text("Protected Windows storage ready"), true);
    assert.equal(await text("Verified independent backup required"), true);
    assert.equal(await text("Offline Ready"), false);
    assert.equal(await evaluate("typeof window.smartKhataTradingDevelopment"), "undefined");
    assert.equal(preparationChecks, 1);
    if (process.env.SMARTKHATA_PREPARATION_SCREENSHOT) await screenshot(process.env.SMARTKHATA_PREPARATION_SCREENSHOT);
    console.log("PASS normal packaged Windows Dashboard verifies ownership and shows preparation blockers without development writer IPC");
    return;
  }
  if (browser) {
    assert.equal(await text("Local data"), true);
    assert.equal(await evaluate("typeof window.smartKhataTradingDevelopment"), "undefined");
  }
  if (screenshotRoot) {
    await button("Manage Devices");
    await until(() => text("Windows till"), "owner device cards");
    await screenshot(path.join(screenshotRoot, "owner-device-management.png"));
  }
  if (browser) {
    await until(() => evaluate("Boolean(navigator.serviceWorker.controller)"), "versioned app shell service worker", 120000);
    const protectedStorage = await evaluate(`new Promise((resolve,reject) => {
      const open = indexedDB.open('smartkhata-offline-read',1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => { const db = open.result; const get = db.transaction('replica').objectStore('replica').get('active');
        get.onsuccess = () => { const item = get.result; db.close();
          resolve(Boolean(item.packed.encrypted && !item.identity.privateKey.extractable && !JSON.stringify(item).includes('SYNTHETIC TRADING 9193'))); }; };
    })`);
    assert.equal(protectedStorage, true);
    assert.equal(await evaluate(`(async () => {
      const names = (await caches.keys()).filter(key => key.startsWith('smartkhata-public-shell:'));
      if (!names.length) return false;
      for (const name of names) for (const request of await (await caches.open(name)).keys()) {
        if (new URL(request.url).pathname.startsWith('/api/') || request.headers.has('Authorization')) return false;
      }
      return await (await fetch('/api/offline-read/status', { cache: 'no-store' })).status === 401;
    })()`), true);
    const previous = await shellVersion();
    assert.ok(previous);
    webVersion = 2;
    await evaluate("navigator.serviceWorker.controller.postMessage('UPDATE_PUBLIC_SHELL')");
    await until(async () => { const version = await shellVersion(); return version && version !== previous; }, "new service-worker shell version");
    console.log("PASS public shell version refresh and authenticated API exclusion");
    const originalSnapshot = await evaluate(`new Promise((resolve, reject) => {
      const open = indexedDB.open('smartkhata-offline-read', 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const request = db.transaction('replica').objectStore('replica').get('active');
        request.onsuccess = () => { db.close(); resolve(request.result.meta.id); };
      };
    })`);
    await evaluate(`(() => {
      window.originalReplicaPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (state, key) {
        if (key === 'active' && state.meta?.id && state.meta.id !== ${JSON.stringify(originalSnapshot)}) {
          throw new DOMException('Synthetic quota exhaustion', 'QuotaExceededError');
        }
        return window.originalReplicaPut.call(this, state, key);
      };
    })()`);
    try {
      await button("Refresh data");
      await until(() => text("Refresh could not finish."), "storage exhaustion feedback");
      assert.equal(await text(`${syntheticName} 1`), true);
    } finally {
      await evaluate("IDBObjectStore.prototype.put = window.originalReplicaPut; delete window.originalReplicaPut;");
    }
    console.log("PASS simulated IndexedDB quota exhaustion preserves the existing verified encrypted snapshot");
  } else {
    const root = path.join(profile, "offline-runtime", "protected", "offline-read");
    const artifact = fs.readdirSync(root).find((name) => name.startsWith("replica-"));
    const location = path.join(root, artifact);
    const db = fs.readFileSync(path.join(location, "database", "protected.sqlite"));
    assert.equal(db.includes("SQLite Format 3\0"), false);
    assert.equal(db.includes(syntheticName), false);
    assert.equal(fs.readdirSync(path.join(location, "backup")).length, 1);
    assert.equal(await evaluate("typeof window.smartKhataOfflineRead.query"), "undefined");
  }
  console.log(`PASS ${browser ? "browser ciphertext and nonextractable key" : "Windows encrypted SQLite, DPAPI and backup gate"}; Trading UI displays saved values`);

  interrupted = true;
  await button("Refresh data");
  await until(() => text("Refresh could not finish."), "interrupted refresh banner");
  assert.equal(await text(`${syntheticName} 1`), true);
  interrupted = false;
  contents.debugger.attach("1.3");
  await contents.debugger.sendCommand("Network.enable");
  const connectivity = (offline) => contents.debugger.sendCommand("Network.emulateNetworkConditions", {
    offline, latency: 0, downloadThroughput: offline ? 0 : -1, uploadThroughput: offline ? 0 : -1,
  });
  transportOffline = true;
  await connectivity(true);
  await until(() => evaluate("!navigator.onLine"), "offline browser event");
  await evaluate("window.phase3SmokePreviousDocument = true");
  const reloaded = once(contents, "did-finish-load");
  contents.reload();
  await reloaded;
  assert.equal(await evaluate("Boolean(window.phase3SmokePreviousDocument)"), false);
  await until(() => text("Read-only"), "offline app launch");
  if (browser) {
    try { await until(() => text("Unlock"), "offline browser local unlock", 15000); } catch (cause) {
      console.error("Offline page:", await evaluate(`({ text: document.body.innerText.slice(0, 600), hash: location.hash,
        online: navigator.onLine, secure: isSecureContext, controller: !!navigator.serviceWorker.controller })`));
      throw cause;
    }
    assert.equal(await text(syntheticName), false);
    assert.equal(await evaluate("document.querySelector('meta[name=phase3-fixture-release]').content"), "2");
    await enterPassphrase();
  } else {
    await until(() => text("Open saved data"), "offline encrypted data control");
    await button("Open saved data");
  }
  await until(() => text(`${syntheticName} 1`), "offline projection restored");
  assert.equal(await text("Refresh data"), false);
  assert.equal(await text("Create Invoice"), false);
  if (!browser) assert.equal(await text("Online sign-in and financial changes require the online service."), true);
  const before = deviceRequests;
  transportOffline = false;
  await connectivity(false);
  await until(() => deviceRequests > before && generation >= 2, "automatic authorized reconnect refresh");
  await connectivity(true);
  await until(() => evaluate("!navigator.onLine"), "offline state before device revocation");
  revoked = true;
  await connectivity(false);
  await until(() => removedDeviceChecks > 0, "server revalidates the revoked device on reconnect");
  await until(() => text("Enrol this device"), "revoked device no longer holds local authorization");
  assert.equal(await text(syntheticName), false);
  if (browser) {
    await evaluate(`(async () => Promise.all((await caches.keys())
      .filter(key => key.startsWith('smartkhata-public-shell:')).map(key => caches.delete(key))))()`);
    await evaluate(`new Promise((resolve,reject) => {
      const deletion = indexedDB.deleteDatabase('smartkhata-offline-read');
      deletion.onsuccess = () => resolve(); deletion.onerror = () => reject(deletion.error);
    })`);
    revoked = false;
    const recovered = once(contents, "did-finish-load");
    contents.reload();
    await recovered;
    await until(() => text("Enrol this device"), "fresh enrollment after browser data clearing");
    await until(shellVersion, "public shell re-cached after clearing browser storage");
    assert.equal(await text(syntheticName), false);
    await enterPassphrase();
    await until(() => text("Refresh data"), "browser recovery after data clearing");
    await button("Refresh data");
    await until(() => text(syntheticName), "new snapshot after browser data clearing");
    console.log("PASS cleared browser storage required a new enrollment and snapshot");
  }
  contents.debugger.detach();
  console.log("PASS interruption retention, offline app launch, offline unlock, reconnect refresh and revocation");
  if (screenshotRoot) {
    await evaluate(`localStorage.setItem('token', ${JSON.stringify(authorization)}); localStorage.setItem('userId', ${JSON.stringify(actorId)});
      localStorage.setItem('user', JSON.stringify({ role: 'admin', isActive: true }));`);
    await window.loadURL(`${origin}/#/admin/devices`);
    await until(() => text("Synthetic Trading Business"), "admin business row");
    await button("Offline package");
    await until(() => text("Save package"), "admin package dialog");
    await screenshot(path.join(screenshotRoot, "admin-offline-package.png"));
    console.log("PASS owner device screen and admin package dialog rendered with synthetic records");
  }
}

async function run() {
  await new Promise((resolve, reject) => server.once("error", reject).listen(5000, "localhost", resolve));
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, ({ url }, callback) => {
    callback({ cancel: new URL(url).origin !== origin });
  });
  if (browser) {
    const size = mobileViewport ? { width: 390, height: 844, useContentSize: true } :
      screenshotRoot ? { width: 1120, height: 950, useContentSize: true } : {};
    const window = new BrowserWindow({ ...size, show: false, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true,
      ...(screenshotRoot && { offscreen: true, backgroundThrottling: false }) } });
    await verify(window);
  } else {
    await verify(await desktopWindow);
  }
  server.close();
  const target = browser ? (mobileViewport ? "Chromium PWA, mobile viewport: 5" : "Chromium PWA, desktop viewport: 5") :
    checkOwnerPreparation ? "Packaged Windows Dashboard: 1" : "Electron Windows: 2";
  console.log(`${target} passed, 0 failed`);
  app.quit();
}

const desktopWindow = browser ? null : new Promise((resolve) => {
  app.once("browser-window-created", (_event, created) => {
    created.webContents.once("did-finish-load", () => setImmediate(() => resolve(created)));
  });
  const archive = process.env.SMARTKHATA_SMOKE_ASAR;
  if (archive) require(path.join(archive, "electron", "main.js"));
  else require("./main").configureDevelopmentTrading(null, root);
});
const timer = setTimeout(() => { console.error("Offline read smoke timed out."); app.exit(1); }, 240000);
run().then(() => clearTimeout(timer), (cause) => { clearTimeout(timer); console.error(cause); app.exit(1); });
