const { renderTravelCompanyHeader, travelDocumentHeaderStyles } = require("./travelDocumentHeader");
const { renderTravelInvoiceHtml: renderStandaloneInvoice } = require("./travelStandaloneInvoiceTemplate");
const { formatBusinessDate } = require("../utils/businessDate");

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const visibleText = (value) => {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value).replace(/\b[a-f\d]{24}\b/gi, "").trim();
  return /^(?:[-–—\s]+|undefined|null|nan)$/i.test(text) ? "" : text;
};

const customerText = (value) => visibleText(value).split(/\r?\n/)
  .filter((line) => !/\b(?:(?:vendor|supplier)\s+(?:cost|balance|payable|paid|rate)|cost\s+price|(?:internal|net|gross)\s+profit)\b/i.test(line))
  .join("\n").trim();
const display = (value) => escapeHtml(visibleText(value));
const optionalText = (value) => visibleText(value) ? `<p>${display(value)}</p>` : "";
const dates = /^(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}-\d{2}-\d{2})(?:,\s*)?/;
const renderCell = (value, column) => {
  if (/^(Amount|Rate)$/.test(column)) {
    return value.split(/(\b[A-Z]{3} [\d,]+(?:\.\d+)?\b)/).map((part, index) =>
      index % 2 ? `<span class="unbroken">${escapeHtml(part)}</span>` : escapeHtml(part)).join("");
  }
  if (/^(PNR|Booking PNR)$/.test(column)) return `<span class="reference">${escapeHtml(value)}</span>`;
  if (!/^(Departure|Arrival|Date|Check-in|Check-out|Expiry)$/.test(column)) return escapeHtml(value);
  const date = dates.exec(value);
  return date
    ? `<span class="unbroken">${escapeHtml(date[1])}</span>${value.slice(date[0].length).trim() ? `<br>${escapeHtml(value.slice(date[0].length).trim())}` : ""}`
    : escapeHtml(value);
};

const columnWeight = (column, values) => {
  if (/^(PNR|Booking PNR)$/.test(column)) return Math.min(2.6, Math.max(0.78, ...values.map((value) => value.length * 0.08)));
  return ({
    Airline: 1.18, "From / To": 1.22, Departure: 1.12, Arrival: 1.12, "Check-in": 1.18, "Check-out": 1.18,
    "Hotel Name": 1.43, City: 0.78, "Room Type": 1.01, Rooms: 0.74, Sharing: 0.82, Qty: 0.48, Nights: 0.74,
    Amount: 1.22, Rate: 1.15, Baggage: 0.78, Detail: 0.55,
  }[column] || 1);
};

const sectionTone = (title, columns) => {
  if (columns.includes("Airline") || /\b(flight|passenger tickets)\b/i.test(title || "")) return "flight";
  if (columns.includes("Hotel Name") || /\bhotel\b/i.test(title || "")) return "hotel";
  if (columns.includes("Visa Type") || /\bvisas?\b/i.test(title || "")) return "visa";
  return "navy";
};

const legacyVoucherTable = (section) => {
  const { columns, rows } = section;
  if (columns[0] === "Airline / Flight No.") {
    return { ...section, columns: ["Airline", "From / To", "Departure", "Arrival", "Baggage", "PNR"],
      rows: rows.map(([airlineAndFlight, from, to, departure, arrival, baggage, pnr]) => {
        const [airline, flight] = String(airlineAndFlight || "").split("\n");
        const route = [from, to].filter(Boolean).join(" → ");
        const detail = String(flight || "").replace(/^Sector \d+$|\s*\/\s*(?:Sector \d+|Outbound|Return)$/g, "");
        return [airline, [route, detail].filter(Boolean).join("\n"), String(departure || "").split("\n")[0],
          String(arrival || "").split("\n")[0], baggage, pnr];
      }) };
  }
  if (columns.includes("Rooms / Sharing")) {
    return { ...section, columns: [...columns.slice(0, 6), "Rooms", "Sharing"],
      rows: rows.map((row) => {
        const details = String(row[6] || "").split("\n");
        const counts = details.map((detail) => /(?:^| \/ )(\d+) rooms?\b/.exec(detail)?.[1]).filter(Boolean);
        const sharing = details.map((detail) => /(?:^| \/ )(\d+) per room\b/.exec(detail)?.[1]).filter(Boolean);
        return [...row.slice(0, 6), counts.join("\n"), sharing.join("\n")];
      }) };
  }
  return section;
};

const currencies = "(?:PKR|USD|SAR|AED|EUR|GBP|INR|CAD|AUD|QAR|OMR|BHD|KWD|JPY|CNY|Rs\\.?)";
const currencyAmount = new RegExp(`(?:\\b${currencies}|[$£€])\\s*[-+]?\\d[\\d,.]*|\\b\\d[\\d,.]*\\s*${currencies}\\b`, "gi");
const voucherValue = (value) => customerText(value).replace(currencyAmount, "").trim();
const voucherText = (value) => escapeHtml(voucherValue(value));

