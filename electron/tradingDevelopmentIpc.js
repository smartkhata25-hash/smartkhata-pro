const { randomBytes, randomUUID } = require("node:crypto");
const { isRuntimeSender } = require("./runtimeIpc");
const { getBusinessDateKey } = require("../backend/utils/businessDate");
const { SALE_RULE, PURCHASE_RULE, extendedRules, oid } = require("../backend/services/tradingPostingRules");
const { additionalTradingRules } = require("../backend/services/tradingCommandCatalogue");
const { describeFinancialSync } = require("../backend/services/financialSyncWorker");
const { invoiceHtml } = require("../backend/services/tradingInvoicePrint");
const { renderTradingInvoice } = require("./tradingInvoiceWindow");

const channel = "smart-khata:trading-development:";
const hosts = new WeakSet();
const types = Object.freeze({ "sale.create": SALE_RULE, "purchase.create": PURCHASE_RULE,
  ...Object.fromEntries(Object.entries({ ...extendedRules, ...additionalTradingRules }).map(([type, rule]) => [type, rule.version])) });

function renderInvoiceRecord(record, permissions) {
  if (!record || permissions.cost) return record;
  const { cogs, lines, ...source } = record.source;
  return { ...record, source: { ...source, ...(lines && { lines: lines.map(({ costPrice, totalCost, unitCost, profit, margin, ...line }) => line) }) } };
}

function renderCatalogue(catalogue, visibility) {
  const hideBalance = ({ balance, ...account }) => ({ ...account, balance: null });
  return { ...catalogue, products: visibility.cost ? catalogue.products : catalogue.products.map(({ unitCost, ...product }) => product),
    parties: catalogue.parties.map((party) => visibility[`${party.kind}Ledger`] ? party : hideBalance(party)),
    ...(!visibility.accountLedger && Object.fromEntries(["paymentAccounts", "journalAccounts", "openingAccounts", "generalOpeningAccounts", "expenseCategories"]
      .map((field) => [field, catalogue[field].map(hideBalance)]))) };
}

