// Render financial writer fixtures in the bundled Chromium, with all network requests disabled.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, session } = require("electron");
const { invoiceHtml } = require("../backend/services/tradingInvoicePrint");
const { renderTradingInvoice } = require("./tradingInvoiceWindow");

const fixtures = JSON.parse(fs.readFileSync(0, "utf8"));
const documents = fixtures.flatMap((fixture) => {
  const { heading, lang, ...layout } = fixture;
  return [fixture, { ...layout, lang: lang === "en" ? "ur" : "en" }];
});
const evidenceDirectory = process.env.SMARTKHATA_TEST_PDF_DIR;

async function run() {
  await app.whenReady();
  const printing = session.fromPartition("phase6-offline-print-test");
  printing.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "file://*/*"] }, (_details, callback) => callback({ cancel: true }));
  const window = new BrowserWindow({ show: false, webPreferences: { session: printing, sandbox: true, nodeIntegration: false, contextIsolation: true } });
  const module = require.resolve("pdfjs-dist/legacy/build/pdf.mjs", { paths: [path.join(__dirname, "../backend")] });
  const { getDocument, OPS } = await import(pathToFileURL(module).href);
  try {
    for (const [index, { invoice, lang, pagesAtLeast, heading, localLogo, company, expectedSize }] of documents.entries()) {
      const html = invoiceHtml(invoice, lang, { localLogo, pdf: true });
      await window.loadURL(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
      const rendered = await window.webContents.executeJavaScript(`(async () => {
        await document.fonts.ready;
        return { invoiceText: document.body.innerText, fontReady: [...document.fonts].some((font) => font.status === 'loaded'),
          totals: document.querySelector('.totals')?.getBoundingClientRect().height,
          lines: document.querySelectorAll('tbody tr').length,
          logoWidth: document.querySelector('.header-logo')?.naturalWidth };
      })()`);
      assert.ok(rendered.invoiceText.includes(invoice.source.number));
      if (invoice.source.supplierReference) assert.ok(rendered.invoiceText.includes(invoice.source.supplierReference));
      assert.equal(rendered.lines, invoice.source.journalLines?.length || invoice.source.lines.length || invoice.tenders?.length || 1);
      if (heading) assert.ok(rendered.invoiceText.includes(heading));
      if (company) assert.ok(rendered.invoiceText.includes(company));
      if (localLogo) assert.ok(rendered.logoWidth > 0);
      if (invoice.source.originalNumber) assert.ok(rendered.invoiceText.includes(invoice.source.originalNumber));
      assert.ok(rendered.totals > 0);
      // The PDF comes from the production renderer; documents use the online template's Arial (no Urdu font override).
      assert.ok(!/Nastaliq|SmartKhataUrdu/.test(html));
      const result = await renderTradingInvoice(BrowserWindow, null, html, "pdf");
      const pdf = await getDocument({ data: new Uint8Array(result), useSystemFonts: false, isEvalSupported: false }).promise;
      try {
        assert.ok(pdf.numPages >= pagesAtLeast);
        const first = await pdf.getPage(1);
        const last = await pdf.getPage(pdf.numPages);
        const [, , width, height] = first.view;
        assert.ok(width >= 220 && width <= 850 && height >= (width < 240 ? 150 : 350) && height <= (width < 240 ? 6000 : 1200));
        if (expectedSize) assert.ok(Math.abs(width - expectedSize[0]) <= 2 && (expectedSize[1] === null || Math.abs(height - expectedSize[1]) <= 2),
          `PDF page measured ${width} × ${height} points; expected ${expectedSize.join(" × ")}`);
        if (localLogo) {
          const graphic = await first.getOperatorList();
          assert.ok(graphic.fnArray.some((op) => [OPS.paintImageXObject, OPS.paintInlineImageXObject].includes(op)));
        }
        if (pdf.numPages > 1) {
          const minimumTopMargin = width < 240 ? 9 : 31;
          for (let pageIndex = 2; pageIndex <= pdf.numPages; pageIndex++) {
            const continued = await pdf.getPage(pageIndex);
            const top = Math.max(...(await continued.getTextContent()).items.filter(({ str }) => str?.trim()).map(({ transform }) => transform[5]));
            const margin = continued.view[3] - top;
            assert.ok(Number.isFinite(margin) && margin >= minimumTopMargin,
              `Continuation page ${pageIndex} has ${margin.toFixed(1)} pt top margin, expected at least ${minimumTopMargin} pt`);
          }
        }
        const read = async (page) => (await page.getTextContent()).items.map(({ str }) => str || "").join(" ");
        if (lang === "en") {
          const firstText = await read(first);
          // A long number may wrap inside a narrow (A5/thermal) field; PDF text extraction then inserts a space.
          const compact = (value) => String(value).replace(/\s+/g, "");
          assert.ok(compact(firstText).includes(compact(invoice.source.number)), `Number missing on first PDF page (${width} × ${height} points)`);
          if (company) assert.ok(firstText.includes(company));
          const totals = await read(last);
          assert.match(totals, /Net Total|Net total/i);
          assert.ok(totals.includes(invoice.source.net.toLocaleString("en-IN")));
          // Approved design (tradingInvoicePrint): a document with an ordinary (expected or final) number prints like the
          // online document (Net Total, Paid); the internal status line and Outstanding appear only for a PROVISIONAL number.
          if (!invoice.expectedNumber && /^PROVISIONAL-/.test(String(invoice.source.number))) {
            assert.match(totals, /Outstanding/);
            assert.ok(totals.includes(invoice.source.outstanding.toLocaleString("en-IN")));
          } else {
            assert.doesNotMatch(totals, /Outstanding|Locally issued/);
            if (invoice.source.paid !== undefined && invoice.source.paid !== null) {
              assert.match(totals, /Paid/);
              assert.ok(totals.includes(invoice.source.paid.toLocaleString("en-IN")));
            }
          }
        } else assert.ok((await read(last)).length > 10);
        if (evidenceDirectory) {
          const type = invoice.source.type.replace(/[^a-z0-9-]+/gi, "-");
          const file = path.join(evidenceDirectory, `${type}-${lang}-${invoice.source.number.replace(/[^a-z0-9-]+/gi, "-")}-${index + 1}.pdf`);
          fs.writeFileSync(file, result);
        }
        console.log(`PASS offline ${invoice.source.type} ${lang} from encrypted SQLite, ${pdf.numPages} PDF page(s)`);
      } finally { await pdf.destroy(); }
    }
  } finally { window.destroy(); }
}

run().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
