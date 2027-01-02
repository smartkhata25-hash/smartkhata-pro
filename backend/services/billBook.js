// Omitted fields preserve stored references, including legacy and offline edits.
function readBookNumber(req) {
  const value = req.body?.billBookNo;
  if (!req.user?.billBookEnabled || value === undefined) return {};
  if (typeof value !== "string" || value.trim().length > 40 || /[<>\x00-\x1f]/.test(value)) return null;
  return { billBookNo: value.trim() || undefined };
}

const references = async (owner, rows, proof) => {
  const ids = rows.filter(row => row.sourceType === "sale_invoice" && !row.refundBlocked && /^[a-f0-9]{24}$/i.test(String(row.invoiceId)) &&
    (!row.invoiceModel || row.invoiceModel === "Invoice")).map(row => row.invoiceId);
  if (!ids.length) return new Map();
  const query = require("../models/Invoice").find({
    createdBy: owner, _id: { $in: ids }, billBookNo: { $exists: true }, isDeleted: { $ne: true }, isOpening: { $ne: true },
  }).select("billBookNo").lean();
  if (proof) query.session(proof.session).read("primary");
  const docs = await query;
  return new Map(docs.map(doc => [String(doc._id), doc.billBookNo]));
};

function printReferences(invoice, mode, enabled) {
  const ref = enabled && !invoice.offlineNumberAllocation && invoice.billBookNo?.trim();
  if (!ref || !["book", "both"].includes(mode)) return {};
  return { bookReference: ref, bookOnly: mode === "book" };
}

module.exports = { readBookNumber, references, printReferences };
