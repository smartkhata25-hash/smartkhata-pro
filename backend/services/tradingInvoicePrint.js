const { buildSaleInvoicePrint, buildSaleReturnPrint, buildPurchaseInvoicePrint } = require("./printBuilder");
const generateInvoiceHtml = require("../templates/saleInvoiceTemplate");
const { parseBusinessDateTime } = require("../utils/businessDate");

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const image = /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i;
const defaults = { showHeader: true, showFooter: true, showUOM: true, showDescription: false, showPaid: true, showStatus: true,
  showPaymentType: true, showNetTotal: true, showBalance: true };

const operationTitles = {
  "receipt.create": ["Receive Payment", "رقم وصولی"], "pay-bill.create": ["Pay Bill", "سپلائر کی ادائیگی"],
  "expense.post": ["Expense", "خرچ"], "transfer.create": ["Account Transfer", "کھاتوں میں منتقلی"],
  "sale-return.create": ["Sale Return", "فروخت واپسی"], "purchase-return.create": ["Purchase Return", "خرید واپسی"],
  "stock.adjust": ["Inventory Adjustment", "اسٹاک کی درستی"],
  "stock.opening": ["Opening Stock", "ابتدائی اسٹاک"],
  "journal.create": ["Manual Journal", "دستی جرنل"], "journal.reverse": ["Journal Reversal", "جرنل کی واپسی"],
  "opening.post": ["Opening Balance", "ابتدائی بیلنس"], "asset.post": ["Business Asset Purchase", "کاروباری اثاثے کی خرید"],
  "opening.account": ["Opening Balance", "ابتدائی بیلنس"], "asset.sell": ["Business Asset Sale", "کاروباری اثاثے کی فروخت"],
};

function invoiceHtml({ expectedNumber, source, state, products, company, printing, tenders = [], customerTotalBalance }, language = "en", { localLogo, pdf = false } = {}) {
  const lang = language === "ur" ? "ur" : "en";
  const purchase = ["purchase.create", "purchase-return.create", "pay-bill.create"].includes(source.type);
  // A sale return prints with its own Sale Return settings (as online); snapshots taken before those were stored use the sales settings.
  const saleReturn = source.type === "sale-return.create" && Boolean(printing?.saleReturn);
  const docType = purchase ? "purchase" : saleReturn ? "saleReturn" : "sales";
  const settings = printing?.[docType];
  const header = settings?.header ?? {};
  const logo = typeof localLogo === "string" && localLogo.length <= 250000 && image.test(localLogo) && header.showLogo ? localLogo : "";
  const documentSettings = { header: { companyName: escapeHtml(header.companyName || company.name), address: escapeHtml(header.address || company.address),
    phone: escapeHtml(header.phone), showCompanyAddress: header.showCompanyAddress !== false, showCompanyPhone: header.showCompanyPhone !== false,
    showLogo: Boolean(logo), logoUrl: logo, footerMessage: escapeHtml(header.footerMessage) }, settings: { ...defaults, ...settings?.settings },
    layout: settings?.layout ?? {} };
  const builder = purchase ? buildPurchaseInvoicePrint : saleReturn ? buildSaleReturnPrint : buildSaleInvoicePrint;
  const items = source.lines.map((item) => ({ ...item, name: escapeHtml(products[item.productId]?.name), unit: escapeHtml(products[item.productId]?.unit),
    total: item.total }));
  if (["stock.adjust", "stock.opening"].includes(source.type) && items.length) {
    const action = source.direction !== "ADJUST_OUT" ? (lang === "ur" ? "اضافہ" : "Stock in") : (lang === "ur" ? "کمی" : "Stock out");
    items[0].name = `${items[0].name} · ${action}`;
  }
  if (source.journalLines) {
    for (const line of source.journalLines) {
      const side = line.type === "debit" ? (lang === "ur" ? "ڈیبٹ" : "Debit") : (lang === "ur" ? "کریڈٹ" : "Credit");
      items.push({ name: `${escapeHtml(line.name)} · ${side}`, quantity: 1, price: line.amount, total: line.amount });
    }
  }
  if (!items.length && tenders.length) {
    for (const tender of tenders) items.push({ name: escapeHtml(tender.account), quantity: 1, price: tender.amount, total: tender.amount });
  }
  if (!items.length && source.type === "transfer.create") {
    items.push({ name: escapeHtml(source.partyName), quantity: 1, price: source.net, total: source.net });
  }
  const built = builder({ billNo: source.number, invoiceDate: parseBusinessDateTime(source.businessDate, "00:00"),
    customerName: escapeHtml(source.partyName), customerPhone: escapeHtml(source.partyPhone), totalAmount: source.gross,
    discountAmount: source.discount, grandTotal: source.net, paidAmount: source.paid, balance: source.outstanding,
    // The customer's total account balance exactly as verified on this device when the document was saved; absent when unknown.
    ...(Number.isFinite(customerTotalBalance) && !purchase && { customerTotalBalance }),
    paymentType: source.paymentType, status: source.paid >= source.net ? "paid" : source.paid ? "partial" : "unpaid",
    items }, { [docType]: documentSettings });
  const heading = operationTitles[source.type]?.[lang === "ur" ? 1 : 0];
  if (heading) {
    built.documentTitle = heading;
    built.documentInfo.heading = heading;
    built.documentInfo.notes = source.notes;
    if (source.type === "stock.adjust") built.documentInfo.notes = `${source.notes} · ${source.quantityBefore} → ${source.quantityAfter}`;
    if (["expense.post", "transfer.create"].includes(source.type)) {
      built.party.label = lang === "ur" ? "کھاتا" : "Account";
      built.party.labelKey = "";
    }
  }
  built.documentInfo.billNo = escapeHtml(source.number);
  built.documentInfo.supplierReference = purchase ? source.supplierReference : "";
  built.documentInfo.originalNumber = source.originalNumber || "";
  // A document with an ordinary (expected or final) number prints like an online document; the internal
  // status line appears only when no ordinary number exists yet.
  if (!expectedNumber && /^PROVISIONAL-/.test(String(source.number))) built.documentInfo.localStatus = ["accepted", "resolved"].includes(state) ? (lang === "ur" ? "مقامی طور پر جاری کردہ" : "Locally issued") :
    state === "quarantined" ? (lang === "ur" ? "مقامی بل، جائزہ درکار" : "Locally issued · Review required") :
      (lang === "ur" ? "مقامی بل، ہم آہنگی باقی ہے" : "Locally issued · Pending synchronization");
  // Printed output is the online template unchanged (Arial, online margins and page sizes). The preview markup is
  // injected into the application page like the online preview; only the hidden PDF window needs its own CSP.
  const csp = pdf ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'">` : "";
  built.lang = lang;
  built.page = { ...built.page, isPdf: pdf };
  return generateInvoiceHtml(built, { localResources: csp });
}
module.exports = { invoiceHtml };