function renderTable({ title, columns, rows }, voucher = false) {
  const values = rows.map((row) => row.map((value, index) =>
    voucher && columns[index] === "Service" ? voucherValue(value) : customerText(value),
  ));
  const populated = columns.map((_, index) => index).filter((index) =>
    values.some((row) => row[index]) && !(columns[index] === "Detail" && values.every((row) => !row[1])),
  );
  const entries = values.filter((row) => populated.some((index) => row[index]));
  if (!populated.length || !entries.length) return "";
  const widths = populated.map((index) => columnWeight(columns[index], entries.map((row) => row[index])));
  const weight = widths.reduce((sum, width) => sum + width, 0);
  const tone = sectionTone(title, columns);

  return `<table class="detail-table ${tone}">
    <colgroup>${widths.map((width) => `<col style="width:${100 * width / weight}%">`).join("")}</colgroup>
    <thead>
      ${visibleText(title) ? `<tr class="table-title"><th colspan="${populated.length}" scope="colgroup">${voucher ? voucherText(title) || "Service Details" : display(title)}</th></tr>` : ""}
      ${columns[0] === "Detail" ? "" : `<tr>${populated.map((index) => `<th scope="col">${display(columns[index])}</th>`).join("")}</tr>`}
    </thead>
    <tbody>${entries.map((row) => `<tr>${populated.map((index) =>
      `<td class="${/^(Amount|Rate)$/.test(columns[index]) ? "amount" : columns[index] === "Value" || columns[index] === "Notes" ? "long-text" : ""}">${renderCell(row[index] || (/^(Departure|Arrival|Check-in|Check-out|Rooms|Sharing|Nights|PNR|Baggage)$/.test(columns[index]) ? "—" : ""), columns[index])}</td>`,
    ).join("")}</tr>`).join("")}</tbody>
  </table>`;
}

const renderService = (item, voucher, travelerRows) => {
  const traveler = customerText(item.travelers);
  const travelerNames = travelerRows.map((entry) => entry.name).filter(Boolean);
  const separateTravelers = traveler && traveler !== travelerNames.join(", ");
  const sections = (item.sections || []).map((section) => voucher ? legacyVoucherTable(section) : section);
  const tone = sectionTone(item.title, sections[0]?.columns || []);
  return `<section class="service ${tone}">
    <h2>${voucher ? voucherText(item.title) || "Travel Service" : display(item.title)}</h2>
    ${item.label || separateTravelers || (!voucher && item.amount) ? `<div class="service-meta">
      <div>${optionalText(item.label)}${separateTravelers ? `<p>Travelers: ${escapeHtml(traveler)}</p>` : ""}</div>
      ${!voucher && item.amount ? `<div class="amount">Service subtotal &nbsp; ${display(item.amount)}</div>` : ""}
    </div>` : ""}
    ${sections.map((section) => renderTable(section, voucher)).join("")}
    ${!voucher && item.rate ? `<p class="service-rates">${escapeHtml(customerText(item.rate))}</p>` : ""}
    ${!voucher && item.notes ? `<p class="service-rates">${escapeHtml(customerText(item.notes))}</p>` : ""}
  </section>`;
};

const renderTextSection = (title, value) => {
  const text = customerText(value);
  return text ? `<section class="section prose"><h3>${title}</h3><p>${escapeHtml(text)}</p></section>` : "";
};

const renderTotal = (label, value, strong = false) => visibleText(value)
  ? `<tr class="${strong ? "strong" : ""}"><th scope="row">${escapeHtml(label)}</th><td class="amount">${display(value)}</td></tr>`
  : "";

