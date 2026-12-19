// Hidden window used only to produce a PDF of an offline document (the printed copy comes from the application
// window, exactly like the online workflow). The markup is generated locally; its CSP forbids every script, so
// scripting is enabled solely so the page height can be measured for continuous-roll (thermal) paper.
async function renderTradingInvoice(BrowserWindow, parent, html, format) {
  if (!String(html).includes("Content-Security-Policy")) throw Object.assign(new Error("Unsafe document."), { code: "DENIED" });
  // Thermal paper prints 68 mm of content (80 mm minus margins): lay the page out at that width before measuring it.
  const thermal = /@page\s*\{\s*size:\s*80mm auto/.test(html);
  const child = new BrowserWindow({ show: false, parent, ...(thermal && { width: 257, height: 600, useContentSize: true }), webPreferences: { contextIsolation: true, nodeIntegration: false,
    sandbox: true, partition: "smartkhata-trading-print" } });
  child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  child.webContents.on("will-navigate", (event) => event.preventDefault());
  try {
    await child.loadURL(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
    if (format === "pdf") {
      // Thermal paper keeps its 80 mm width and an automatic height: the roll is as long as the document.
      if (thermal) {
        const height = await child.webContents.executeJavaScript("Math.ceil(document.documentElement.scrollHeight)");
        if (Number.isFinite(height) && height > 0) {
          await child.webContents.insertCSS(`@page{size:80mm ${Math.ceil(height * 25.4 / 96) + 12}mm}`);
        }
      }
      return await child.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
    }
    return await new Promise((resolve) => child.webContents.print({ printBackground: true }, (ok) => resolve(ok)));
  } finally { if (!child.isDestroyed()) child.destroy(); }
}

module.exports = { renderTradingInvoice };
