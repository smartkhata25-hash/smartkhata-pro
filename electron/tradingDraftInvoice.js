// A non-posting sale draft for "Download PDF" on an unsaved offline invoice. It is only shaped for printing: nothing is
// saved, numbered or posted, and the number is whatever the form shows (empty when it only says "Auto").
const money = (value) => (Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) < 1e12 ? Number(value) : 0);
const text = (value, length) => String(value ?? "").slice(0, length);

function draftInvoice(draft, company, printing) {
  if (!draft || typeof draft !== "object" || !Array.isArray(draft.items) || !draft.items.length || draft.items.length > 300) {
    throw Object.assign(new Error("Invalid draft."), { code: "DENIED" });
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(draft.invoiceDate)) ? draft.invoiceDate : new Date().toISOString().slice(0, 10);
  const products = {};
  const lines = draft.items.map((item, index) => {
    products[`draft${index}`] = { name: text(item.name, 200), unit: text(item.uom, 40) };
    return { productId: `draft${index}`, quantity: money(item.quantity), price: money(item.price), total: money(item.total) };
  });
  const gross = lines.reduce((sum, line) => sum + line.total, 0);
  const discount = money(draft.discountAmount);
  const net = money(draft.grandTotal) || Math.max(0, gross - discount);
  const paid = money(draft.paidAmount);
  const number = String(draft.billNo ?? "").trim() === "Auto" ? "" : text(String(draft.billNo ?? "").trim(), 40);
  return { expectedNumber: number || undefined, state: "draft", products, company, printing,
    source: { type: "sale.create", number, partyName: text(draft.customerName, 200) || "-", partyPhone: text(draft.customerPhone, 40),
      businessDate: date, paymentType: ["cash", "bank", "online", "credit"].includes(draft.paymentType) ? draft.paymentType : "credit",
      gross: money(draft.totalAmount) || gross, discount, net, paid, outstanding: Math.max(0, net - paid), lines } };
}

module.exports = { draftInvoice };
