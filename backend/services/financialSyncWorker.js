const { accepted } = require("./financialSyncOutbox");
const { syncError } = require("./syncProtocol");
const refreshReplica = require("../../frontend/src/offline/refreshReplica.js");

const running = new Set();
const temporary = new Set(["NETWORK_UNAVAILABLE", "API_UNAVAILABLE", "AUTHENTICATION_REQUIRED", "RETRYABLE", "COMMIT_UNRESOLVED"]);
const known = new Set([...temporary, "FORBIDDEN", "MISSING_DEPENDENCY", "DEVICE_REVOKED", "STALE_AUTHORITY", "AUTHORITY_CONFLICT",
  "UNSUPPORTED_VERSION", "UNSUPPORTED_RULE", "INVALID_ENVELOPE", "INVALID_COMMAND", "INVALID_NUMBER", "PAYLOAD_HASH_MISMATCH",
  "DUPLICATE_NUMBER", "STALE_NUMBER_ALLOCATION", "SEQUENCE_CONFLICT", "COMMAND_IDENTITY_CONFLICT", "DOCUMENT_IDENTITY_CONFLICT",
  "VERSION_CONFLICT", "FINANCIAL_INVARIANT", "EFFECTS_MISMATCH", "INVALID_GRANT", "ISSUANCE_UNVERIFIED", "SYNC_INTEGRITY",
  "ACCOUNT_UNAVAILABLE", "DEVICE_PROOF_REQUIRED", "UNSUPPORTED_OPERATION", "CURSOR_REBASELINE", "SYNC_PERMISSION_CHANGED", "BASELINE_LIMIT", "BASELINE_RESTART_REQUIRED",
  "SYNC_MIGRATION_REQUIRED", "SYNC_QUEUE_DAMAGED", "LOCAL_NUMBER_RECOVERY_REQUIRED", "FINANCIAL_STATE_UNAVAILABLE",
  "WRITER_BASELINE_UNAVAILABLE", "PURCHASE_TOTALS", "RETURN_POLICY_REQUIRED", "DUPLICATE_MASTER_RECORD",
  "STOCK_VALUATION_POLICY_REQUIRED", "OPENING_BALANCE_POLICY_REQUIRED", "REVERSAL_POLICY_REQUIRED", "ACCOUNTING_PERIOD_LOCKED",
  "HISTORICAL_PRODUCT_DETAILS_REQUIRED", "ASSET_DISPOSAL_REQUIRES_REVIEW"]);

function codeOf(error) {
  return known.has(error?.code) ? error.code : "NETWORK_UNAVAILABLE";
}

async function bounded(work, limit, stop) {
  const controller = new AbortController();
  const interrupt = () => controller.abort(syncError("COMMIT_UNRESOLVED", "Synchronization was interrupted.", 503));
  stop?.addEventListener("abort", interrupt, { once: true });
  if (stop?.aborted) interrupt();
  const timeout = setTimeout(interrupt, limit);
  try {
    if (controller.signal.aborted) throw controller.signal.reason;
    return await Promise.race([
      Promise.resolve().then(() => work(controller.signal)),
      new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true })),
    ]);
  } finally {
    stop?.removeEventListener("abort", interrupt);
    clearTimeout(timeout);
  }
}

