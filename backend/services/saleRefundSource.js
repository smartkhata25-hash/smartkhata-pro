const { createHash } = require("node:crypto");
const { roundMoney } = require("../utils/money");
const { stockUnits } = require("./tradingPostingRules");
const Invoice = require("../models/Invoice");
const RefundInvoice = require("../models/RefundInvoice");
const JournalEntry = require("../models/JournalEntry");
const Product = require("../models/Product");
const Party = require("../models/Party");
const Customer = require("../models/Customer");
const { applyModuleScopeFilter } = require("../utils/moduleScope");

const validId = value => typeof value === "string" && /^[a-f\d]{24}$/i.test(String(value || ""));
const fail = (code = "invalid", status = 422) => {
  throw Object.assign(new Error("Invalid sale refund source"), { refundCode: code, status });
};
const quantityUnits = value => {
  if (!["number", "string"].includes(typeof value)) fail("quantity");
  const qty = Number(value);
  const units = stockUnits(qty);
  if (!Number.isSafeInteger(units) || units <= 0 || units / 1e6 !== qty) fail("quantity");
  return units;
};
const number = value => {
  if (!["number", "string"].includes(typeof value) || value == null || value === "" || !Number.isFinite(Number(value)) || Number(value) < 0) fail();
  return Number(value);
};

// Older returns lack a sale line ID. Consume the corresponding price/cost lots in
// invoice order, including repeated rows. A different historic price is never guessed.
function allocateSource(invoice, history) {
  if (!Array.isArray(invoice.items) || !invoice.items.length) fail();
  const lots = invoice.items.map((item, sourceLine) => ({
    sourceLine,
    productId: String(item.productId), price: number(item.price), costPrice: number(item.costPrice ?? 0),
    available: quantityUnits(item.quantity), product: item.postedProduct,
  }));
  let credited = 0;
  for (const ref of history) {
    credited = roundMoney(credited + number(ref.totalAmount));
    for (const item of ref.items) {
      let remaining = quantityUnits(item.quantity);
      const matches = lots.filter(lot => lot.productId === String(item.productId) && lot.price === Number(item.price));
      const ordered = matches.filter(line => line.costPrice === item.costPrice)
        .concat(matches.filter(line => line.costPrice !== item.costPrice));
      for (const lot of ordered) {
        const applied = Math.min(lot.available, remaining);
        lot.available -= applied;
        remaining -= applied;
        if (!remaining) break;
      }
      if (remaining) fail("history", 409);
    }
  }
  const net = roundMoney(number(invoice.totalAmount));
  const discount = roundMoney(number(invoice.discountAmount ?? 0));
  const sold = roundMoney(invoice.items.reduce((sum, row) => sum + row.price * row.quantity, 0));
  if (Math.abs(roundMoney(sold - discount - net)) > 0.01) fail("history", 409);
  const available = lots.filter(line => line.available > 0);
  if (credited >= net || !available.length) fail("exhausted", 409);
  if (discount && history.length) fail("policy", 409);
  const revision = createHash("sha256").update(JSON.stringify([
    invoice._id, invoice.updatedAt, net, discount, invoice.customerId, invoice.partyId,
    lots.map(row => [row.productId, row.price, row.costPrice, row.available]),
    history.map(row => [row._id, row.updatedAt, row.totalAmount]),
  ])).digest("hex");
  return { available, net, discount, credited, revision };
}

function validateLines(source, rows, total, paid) {
  if (!Array.isArray(rows) || !rows.length) fail("quantity");
  const lots = source.available.map(lot => ({ ...lot }));
  const items = [];
  let gross = 0;
  for (const row of rows) {
    if (!row || typeof row.productId !== "string" || !validId(row.productId)) fail("invalid");
    const price = number(row.price);
    let remaining = quantityUnits(row.quantity);
    for (const lot of lots) {
      if (row.sourceLine != null && lot.sourceLine !== row.sourceLine) continue;
      if (!lot.available || lot.productId !== String(row.productId) || lot.price !== price) continue;
      const units = Math.min(lot.available, remaining);
      const quantity = units / 1e6;
      const amount = quantity * price;
      items.push({ productId: lot.productId, postedProduct: lot.product, quantity, price,
        costPrice: lot.costPrice, total: amount, profitReversed: amount - lot.costPrice * quantity });
      gross += amount;
      remaining -= units;
      lot.available -= units;
      if (!remaining) break;
    }
    if (remaining) fail("quantity");
  }
  const full = lots.every(row => !row.available);
  // Same return policy as tradingReturns: only a complete original can reverse a discount.
  if (source.discount && !full) fail("policy");
  const amount = full ? roundMoney(source.net - source.credited) : roundMoney(gross);
  if (!source.discount && Math.abs(roundMoney(gross - amount)) > 0.01) fail("history", 409);
  if (amount <= 0 || roundMoney(amount + source.credited) > source.net ||
      roundMoney(number(total)) !== amount || number(paid || 0) > amount) fail("amount");
  return { items, amount };
}

