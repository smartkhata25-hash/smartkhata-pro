const { app, BrowserWindow, ipcMain, net, protocol, safeStorage, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { openLocalDatabase } = require("../backend/services/localDatabase");
const { APP_URL, registerRuntimeStatus } = require("./runtimeIpc");
const { protectRuntimeKey } = require("./runtimeKey");
const { registerOfflineRead } = require("./offlineReadIpc");
const { registerTradingReplica } = require("./tradingReplicaIpc");
const APP_ROOT_URL = new URL("/", APP_URL).href;

// An installed build carries its offline service address and public verification key in its own signed package
// metadata (set at build time), so customers never configure anything. Explicit environment values still win.
if (app.isPackaged && !process.env.SMARTKHATA_OFFLINE_READ_API) {
  try {
    const { smartkhataOffline: built } = require("../package.json");
    if (built && /^https:\/\/[^/\s]+$/.test(built.api) && typeof built.publicKey === "string" && built.publicKey) {
      process.env.SMARTKHATA_OFFLINE_READ_API = built.api;
      process.env.SMARTKHATA_OFFLINE_READ_PUBLIC_KEY = built.publicKey;
    }
  } catch { /* Without build configuration offline features stay unavailable. */ }
}

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let assets = path.join(__dirname, "../frontend/build");
const startupPage = path.join(__dirname, "runtime-status.html");
const status = { state: "starting", shellAvailable: false, keyProtected: false, lowSpace: false };
let mainWindow;
let database;
let shutdown;
let safeToQuit = false;
let lockOfflineRead = () => {};
let stopTradingReplica = () => {};
let developmentWriter;
let stopDevelopmentWriter = () => {};

function contains(root, target) {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function ownedDataDirectory() {
  const root = app.getPath("userData");
  const location = path.join(root, "offline-runtime");
  const excluded = [
    app.getAppPath(), path.dirname(process.execPath), app.getPath("temp"),
    process.env.ProgramFiles, process.env["ProgramFiles(x86)"],
  ].filter(Boolean);
  if (!path.isAbsolute(root) || excluded.some((dir) => contains(dir, location))) {
    throw new Error("The runtime directory is outside a supported user data location.");
  }
  return location;
}

async function startRuntime() {
  status.shellAvailable = fs.existsSync(path.join(assets, "index.html"));
  try {
    const directory = ownedDataDirectory();
    database = openLocalDatabase(directory);
    status.lowSpace = database.health().lowSpace;
    status.state = "ready";
    try {
      status.keyProtected = await protectRuntimeKey(directory, safeStorage);
    } catch (error) {
      console.error("Local key is unavailable:", error.code || error.name);
    }
  } catch (error) {
    status.state = "unavailable";
    console.error("Local runtime unavailable:", error.code || error.name);
  }
}

const contentPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
  "img-src 'self' data: blob: https: http://localhost:* http://127.0.0.1:*",
  "font-src 'self' data:",
  "frame-src 'self' blob: https: http://localhost:* http://127.0.0.1:*",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

async function serveShell(request) {
  try {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.host !== "smart-khata" || url.username || url.password) {
      return new Response(null, { status: 403 });
    }
    // Existing online login, logout and session-expiry links use /#/ routes.
    if (url.pathname === "/" && !url.search) return Response.redirect(APP_URL, 302);
    const pathname = decodeURIComponent(url.pathname);
    if (!/^\/(?:index\.html|logo\.png|manifest\.json|static\/[A-Za-z0-9._/-]+)$/.test(pathname) ||
        pathname.split("/").some((part) => part === "." || part === "..")) {
      return new Response(null, { status: 404 });
    }
    const file = pathname === "/index.html" && !status.shellAvailable
      ? startupPage : path.join(assets, pathname);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return new Response(null, { status: 404 });
    const response = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", contentPolicy);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  } catch {
    return new Response(null, { status: 404 });
  }
}

function allowedAuxiliaryUrl(target) {
  try {
    const url = new URL(target);
    if (url.username || url.password) return false;
    return url.href === "about:blank" || url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)) ||
      url.href.startsWith("blob:app://smart-khata/");
  } catch {
    return false;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200, height: 800,
    icon: path.join(__dirname, "assets", "smart-khata.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      ...(developmentWriter ? { additionalArguments: ["--smartkhata-development-trading"] } : {}),
    },
  });
  const contents = mainWindow.webContents;
  const blockOtherNavigation = (event, url) => {
    const route = url.split("#", 1)[0];
    if (route !== APP_URL && route !== APP_ROOT_URL) event.preventDefault();
  };
  contents.on("will-navigate", blockOtherNavigation);
  contents.on("will-redirect", blockOtherNavigation);
  // Existing print previews use blank/blob popups. Auxiliary windows have no
  // runtime permissions and cannot create further popups.
  contents.setWindowOpenHandler(({ url }) => allowedAuxiliaryUrl(url) ? {
    action: "allow",
    overrideBrowserWindowOptions: {
      webPreferences: { preload: undefined, contextIsolation: true, nodeIntegration: false, sandbox: true },
    },
  } : { action: "deny" });
  contents.on("did-create-window", (child) => {
    child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const restrict = (event, url) => { if (!allowedAuxiliaryUrl(url)) event.preventDefault(); };
    child.webContents.on("will-navigate", restrict);
    child.webContents.on("will-redirect", restrict);
  });
  mainWindow.on("session-end", () => { stopTradingReplica(); stopDevelopmentWriter(); void lockOfflineRead(); void closeDatabase(); });
  mainWindow.on("closed", () => { stopTradingReplica(); stopDevelopmentWriter(); void lockOfflineRead(); mainWindow = null; });
  mainWindow.loadURL(APP_URL).catch((error) => {
    console.error("Desktop shell could not load:", error.code || error.name);
  });
}

function closeDatabase() {
  if (!shutdown) shutdown = (database?.close() || Promise.resolve()).catch((error) => {
    console.error("Local runtime shutdown error:", error.code || error.name);
  });
  return shutdown;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    protocol.handle("app", serveShell);
    registerRuntimeStatus(ipcMain, () => mainWindow, () => {
      if (database && !shutdown) {
        try {
          status.lowSpace = database.health().lowSpace;
        } catch {
          status.state = "unavailable";
        }
      }
      return status;
    });
    await startRuntime();
    const runtime = status.keyProtected && !status.lowSpace ? ownedDataDirectory() : undefined;
    lockOfflineRead = registerOfflineRead(ipcMain, () => mainWindow, runtime, safeStorage);
    stopTradingReplica = registerTradingReplica(ipcMain, () => mainWindow, runtime, safeStorage, BrowserWindow, lockOfflineRead.writerUnlocked);
    if (developmentWriter) {
      stopDevelopmentWriter = require("./tradingDevelopmentIpc").registerTradingDevelopment(ipcMain, BrowserWindow, () => mainWindow, developmentWriter);
    }
    createWindow();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (safeToQuit || !database) return;
    event.preventDefault();
    closeDatabase().finally(() => {
      safeToQuit = true;
      app.quit();
    });
  });
}

function configureDevelopmentTrading(writer, verificationAssets) {
  if (app.isPackaged || process.platform !== "win32" || app.isReady() || developmentWriter) throw new Error("Development Windows runtime required.");
  if (verificationAssets) assets = fs.realpathSync(verificationAssets);
  developmentWriter = writer;
}

module.exports = { configureDevelopmentTrading };
