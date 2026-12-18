// Run with the Windows Electron binary. This file is excluded from packaging.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { format } = require("node:util");
const { app, safeStorage, session } = require("electron");

const profile = fs.mkdtempSync(path.join(app.getPath("appData"), "smartkhata-phase2b-smoke-"));
app.setPath("userData", profile);
const archive = process.env.SMARTKHATA_SMOKE_ASAR;
const archivePath = (...parts) => path.join(archive || path.resolve(__dirname, ".."), ...parts);
let origin;
let server;
let failed = false;
const closedOutput = new WeakSet();
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error) => {
    closedOutput.add(stream);
    if (error.code !== "EPIPE") failed = true;
  });
}

function report(primary, ...message) {
  const alternate = primary === process.stdout ? process.stderr : process.stdout;
  const available = (stream) => !closedOutput.has(stream) && !stream.destroyed;
  const line = `${format(...message)}\n`;
  if (!available(primary)) {
    if (available(alternate)) alternate.write(line);
    return;
  }
  primary.write(line, (error) => {
    if (!error) return;
    closedOutput.add(primary);
    if (error.code !== "EPIPE") failed = true;
    if (available(alternate)) {
      const issue = error.code === "EPIPE" ? "Desktop smoke output receiver closed (EPIPE)." : format(error);
      alternate.write(`${issue}\n${line}`);
    }
  });
}

app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] },
    ({ url }, callback) => callback({ cancel: !origin || new URL(url).origin !== origin }));
});

async function until(predicate) {
  for (let i = 0; i < 60; i++) {
    if (await predicate()) return;
    await delay(250);
  }
  throw new Error("Desktop shell did not reach its expected state.");
}

async function verifyProtectedRuntime() {
  const { withRuntimeKey, protectRuntimeKey } = require(archivePath("electron", "runtimeKey.js"));
  const { openProtectedDatabase, inspectProtectedBackup, generateRecoveryKey } =
    require(archivePath("backend", "services", "protectedDatabase.js"));
  const runtime = path.join(profile, "offline-runtime");
  const directory = path.join(runtime, "protected");
  const scope = { tenantId: "smoke-tenant", installationId: "smoke-installation" };
  const payload = Buffer.from("SYNTHETIC_PACKAGED_CUSTOMER_BALANCE_4091".repeat(128));
  const recoveryKey = generateRecoveryKey();
  const dpapiFile = path.join(runtime, "runtime-key.dpapi");
  assert.doesNotMatch(fs.readFileSync(dpapiFile).toString(), /^[a-f0-9]{64}$/);
  let backup;
  try {
    await withRuntimeKey(runtime, safeStorage, (rootKey) => {
      const db = openProtectedDatabase(directory, { scope, rootKey, create: true });
      try {
        assert.equal(db.securityReadiness().prerequisitesMet, false);
        db.transact(0, (tx) => tx.put("customer", payload));
        assert.equal(fs.readFileSync(path.join(directory, "protected.sqlite-wal")).includes(payload.subarray(0, 48)), false);
        backup = db.createBackup(path.join(profile, "backup-fixture"), recoveryKey);
        assert.deepEqual(db.securityReadiness({ backupDirectory: backup.directory, recoveryKey }), {
          prerequisitesMet: true, sensitiveDataAllowed: false, offlinePostingEnabled: false,
        });
      } finally {
        db.close();
      }
    });
    const savedKey = dpapiFile + ".fixture";
    fs.renameSync(dpapiFile, savedKey);
    try {
      await assert.rejects(protectRuntimeKey(runtime, safeStorage), { code: "LOCAL_KEY_MISSING" });
      assert.equal(fs.existsSync(dpapiFile), false);
      assert.deepEqual(inspectProtectedBackup(backup.directory, { scope, recoveryKey, recordId: "customer" }).content, payload);
      const invalidKey = await safeStorage.encryptStringAsync("invalid-synthetic-key");
      fs.writeFileSync(dpapiFile, invalidKey, { flag: "wx" });
      await assert.rejects(protectRuntimeKey(runtime, safeStorage), { code: "LOCAL_KEY_INVALID" });
      assert.deepEqual(fs.readFileSync(dpapiFile), invalidKey);
    } finally {
      fs.rmSync(dpapiFile, { force: true });
      fs.renameSync(savedKey, dpapiFile);
    }
    await withRuntimeKey(runtime, safeStorage, (rootKey) => {
      const reopened = openProtectedDatabase(directory, { scope, rootKey });
      try {
        reopened.transact(1, (tx) => assert.deepEqual(tx.get("customer"), payload));
      } finally {
        reopened.close();
      }
    });
  } finally {
    recoveryKey.fill(0);
  }
}

