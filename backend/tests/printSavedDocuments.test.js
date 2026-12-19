const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Invoice = require("../models/Invoice");
const Product = require("../models/Product");
const { buildSaleInvoicePrint, buildSaleReturnPrint, buildQuotationPrint, buildPurchaseInvoicePrint } = require("../services/printBuilder");
const generateHtml = require("../templates/saleInvoiceTemplate");
const { formatReferencesForDisplay } = require("../utils/referenceDisplay");
const { resolvePrintLanguage } = require("../utils/printLanguage");
const { invoiceHtml } = require("../services/tradingInvoicePrint");

const id = () => new mongoose.Types.ObjectId();
const settings = (width = "standard") => {
  const doc = { header: { companyName: "Test Traders", address: "Lahore", phone: "0300", showCompanyAddress: true, showCompanyPhone: true, showLogo: false },
    settings: { showHeader: true, showFooter: true, showUOM: true, showDescription: false, showPaid: true, showStatus: true, showPaymentType: true,
      showNetTotal: true, showBalance: true, showCustomerTotalBalance: true, showBy: true }, layout: { pageWidth: width } };
  return { sales: doc, purchase: doc, saleReturn: doc };
};
// A saved invoice exactly as the HTML print route receives it: a Mongoose document whose product lines are populated documents.
function populatedInvoice() {
  const products = [new Product({ name: "Rice باسمتی", unit: "kg", description: "Long grain" }), new Product({ name: "Sugar", unit: "bag" })];
  const invoice = new Invoice({ billNo: "INV-0001045", invoiceDate: new Date("2026-12-18T07:00:00Z"), invoiceTime: "12:00", customerName: "Ali علی",
    customerPhone: "0300", totalAmount: 3000, discountAmount: 100, grandTotal: 2900, paidAmount: 900, paymentType: "cash", createdBy: id(),
    items: products.map((product, index) => ({ productId: id(), name: product.name, quantity: index + 1, price: 1000, total: (index + 1) * 1000 })) });
  invoice.items.forEach((item, index) => { item.productId = products[index]; });
  assert.ok(invoice.populated("items.productId") || invoice.items[0].productId.name, "fixture must hold populated product documents");
  return invoice;
}
const numbers = (html, values) => values.forEach((value) => assert.ok(html.includes(value), `missing ${value}`));

test("a populated saved invoice prints without recursing into Mongoose internals", () => {
  const invoice = populatedInvoice();
  const built = buildSaleInvoicePrint(invoice, settings());
  for (const item of built.items) assert.equal(typeof item.productId, "string");
  assert.equal(built.documentInfo.billNo, "INV-1045");
  for (const lang of ["en", "ur"]) {
    const html = generateHtml({ ...built, lang });
    numbers(html, ["INV-1045", "Rice", "Sugar", "3,000", "2,900", "900"]);
    assert.ok(!/RangeError|Failed to generate/.test(html));
  }
});

test("saved sale-return, quotation and purchase documents use the same safe builder", () => {
  const invoice = populatedInvoice();
  const refund = buildSaleReturnPrint(invoice, settings());
  assert.ok(refund.items.every(({ productId }) => typeof productId === "string"));
  const quotation = { quotationNo: "QT-7", quotationDate: new Date(), subTotal: 3000, customerName: "Ali", items: invoice.items.map((item) => ({ productId: item.productId, quantity: 1, price: 1000, total: 1000 })) };
  assert.equal(buildQuotationPrint(quotation, settings()).items.length, 2);
  const purchase = buildPurchaseInvoicePrint({ ...invoice.toObject(), supplierName: "Vendor", internalDocumentNumber: "PUR-1002", items: invoice.toObject().items.map((item, index) => ({ ...item, productId: { _id: item.productId, name: ["Rice", "Sugar"][index] } })) }, settings());
  assert.equal(purchase.documentInfo.billNo, "PUR-1002");
  assert.ok(purchase.items.every(({ productId, name }) => typeof productId === "string" && name));
});

test("the reference formatter walks plain data only and survives circular structures", () => {
  const circular = { number: "INV-0000012" };
  circular.self = circular;
  const out = formatReferencesForDisplay({ circular, nested: [{ ref: "SR-0004 and RCV-0009" }], when: new Date(0), oid: id() });
  assert.equal(out.circular.number, "INV-12");
  assert.equal(out.nested[0].ref, "SR-4 and RCV-9");
  assert.ok(out.oid instanceof mongoose.Types.ObjectId);
  assert.ok(out.when instanceof Date);
  assert.equal(formatReferencesForDisplay(populatedInvoice().items[0]).quantity, 1);
});

test("the selected print language wins, then the stored document language, then English", () => {
  assert.equal(resolvePrintLanguage("en", "ur"), "en");
  assert.equal(resolvePrintLanguage("ur", "en"), "ur");
  assert.equal(resolvePrintLanguage(undefined, "ur"), "ur");
  assert.equal(resolvePrintLanguage("fr", "de"), "en");
  assert.equal(resolvePrintLanguage(undefined, undefined), "en");
});

test("an offline sale return prints with Sale Return settings and the verified customer total balance, never an invented one", () => {
  const plain = settings();
  const returns = { ...plain.saleReturn, settings: { ...plain.saleReturn.settings, showCustomerTotalBalance: true, showBy: true } };
  const sales = { ...plain.sales, settings: { ...plain.sales.settings, showCustomerTotalBalance: false } };
  const source = { type: "sale-return.create", number: "R-4", businessDate: "2026-12-18", partyName: "Ali", partyPhone: "0300", gross: 1500, discount: 0, net: 1500, paid: 0,
    outstanding: 0, paymentType: "credit", lines: [{ productId: "p", quantity: 1, price: 1500, total: 1500 }] };
  const input = { expectedNumber: "R-4", source, state: "queued", products: { p: { name: "Rice", unit: "kg" } }, company: { name: "Test", address: "" } };
  for (const lang of ["en", "ur"]) {
    const withReturnSettings = invoiceHtml({ ...input, printing: { sales, purchase: plain.purchase, saleReturn: returns }, customerTotalBalance: 6000 }, lang);
    assert.ok(withReturnSettings.includes("6,000"), "Sale Return settings show the balance");
    assert.ok(!invoiceHtml({ ...input, printing: { sales: plain.sales, purchase: plain.purchase, saleReturn: sales } , customerTotalBalance: 6000 }, lang).includes("6,000"), "disabled Sale Return setting hides it");
    assert.ok(!invoiceHtml({ ...input, printing: { sales, purchase: plain.purchase, saleReturn: returns } }, lang).includes("6,000"), "an unknown balance is not invented");
    // older offline snapshots without Sale Return settings keep printing with the sales settings
    assert.ok(invoiceHtml({ ...input, printing: { sales: plain.sales, purchase: plain.purchase }, customerTotalBalance: 6000 }, lang).includes("6,000"));
  }
});
