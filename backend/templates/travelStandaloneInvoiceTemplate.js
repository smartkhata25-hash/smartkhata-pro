const { t } = require("../i18n/i18n");
const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const renderRows = (items = [], showPrices) =>
  items
    .map(
      (item) => `
        <tr>
          <td class="center">${escapeHtml(item.index)}</td>
          <td>
            <strong>${escapeHtml(item.title)}</strong>
            <div class="muted">${escapeHtml(item.type)}</div>
            ${
              item.details?.length
                ? `<ul>${item.details
                    .map((detail) => `<li>${escapeHtml(detail)}</li>`)
                    .join("")}</ul>`
                : ""
            }
          </td>
          ${showPrices ? `<td class="right pax-rate-cell">
            ${(item.paxRateLines || ["—"])
              .map((line) => `<div>${escapeHtml(line)}</div>`)
              .join("")}
          </td>
          <td class="right amount-cell">${escapeHtml(item.amount)}</td>` : ""}
        </tr>
      `,
    )
    .join("");

const renderPaymentDetails = (rows = [], total = "") => {
  if (!Array.isArray(rows) || rows.length === 0) return "";

  return `<section class="section">
    <h3>Payment Details</h3>
    <table>
      <thead><tr><th>Payment Account</th><th>Method</th><th class="right">Amount</th></tr></thead>
      <tbody>
        ${rows
          .map(
            (row) => `<tr><td>${escapeHtml(row.account || "-")}</td><td>${escapeHtml(
              row.method || "-",
            )}</td><td class="right amount-cell">${escapeHtml(row.amount || "-")}</td></tr>`,
          )
          .join("")}
        <tr><td colspan="2"><strong>Total Received</strong></td><td class="right amount-cell"><strong>${escapeHtml(
          total,
        )}</strong></td></tr>
      </tbody>
    </table>
  </section>`;
};