async function verifyOnlineShell(contents) {
  const token = "synthetic-desktop-session";
  const user = {
    _id: "fixture-staff", fullName: "Desktop Fixture", accountRole: "staff", role: "staff", permissions: [],
  };
  let loginCount = 0;
  let authenticatedRequests = 0;
  let expireSession = false;
  let expiredResponses = 0;
  const fixtureRequests = [];
  server = http.createServer(async (req, res) => {
    try {
      if (req.url === "/api/auth/login" || req.url === "/api/notifications/my") {
        res.once("finish", () => fixtureRequests.push(`${req.method} ${req.url} ${res.statusCode}`));
      }
      if (req.headers.origin !== "app://smart-khata") return res.writeHead(403).end();
      res.setHeader("Access-Control-Allow-Origin", "app://smart-khata");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Content-Type", "application/json");
      if (req.method === "OPTIONS") return res.writeHead(204).end();
      if (req.method === "POST" && req.url === "/api/auth/login") {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const credentials = JSON.parse(Buffer.concat(chunks).toString());
        if (credentials.email !== "desktop-fixture@example.invalid" || credentials.password !== "fixture-only") {
          return res.writeHead(401).end(JSON.stringify({ msg: "Invalid fixture credentials" }));
        }
        loginCount++;
        return res.end(JSON.stringify({ token, user, mode: "online" }));
      }
      if (req.method === "GET" && req.url === "/api/auth/check-device") return res.end("{}");
      if (req.method === "GET" && req.url === "/api/dashboard-alerts") return res.end("[]");
      if (req.method === "GET" && req.url === "/api/notifications/my") {
        if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end("{}");
        if (expireSession) {
          expiredResponses++;
          return res.writeHead(401).end("{}");
        }
        authenticatedRequests++;
        return res.end("[]");
      }
      res.writeHead(404).end("{}");
    } catch {
      res.writeHead(400).end("{}");
    }
  });
  const port = Number(process.env.SMARTKHATA_SMOKE_API_PORT || 5000);
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "localhost", resolve));
  origin = `http://localhost:${port}`;
  await contents.debugger.sendCommand("Network.emulateNetworkConditions", {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  const networkErrors = [];
  contents.debugger.on("message", (_event, name, details) => {
    if (name === "Network.loadingFailed") networkErrors.push(details.errorText);
    if (name === "Page.javascriptDialogOpening") {
      contents.debugger.sendCommand("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    }
  });
  await contents.debugger.sendCommand("Page.enable");
  await contents.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: "window.alert = () => {};" });
  const evaluate = (source) => contents.executeJavaScript(source);
  await evaluate("location.hash = '#/login'");
  await until(() => evaluate("Boolean(document.querySelector('form input:not([type])') && document.querySelector('form input[type=password]'))"));
  await evaluate(`(() => {
    window.alert = () => {};
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const fields = [['form input:not([type])', 'desktop-fixture@example.invalid'], ['form input[type=password]', 'fixture-only']];
    for (const [selector, value] of fields) {
      const field = document.querySelector(selector);
      set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await evaluate("document.querySelector('form').requestSubmit()");
  try {
    await until(() => authenticatedRequests >= 1);
  } catch (error) {
    report(process.stderr, "Loopback login/session responses:", fixtureRequests, networkErrors);
    throw error;
  }
  assert.equal(loginCount, 1);
  assert.equal(await evaluate("location.hash"), "#/dashboard");
  contents.reload();
  await until(() => authenticatedRequests >= 2);
  assert.equal(await evaluate(`localStorage.getItem('token') === ${JSON.stringify(token)}`), true);
  await evaluate("location.hash = '#/purchase-invoice'");
  await until(() => evaluate("location.hash === '#/dashboard'"));
  expireSession = true;
  contents.reload();
  await until(() => expiredResponses >= 1);
  await until(() => evaluate("location.hash === '#/login' && Boolean(window.smartKhataRuntime && document.querySelector('form input[type=password]'))"));
  assert.equal(await evaluate("localStorage.getItem('token')"), null);
  assert.equal(await evaluate("location.pathname"), "/index.html");
  assert.equal(loginCount, 1);
  contents.debugger.detach();
}

const timeout = setTimeout(() => {
  report(process.stderr, "Desktop smoke tests timed out.");
  app.exit(1);
}, 60000);

app.once("browser-window-created", (_event, window) => {
  window.setOpacity(0);
  const contents = window.webContents;
  contents.on("preload-error", (_event, _path, error) => report(process.stderr, "Preload:", error.message));
  contents.on("did-fail-load", (_event, code, description) => report(process.stderr, "Shell load:", code, description));
  contents.on("console-message", (event) => {
    if (event.level === "error") report(process.stderr, "Renderer:", event.message);
  });
  contents.once("did-finish-load", async () => {
    try {
      await until(() => contents.executeJavaScript("Boolean(window.smartKhataRuntime && document.getElementById('root')?.childElementCount)"));
      const status = await contents.executeJavaScript("window.smartKhataRuntime.getStatus()");
      assert.deepEqual(status, {
        state: "ready", shellAvailable: true, keyProtected: true, lowSpace: false,
        sensitiveDataAllowed: false, offlinePostingEnabled: false,
      });
      // Requests are already blocked during launch. Chromium's target-level
      // emulation also drives the renderer's navigator.onLine indicator.
      contents.debugger.attach("1.3");
      await contents.debugger.sendCommand("Network.enable");
      await contents.debugger.sendCommand("Network.emulateNetworkConditions", {
        offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
      });
      await until(() => contents.executeJavaScript("Boolean(document.querySelector('[role=status]')?.textContent)"));
      assert.match(await contents.executeJavaScript("document.querySelector('[role=status]').textContent"),
        /No internet/);
      assert.ok(await contents.executeJavaScript("document.getElementById('root').childElementCount > 0"));
      assert.equal(await contents.executeJavaScript("typeof require"), "undefined");
      assert.equal(await contents.executeJavaScript("typeof window.smartKhataRuntime.query"), "undefined");
      assert.deepEqual(await contents.executeJavaScript("Object.keys(window.smartKhataRuntime)"), ["getStatus"]);
      for (const pathname of ["backend/services/protectedDatabase.js", "offline-runtime/runtime-key.dpapi"]) {
        assert.equal(await contents.executeJavaScript(
          `fetch('app://smart-khata/${pathname}').then(r => r.status)`), 404);
      }
      report(process.stdout, "PASS offline shell, actual SQLite readiness, sanitized IPC and DPAPI key boundary");
      await verifyProtectedRuntime();
      report(process.stdout, "PASS actual Electron encrypted native driver, DPAPI reopen, portable backup and readiness gate");
      await verifyOnlineShell(contents);
      report(process.stdout, "PASS renderer login, session reload/expiry and Purchase permission guard using isolated loopback API");
      report(process.stdout, "Desktop smoke: 3 passed, 0 failed");
    } catch (error) {
      failed = true;
      report(process.stderr, error);
      report(process.stderr, "Shell state:", await contents.executeJavaScript(
        "({ url: location.href, online: navigator.onLine, bridge: typeof window.smartKhataRuntime, " +
        "rootChildren: document.getElementById('root')?.childElementCount, " +
        "banner: document.querySelector('[role=status]')?.textContent })").catch(() => null));
    } finally {
      clearTimeout(timeout);
      server?.close();
      app.once("will-quit", (event) => {
        if (failed) { event.preventDefault(); app.exit(1); }
      });
      app.quit();
    }
  });
});

require(archivePath("electron", "main.js"));