const renderTravelInvoiceHtml = (data, { autoPrint = false, voucher = false } = {}) => {
  if (!voucher && data.combined === false) return renderStandaloneInvoice(data, { autoPrint });
  const info = data.documentInfo || {};
  const customer = data.customer || {};
  const totals = data.totals || {};
  const chargesNote = customerText(totals.additionalChargesNotes);
  const travelers = (data.travelers || []).filter((entry) => entry.name || entry.passportNumber);
  const singleTraveler = travelers.length === 1 && !travelers[0].passportNumber && !travelers[0].mobile ? travelers[0] : null;
  const issueDate = voucher && info.issuedAt ? formatBusinessDate(info.issuedAt) : "";
  const voucherNotice = voucher && ["Preview", "Revoked", "Cancelled", "Superseded", "Inactive"].includes(info.status)
    ? info.status === "Preview" ? "Preview only" : `Voucher ${info.status.toLowerCase()}` : "";
  const voucherInstructions = customerText(data.instructions).split(/\r?\n/)
    .filter((line) => voucherValue(line) === line.trim() && !/\b(?:payment|cost|payable|price|balance due|commission|refund|profit|total amount)\b/i.test(line))
    .join("\n");
  const paymentRows = (data.paymentDetails || []).map((row) => [row.account, row.method, row.amount]);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${display(data.documentTitle)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 11mm 12mm;
      @bottom-right { content: "Page " counter(page); color: #475569; font: 8pt "Segoe UI", Arial, sans-serif; }
    }
    * { box-sizing: border-box; }
    body { margin: 0; color: #15263b; background: #fff; font: 9.4pt/1.32 "Segoe UI", Arial, sans-serif; }
    h1, h2, h3, p, dl, dd { margin: 0; }
    p, td, dd { overflow-wrap: anywhere; }
    .page { max-width: 188mm; margin: 0 auto; }
    .header { position: relative; padding: 9pt 0 8pt; border-bottom: 2pt solid #A17C32; text-align: center; background: #102B40; color: #fff; break-inside: avoid; }
    .company { color: #fff; font-size: 17pt; font-weight: 750; }
    h1 { margin-top: 3pt; color: #fff; font-size: 13pt; text-transform: uppercase; letter-spacing: 0.12em; }
    h3 { font-size: 9.5pt; color: #102B40; text-align: center; break-after: avoid; }
    .muted { color: #425569; }
    ${travelDocumentHeaderStyles}
    .header .muted { color: #e7edf2; font-size: 8.8pt; }
    .header .travel-company-wrap { justify-content: center; align-items: center; position: relative; min-height: 0; }
    .header .travel-company-wrap:has(.travel-company-logo):has(.company:not(:empty)) { padding-inline: 84px; min-height: 43px; }
    .header .travel-company-logo { background: #fff; padding: 3px; border-radius: 4px; object-position: center; }
    .header .travel-company-wrap:has(.company:not(:empty)) > .travel-company-logo { position: absolute; inset-inline-start: 11px; top: 0; height: 42px; max-width: 72px; }
    .header p:empty { display: none; }
    .identity { display: grid; grid-template-columns: 1fr auto; gap: 14pt; margin: 5pt 0; padding: 4pt 0; border-bottom: 1px solid #b8c4ce; break-inside: avoid; }
    .identity dl { display: grid; align-content: start; gap: 1pt 6pt; grid-template-columns: auto 1fr; }
    .identity dt { color: #415267; font-weight: 600; }
    .identity dd, .customer-name { font-weight: 700; }
    .section, .service { margin-top: 6pt; }
    .navy { --accent: #102B40; --tint: #edf2f6; }
    .flight { --accent: #087D91; --tint: #eaf5f6; }
    .hotel { --accent: #A17C32; --tint: #f7f1e5; }
    .visa { --accent: #695295; --tint: #f1edf7; }
    .service h2 { background: var(--accent); color: #fff; padding: 3.5pt 4pt; text-align: center; font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.085em; break-after: avoid; }
    .service.hotel h2 { background: #f7f1e5; color: #513d19; border-top: 2pt solid #A17C32; }
    .service-meta { display: flex; justify-content: space-between; gap: 8pt; padding: 3pt 4pt 0; break-after: avoid; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 2pt 0 0; }
    thead { display: table-header-group; break-inside: avoid; }
    th, td { border: 1px solid #a9b8c4; padding: 2.5pt 3pt; vertical-align: middle; }
    thead th { background: var(--tint, #edf2f6); color: #102B40; text-align: center; font-size: 8.7pt; font-weight: 700; overflow-wrap: normal; hyphens: none; }
    .detail-table td { text-align: center; white-space: pre-line; }
    .detail-table td.long-text { text-align: left; }
    .detail-table td.amount { text-align: center; }
    .reference { white-space: nowrap; overflow-wrap: normal; font-size: 8.7pt; font-variant-numeric: tabular-nums; }
    .detail-table tbody tr:nth-child(even) { background: #f8fafb; }
    .detail-table tbody tr { break-inside: avoid; }
    .table-title th { border-top: 1.2pt solid var(--accent, #102B40); background: var(--tint, #edf2f6); color: #102B40; text-align: center; }
    .unbroken { white-space: nowrap; overflow-wrap: normal; font-variant-numeric: tabular-nums; }
    .amount { font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; }
    .service-rates { padding: 2pt 4pt 0; color: #415267; white-space: pre-line; }
    .prose p { white-space: pre-line; }
    .closing { break-inside: avoid; margin-top: 8pt; }
    .totals { width: min(100%, 94mm); margin-left: auto; }
    .totals th { text-align: left; font-weight: 600; }
    .totals td { width: 39%; }
    .totals .strong { color: #fff; background: #18745E; }
    .totals .strong th, .totals .strong td { border-color: #18745E; font-weight: 800; }
    .words { margin-top: 4pt; text-align: right; }
    .footer { margin-top: 9pt; color: #425569; }
    .signature { display: block; margin: 13pt 0 8pt auto; width: 115pt; border-top: 1px solid #889cae; padding-top: 3pt; text-align: right; }
    .thanks, .agency-contact { border-top: 1px solid #a9b8c4; padding-top: 5pt; text-align: center; }
    .agency-contact { margin-top: 8pt; color: #425569; }
    .voucher-identity { margin: 6pt 0; padding: 3pt 0 5pt; border-bottom: 1px solid #a9b8c4; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4pt 12pt; }
    .voucher-identity dt, .voucher-identity dd { display: inline; }
    .voucher-identity dt { color: #425569; margin-right: 4pt; }
    .voucher-identity dd { font-weight: 700; }
    .voucher-notice { margin-top: 4pt; color: #695295; text-align: center; font-weight: 700; }
    @media screen { body { padding: 12px; } }
    @media print { body { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }
  </style>
  <script>
    window.addEventListener("error", function (event) {
      if (event.target?.classList?.contains("travel-company-logo")) event.target.remove();
    }, true);
    ${autoPrint ? 'window.addEventListener("load", function () { window.print(); });' : ""}
  </script>
</head>
<body>
<main class="page">
  <header class="header">
    ${renderTravelCompanyHeader(data.header)}
    <h1>${display(data.documentTitle)}</h1>
  </header>
  ${voucher ? `
    ${voucherNotice ? `<p class="voucher-notice">${display(voucherNotice)}</p>` : ""}
    <dl class="voucher-identity">
      ${info.bookingNumber ? `<div><dt>Booking Ref.</dt><dd>${display(info.bookingNumber)}</dd></div>` : ""}
      ${singleTraveler ? `<div><dt>Traveler</dt><dd>${display(singleTraveler.name)}</dd></div>` : ""}
      ${issueDate ? `<div><dt>Issue Date</dt><dd>${display(issueDate)}</dd></div>` : ""}
    </dl>` : `
  <section class="identity">
    <div>
      <p><strong>Customer:</strong> <span class="customer-name">${display(customer.name)}</span></p>
      ${optionalText(customer.phone)}${optionalText(customer.email)}
      ${singleTraveler && singleTraveler.name !== customer.name ? `<p><strong>Traveler:</strong> ${display(singleTraveler.name)}</p>` : ""}
    </div>
    <dl>
      <dt>Invoice No.</dt><dd>${display(info.invoiceNumber)}</dd>
      ${info.date ? `<dt>Date</dt><dd>${display(info.date)}</dd>` : ""}
    </dl>
  </section>`}
  ${singleTraveler ? "" : renderTable({
    title: "Travelers", columns: ["Name", "Passport", "Mobile"],
    rows: travelers.map((traveler) => [traveler.name, traveler.passportNumber, traveler.mobile]),
  })}
  ${(data.items || []).map((item) => renderService(item, voucher, travelers)).join("")}
  ${voucher ? `
    ${renderTextSection("Travel Instructions", voucherInstructions)}
    ${data.header?.phone ? `<footer class="agency-contact"><strong>Agency support</strong> ${display(data.header.phone)}</footer>` : ""}
  ` : `
  ${renderTextSection("Notes", data.notes)}
  ${renderTable({ title: "Payment Details", columns: ["Payment Account", "Method", "Amount"], rows: paymentRows })}
  <section class="closing">
    <div class="totals">
      <table><tbody>
        ${renderTotal(chargesNote ? `Additional Charges / ${chargesNote}` : "Additional Charges", totals.additionalCharges)}
        ${renderTotal("Discount", totals.discount)}
        ${renderTotal("Total Invoice Amount", totals.netSale, true)}
        ${renderTotal("Received", totals.received)}
        ${renderTotal("Refunded", totals.refunded)}
        ${renderTotal("Balance Due", totals.due)}
      </tbody></table>
    </div>
    ${data.amountInWords ? `<p class="words"><strong>Amount in words:</strong> ${display(data.amountInWords)}</p>` : ""}
    ${data.footer ? `<footer class="footer">
      ${data.footer.showStamp ? '<span class="signature">Authorized Signature</span>' : ""}
      <p class="thanks">Thank you for your business!</p>
      ${data.footer.message?.trim() !== "Thank you for your business!" ? optionalText(data.footer.message) : ""}
    </footer>` : ""}
  </section>`}
</main>
</body>
</html>`;
};

module.exports = { renderTravelInvoiceHtml };
