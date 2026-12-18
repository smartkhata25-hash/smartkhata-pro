// Visual and interaction verification against a loopback-only admin fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { app, BrowserWindow, session } = require("electron");

const root = process.env.SMARTKHATA_ADMIN_ASSETS && fs.realpathSync(process.env.SMARTKHATA_ADMIN_ASSETS);
const evidence = process.env.SMARTKHATA_ADMIN_EVIDENCE && fs.realpathSync(process.env.SMARTKHATA_ADMIN_EVIDENCE);
if (!root || !evidence) throw new Error("An isolated admin build and evidence directory are required.");
app.setPath("userData", fs.mkdtempSync(path.join(app.getPath("appData"), "smartkhata-admin-smoke-")));
const origin = "http://localhost:5000";
const token = "synthetic-admin-ui";
const names = ["Al-Noor General Store", "Crescent Fabrics", "Safa Department Store", "Rehman Hardware",
  "City Traders", "Hillside Grocery", "Sami Distribution", "Mehran Supply", "Lakeview Auto", "Irfan Retail", "Shalimar Books"];
const owners = names.map((businessName, index) => ({ _id: String(index + 1).padStart(24, "0"), businessName,
  name: "Test Owner " + (index + 1), email: "business" + (index + 1) + "@example.test", role: "staff", accountRole: "owner",
  enabledModules: { trading: true, ...(index % 2 && { weaving: true }) }, isActive: index !== 7,
  deviceCount: index % 3 + 1, lastLogin: "2026-12-09T11:04:00.000Z" }));
const staff = { _id: "200000000000000000000001", name: "Synthetic Staff Account", email: "staff@example.test",
  role: "staff", accountRole: "staff", isActive: false, enabledModules: { trading: true }, deviceCount: 1 };
const accounts = [owners[0], owners[1], staff, ...owners.slice(2)];
const device = { _id: "300000000000000000000001", deviceName: "Windows register", offlineRead: { number: 1, platform: "windows",
  status: "approved", lastSeen: "2026-12-09T11:03:30.000Z", lastSuccessfulSync: "2026-12-08T08:15:00.000Z" } };
const base = { enabled: true, suspendWriting: false, chargePaisa: 265000, startsOn: "2026-12-01", expiresOn: "2026-12-31",
  paymentStatus: "paid", paymentMethod: "cash", reference: "Test cash collection" };
const packages = new Map([[owners[0]._id, { settings: base, version: 1, history: [{ ...base, at: Date.parse("2026-12-01"), version: 1 }] }],
  [owners[3]._id, { settings: { ...base, expiresOn: "2026-11-30" }, version: 1, history: [] }]]);
