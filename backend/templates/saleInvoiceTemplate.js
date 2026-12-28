const { t } = require("../i18n/i18n");
const { formatMoney } = require("../utils/money");
const escapeReference = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

const generateSaleInvoiceHTML = (data, { localResources = "", thermalPageSize } = {}) => {
  const lang = data?.lang || "ur";
  if (!data) {
  }

  const {
    documentTitle,
    header,
    documentInfo,
    party,
    columns,
    items,
    totals,
    footer,
    page,
  } = data;

  if (!items || !Array.isArray(items)) {
  }

  const total = totals?.totalAmount ?? 0;
  const paid = totals?.paidAmount ?? 0;

  const balance =
    totals?.balance !== null && totals?.balance !== undefined
      ? totals.balance
      : total - paid;

  const rawPartyLabel = String(party?.label || "")
    .trim()
    .toLowerCase();

  const partyLabel = party?.labelKey
    ? t(party.labelKey, lang)
    : rawPartyLabel === "supplier"
      ? t("supplier", lang)
      : rawPartyLabel === "party"
        ? t("party", lang)
        : rawPartyLabel === "customer"
          ? t("customer", lang)
          : party?.label || t("customer", lang);

  const balanceLabel = party?.balanceLabelKey
    ? t(party.balanceLabelKey, lang)
    : party?.balanceLabel || t("customerTotalBalance", lang);

  /* ================= HEADER & FOOTER SIZE SCALE ================= */

  const headerScale =
    header?.headerSize === "compact"
      ? 0.85
      : header?.headerSize === "spacious"
        ? 1.2
        : 1;

  const footerScale =
    footer?.footerSize === "compact"
      ? 0.85
      : footer?.footerSize === "spacious"
        ? 1.2
        : 1;

  /* ================= SCALE SYSTEM (KEPT INTACT) ================= */

  const BASE_FONT = 14;

  const layoutScale =
    columns?.rowHeight === "small"
      ? 0.9
      : columns?.rowHeight === "large"
        ? 1.15
        : 1;

  const bodyFontSize = BASE_FONT * layoutScale;
  const headerMainSize = BASE_FONT * 1.5 * layoutScale * headerScale;
  const sectionTitleSize = BASE_FONT * 1.2 * layoutScale;
  const footerTextSize = BASE_FONT * 0.85 * layoutScale * footerScale;
  const tableHeaderSize = BASE_FONT * 1.05 * layoutScale;

  const blockSpacing = 12 * layoutScale;
  const BASE_ROW_HEIGHT = 6; // 6mm base
  const rowHeightMM = BASE_ROW_HEIGHT * layoutScale;

  /* ================= COLUMN WIDTH SYSTEM (UNCHANGED) ================= */

  const sizeToPercent = {
    small: 5,
    compact: 8,
    medium: 15,
    large: 40,
  };

  const columnSizes = columns?.columnSizes || {};

  const defaultSizes = {
    name: "medium",
    description: "medium",
    uom: "compact",
    quantity: "compact",
    price: "compact",
    total: "compact",
  };

  const activeColumns = [
    "name",
    columns?.showDescription ? "description" : null,
    columns?.showUOM ? "uom" : null,
    "quantity",
    "price",
    "total",
  ].filter(Boolean);

  let calculatedWidths = {};

  activeColumns.forEach((col) => {
    const sizeKey = columnSizes[col] || defaultSizes[col];
    calculatedWidths[col] = sizeToPercent[sizeKey] || 15;
  });

  let totalPercent =
    activeColumns.reduce((sum, col) => sum + calculatedWidths[col], 0) + 5;

  if (totalPercent !== 100) {
    const diff = 100 - totalPercent;
    const adjust = diff / activeColumns.length;
    activeColumns.forEach((col) => {
      calculatedWidths[col] += adjust;
    });
  }

  const widthStyle = (key) => `width:${calculatedWidths[key] || 15}%`;

  const totalColumns = 1 + activeColumns.length;

  /* ================= PAGE ================= */

  const pageSize =
    page?.pageWidth === "narrow"
      ? "A5"
      : page?.pageWidth === "wide"
        ? "A4 landscape"
        : page?.pageWidth === "thermal"
          ? thermalPageSize ?? "80mm auto"
          : "A4";

  const pageMaxWidth =
    page?.pageWidth === "wide"
      ? "1000px"
      : page?.pageWidth === "narrow"
        ? "650px"
        : page?.pageWidth === "thermal"
          ? "300px"
          : "800px";

  const footerStyle =
    footer?.footerBehavior === "hideIfNoSpace"
      ? "position:relative;"
      : "position:relative;";

  return `
<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<title>${documentTitle || "Invoice"}</title>
${localResources}

<style>
@page {
  size: ${pageSize};
  margin-top: ${page?.isPdf && page?.pageWidth !== "thermal" ? "12mm" : "4mm"};
  margin-right: 6mm;
  margin-bottom: 6mm;
  margin-left: 6mm;
}

@page :first {
  margin-top: 4mm;
}

body {
  font-family: Arial, Helvetica, sans-serif;
  font-size: ${bodyFontSize}px;
  margin: 0;
  color: #000;
  ${page?.pageWidth === "thermal" ? "width:100%;" : ""}
}

.container {
  max-width: ${page?.pageWidth === "thermal" ? "300px" : pageMaxWidth};
  margin: 0 auto;
}

/* ================= HEADER ================= */

.header {
  text-align: center;
  margin-bottom: ${3 * headerScale}px;
  position: relative;
}

.header-logo {
  height: ${52 * headerScale}px;
  left: 0;
  object-fit: contain;
  object-position: left top;
  position: absolute;
  top: 0;
  width: ${82 * headerScale}px;
}

.header h2 {
  margin: ${2 * headerScale}px 0;
  font-size: ${headerMainSize}px;
  font-weight: 900;
}

.header p {
  margin: ${2 * headerScale}px 0;
  font-weight: 600;
}

/* ================= INFO ================= */

.info-section {
  display: grid;
  grid-template-columns: 60% 40%;
  margin-bottom: 4px;
  font-weight: 700;
}

.info-left div,
.info-right div {
  margin: 2px 0;
}

.local-document-number {
  display: inline-block;
  white-space: nowrap;
  direction: ltr;
  unicode-bidi: isolate;
}

${thermalPageSize && page?.pageWidth === "thermal" ? `
.header-logo {
  display: block;
  position: static;
  margin: 0 auto;
  object-position: center;
}

.info-section {
  grid-template-columns: minmax(0, 1fr);
  overflow-wrap: anywhere;
}
` : ""}

/* ================= TABLE ================= */

table {
  width: 100%;
  max-width: 100%;
  border-collapse: collapse;
  table-layout: auto;
  border: 2px solid black;
}

th, td {
  border: 2px solid black;
  text-align: center;
  height: ${rowHeightMM}mm;
  min-height: ${rowHeightMM}mm;
  padding: 0;
  vertical-align: middle;
  font-weight: 700;
}

th {
  font-size: ${tableHeaderSize}px;
}

tbody tr {
  break-inside: avoid;
  page-break-inside: avoid;
}

td.left {
  text-align: left;
  padding-left: 6px;
}

.item-cell,
.description-cell {
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.numeric-cell,
.numeric-heading {
  box-sizing: border-box;
  min-width: 6ch;
  padding-left: 3px;
  padding-right: 3px;
  white-space: nowrap;
}

.rate-cell,
.amount-cell {
  min-width: 8ch;
}

${
  page?.pageWidth === "thermal"
    ? `
.numeric-cell,
.numeric-heading {
  font-size: 10px;
  padding-left: 2px;
  padding-right: 2px;
}
`
    : ""
}

/* ================= TOTALS ================= */
.totals {
  margin-top: ${blockSpacing}px;
  width: 325px;
  max-width: 100%;
  box-sizing: border-box;
  margin-left: ${lang === "ur" ? "0" : "auto"};
  margin-right: ${lang === "ur" ? "auto" : "0"};
  font-weight: 700;
  break-inside: avoid;
  page-break-inside: avoid;
}

.totals-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  direction: ${lang === "ur" ? "rtl" : "ltr"};
  gap: 10px;
  border-bottom: 2px solid black;
  padding: 2px 0;
  break-inside: avoid;
  page-break-inside: avoid;
}

.totals-row span:first-child {
  text-align: ${lang === "ur" ? "right" : "left"};
  white-space: nowrap;
}

.totals-row span:last-child {
  text-align: ${lang === "ur" ? "left" : "right"};
  direction: ltr;
  white-space: nowrap;
}
/* ================= FOOTER ================= */

.footer {
  margin-top: ${blockSpacing * footerScale}px;
  text-align: center;
  border-top: 1px solid #ccc;
  padding-top: ${6 * footerScale}px;
  font-size: ${footerTextSize}px;
  ${footerStyle}
}

</style>
</head>

<body>
<div class="container" data-document-number="${escapeReference(documentInfo?.billNo ?? "")}">

${
  header
    ? `
<div class="header">
  ${header.logoUrl ? `<img class="header-logo" src="${header.logoUrl}" alt="" onerror="this.remove()" />` : ""}
  ${header.companyName ? `<h2>${header.companyName}</h2>` : ""}
  ${header.address ? `<p>${header.address}</p>` : ""}
  ${header.phone ? `<p>${header.phone}</p>` : ""}
</div>`
    : ""
}

${page?.isQuotation ? `<h1 style="text-align:center;font-size:22px;margin:8px 0 14px;letter-spacing:1px;">${documentTitle}</h1>` : ""}
${documentInfo?.heading ? `<h1 style="text-align:center;font-size:20px;margin:8px 0;">${escapeReference(documentInfo.heading)}</h1>` : ""}
${documentInfo?.localStatus ? `<p><strong>${documentInfo.localStatus}</strong></p>` : ""}

<div class="info-section">
  <div class="info-left">
    <div><strong>${partyLabel}:</strong> ${party?.name || "-"}</div>
    <div><strong>${t("phone", lang)}:</strong> ${party?.phone || "-"}</div>
    ${party?.by ? `<div><strong>${t("invoice.by", lang)}:</strong> ${party.by}</div>` : ""}
  </div>

  <div class="info-right">
    <div><strong>${t("billNo", lang)}:</strong> ${documentInfo?.bookReference
      ? `<bdi dir="ltr">${escapeReference(documentInfo.bookReference)}</bdi>`
      : documentInfo?.localStatus
        ? `<span class="local-document-number">${documentInfo.billNo || "-"}</span>` : documentInfo?.billNo || "-"}</div>
    ${documentInfo?.bookReference && !documentInfo.bookOnly ? `<div><strong>${t("book.printRef", lang)}:</strong> <bdi dir="ltr">${escapeReference(documentInfo.billNo)}</bdi></div>` : ""}
    ${documentInfo?.supplierReference ? `<div><strong>${lang === "ur" ? "سپلائر حوالہ" : "Supplier reference"}:</strong> ${escapeReference(documentInfo.supplierReference)}</div>` : ""}
    ${documentInfo?.originalNumber ? `<div><strong>${lang === "ur" ? "اصل بل" : "Original invoice"}:</strong> ${escapeReference(documentInfo.originalNumber)}</div>` : ""}
    <div><strong>${t("date", lang)}:</strong> ${documentInfo?.date || ""} ${documentInfo?.time || ""}</div>
    ${documentInfo?.type ? `<div><strong>${t("common.type", lang)}:</strong> ${documentInfo.type}</div>` : ""}
  </div>
</div>

<table>
<thead>
<tr>
  <th class="numeric-heading" style="width:5%">#</th>
  <th style="${widthStyle("name")}; text-align:${lang === "ur" ? "right" : "left"};">${t("item", lang)}</th>
  ${
    columns?.showDescription
      ? `<th style="${widthStyle("description")}">${t("description", lang)}</th>`
      : ""
  }
  ${columns?.showUOM ? `<th style="${widthStyle("uom")}">${t("print.showUom", lang)}</th>` : ""}
  <th class="numeric-heading" style="${widthStyle("quantity")}">${t("qty", lang)}</th>
  <th class="numeric-heading rate-cell" style="${widthStyle("price")}">${t("rate", lang)}</th>
  <th class="numeric-heading amount-cell" style="${widthStyle("total")}">${t("amount", lang)}</th>
</tr>
</thead>

<tbody>
${
  items?.length
    ? items
        .map(
          (item, index) => `
<tr>
  <td class="numeric-cell">${index + 1}</td>
  <td
  class="item-cell"
  style="
    text-align:${lang === "ur" ? "right" : "left"};
    padding-right:${lang === "ur" ? "6px" : "0"};
    padding-left:${lang === "ur" ? "0" : "6px"};
  "
>
  ${item.name || "-"}
</td>
  ${columns?.showDescription ? `<td class="description-cell">${item.description || "-"}</td>` : ""}
  ${columns?.showUOM ? `<td>${item.uom || "-"}</td>` : ""}
  <td class="numeric-cell">${item.quantity || 0}</td>
  <td class="numeric-cell rate-cell">${formatMoney(item.price)}</td>
  <td class="numeric-cell amount-cell">${formatMoney(item.total)}</td>
</tr>`,
        )
        .join("")
    : `<tr><td colspan="${totalColumns}">${t("print.noItems", lang)}</td></tr>`
}
</tbody>
</table>
${documentInfo?.notes ? `<p>${escapeReference(documentInfo.notes)}</p>` : ""}

<div class="totals">
  <div class="totals-row">
    <span>${t("total", lang)}:</span>
    <span>${formatMoney(total)}</span>
  </div>

  ${
    totals?.discountAmount
      ? `<div class="totals-row">
           <span>${t("discount", lang)}:</span>
           <span>${formatMoney(totals.discountAmount)}</span>
         </div>`
      : ""
  }

  ${
    columns?.showNetTotal !== false
      ? `
<div class="totals-row">
  <span>${t("netTotal", lang)}:</span>
  <span>${formatMoney(totals?.grandTotal ?? total)}</span>
</div>
`
      : ""
  }

  ${totals?.paidAmount !== null && totals?.paidAmount !== undefined ? `<div class="totals-row"><span>${t("paid", lang)}:</span><span>${formatMoney(paid)}</span></div>` : ""}
  ${documentInfo?.localStatus && totals?.balance != null ? `<div class="totals-row"><span>${lang === "ur" ? "بقایا" : "Outstanding"}:</span><span>${formatMoney(totals.balance)}</span></div>` : ""}

 ${
   columns?.showCustomerTotalBalance !== false &&
   party?.customerTotalBalance !== null &&
   party?.customerTotalBalance !== undefined
     ? `
<div class="totals-row">
  <span>${balanceLabel}:</span>
  <span>${formatMoney(party.customerTotalBalance)}</span>
</div>
`
     : ""
 }
</div>

${footer?.message ? `<div class="footer">${footer.message}</div>` : ""}

${
  !page?.isPdf
    ? `
<div class="no-print" style="text-align:center;margin-top:15px;display:flex;justify-content:center;gap:10px;">

  <button 
    onclick="history.back()" 
    style="padding:6px 14px;font-size:13px;cursor:pointer;">
    ← ${t("back", lang)}
  </button>

</div>
`
    : ""
}

</div>
</body>
</html>
`;
};

module.exports = generateSaleInvoiceHTML;