function createFinancialSyncWorker({ outbox, transport, clock = Date.now, random = Math.random,
  batch = 20, timeout = 12000, retryBase = 1000, retryCap = 120000 }) {
  if (!Number.isInteger(batch) || batch < 1 || batch > 100 || !Number.isInteger(timeout) || timeout < 1 ||
      !Number.isSafeInteger(retryBase) || retryBase < 1 || !Number.isSafeInteger(retryCap) || retryCap < retryBase) {
    throw new TypeError("Invalid synchronization limits.");
  }
  let timer;
  let active;
  let enabled = false;
  let generation = 0;
  let activity = "idle";
  let lastCode = null;
  let connectivity = "unknown";

  const nextRetry = (attempt) => clock() + Math.ceil(Math.min(retryCap, retryBase * 2 ** Math.min(attempt - 1, 20)) * (0.5 + random() * 0.5));

  async function refresh(signal) {
    async function pagedBaseline() {
      if (!transport.baselinePage) throw syncError("BASELINE_LIMIT", "This transport cannot resume a paged baseline.");
      for (let page = 0; page < 256; page++) {
        const progress = outbox.baselineProgress();
        let bundle;
        try { bundle = await bounded((abort) => transport.baselinePage(progress?.continuation, abort), timeout, signal); }
        catch (cause) {
          if (["BASELINE_RESTART_REQUIRED", "DEVICE_REVOKED", "ACCOUNT_UNAVAILABLE"].includes(cause.code)) {
            outbox.discardBaseline();
            outbox.suspendProjection();
          }
          throw cause;
        }
        const checkpoint = outbox.apply(bundle, "financial-baseline-page");
        if (checkpoint) return checkpoint;
      }
      throw syncError("BASELINE_LIMIT", "The paged baseline exceeds its supported size.");
    }
    if (outbox.baselineProgress()) return pagedBaseline();
    try { return await refreshReplica({ checkpoint: outbox.checkpoint(),
      incremental: ({ cursor }) => bounded((abort) => transport.feed(cursor, abort), timeout, signal),
      baseline: () => bounded((abort) => transport.baseline(abort), timeout, signal),
      apply: (bundle, incremental) => outbox.apply(bundle, incremental ? "financial-feed" : "financial-baseline"),
      requireBaseline(cause) {
        if (cause.code === "SYNC_PERMISSION_CHANGED") outbox.suspendProjection();
        return ["SYNC_PERMISSION_CHANGED", "CURSOR_REBASELINE"].includes(cause.code);
      },
    }); } catch (cause) {
      if (cause.code !== "BASELINE_LIMIT" || !transport.baselinePage) throw cause;
      return pagedBaseline();
    }
  }

  async function run({ manual = false, reconnect = false } = {}) {
    if (running.has(outbox.id)) return { busy: true };
    running.add(outbox.id);
    const controller = new AbortController();
    active = controller;
    try {
      const status = outbox.status();
      if (status.sealed) return { sealed: true, uploaded: 0 };
      if (status.manual === "active") return { awaitingManualSync: true, uploaded: 0 };
      outbox.recoverSending();
      const due = manual || reconnect ? Infinity : clock();
      activity = "checking-connectivity";
      let health;
      try { health = await bounded((signal) => transport.health(signal), timeout, controller.signal); }
      catch (cause) { health = { ok: false, code: codeOf(cause) }; }
      if (!health?.ok) {
        const code = lastCode = health?.code || "API_UNAVAILABLE";
        connectivity = code === "NETWORK_UNAVAILABLE" ? "offline" : "unavailable";
        if (["DEVICE_REVOKED", "ACCOUNT_UNAVAILABLE", "SYNC_PERMISSION_CHANGED"].includes(code)) outbox.suspendProjection();
        const transient = temporary.has(code);
        for (const item of outbox.pendingBatch({ limit: batch, due, excludeBlocked: transient, retryBlocked: !transient })) {
          if (!transient) { outbox.quarantine(item.sequence, code); continue; }
          const attempt = outbox.claim(item.sequence);
          outbox.defer(item.sequence, code, nextRetry(attempt.retryCount));
        }
        return { uploaded: 0, code };
      }
      connectivity = "online";
      if (outbox.baselineProgress()) {
        activity = "reconciling";
        try { await refresh(controller.signal); }
        catch (cause) { return { uploaded: 0, code: lastCode = codeOf(cause) }; }
      }
      activity = "uploading";
      let uploaded = 0;
      for (const pending of outbox.pendingBatch({ limit: batch, due })) {
        if (controller.signal.aborted) break;
        const parents = (pending.envelope.draft.dependencies || []).map((id) => outbox.entry(id));
        if (parents.some((parent) => !parent || parent.state === "quarantined")) {
          outbox.quarantine(pending.sequence, "FAILED_DEPENDENCY");
          continue;
        }
        if (parents.some((parent) => !accepted(parent))) {
          if (pending.state === "pending" || pending.state === "retry-scheduled") {
            outbox.dependency(pending.sequence, true);
          }
          continue;
        }
        if (pending.state === "dependency-blocked") outbox.dependency(pending.sequence, false);
        const sending = outbox.claim(pending.sequence);
        try {
          const result = await bounded((signal) => transport.upload(sending.envelope, signal), timeout, controller.signal);
          outbox.acknowledge(pending.sequence, result.receipt);
          uploaded++;
        } catch (cause) {
          const code = lastCode = codeOf(cause);
          if (temporary.has(code)) {
            const uncertain = ["NETWORK_UNAVAILABLE", "API_UNAVAILABLE", "COMMIT_UNRESOLVED", "RETRYABLE"].includes(code);
            outbox.defer(pending.sequence, code, nextRetry(sending.retryCount), uncertain);
            if (controller.signal.aborted || ["AUTHENTICATION_REQUIRED", "NETWORK_UNAVAILABLE", "API_UNAVAILABLE"].includes(code)) break;
          } else {
            outbox.quarantine(pending.sequence, code, cause);
          }
        }
      }
      if (!controller.signal.aborted) {
        activity = "reconciling";
        try { await refresh(controller.signal); } catch (cause) { lastCode = codeOf(cause); return { uploaded, code: lastCode }; }
      }
      if (!outbox.status().pending && !outbox.status().quarantined) lastCode = null;
      return { uploaded, code: lastCode };
    } finally {
      activity = "idle";
      active = undefined;
      running.delete(outbox.id);
    }
  }

  function schedule(delay, reconnect = false) {
    clearTimeout(timer);
    if (!enabled) return;
    const scheduledGeneration = generation;
    timer = setTimeout(async () => {
      try { await run({ reconnect }); } catch (cause) { lastCode = codeOf(cause); }
      if (!enabled || scheduledGeneration !== generation || outbox.status().sealed) return;
      const pending = outbox.pendingBatch({ limit: batch, excludeBlocked: true });
      const delay = pending.length ? Math.min(...pending.map((item) => item.nextAttemptAt - clock())) : 30000;
      schedule(Math.max(250, Math.min(delay, 30000)));
    }, delay);
    timer.unref?.();
  }

  return Object.freeze({
    run,
    start() { if (!enabled) { enabled = true; generation++; schedule(0); } },
    notifyConnectivity() { generation++; if (enabled) schedule(0, true); },
    stop() { enabled = false; generation++; clearTimeout(timer); active?.abort(); },
    status: () => ({ ...outbox.status(), activity, connectivity, lastCode, offlinePostingEnabled: false }),
  });
}

