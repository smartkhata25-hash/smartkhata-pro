const { formatMoney } = require("../utils/money");

const urdu = {
  "Ledger balance": "لیجر بیلنس",
  "Unapplied credit": "غیر استعمال شدہ کریڈٹ",
  "Payable": "قابل ادائیگی",
  "Supplier debit": "سپلائر ڈیبٹ",
  "Reconciliation difference": "حساب کا فرق",
  "Linked bill missing or ambiguous": "متعلقہ بل دستیاب نہیں یا ایک سے زیادہ ہیں",
  "Unmatched refund payout": "رقم کی واپسی کا حوالہ نامکمل",
  "Unmatched reversal": "ریورسل کی اصل انٹری دستیاب نہیں",
  "Date": "تاریخ",
  "Paid / Adjusted": "وصولی / ایڈجسٹمنٹ",
  "Opening Balance": "ابتدائی بیلنس",
  "Missing account": "اکاؤنٹ دستیاب نہیں",
  "Review ledger": "تفصیل دیکھیں",
  "Ledger": "لیجر",
  "Customer": "گاہک",
  "Party": "پارٹی",
  "Bill No": "بل نمبر",
  "Days": "دن",
  "Original amount": "اصل رقم",
  "Outstanding": "بقایا",
  "Total": "کل",
  "Customer Aging Report": "کسٹمر ایجنگ رپورٹ",
  "Party Aging Ledger": "پارٹی ایجنگ لیجر",
  "Customer Aging Ledger": "کسٹمر ایجنگ لیجر",
  "As of": "بتاریخ",
  "Due": "مقررہ تاریخ",
  "Unresolved": "تصدیق طلب",
  "Receivable": "وصول طلب"
};
const escape = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function agingLayout(data, size, render) {
  const rtl = data.lang === "ur";
  const label = key => rtl && urdu[key] || key;
  const header = data.header || {};
  const page = size === "A5" ? "A5" : "A4";
  const { title, subtitle = "", content } = render(label);
  return `<!doctype html><html lang="${rtl ? 'ur' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><title>${title}</title>
<style>
@page { size: ${page}; margin: 8mm; }
body { color:#111827; font: ${page === 'A5' ? 10 : 12}px/1.55 Arial,"Noto Naskh Arabic",sans-serif; margin:0; }
h1,h2,p { margin: 3px 0; }
header { text-align:center; border-bottom:2px solid #1d4ed8; margin-bottom:8px; }
table { margin-top:8px; width:100%; border-collapse:collapse; table-layout:fixed; }
thead { display:table-header-group; }
tr { break-inside:avoid; page-break-inside:avoid; }
th,td { border:1px solid #d1d5db; padding:4px 2px; overflow-wrap:anywhere; text-align:center; }
th,.total { background:#f3f4f6; font-weight:bold; }
td.num { direction:ltr; font-variant-numeric:tabular-nums; }
small { display:block; font-size:0.92em; }
</style></head><body>
<header><h2>${escape(header.companyName)}</h2>
<p>${[header.address,header.phone].filter(Boolean).map(escape).join(" | ")}</p>
<h2>${title}</h2>${subtitle}
<p>${label("As of")}: <bdi>${escape(data.asOfDate || data.reportDate)}</bdi></p></header>
${content}</body></html>`;
}

function reconciliation(row, label) {
  const parts = [];
  if (row.hasAccount === false) return label("Missing account");
  for (const [field, name] of [
    ["unappliedCredit", "Unapplied credit"], ["payableBalance", "Payable"], ["supplierDebitBalance", "Supplier debit"],
    ["unresolvedBalance", "Unresolved"], ["reconciliationDifference", "Reconciliation difference"],
  ]) {
    if (row[field]) parts.push(label(name) + ": " + formatMoney(row[field]));
  }
  if (row.issueCount) parts.push(label("Review ledger"));
  if (parts.length || row.authoritativeBalance !== row.total) parts.push(label("Ledger balance") + ": " + formatMoney(row.authoritativeBalance));
  return parts.join(" | ");
}

module.exports = { agingLayout, escape, reconciliation, formatMoney };