const renderTravelInvoiceHtml = (data, options = {}) => `
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(data.documentTitle)}</title>
    <style>
      @page { size: A4; margin: 12mm 14mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        color: #0f172a;
        font-family: Arial, Helvetica, sans-serif;
        font-size: 12px;
        line-height: 1.45;
      }
      .page { width: 100%; }
      .topline { height: 4px; background: #0891b2; margin-bottom: 14px; }
      .header {
        align-items: flex-start;
        border-bottom: 1px solid #e2e8f0;
        display: flex;
        justify-content: space-between;
        gap: 24px;
        padding-bottom: 12px;
      }
      h1, h2, h3, p { margin: 0; }
      h1 { color: #0f172a; font-size: 24px; letter-spacing: 0; }
      h2 { color: #0e7490; font-size: 18px; margin-top: 2px; }
      .company { font-size: 20px; font-weight: 800; }
      ${travelDocumentHeaderStyles}
      .muted { color: #64748b; }
      .right { text-align: right; }
      .center { text-align: center; }
      .section { margin-top: 12px; }
      .grid {
        display: grid;
        gap: 10px;
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .box {
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        padding: 10px;
      }
      .label {
        color: #64748b;
        display: block;
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
      }
      .value { font-size: 13px; font-weight: 800; margin-top: 2px; }
      table {
        border-collapse: collapse;
        margin-top: 6px;
        width: 100%;
      }
      th {
        background: #ecfeff;
        color: #155e75;
        font-size: 11px;
        text-align: left;
      }
      th, td {
        border: 1px solid #e2e8f0;
        padding: 7px;
        vertical-align: top;
      }
      .services-table { table-layout: fixed; }
      .services-table thead { display: table-header-group; }
      .services-table td {
        overflow-wrap: anywhere;
        word-break: normal;
      }
      .services-table tbody tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .pax-rate-cell {
        color: #334155;
        font-size: 11px;
        white-space: nowrap;
      }
      .pax-rate-cell div + div { margin-top: 3px; }
      .amount-cell { white-space: nowrap; }
      ul { margin: 4px 0 0 16px; padding: 0; }
      ul li + li { margin-top: 2px; }
      .totals {
        margin-left: auto;
        margin-top: 12px;
        width: 280px;
      }
      .total-line {
        align-items: center;
        border-bottom: 1px solid #e2e8f0;
        display: flex;
        justify-content: space-between;
        padding: 5px 0;
      }
      .total-line.strong {
        border-bottom: 2px solid #0891b2;
        color: #0e7490;
        font-size: 14px;
        font-weight: 800;
      }
      .footer {
        border-top: 1px solid #e2e8f0;
        color: #64748b;
        margin-top: 18px;
        padding-top: 12px;
      }
    </style>
    ${
      options.autoPrint
        ? '<script>window.addEventListener("load", function () { window.print(); });</script>'
        : ""
    }
  </head>
  <body>
    <main class="page">
      <div class="topline"></div>

      <section class="header">
        ${renderTravelCompanyHeader(data.header)}
        <div class="right">
          <h1>${escapeHtml(data.documentTitle)}</h1>
          <h2>${escapeHtml(data.documentInfo.invoiceNumber)}</h2>
          <p class="muted">Booking: ${escapeHtml(data.documentInfo.bookingNumber)}</p>
        </div>
      </section>

      <section class="section grid">
        <div class="box">
          <span class="label">Customer</span>
          <p class="value">${escapeHtml(data.customer.name)}</p>
          <p class="muted">${escapeHtml(data.customer.phone)}</p>
          <p class="muted">${escapeHtml(data.customer.email)}</p>
        </div>
        <div class="box">
          <span class="label">Invoice Details</span>
          <p class="value">${escapeHtml(data.documentInfo.date)}</p>
          <p class="muted">${escapeHtml(data.documentInfo.serviceType)}</p>
          <p class="muted">${escapeHtml(data.documentInfo.status)}</p>
        </div>
      </section>

      ${
        data.travelers?.length
          ? `<section class="section">
              <h3>Travelers</h3>
              <table>
                <thead>
                  <tr><th>Name</th><th>Passport</th><th>Mobile</th></tr>
                </thead>
                <tbody>
                  ${data.travelers
                    .map(
                      (traveler) => `
                        <tr>
                          <td>${escapeHtml(traveler.name)}</td>
                          <td>${escapeHtml(traveler.passportNumber)}</td>
                          <td>${escapeHtml(traveler.mobile)}</td>
                        </tr>
                      `,
                    )
                    .join("")}
                </tbody>
              </table>
            </section>`
          : ""
      }

      <section class="section">
        <h3>Booked Services</h3>
        <table class="services-table">
          <thead>
            <tr><th class="center" style="width: 40px;">#</th><th>Service</th>${data.showServicePrices ? `<th class="right" style="width: 145px;">${data.packageServices ? t("travel.ops.saleHeader", data.lang || "en") : "Pax &times; Rate"}</th><th class="right" style="width: 125px;">Amount</th>` : ""}</tr>
          </thead>
          <tbody>
            ${renderRows(data.items, data.showServicePrices)}
          </tbody>
        </table>
      </section>



      ${renderPaymentDetails(data.paymentDetails, data.totals.received)}

      <section class="totals">
        ${data.showServicePrices && data.totals.serviceSale !== data.totals.netSale ? `<div class="total-line"><span>Original Service Amount</span><strong>${escapeHtml(data.totals.serviceSale)}</strong></div>` : ""}
        ${
          data.totals.additionalCharges
            ? `<div class="total-line"><span>Additional Charges${
                data.totals.additionalChargesNotes
                  ? ` — ${escapeHtml(data.totals.additionalChargesNotes)}`
                  : ""
              }</span><strong>${escapeHtml(data.totals.additionalCharges)}</strong></div>`
            : ""
        }
        ${data.showServicePrices && data.totals.sale !== data.totals.netSale && data.totals.sale !== data.totals.serviceSale ? `<div class="total-line"><span>Invoice Total</span><strong>${escapeHtml(data.totals.sale)}</strong></div>` : ""}
        ${
          data.totals.discount
            ? `<div class="total-line"><span>Discount</span><strong>${escapeHtml(data.totals.discount)}</strong></div>`
            : ""
        }
        <div class="total-line strong"><span>Total Invoice Amount</span><strong>${escapeHtml(data.totals.netSale)}</strong></div>
        ${
          data.totals.received
            ? `<div class="total-line"><span>Received</span><strong>${escapeHtml(data.totals.received)}</strong></div>`
            : ""
        }
        ${
          data.totals.refunded
            ? `<div class="total-line"><span>Refunded</span><strong>${escapeHtml(data.totals.refunded)}</strong></div>`
            : ""
        }
        ${
          data.totals.due
            ? `<div class="total-line"><span>Customer Due</span><strong>${escapeHtml(data.totals.due)}</strong></div>`
            : ""
        }
      </section>
      ${data.amountInWords ? `<p class="right muted"><strong>Amount in words:</strong> ${escapeHtml(data.amountInWords)}</p>` : ""}

      ${
        data.notes
          ? `<section class="section box"><span class="label">Notes</span><p>${escapeHtml(data.notes)}</p></section>`
          : ""
      }

      ${
        data.footer
          ? `<footer class="footer">
              <p>${escapeHtml(data.footer.message)}</p>
              ${data.footer.showStamp ? "<p>Authorized Signature ____________________</p>" : ""}
            </footer>`
          : ""
      }
    </main>
  </body>
</html>
`;

module.exports = {
  renderTravelInvoiceHtml,
};
const {
  renderTravelCompanyHeader,
  travelDocumentHeaderStyles,
} = require("./travelDocumentHeader");
