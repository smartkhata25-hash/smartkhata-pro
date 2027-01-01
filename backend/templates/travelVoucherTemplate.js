const {
  renderTravelCompanyHeader,
  travelDocumentHeaderStyles,
} = require("./travelDocumentHeader");

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const renderInfo = (rows = []) =>
  rows
    .map(
      ({ label, value }) =>
        `<p><span>${escapeHtml(label)}:</span> <strong><bdi>${escapeHtml(value)}</bdi></strong></p>`,
    )
    .join("");

const renderCells = (cells, tag = "td") =>
  cells.map((cell) => `<${tag}><bdi>${escapeHtml(cell)}</bdi></${tag}>`).join("");

const renderDetails = (details) =>
  details?.rows?.length
    ? `<table>
        <thead><tr>${renderCells(details.columns, "th")}</tr></thead>
        <tbody>${details.rows.map((row) => `<tr>${renderCells(row)}</tr>`).join("")}</tbody>
      </table>`
    : "";

const renderEntries = (accounting) =>
  accounting?.rows?.length
    ? `<table class="entries">
        <colgroup><col style="width:31%" /><col style="width:29%" /><col style="width:20%" /><col style="width:20%" /></colgroup>
        <thead><tr><th>Account Title</th><th>Description</th><th>Debit</th><th>Credit</th></tr></thead>
        <tbody>
          ${accounting.rows
            .map(
              (row) => `<tr>${renderCells([row.account, row.description, row.debit, row.credit])}</tr>`,
            )
            .join("")}
          <tr class="total"><td colspan="2">Total</td>${renderCells([
            accounting.totalDebit,
            accounting.totalCredit,
          ])}</tr>
        </tbody>
      </table>`
    : "";

const renderSummary = (rows = []) =>
  rows.length
    ? `<section class="summary">${rows
        .map(
          ({ label, value }) =>
            `<p><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></p>`,
        )
        .join("")}</section>`
    : "";

// Shared A5 layout of the Travel payment receipt, payment voucher, refund voucher and vendor return voucher.
const renderTravelVoucherHtml = (data, options = {}) => `<!doctype html>
<html lang="en" dir="ltr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(data.documentTitle)}</title>
    <style>
      @page { size: A5; margin: 8mm; }
      * { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; }
      body {
        color: #0f172a;
        font-family: Arial, Helvetica, "Noto Naskh Arabic", sans-serif;
        font-size: 11px;
        line-height: 1.4;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      p, h1 { margin: 0; }
      ${travelDocumentHeaderStyles}
      .brand { border-bottom: 2px solid #12355b; padding-bottom: 7px; }
      .brand .travel-company-wrap { align-items: center; justify-content: center; }
      .brand .travel-company-logo { height: auto; max-height: 52px; object-position: center; }
      .travel-company-details { overflow-wrap: anywhere; text-align: center; }
      .travel-company-details p:empty { display: none; }
      .company { color: #12355b; font-size: 18px; font-weight: 800; line-height: 1.2; }
      .muted { color: #475569; font-size: 10px; }
      h1 {
        color: #0f766e;
        font-size: 15px;
        letter-spacing: 1.2px;
        margin: 8px 0;
        text-align: center;
      }
      .info { display: flex; gap: 8mm; justify-content: space-between; text-align: left; }
      .info > div { min-width: 0; overflow-wrap: anywhere; }
      .info > div:first-child { flex: 1 1 auto; }
      .info > div:last-child { flex: 0 1 46%; }
      .info p { margin-bottom: 2px; }
      .info span { color: #475569; }
      table { border-collapse: collapse; margin-top: 8px; table-layout: fixed; width: 100%; }
      th, td {
        border: 1px solid #64748b;
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
        padding: 5px 4px;
        text-align: center;
        vertical-align: middle;
      }
      th { background: #12355b; color: #fff; font-size: 10.5px; }
      tr { break-inside: avoid; }
      .total td { background: #e6f4f1; border-top: 2px solid #12355b; font-weight: 800; }
      .summary { break-inside: avoid; margin: 7px 0 0 auto; width: 58%; }
      .summary p {
        border-bottom: 1px solid #cbd5e1;
        display: flex;
        gap: 8px;
        justify-content: space-between;
        padding: 3px 0;
      }
      .amount {
        border: 1.5px solid #0f766e;
        break-inside: avoid;
        margin-top: 9px;
        padding: 7px 9px;
      }
      .amount-line { align-items: baseline; display: flex; gap: 10px; justify-content: space-between; }
      .amount-line span { color: #12355b; font-size: 12px; font-weight: 700; }
      .amount-line strong { color: #0f766e; font-size: 18px; }
      .words { margin-top: 2px; }
      .remarks { margin-top: 8px; overflow-wrap: anywhere; white-space: pre-wrap; }
      .signatures {
        break-inside: avoid;
        display: flex;
        gap: 16mm;
        justify-content: space-between;
        margin-top: 15mm;
      }
      .signatures span { border-top: 1px solid #0f172a; flex: 0 1 48mm; padding-top: 3px; text-align: center; }
      .footer-message { color: #475569; font-size: 9.5px; margin-top: 8px; text-align: center; }
      @media screen {
        body { background: #e2e8f0; padding: 12px; }
        main { background: #fff; margin: 0 auto; max-width: 148mm; padding: 8mm; }
      }
    </style>
    <script>
      // An unreadable optional logo is removed together with its space.
      document.addEventListener("error", function (event) {
        if (event.target && event.target.tagName === "IMG") event.target.remove();
      }, true);
    </script>
    ${
      options.autoPrint
        ? '<script>window.addEventListener("load", function () { window.print(); });</script>'
        : ""
    }
  </head>
  <body>
    <main>
      ${data.header ? `<header class="brand">${renderTravelCompanyHeader(data.header)}</header>` : ""}
      <h1>${escapeHtml(data.documentTitle)}</h1>

      <section class="info">
        <div>${renderInfo(data.leftInfo)}</div>
        <div>${renderInfo(data.rightInfo)}</div>
      </section>

      ${renderDetails(data.details)}
      ${renderEntries(data.accounting)}
      ${renderSummary(data.summary)}

      <section class="amount">
        <div class="amount-line"><span>${escapeHtml(data.amount.label)}</span><strong>${escapeHtml(data.amount.value)}</strong></div>
        ${data.amount.words ? `<p class="words">Amount in Words: <strong>${escapeHtml(data.amount.words)}.</strong></p>` : ""}
      </section>

      ${data.remarks ? `<p class="remarks"><strong>Remarks:</strong> <bdi>${escapeHtml(data.remarks)}</bdi></p>` : ""}
      ${
        data.footer?.showStamp
          ? `<section class="signatures">${data.signatures
              .map((label) => `<span>${escapeHtml(label)}</span>`)
              .join("")}</section>`
          : ""
      }
      ${data.footer?.message ? `<p class="footer-message">${escapeHtml(data.footer.message)}</p>` : ""}
    </main>
  </body>
</html>
`;

module.exports = { renderTravelVoucherHtml };