const sent = [];
let attemptedDelete = false;
const mime = { ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".html": "text/html",
  ".ttf": "font/ttf", ".woff": "font/woff", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml" };
const stateOf = (settings) => !settings?.enabled ? "disabled" : settings.expiresOn.startsWith("2026-11") ? "expired" :
  settings.paymentStatus !== "paid" ? settings.paymentStatus : "active";
const body = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};
const reply = (res, code, data) => res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(data));
const server = http.createServer(async (req, res) => {
  try {
    const route = new URL(req.url, origin);
    if (route.pathname.startsWith("/api/")) {
      if (req.headers.authorization !== "Bearer " + token) return reply(res, 403, {});
      if (route.pathname === "/api/auth/admin/users") return reply(res, 200, accounts);
      if (route.pathname === "/api/auth/admin/offline-summary") return reply(res, 200, { businesses: owners.length, staff: 1,
        packages: [...packages].map(([id, { settings }]) => ({ id, enabled: settings.enabled, expiresOn: settings.expiresOn, state: stateOf(settings) })),
        devices: [{ id: owners[0]._id, count: 1, recent: 1 }, { id: owners[1]._id, count: 2, recent: 1 }] });
      const packageId = route.pathname.match(/^\/api\/auth\/admin\/users\/([0-9]+)\/offline-package$/)?.[1];
      if (packageId) {
        let record = packages.get(packageId) || { version: 0, settings: null, history: [] };
        const customer = owners.find(({ _id }) => _id === packageId);
        if (!customer) return reply(res, 404, {});
        if (req.method === "PUT") {
          const { version, ...settings } = await body(req);
          assert.equal(version, record.version);
          record = { version: version + 1, settings, history: [...record.history, { ...settings, at: Date.now(), version: version + 1 }] };
          packages.set(packageId, record);
        }
        return reply(res, 200, { business: { ...customer, name: customer.businessName, preferredOfflineDevice: packageId === owners[0]._id ? device._id : null },
          ...record, access: { state: stateOf(record.settings), read: stateOf(record.settings) === "active" }, authority: { state: "cloud" },
          devices: packageId === owners[0]._id ? [device] : [] });
      }
      if (route.pathname.endsWith("/deletion/reauthenticate")) return reply(res, 403, { message: "Incorrect administrator password" });
      if (route.pathname.endsWith("/deletion")) {
        if (req.method === "DELETE") { attemptedDelete = true; return reply(res, 405, {}); }
        return reply(res, 200, { name: staff.name, email: staff.email, tenantId: owners[0]._id,
          accountType: "staff", status: "blocked", modules: ["Trading"], staffCount: 0, recordCount: 12, backupCount: 2, storageBytes: 400000,
          retentionNotice: "Review retained backups before permanent deletion." });
      }
      if (route.pathname.endsWith("/deletions")) return reply(res, 200, [{ _id: "Synthetic request 01", status: "failed",
        administratorId: "Synthetic administrator", createdAt: "2026-12-04", failure: "Verification expired", counts: { records: 0 } }]);
      if (route.pathname === "/api/notifications/send") { sent.push(await body(req)); return reply(res, 200, { ok: true }); }
      if (route.pathname === "/api/invite/generate") return reply(res, 200, { email: (await body(req)).email, code: "SK-TEST" });
      if (["/api/auth/activate-device", "/api/auth/deactivate-device"].includes(route.pathname)) {
        const { userId } = await body(req);
        const user = accounts.find(({ _id }) => _id === userId);
        if (!user) return reply(res, 404, {});
        user.isActive = route.pathname === "/api/auth/activate-device";
        return reply(res, 200, { updated: true });
      }
      return reply(res, 404, {});
    }
    const requested = route.pathname === "/" ? "/index.html" : route.pathname;
    const local = path.resolve(root, "." + requested);
    if (!local.startsWith(root + path.sep) || !fs.statSync(local, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end();
    res.setHeader("Content-Type", mime[path.extname(local)] || "application/octet-stream");
    if (path.extname(local) === ".html") {
      res.setHeader("Content-Security-Policy", [
        "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:", "object-src 'none'", "base-uri 'self'",
      ].join("; "));
    }
    fs.createReadStream(local).pipe(res);
  } catch (error) { console.error(error); reply(res, 500, {}); }
});

async function run() {
  server.listen(5000, "localhost");
  await once(server, "listening");
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] },
    ({ url }, callback) => callback({ cancel: new URL(url).origin !== origin }));
  const window = new BrowserWindow({ show: false, width: 1440, height: 1024, useContentSize: true, frame: false,
    webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
  const contents = window.webContents;
  const rendererMessages = [];
  contents.on("console-message", (event) => {
    if (event.level === "error" || event.level === "warning") {
      rendererMessages.push(event.message);
      console.error(`Admin renderer ${event.level}: ${event.message}`);
    }
  });
  contents.debugger.attach("1.3");
  let width, height;
  async function viewport(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    await contents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", { width, height, mobile: false, deviceScaleFactor: 1 });
  }
  const runPage = (fn, ...args) => contents.executeJavaScript("(" + fn.toString() + ")(..." + JSON.stringify(args) + ")");
  async function wait(fn, ...args) {
    const deadline = Date.now() + 10000;
    do { if (await runPage(fn, ...args)) return; await delay(50); } while (Date.now() < deadline);
    throw new Error("Admin control timeout: " + fn.toString() + " / " + args.join(", "));
  }
  const hasText = (value) => document.body.innerText.includes(value);
  const shown = (value) => document.querySelector("dialog[open]")?.innerText.includes(value);
  const isButton = (text, area = "body") => [...document.querySelector(area).querySelectorAll("button")]
    .some((item) => (item.getAttribute("aria-label") || item.textContent.trim()) === text && !item.disabled);
  async function click(text, area = "body") {
    await wait(isButton, text, area);
    await runPage((name, scope) => {
      const button = [...document.querySelector(scope).querySelectorAll("button")]
        .find((item) => !item.disabled && (item.getAttribute("aria-label") || item.textContent.trim()) === name);
      button.focus();
      button.click();
    }, text, area);
  }
  async function input(selector, value) {
    await runPage((key, data) => {
      const field = document.querySelector(key);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, data);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }, selector, value);
  }
  async function shot(file) {
    await runPage(async () => { await document.fonts.ready; await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
    const { data } = await contents.debugger.sendCommand("Page.captureScreenshot", { format: "png", captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 } });
    fs.writeFileSync(path.join(evidence, file), Buffer.from(data, "base64"));
  }
  const home = origin + "/#/admin/devices";
  await window.loadURL(origin);
  await runPage((session) => {
    localStorage.setItem("token", session);
    localStorage.setItem("userId", "synthetic-admin");
    localStorage.setItem("user", JSON.stringify({ role: "admin", isActive: true }));
    localStorage.setItem("lang", "en");
  }, token);
  await window.loadURL(home);
  await wait(hasText, owners[0].businessName);
  await wait(isButton, "Disable Offline");
  for (const width of [1920, 1440, 1366, 1024, 768, 390]) {
    await viewport(width, width < 800 ? 844 : 1024);
    await wait((expected) => innerWidth === expected, width);
    assert.ok(await runPage(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (width >= 1024) assert.ok(await runPage(() => {
      const cell = document.querySelector(".sk-admin-table tbody td");
      const style = getComputedStyle(cell);
      return style.borderInlineEndWidth === "1px" && style.borderBottomWidth === "1px";
    }));
    await shot("directory-" + width + ".png");
    if (width === 390) {
      await input('.sk-admin-mobile-nav select', 'accounts');
      await wait(() => !document.querySelector(".sk-admin-metrics"));
      await shot("account-cards-390.png");
      await input('.sk-admin-mobile-nav select', 'overview');
      await wait(() => Boolean(document.querySelector(".sk-admin-metrics")));
    }
  }
  await viewport(1440, 1024);
  await click("Next");
  await wait(hasText, owners.at(-1).businessName);
  await input('input[type="search"]', "Al-Noor");
  await wait(() => document.querySelectorAll(".sk-admin-table tbody tr").length === 1);
  await click("Disable Offline");
  await click("Disable Offline", "dialog");
  await wait(hasText, "Offline access disabled");
  assert.equal(packages.get(owners[0]._id).settings.enabled, false);
  assert.equal(owners[0].isActive, true);
  await click("Enable Offline");
  await wait(shown, "Activation date");
  await shot("paid-package-1440.png");
  await click("Save package", "dialog");
  await wait(shown, "Package saved.");
  assert.equal(packages.get(owners[0]._id).settings.enabled, true);
  await click("Close dialog", "dialog");
  await input('input[type="search"]', "Synthetic Staff");
  await click("Delete permanently");
  await wait(shown, "Backup copies");
  await input('input[name="deletion-target-confirmation"]', "wrong@example.test");
  await wait(shown, "Email does not match");
  assert.equal(await runPage(isButton, "Permanently delete", "dialog"), false);
  await shot("deletion-1440.png");
  await viewport(390, 844);
  await wait((width) => innerWidth === width, 390);
  assert.ok(await runPage(() => {
    const dialog = document.querySelector("dialog");
    const footer = dialog.querySelector("footer").getBoundingClientRect();
    return dialog.scrollWidth <= dialog.clientWidth && footer.bottom <= innerHeight && footer.top >= 0;
  }));
  await shot("deletion-390.png");
  await input('input[name="deletion-target-confirmation"]', staff.email);
  await runPage(() => document.querySelector("dialog input[type=checkbox]").click());
  await input('dialog input[type="password"]', "not-a-real-password");
  await click("Verify administrator", "dialog");
  await wait(shown, "Incorrect administrator password");
  assert.equal(await runPage(isButton, "Permanently delete", "dialog"), false);
  await runPage(() => document.querySelector("dialog").dispatchEvent(new Event("cancel", { cancelable: true })));
  await wait(() => !document.querySelector("dialog[open]"));
  await wait(() => document.activeElement?.textContent === "Delete permanently");
  assert.equal(attemptedDelete, false);
  await viewport(1440, 1024);
  await input('input[type="search"]', "Crescent Fabrics");
  await click("Block account");
  await click("Block account", "dialog");
  await wait(isButton, "Unblock account");
  await click("Unblock account");
  await click("Unblock account", "dialog");
  await wait(isButton, "Block account");
  await click("Deletion history");
  await wait(shown, "Verification expired");
  await shot("deletion-history-1440.png");
  await click("Close dialog", "dialog");
  await click("Send notification");
  await input("dialog textarea", "Synthetic notification only");
  await shot("notification-composer-1440.png");
  await click("Send", "dialog");
  await wait(hasText, "Notification sent.");
  assert.deepEqual(sent, [{ message: "Synthetic notification only" }]);
  await window.loadURL(origin + "/#/admin/invite");
  await wait(hasText, "Send invite code");
  await input('input[type="email"]', "invite@example.test");
  await click("Send invite code");
  await wait(hasText, "SK-TEST");
  await shot("invitation-1440.png");
  await runPage(() => localStorage.setItem("lang", "ur"));
  await viewport(390, 844);
  await window.loadURL(home);
  await wait(() => document.querySelector(".sk-admin")?.dir === "rtl");
  await wait(hasText, owners[0].businessName);
  await shot("directory-urdu-390.png");
  contents.debugger.detach();
  window.destroy();
  assert.equal(rendererMessages.length, 0, "Super Admin renderer reported warnings or errors");
  console.log("PASS six viewport layouts, horizontal/vertical grid, Urdu RTL, search and pagination, separately disabling/enabling offline, deletion safeguards, notification and invitation workflows");
}
const deadline = setTimeout(() => { console.error("Synthetic admin smoke timed out"); app.exit(1); }, 180000);
run().then(() => { clearTimeout(deadline); server.close(); app.exit(0); },
  (error) => { clearTimeout(deadline); console.error(error); server.close(); app.exit(1); });
