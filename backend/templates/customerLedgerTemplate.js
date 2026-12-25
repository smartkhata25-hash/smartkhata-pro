const { t } = require("../i18n/i18n");
const { formatMoney } = require("../utils/money");
const {
  ledgerBusinessHeaderStyles,
  renderLedgerBusinessHeader,
} = require("./ledgerBusinessHeader");
// 📁 templates/customerLedgerTemplate.js

const escapeHtml = (value) => {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

const safeNumber = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const generateCustomerLedgerHTML = (data, pageSize = "A5") => {
  const lang = data?.lang || "ur";

  const {
    documentTitle,
    customer = {},
    period = {},
    summary = {},
    rows = [],
    header = null,
    showDescription = false,
  } = data || {};

  const safePageSize = pageSize === "A4" ? "A4" : "A5";

  const customerName = escapeHtml(customer.name || "-");
  const periodFrom = escapeHtml(period.from || "All");
  const periodTo = escapeHtml(period.to || "All");

  const totalMoneyIn = safeNumber(summary.totalMoneyIn ?? summary.totalCredit);
  const totalMoneyOut = safeNumber(summary.totalMoneyOut ?? summary.totalDebit);
  const closingBalance = safeNumber(summary.closingBalance);
  const opening = safeNumber(summary.opening);

  return `
<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
  <meta charset="UTF-8" />

  <title>${escapeHtml(documentTitle || "Customer Ledger")}</title>

  <style>
    @page {
      size: ${safePageSize};
      margin: 10mm;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      padding: 0;
      font-family: Arial, "Noto Nastaliq Urdu", sans-serif;
      color: #111827;
      background: #ffffff;
      font-size: 12px;
    }

    .page {
      width: 100%;
    }

    ${ledgerBusinessHeaderStyles}

    .title {
      text-align: center;
      font-size: 18px;
      font-weight: 700;
      margin-bottom: 8px;
    }

    .sub-info {
      text-align: center;
      margin-bottom: 10px;
      font-size: 12px;
      line-height: 1.6;
    }

    .opening-info {
      margin-bottom: 8px;
      font-weight: 600;
    }

    table {
      width: 100%;
      border-collapse: collapse;
    }

    th,
    td {
      border: 1px solid #d1d5db;
      padding: 5px 6px;
      vertical-align: middle;
    }

    th {
      background: #f3f4f6;
      font-weight: 700;
      text-align: center;
    }

    td {
      text-align: right;
    }

    td:nth-child(1),
    td:nth-child(2),
    td:nth-child(3) {
      text-align: left;
    }

    .right {
      text-align: right !important;
    }

    .totals-row {
      font-weight: 700;
      background: #f9fafb;
    }

    .source-description {
      margin-top: 2px;
      color: #6b7280;
      font-size: 10px;
      font-weight: 400;
      line-height: 1.35;
      white-space: pre-line;
    }

    @media print {
      body {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
    }
  ${(data.showDays || data.showBook) ? "thead{display:table-header-group} tr{break-inside:avoid} table th,table td{padding-inline:2px;overflow-wrap:anywhere}" : ""}
</style>
</head>

<body>
  <div class="page">

    ${renderLedgerBusinessHeader(header)}

    <div class="sub-info">
      ${escapeHtml(t("customer", lang))}: ${customerName}
      &nbsp;&nbsp; | &nbsp;&nbsp;
      ${escapeHtml(t("common.from", lang))}: ${periodFrom}
      &nbsp;&nbsp; | &nbsp;&nbsp;
      ${escapeHtml(t("common.to", lang))}: ${periodTo}
    </div>

    <div class="opening-info">
      ${escapeHtml(t("ledger.opening", lang))}: ${formatMoney(opening)}
    </div>

    <table>
      <thead>
        <tr>
          <th>${escapeHtml(t("date", lang))}</th>
          <th>${escapeHtml(t("billNo", lang))}</th>
          ${data.showBook ? '<th style="width:11%">' + (t("book.short", lang)) + "</th>" : ""}
          <th>${escapeHtml(t("source", lang))}</th>
          <th>${escapeHtml(t("debit", lang))}</th>
          <th>${escapeHtml(t("credit", lang))}</th>
          <th>${escapeHtml(t("balance", lang))}</th>
          ${data.showDays ? '<th style="width:7%">' + escapeHtml(t("ledger.days", lang)) + "</th>" : ""}
        </tr>
      </thead>

      <tbody>
        ${
          Array.isArray(rows) && rows.length > 0
            ? rows
                .map((row) => {
                  const moneyIn =
                    row.moneyIn !== null && row.moneyIn !== undefined
                      ? formatMoney(row.moneyIn)
                      : "-";

                  const moneyOut =
                    row.moneyOut !== null && row.moneyOut !== undefined
                      ? formatMoney(row.moneyOut)
                      : "-";

                  const balance = formatMoney(row.balance);

                  return `
                    <tr>
                      <td>${escapeHtml(row.date || "-")}</td>
                      <td>${escapeHtml(row.billNo || "-")}</td>
                      ${data.showBook ? '<td dir="ltr" style="overflow-wrap:anywhere">' + escapeHtml(row.billBookNo || "") + "</td>" : ""}
                      <td>
                        ${escapeHtml(row.source || "-")}
                        ${
                          showDescription && String(row.description ?? "").trim()
                            ? `<div class="source-description">${escapeHtml(String(row.description).trim())}</div>`
                            : ""
                        }
                      </td>
                      <td>${moneyIn}</td>
                      <td>${moneyOut}</td>
                      <td>${balance}</td>
                      ${data.showDays ? '<td dir="ltr">' + (row.days ?? "") + "</td>" : ""}
                    </tr>
                  `;
                })
                .join("")
            : `
              <tr>
                <td colspan="${6 + Number(Boolean(data.showDays)) + Number(Boolean(data.showBook))}" style="text-align:center;">
                  ${escapeHtml(t("ledger.noTransactions", lang))}
                </td>
              </tr>
            `
        }

        <tr class="totals-row">
          <td colspan="${data.showBook ? 4 : 3}" class="right">
            ${escapeHtml(t("totals", lang))}:
          </td>

          <td>${formatMoney(totalMoneyIn)}</td>
          <td>${formatMoney(totalMoneyOut)}</td>
          <td>${formatMoney(closingBalance)}</td>
          ${data.showDays ? "<td></td>" : ""}
        </tr>
      </tbody>
    </table>

  </div>
</body>
</html>
`;
};

module.exports = generateCustomerLedgerHTML;