const statusLabels = Object.freeze({
  idle: ["Waiting to sync", "ہم آہنگی کا انتظار"], "checking-connectivity": ["Checking connection", "کنکشن کی جانچ"],
  uploading: ["Uploading financial commands", "مالی ریکارڈ بھیجے جا رہے ہیں"], reconciling: ["Checking committed receipts", "تصدیق شدہ رسیدوں کی جانچ"],
  NETWORK_UNAVAILABLE: ["Offline. Saved work is retained", "آف لائن۔ محفوظ ریکارڈ برقرار ہیں"],
  API_UNAVAILABLE: ["Service temporarily unavailable", "سروس عارضی طور پر دستیاب نہیں"],
  AUTHENTICATION_REQUIRED: ["Sign in online to continue", "جاری رکھنے کے لیے آن لائن سائن ان کریں"],
  COMMIT_UNRESOLVED: ["Waiting for a verified receipt", "تصدیق شدہ رسید کا انتظار"],
  quarantine: ["Some records require review", "بعض ریکارڈز کا جائزہ درکار ہے"],
  ready: ["Committed receipts verified", "رسیدوں کی تصدیق ہو گئی"],
});

function describeFinancialSync(status, language = "en", host = {}) {
  const prefer = status.activity !== "idle" ? status.activity : status.quarantined ? "quarantine" :
    status.lastCode || (!status.pending && status.lastSuccessful ? "ready" : "idle");
  return { ...status, message: (statusLabels[prefer] || statusLabels.quarantine)[language === "ur" ? 1 : 0],
    readRefresh: host.readRefresh ?? null, numberRanges: host.numberRanges ?? null, recoveryReady: host.recoveryReady === true };
}

module.exports = { createFinancialSyncWorker, describeFinancialSync };
