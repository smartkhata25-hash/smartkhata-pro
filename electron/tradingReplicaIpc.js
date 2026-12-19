const fs = require("node:fs");
const path = require("node:path");
const { createHash, hkdfSync } = require("node:crypto");
const { offlineApi } = require("../frontend/src/offline/replica.mjs");
const { localPath } = require("../backend/services/localDatabase");
const { openProtectedDatabase } = require("../backend/services/protectedDatabase");
const { windowsReadStore, guardFinancialWork } = require("./offlineReadStore");
const { withRuntimeKey } = require("./runtimeKey");
const { isRuntimeSender } = require("./runtimeIpc");
const { createAccountingReplicaClient } = require("./tradingReplicaClient");
const { createLedgerHistoryClient } = require("./tradingLedgerClient");
const { createTradingProvisionalClient } = require("./tradingProvisionalClient");
const { invoiceHtml } = require("../backend/services/tradingInvoicePrint");
const { renderTradingInvoice } = require("./tradingInvoiceWindow");
const { createPrintLogoCache } = require("./printLogoCache");
const { draftInvoice } = require("./tradingDraftInvoice");

const channel = "smart-khata:trading-replica:";
const recordId = "accounting-checkpoint";
const verifiedId = "accounting-storage-verified";
const batchId = "provisional-trading-batch";
const interval = 20000;
const maximumInterval = 120000;
// A batch holds unfinished financial work once offline posting started and until Restore Online closed it.
const unfinished = (batch) => Boolean(batch && (["active", "frozen", "verified"].includes(batch.phase) || batch.entries?.some(({ receipt }) => !receipt)));

function windowsAccountingStore(runtime, safeStorage, readStore) {
  async function withDatabase(owner, create, work) {
    const installationId = owner.identity.id;
    const { tenantId, id: deviceId } = owner.binding;
    if (!/^[a-f0-9-]{36}$/.test(installationId) || ![tenantId, deviceId].every((id) => /^[a-f0-9]{24}$/.test(id))) {
      throw Object.assign(new Error("Invalid accounting storage scope."), { code: "LOCAL_SCOPE_REQUIRED" });
    }
    const root = localPath(path.join(runtime, "protected", "trading", tenantId, deviceId));
    const location = path.join(root, "database");
    if (!create && !fs.existsSync(path.join(location, "protected.sqlite"))) return null;
    return withRuntimeKey(runtime, safeStorage, (master) => {
      const scope = { tenantId, installationId };
      const salt = JSON.stringify([tenantId, deviceId, installationId]);
      const rootKey = Buffer.from(hkdfSync("sha256", master, salt, "Trading accounting replica", 32));
      const recoveryKey = Buffer.from(hkdfSync("sha256", master, salt, "Trading accounting verification backup", 32));
      let database;
      try {
        database = openProtectedDatabase(location, { scope, rootKey, create: create && !fs.existsSync(path.join(location, "protected.sqlite")) });
        return work(database, recoveryKey, salt);
      } finally {
        database?.close();
        rootKey.fill(0);
        recoveryKey.fill(0);
      }
    });
  }

  const read = (database) => {
    const data = database.readRecord(recordId);
    return data && database.readRecord(verifiedId) ? JSON.parse(data.toString()) : null;
  };
  return {
    owner: readStore.load,
    read(owner) { return withDatabase(owner, false, read); },
    async provisional(owner, action) {
      const installed = await readStore.load();
      if (installed?.binding?.id !== owner.binding.id || installed.identity.id !== owner.identity.id) {
        throw Object.assign(new Error("The offline profile changed during posting."), { code: "LOCAL_SCOPE_REQUIRED" });
      }
      return withDatabase(owner, false, (database) => {
        const checkpoint = read(database);
        if (!checkpoint) return null;
        const batch = JSON.parse(database.readRecord(batchId)?.toString() || "null");
        return action({ batch, put: (value) => database.transact(database.metadata().revision,
          (tx) => tx.put(batchId, Buffer.from(JSON.stringify(value)))) });
      });
    },
    // Complete ledger history: separate encrypted records next to the accounting checkpoint (never part of its digest).
    async ledger(owner, action) {
      const installed = await readStore.load();
      if (installed?.binding?.id !== owner.binding.id || installed.identity.id !== owner.identity.id) {
        throw Object.assign(new Error("The offline profile changed during the ledger update."), { code: "LOCAL_SCOPE_REQUIRED" });
      }
      return withDatabase(owner, false, (database) => {
        if (!read(database)) return null;
        return action({
          get: (id) => { const content = database.readRecord(id); return content ? JSON.parse(content.toString()) : undefined; },
          put: (entries) => database.transact(database.metadata().revision,
            (tx) => { for (const [id, value] of entries) tx.put(id, Buffer.from(JSON.stringify(value))); }),
        });
      });
    },
    async publish(owner, checkpoint, previous) {
      const installed = await readStore.load();
      if (installed?.binding?.id !== owner.binding.id || installed.identity.id !== owner.identity.id) {
        throw Object.assign(new Error("The offline profile changed during the update."), { code: "LOCAL_SCOPE_REQUIRED" });
      }
      return withDatabase(owner, !previous, (database, recoveryKey, salt) => {
        const current = read(database);
        if (current?.id !== previous?.id || current?.observedAt !== previous?.observedAt) {
          throw Object.assign(new Error("A different accounting checkpoint is already installed."), { code: "LOCAL_VERSION_CONFLICT" });
        }
        database.transact(database.metadata().revision, (tx) => tx.put(recordId, Buffer.from(JSON.stringify(checkpoint))));
        if (!previous) {
          // A short backup path leaves room for SQLite's temporary backup suffixes on Windows.
          const backupScope = createHash("sha256").update(salt).digest("hex").slice(0, 24);
          const destination = localPath(path.join(runtime, "protected", "trading-backups", backupScope));
          const backup = database.createBackup(destination, recoveryKey);
          const readiness = database.securityReadiness({ backupDirectory: backup.directory, recoveryKey });
          if (!readiness.prerequisitesMet) throw Object.assign(new Error("The accounting backup could not be verified."), { code: "LOCAL_BACKUP_REQUIRED" });
          database.transact(database.metadata().revision, (tx) => tx.put(verifiedId, Buffer.from("verified")));
        }
      });
    },
  };
}

