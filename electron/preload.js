const { contextBridge, ipcRenderer } = require("electron");

const getStatus = () => ipcRenderer.invoke("smart-khata:runtime-status");

if (process.isMainFrame && location.href.split("#", 1)[0] === "app://smart-khata/index.html") {
  contextBridge.exposeInMainWorld("smartKhataRuntime", Object.freeze({ getStatus }));
  const offlineMethods = ["status", "authorize", "enroll", "unlock", "enrollDevice", "unlockDevice", "refresh", "read", "lock", "logout", "devices",
    "heartbeat", "prepareCheck", "policy", "rename", "prefer", "reportLost"];
  contextBridge.exposeInMainWorld("smartKhataOfflineRead", Object.freeze(Object.fromEntries(
    offlineMethods.map((method) => [method, (...args) => ipcRenderer.invoke(`smart-khata:offline-read:${method}`, ...args)]),
  )));
  contextBridge.exposeInMainWorld("smartKhataTradingReplica", Object.freeze(Object.fromEntries(
    ["watch", "prepare", "status", "lock"].map((method) => [method, (...args) => ipcRenderer.invoke(`smart-khata:trading-replica:${method}`, ...args)]),
  )));
  contextBridge.exposeInMainWorld("smartKhataTradingProvisional", Object.freeze(Object.fromEntries(
    ["prepare", "hold", "status", "startOffline", "save", "draft", "invoices", "open", "catalogue", "sync", "reconnect", "restoreOnline", "render", "conflicts", "reviewEntry", "resolveEntry", "reentry", "invoiceOptions", "recoverExpired", "searchInvoices", "partyLedger", "accountLedger", "productLedger", "returnSource", "nextNumbers", "renderDraft"]
      .map((method) => [method, (...args) => ipcRenderer.invoke(`smart-khata:trading-provisional:${method}`, ...args)]),
  )));
  if (process.argv.includes("--smartkhata-development-trading")) {
    const methods = ["status", "catalogue", "invoices", "open", "draft", "save", "sync", "reconnect", "render", "startOffline", "restoreOnline", "conflicts", "reviewConflict"];
    contextBridge.exposeInMainWorld("smartKhataTradingDevelopment", Object.freeze(Object.fromEntries(methods.map((method) =>
      [method, (...args) => ipcRenderer.invoke(`smart-khata:trading-development:${method}`, ...args)]))));
  }
  window.addEventListener("DOMContentLoaded", () => {
    // A compact status pill: it never covers the workspace or intercepts clicks, and it reflects the real offline state.
    const banner = document.createElement("div");
    banner.setAttribute("role", "status");
    banner.style.cssText = "position:fixed;bottom:12px;inset-inline-start:12px;z-index:9999;max-width:min(32rem,calc(100vw - 24px));" +
      "color:#fff;padding:6px 14px;border-radius:999px;font:600 13px/1.4 'Noto Sans Arabic',sans-serif;pointer-events:none;" +
      "box-shadow:0 8px 24px -10px rgba(15,23,42,.6);";
    banner.hidden = true;
    document.body.append(banner);
    const tones = { info: "linear-gradient(135deg,#1e3a8a,#4f46e5)", active: "linear-gradient(135deg,#b45309,#d97706)",
      sync: "linear-gradient(135deg,#0f766e,#059669)", bad: "linear-gradient(135deg,#b91c1c,#e11d48)", muted: "#334155" };
    const urdu = () => localStorage.getItem("lang") === "ur";
    const say = (en, ur) => (urdu() ? ur : en);
    const writerStatus = () => ipcRenderer.invoke("smart-khata:trading-provisional:status", urdu() ? "ur" : "en")
      .then((result) => (result?.value?.available ? result.value : null)).catch(() => null);

    const refresh = async () => {
      const status = await getStatus().catch(() => ({ state: "unavailable", shellAvailable: true }));
      const online = navigator.onLine;
      let message = "";
      let tone = "muted";
      if (!status.shellAvailable) {
        [message, tone] = [say("Desktop application files are missing. Reinstall Smart Khata from a verified installer.",
          "ڈیسک ٹاپ ایپ کی فائلیں موجود نہیں۔ تصدیق شدہ انسٹالر سے Smart Khata دوبارہ انسٹال کریں۔"), "bad"];
      } else if (status.state !== "ready") {
        [message, tone] = [say("Local storage is unavailable. Existing local files have been preserved.",
          "مقامی اسٹوریج دستیاب نہیں۔ موجودہ مقامی فائلیں محفوظ ہیں۔"), "bad"];
      } else {
        const writer = await writerStatus();
        const mode = writer?.operationalState;
        const working = ["active", "awaiting-sync", "frozen"].includes(mode);
        if (writer?.conflict || (writer?.synchronization?.lastError && working)) {
          [message, tone] = [say("Action required · open Offline from the profile menu.", "کارروائی درکار · پروفائل مینو سے آف لائن کھولیں۔"), "bad"];
        } else if (online && (mode === "frozen" || (working && writer.queued > 0))) {
          [message, tone] = [say("Synchronizing offline entries…", "آف لائن اندراجات ہم آہنگ ہو رہے ہیں…"), "sync"];
        } else if (online && working) {
          [message, tone] = [say("Internet is back · finish with Go Online & Sync on the Offline page.", "انٹرنیٹ بحال · آف لائن صفحے پر آن لائن ہوں اور ہم آہنگ کریں دبائیں۔"), "info"];
        } else if (online && mode === "verified") {
          [message, tone] = [say("Sync verified · restore online mode from the Offline page.", "ہم آہنگی کی تصدیق ہو گئی · آف لائن صفحے سے آن لائن موڈ بحال کریں۔"), "sync"];
        } else if (!online && working) {
          [message, tone] = [say("Working offline · entries are saved securely on this computer.", "آف لائن کام جاری · اندراجات اس کمپیوٹر پر محفوظ ہو رہے ہیں۔"), "active"];
        } else if (!online && mode === "ready") {
          [message, tone] = [say("No internet · offline work is available from the Offline page.", "انٹرنیٹ نہیں · آف لائن صفحے سے آف لائن کام شروع کیا جا سکتا ہے۔"), "info"];
        } else if (!online) {
          [message, tone] = [say("No internet · sign-in and changes need the online service.", "انٹرنیٹ نہیں · لاگ اِن اور تبدیلیوں کے لیے آن لائن سروس درکار ہے۔"), "muted"];
        } else if (status.lowSpace) {
          [message, tone] = [say("Local disk space is low.", "مقامی ڈسک میں جگہ کم ہے۔"), "bad"];
        }
      }
      banner.dir = urdu() ? "rtl" : "ltr";
      banner.style.background = tones[tone];
      banner.textContent = message;
      banner.hidden = !message;
    };
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    setInterval(() => { void refresh(); }, 5000);
    void refresh();
  }, { once: true });
}