async function loadSource(owner, id, { session = null, exclude } = {}) {
  if (!validId(id)) fail("invalid", 404);
  const filter = { _id: id, createdBy: owner, isDeleted: { $ne: true }, isOpening: { $ne: true } };
  if (session) {
    // Serialize competing linked returns and sale edits on the same document. No sale values change.
    const lock = await Invoice.updateOne(filter, { $inc: { __v: 1 } }, { session, timestamps: false });
    if (!lock.matchedCount) fail("invalid", 404);
  }
  const invoice = await Invoice.findOne(filter)
    .select("billNo customerId partyId customerName customerPhone items discountAmount totalAmount updatedAt")
    .session(session).lean();
  if (!invoice?.items?.length || Boolean(invoice.customerId) === Boolean(invoice.partyId)) fail("invalid", 404);
  const sale = await JournalEntry.exists(applyModuleScopeFilter({
    createdBy: owner, invoiceId: id, sourceType: "sale_invoice", isDeleted: false,
    isReversed: { $ne: true }, isReversal: { $ne: true },
    ...(invoice.partyId ? { partyId: invoice.partyId } : { customerId: invoice.customerId }),
  }, "trading")).session(session);
  if (!sale) fail("invalid", 404);
  const previous = await RefundInvoice.find({
    originalInvoiceId: id, createdBy: owner, isDeleted: { $ne: true }, isOpening: { $ne: true },
    ...(exclude ? { _id: { $ne: exclude } } : {}),
  }).select("items.productId items.price items.costPrice items.quantity totalAmount updatedAt")
    .sort({ _id: 1 }).session(session).lean();
  const source = allocateSource(invoice, previous);
  const party = Boolean(invoice.partyId);
  const contact = await (party ? Party : Customer).findOne(applyModuleScopeFilter({
    _id: invoice.partyId || invoice.customerId, ...(party ? { userId: owner } : { createdBy: owner }),
    isDeleted: { $ne: true }, isActive: { $ne: false },
  }, "trading")).select("name phone account").session(session).lean();
  if (!contact?.account) fail("invalid", 404);
  const products = await Product.find({
    _id: { $in: source.available.map(row => row.productId) }, userId: owner, isDeleted: { $ne: true },
  })
    .select("name unit uom description").session(session).lean();
  const byId = new Map(products.map(product => [String(product._id), product]));
  for (const line of source.available) {
    const product = byId.get(line.productId);
    if (!product) fail("invalid", 404);
    line.product = {
      name: line.product?.name || product.name,
      description: line.product?.description || product.description || "",
      unit: line.product?.unit || product.unit || product.uom || "",
    };
  }
  return { invoice, contact, ...source };
}

function sourceResponse({ invoice, contact, available, revision, discount, net, credited }) {
  return {
    _id: invoice._id, billNo: invoice.billNo, revision,
    customerId: invoice.customerId, partyId: invoice.partyId,
    customerName: invoice.customerName || contact.name, customerPhone: invoice.customerPhone || contact.phone || "",
    discount, remainingAmount: roundMoney(net - credited),
    items: available.map(({ productId, product, price, sourceLine, available: units }) => ({
      sourceLine,
      productId, name: product.name, description: product.description, unit: product.unit,
      quantity: units / 1e6, price, total: roundMoney(price * units / 1e6),
    })),
  };
}

function validateRequest(source, body, rows, editing = false) {
  const invoice = source.invoice;
  if (typeof body.originalInvoiceId !== "string" || body.originalInvoiceId !== String(invoice._id)) fail();
  if (body.isOpening === true || body.isOpening === "true" ||
      String(body.customerId || "") !== String(invoice.customerId || "") ||
      String(body.partyId || "") !== String(invoice.partyId || "")) fail("invalid");
  if ((!editing || body.sourceRevision) && body.sourceRevision !== source.revision) fail("changed", 409);
  if (body.paymentType === "credit" ? Number(body.paidAmount || 0) !== 0 || Boolean(body.accountId) :
      !["cash", "bank", "online", "cheque"].includes(body.paymentType) || !validId(body.accountId) ||
      Number(body.paidAmount) !== number(body.totalAmount)) fail("amount");
  return validateLines(source, rows, body.totalAmount, body.paidAmount);
}

module.exports = { loadSource, validateRequest, sourceResponse, allocateSource, validateLines, fail };
