const test = require("node:test");
const assert = require("node:assert/strict");
const { output } = require("./weavingSalesController");
const WeavingSalesInvoice = require("../models/WeavingSalesInvoice");
const User = require("../models/User");

const baseInvoice = {
  invoiceNo: "WS-1001",
  invoiceDate: "2026-11-30",
  partyName: "Customer One",
  saleNature: "other",
  accountingOnly: true,
  description: "Waste Cotton",
  subtotal: 1000,
  discountAmount: 100,
  taxAmount: 50,
  grandTotal: 950,
  receivedNowRequested: 1000,
  paidAmount: 950,
  balanceDue: 0,
  status: "posted",
};

const renderInvoice = async (t, invoice) => {
  t.mock.method(WeavingSalesInvoice, "findOne", (filter) => {
    assert.deepEqual(filter, { _id: "fixture-invoice", userId: "fixture-business" });
    return { lean: async () => invoice };
  });
  t.mock.method(User, "findById", () => ({ select: () => ({ lean: async () => ({}) }) }));
  return output({ userId: "fixture-business", params: { id: "fixture-invoice", format: "html" } }, {
    type(format) { assert.equal(format, "html"); return this; },
    send(html) { return html; },
  });
};

test("direct amount invoice hides artificial quantity and rate and keeps its summary together", async (t) => {
  const html = await renderInvoice(t, { ...baseInvoice, quantity: 1, finalRate: 1000, uom: "Job" });

  assert.match(html, /Item \/ Description/);
  assert.doesNotMatch(html, /Rate \/ KG|<th>Quantity<\/th>/);
  assert.match(html, /Final Amount/);
  assert.match(html, /Received Amount/);
  assert.match(html, /Balance Due/);
  assert.match(html, /Excess \/ Advance/);
  assert.match(html, /break-inside:avoid;page-break-inside:avoid/);
});

test("KG-based invoice prints saved KG, rate and matching financial totals", async (t) => {
  const html = await renderInvoice(t, {
    ...baseInvoice,
    quantity: 10,
    weightKg: 10,
    finalRate: 100,
    uom: "KG",
    receivedNowRequested: 400,
    paidAmount: 400,
    balanceDue: 550,
  });

  assert.match(html, /<th>KG<\/th>/);
  assert.match(html, /Rate \/ KG/);
  assert.match(html, /Rs\. 550/);
  assert.doesNotMatch(html, /Excess \/ Advance/);
});