function createTradingDevelopmentHost({ outbox, posting, numbering, worker, grant, certificates, localLogo, authorized, backup,
  manualMode, clock = Date.now }) {
  if (process.platform !== "win32" || typeof authorized !== "function" || !posting || !outbox || !worker || !numbering) {
    throw new TypeError("The development writer requires an authorized Windows host.");
  }
  const host = Object.freeze({
    authorized,
    async status(language) {
      const catalogue = posting.catalogue({ limit: 1 });
      const ranges = Object.fromEntries(Object.entries(certificates).map(([type, certificate]) => [type, numbering.remaining(certificate)]));
      const local = outbox.status();
      const authority = manualMode ? await manualMode.status().catch(() => null) : null;
      const restored = authority?.state === "transferred" && authority.epoch === local.authorityEpoch + 1;
      const online = manualMode ? await manualMode.connection() : null;
      const synchronization = manualMode?.progress();
      return { available: true, writable: catalogue.expiresAt > clock() && !local.sealed && (!manualMode || local.manual === "active"),
        manualMode: Boolean(manualMode), operationalState: restored ? "online-restored" : authority?.state === "recovery_required" ? "recovery-required" :
          local.quarantined ? "review-required" : authority?.state === "surrender_pending" && local.manual === "verified" ? "verified" :
            local.manual === "frozen" || local.manual === "verified" ? "frozen" : local.manual === "active" ? (online ? "awaiting-sync" : "active") : "ready",
        online, synchronization, operations: catalogue.operations,
        baselineAsOf: catalogue.baselineAsOf, expiresAt: catalogue.expiresAt, backup: backup?.status() ?? { configured: false, ready: false },
        ...describeFinancialSync(worker.status(), language, { numberRanges: ranges }) };
    },
    catalogue: (query) => renderCatalogue(posting.catalogue({ query }), posting.displayPermissions()),
    invoices(query) {
      const permissions = posting.displayPermissions();
      return posting.findInvoices(query).map((record) => renderInvoiceRecord(record, permissions));
    },
    open: (id) => renderInvoiceRecord(posting.invoice(id), posting.displayPermissions()) ?? null,
    draft() { return { commandId: randomUUID(), documentId: randomBytes(12).toString("hex"), businessDate: getBusinessDateKey(new Date(clock())) }; },
    save(type, draft, payload) {
      if (!Object.hasOwn(types, type) || !certificates[type] || !draft || !oid(draft.documentId) ||
          typeof draft.commandId !== "string" || !/^[a-f0-9-]{36}$/.test(draft.commandId)) throw Object.assign(new Error(), { code: "FORBIDDEN" });
      const { commandId, documentId, businessDate } = draft;
      const saved = outbox.enqueue({ grant, certificate: certificates[type], draft: { commandId, documentId, businessDate,
        idempotencyKey: commandId, module: "trading", type, ruleVersion: types[type], schemaVersion: 1, protocolVersion: 1, payload } });
      const record = renderInvoiceRecord(posting.invoice(saved.effects.source.id), posting.displayPermissions());
      return saved.possibleDuplicate ? { ...record, warnings: [...record.warnings, "POSSIBLE_BUSINESS_DUPLICATE"] } : record;
    },
    reconnect: () => { if (manualMode) manualMode.notifyConnectivity(); else worker.notifyConnectivity(); },
    sync: () => manualMode ? manualMode.synchronize() : worker.run({ manual: true }),
    conflicts: () => outbox.conflicts(),
    reviewConflict(commandId, decision) {
      if (!manualMode || typeof commandId !== "string" || !/^[a-z0-9_-]{1,100}$/i.test(commandId) ||
          !["retained", "confirmed-distinct"].includes(decision)) throw Object.assign(new Error(), { code: "DENIED" });
      return manualMode.review(commandId, decision);
    },
    startOffline() {
      if (!manualMode || !backup?.status().ready) throw Object.assign(new Error(), { code: "OFFLINE_NOT_READY" });
      const state = outbox.startOffline(grant);
      manualMode.notifyConnectivity();
      return state;
    },
    restoreOnline() {
      if (!manualMode) throw Object.assign(new Error(), { code: "OFFLINE_NOT_READY" });
      return manualMode.restore();
    },
    html: (id, language, options) => invoiceHtml(posting.printData(id), language, { localLogo, ...options }),
    start() { if (manualMode) manualMode.start(); else worker.start(); backup?.start(); },
    stop() { manualMode?.stop(); worker.stop(); backup?.stop(); },
  });
  hosts.add(host);
  return host;
}

function registerTradingDevelopment(ipcMain, BrowserWindow, getWindow, host) {
  if (!hosts.has(host)) throw new TypeError("A trusted development writer host is required.");
  const render = (id, language, format) => renderTradingInvoice(BrowserWindow, getWindow(), host.html(id, language, { pdf: true }), format);
  const handlers = { status: host.status, catalogue: host.catalogue, invoices: host.invoices, open: host.open, draft: host.draft,
    save: host.save, sync: host.sync, reconnect: host.reconnect, startOffline: host.startOffline, restoreOnline: host.restoreOnline,
    conflicts: host.conflicts, reviewConflict: host.reviewConflict, render };
  const limits = { status: 1, catalogue: 1, invoices: 1, open: 1, draft: 0, save: 3, sync: 0, reconnect: 0,
    startOffline: 0, restoreOnline: 0, conflicts: 0, reviewConflict: 2, render: 3 };
  for (const [method, run] of Object.entries(handlers)) {
    ipcMain.handle(channel + method, async (event, ...args) => {
      try {
        if (!isRuntimeSender(event, getWindow()) || args.length !== limits[method] || JSON.stringify(args).length > 24000 ||
            !await host.authorized() || (method === "render" && (!oid(args[0]) || !["en", "ur"].includes(args[1]) || !["print", "pdf"].includes(args[2])))) {
          return { error: "DENIED" };
        }
        return { value: await run(...args) };
      } catch (cause) { return { error: /^[A-Z_]{4,64}$/.test(cause.code || "") ? cause.code : "UNAVAILABLE" }; }
    });
  }
  host.start();
  return () => host.stop();
}

module.exports = { createTradingDevelopmentHost, registerTradingDevelopment };