function registerTradingReplica(ipcMain, getWindow, runtime, safeStorage, BrowserWindow, writerUnlocked) {
  const anchor = process.env.SMARTKHATA_OFFLINE_READ_PUBLIC_KEY;
  const target = process.env.SMARTKHATA_OFFLINE_READ_API;
  let client;
  let ledgerHistory;
  let provisional;
  const logos = runtime ? createPrintLogoCache({ directory: localPath(path.join(runtime, "print-logos")), isOnline: () => require("electron").net.isOnline() }) : null;
  if (runtime && process.platform === "win32" && target && /^[\w-]{87}$/.test(anchor || "")) {
    try {
      const store = windowsAccountingStore(runtime, safeStorage, windowsReadStore(runtime, safeStorage));
      const api = offlineApi(target);
      client = createAccountingReplicaClient({ anchor, api, store });
      ledgerHistory = createLedgerHistoryClient({ anchor, api, store });
      const writerApi = offlineApi(target, async (url, options) => {
        const response = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) }).catch((cause) => {
          throw Object.assign(new Error("The server could not be reached."),
            { code: cause?.name === "TimeoutError" || cause?.name === "AbortError" ? "NETWORK_TIMEOUT" : "NETWORK_UNAVAILABLE" });
        });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          // A reply that states no reason is classified by its status: a server fault is never reported as denied access.
          const fallback = response.status >= 500 ? "SERVER_FAILURE" : response.status === 429 ? "RATE_LIMITED" : response.status === 401 ? "LOGIN_REQUIRED" : "DENIED";
          const code = /^[A-Z_]{4,48}$/.test(body?.code || "") ? body.code : fallback;
          throw Object.assign(new Error("The server rejected the provisional request."), { code });
        }
        return response;
      });
      provisional = createTradingProvisionalClient({ anchor, api: writerApi, store,
        refreshAccounting: (authorization, initial) => client.refresh(authorization, initial) });
      guardFinancialWork(async (owner) => unfinished(await store.provisional(owner, ({ batch }) => batch)));
    } catch (error) {
      console.error("Trading replica configuration unavailable:", error.code || error.name);
    }
  }
  let token;
  let timer;
  let lastError;
  let stopped = false;
  let delay = interval;
  async function refresh(initial) {
    try {
      const result = await client.refresh(token, initial);
      lastError = null;
      // Historical ledgers follow the verified copy in the background; a failure never changes the copy's own status.
      if (result.state === "data-ready") void ledgerHistory?.refresh(token).catch(() => {});
      return result;
    } catch (error) {
      lastError = /^[A-Z_]{4,48}$/.test(error.code || "") ? error.code : "REFRESH_FAILED";
      throw error;
    }
  }
  function schedule(after = delay + Math.floor(Math.random() * 4000)) {
    if (!token || timer || stopped) return;
    timer = setTimeout(async () => {
      timer = undefined;
      try {
        const result = await refresh(false);
        delay = result.changed > 0 ? interval : Math.min(delay * 2, maximumInterval);
      } catch {
        delay = Math.min(delay * 2, maximumInterval);
      }
      finally { if (lastError !== "DENIED") schedule(); }
    }, after);
    timer.unref();
  }
  function forget() {
    token = undefined;
    lastError = undefined;
    delay = interval;
    clearTimeout(timer);
    timer = undefined;
  }
  for (const method of ["watch", "prepare", "status", "lock"]) {
    const credentials = ["watch", "prepare"].includes(method);
    ipcMain.handle(channel + method, async (event, ...args) => {
      if (!isRuntimeSender(event, getWindow()) || args.length !== Number(credentials) || credentials &&
          (typeof args[0] !== "string" || !/^[\w.-]{20,4096}$/.test(args[0]))) return { error: "DENIED" };
      if (!client) return { state: "unavailable" };
      try {
        if (method === "watch" || method === "prepare") {
          const changed = args[0] !== token;
          token = args[0];
          provisional?.watch(token);
          if (changed || lastError || method === "prepare") {
            clearTimeout(timer);
            timer = undefined;
            delay = interval;
          }
          if (method === "prepare") {
            try { return await refresh(true); } finally { schedule(); }
          }
          if ((changed || lastError) && (await client.status()).state !== "preparation-required") schedule(0);
        }
        if (method === "lock") {
          forget();
          provisional?.lock();
          return { state: "locked" };
        }
        const status = await client.status();
        return lastError && status.state === "data-ready" ? { ...status, state: lastError === "DENIED" ? "recovery-required" : "data-outdated",
          diagnostic: lastError } : status;
      } catch (error) {
        return { error: /^[A-Z_]{4,48}$/.test(error.code || "") ? error.code : "UNAVAILABLE",
          ...(/^[A-Z_]{4,32}$/.test(error.reason || "") && { reason: error.reason }) };
      }
    });
  }
  const limits = { prepare: 1, hold: 0, status: 1, startOffline: 0, save: 3, draft: 0, invoices: 1, open: 1,
    catalogue: 1, sync: 0, reconnect: 0, restoreOnline: 0, render: 3, conflicts: 0, reviewEntry: 1, resolveEntry: 2, reentry: 1, invoiceOptions: 0, recoverExpired: 0, searchInvoices: 3, partyLedger: 3, accountLedger: 2, productLedger: 2, returnSource: 2, nextNumbers: 0, renderDraft: 2 };
  for (const [method, limit] of Object.entries(limits)) {
    ipcMain.handle("smart-khata:trading-provisional:" + method, async (event, ...args) => {
      if (!isRuntimeSender(event, getWindow()) || args.length !== limit || JSON.stringify(args).length > 24000 || !provisional ||
          (method === "prepare" && (typeof args[0] !== "string" || !/^[\w.-]{20,4096}$/.test(args[0])))) return { error: "DENIED" };
      try {
        const unlocked = await writerUnlocked?.();
        if (!unlocked && method === "status") {
          const { available, operationalState } = await provisional.status(args[0]);
          return { value: { available, operationalState, locked: true } };
        }
        if (!unlocked && method !== "reconnect") return { error: "LOCKED" };
        if (method === "renderDraft") {
          const [draft, language] = args;
          if (!["en", "ur"].includes(language)) return { error: "DENIED" };
          const { company, printing } = await provisional.printContext();
          const invoice = draftInvoice(draft, company, printing);
          const header = printing?.sales?.header;
          const localLogo = header?.showLogo ? await logos?.logo(header.logoUrl) : "";
          return { value: await renderTradingInvoice(BrowserWindow, getWindow(), invoiceHtml(invoice, language, { localLogo, pdf: true }), "pdf") };
        }
        if (method === "render") {
          const [id, language, format] = args;
          if (!["en", "ur"].includes(language) || !["print", "pdf", "preview"].includes(format)) return { error: "DENIED" };
          const invoice = await provisional.open(id);
          if (!invoice || invoice.state === "rejected") return { error: "DENIED" };
          const purchaseDocument = ["purchase.create", "purchase-return.create", "pay-bill.create"].includes(invoice.source.type);
          const header = invoice.printing?.[purchaseDocument ? "purchase" : invoice.source.type === "sale-return.create" && invoice.printing?.saleReturn ? "saleReturn" : "sales"]?.header;
          const localLogo = header?.showLogo ? await logos?.logo(header.logoUrl) : "";
          const html = invoiceHtml(invoice, language, { localLogo, pdf: format !== "preview" });
          if (format === "preview") return { value: html };
          return { value: await renderTradingInvoice(BrowserWindow, getWindow(), html, format) };
        }
        return { value: await provisional[method](...args) };
      } catch (error) {
        return { error: /^[A-Z_]{4,48}$/.test(error.code || "") ? error.code : "UNAVAILABLE" };
      }
    });
  }
  return () => { stopped = true; forget(); provisional?.stop(); };
}

module.exports = { registerTradingReplica, windowsAccountingStore };
