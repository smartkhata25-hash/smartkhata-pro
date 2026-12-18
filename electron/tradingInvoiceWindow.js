async function renderTradingInvoice(BrowserWindow, parent, html, format) {
  const child = new BrowserWindow({ show: false, parent, webPreferences: { contextIsolation: true, nodeIntegration: false,
    sandbox: true, javascript: false, partition: "smartkhata-trading-print" } });
  child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  child.webContents.on("will-navigate", (event) => event.preventDefault());
  try {
    await child.loadURL(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
    if (format === "pdf") return await child.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
    return await new Promise((resolve) => child.webContents.print({ printBackground: true }, (ok) => resolve(ok)));
  } finally { if (!child.isDestroyed()) child.destroy(); }
}

module.exports = { renderTradingInvoice };
