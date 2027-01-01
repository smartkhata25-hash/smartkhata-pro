const mongoose = require("mongoose");
const Folding = require("../../models/WeavingFoldingEntry");
const Movement = require("../../models/WeavingFabricMovement");
const Production = require("../../models/WeavingProductionEntry");
const Quality = require("../../models/WeavingFabricQuality");
const Godown = require("../../models/WeavingGodown");
const Party = require("../../models/WeavingParty");
const Loom = require("../../models/WeavingLoom");
const Purchase = require("../../models/WeavingPurchaseInvoice");
const Sale = require("../../models/WeavingSalesInvoice");
const Kacchi = require("../../models/WeavingKacchiParchi");
const Recovery = require("../../models/WeavingRejectionReceipt");

const SCALE = 1000000;
const quantityFields = ["meter", "than", "kg", "lbs", "pieceCount"];
const splitFields = { a: "goodMeter", b: "bGradeMeter", rejected: "rejectedMeter" };
const id = (value) => String(value || "");
const category = (grade) => grade === "a" ? "normal" : grade;
const objectId = (value) => {
  if (!/^[0-9a-f]{24}$/i.test(id(value))) throw Object.assign(new Error("Invalid stock filter."), { statusCode: 400 });
  return new mongoose.Types.ObjectId(id(value));
};
const round = (value) => Math.round(value * SCALE) / SCALE;
const micro = (value) => ({ $floor: { $add: [{ $multiply: [{ $ifNull: [value, 0] }, SCALE] }, 0.5] } });
const recorded = (field) => ({ $ne: [{ $ifNull: [field, null] }, null] });
const bucket = { fabricQualityId: "$fabricQualityId", godownId: "$godownId", grade: "$grade", ownershipType: "$ownershipType", ownerPartyId: "$ownerPartyId" };
const values = (row) => Object.fromEntries(quantityFields.map((field) => [field, Number(row[field] || 0) / SCALE]));
const key = (row) => Object.keys(bucket).map((field) => id(row[field])).join("|");
const group = { $group: { _id: bucket, quality: { $first: "$quality" }, recordedKgRows: { $sum: "$kgRecorded" }, ...Object.fromEntries(quantityFields.map((field) => [field, { $sum: `$signed.${field}` }])) } };

function stockPipelines(userId, filters, includeInactive = false) {
  const common = { userId: objectId(userId) };
  if (filters.from || filters.to) common.date = { ...(filters.from ? { $gte: String(filters.from) } : {}), ...(filters.to ? { $lte: String(filters.to) } : {}) };
  for (const field of ["fabricQualityId", "godownId", "ownerPartyId"]) {
    if (filters[field]) common[field] = objectId(filters[field]);
    else if (filters.exactBucket && field !== "fabricQualityId") common[field] = null;
  }
  if (filters.ownershipType) common.ownershipType = filters.ownershipType === "unknown" ? null : String(filters.ownershipType);
  const detailed = { ...common, status: includeInactive ? { $in: ["posted", "void"] } : "posted" };
  for (const field of ["loomId", "contractId"]) if (filters[field]) detailed[field] = objectId(filters[field]);
  const ledger = { ...common, ...(!includeInactive ? { isVoided: { $ne: true } } : {}) };
  if (filters.grade) ledger.category = category(String(filters.grade));
  const split = Object.entries(splitFields).filter(([grade]) => !filters.grade || filters.grade === grade)
    .map(([grade, field]) => ({ grade, meter: `$${field}` }));
  const commonFields = { _id: 1, date: 1, createdAt: 1, fabricQualityId: 1, godownId: { $ifNull: ["$godownId", null] }, ownershipType: { $ifNull: ["$ownershipType", "unknown"] }, ownerPartyId: { $ifNull: ["$ownerPartyId", null] } };
  const sign = { $cond: ["$inactive", 0, { $cond: [{ $eq: ["$direction", "in"] }, 1, -1] }] };
  const quantities = { $set: {
    signed: Object.fromEntries(quantityFields.map((field) => [field, { $multiply: [`$amount.${field}`, sign] }])),
    kgRecorded: { $cond: [{ $and: [{ $or: ["$weightRecorded", { $ne: ["$amount.kg", 0] }] }, { $not: ["$inactive"] }] }, 1, 0] },
  } };
  return {
    folding: [
      { $match: detailed },
      { $project: { ...commonFields, splits: split, quality: "$qualitySnapshot", meter: 1, weightKg: 1, weightLbs: 1, status: 1, thanNo: 1, loomId: 1, loomNumberSnapshot: 1, beamNoSnapshot: 1, contractNoSnapshot: 1 } },
      { $unwind: "$splits" },
      { $match: { "splits.meter": { $gt: 0 }, meter: { $gt: 0 } } },
      { $set: { fraction: { $divide: ["$splits.meter", "$meter"] } } },
      { $project: {
        ...commonFields, quality: 1, grade: "$splits.grade", inactive: { $eq: ["$status", "void"] },
        direction: { $literal: "in" }, movementType: { $literal: "folding" }, sourceFoldingEntryId: "$_id",
        thanNo: 1, loomId: 1, loomNumberSnapshot: 1, beamNoSnapshot: 1, contractNoSnapshot: 1,
        weightRecorded: recorded("$weightKg"),
        amount: { meter: micro("$splits.meter"), than: micro("$fraction"), kg: micro({ $multiply: ["$fraction", "$weightKg"] }), lbs: micro({ $multiply: ["$fraction", "$weightLbs"] }), pieceCount: { $literal: 0 } },
      } },
      quantities,
    ],
    movements: [
      { $match: ledger },
      { $project: {
        ...commonFields, grade: { $cond: [{ $eq: ["$category", "normal"] }, "a", "$category"] },
        direction: 1, movementType: 1, inactive: { $eq: ["$isVoided", true] },
        sourceFoldingEntryId: 1, foldingEntryIds: 1, productionEntryId: 1, purchaseInvoiceId: 1, salesInvoiceId: 1, kacchiId: 1, rejectionReceiptId: 1, stockAdjustmentId: 1, stockAdjustmentNo: 1,
        weightRecorded: { $ne: [{ $ifNull: ["$weightRecorded", true] }, false] },
        amount: { meter: micro("$meter"), than: micro("$thanCount"), kg: micro("$weightKg"), lbs: micro({ $multiply: ["$weightKg", 2.2046226218] }), pieceCount: micro("$pieceCount") },
      } },
      quantities,
    ],
  };
}

const selectDocs = async (Model, userId, ids, fields) => {
  const unique = [...new Set(ids.map(id).filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await Model.find({ userId, _id: { $in: unique } }).select(fields).lean();
  return new Map(rows.map((row) => [id(row._id), row]));
};

async function describeBuckets(userId, rows) {
  const [qualities, godowns, parties] = await Promise.all([
    selectDocs(Quality, userId, rows.map((row) => row.fabricQualityId), "name code warpCount weftCount width brand"),
    selectDocs(Godown, userId, rows.map((row) => row.godownId), "name"),
    selectDocs(Party, userId, rows.map((row) => row.ownerPartyId), "name"),
  ]);
  return rows.map((row) => ({
    ...row,
    category: category(row.grade),
    quality: qualities.get(id(row.fabricQualityId)) || row.quality,
    godownName: godowns.get(id(row.godownId))?.name || (row.godownId ? "Unknown godown" : "Folding / Unassigned"),
    ownerName: parties.get(id(row.ownerPartyId))?.name || (row.ownershipType === "party" ? "Party" : row.ownershipType === "own" ? "Own" : "Unknown"),
  }));
}

async function balanceGroups(userId, filters, session) {
  const stages = stockPipelines(userId, filters);
  const queries = [Folding.aggregate([...stages.folding, group]), Movement.aggregate([...stages.movements, group])];
  // MongoDB sessions must run transaction operations sequentially.
  const results = session ? [await queries[0].session(session), await queries[1].session(session)] : await Promise.all(queries);
  const buckets = new Map();
  for (const row of results.flat()) {
    const identity = key(row._id);
    const current = buckets.get(identity) || { ...row._id, quality: row.quality, recordedKgRows: 0 };
    for (const field of [...quantityFields, "recordedKgRows"]) current[field] = (current[field] || 0) + row[field];
    buckets.set(identity, current);
  }
  return [...buckets.values()].map((row) => ({ ...row, ...values(row), hasRecordedKg: row.recordedKgRows > 0 }));
}

async function stockSummary(userId, filters = {}) {
  const rows = await describeBuckets(userId, await balanceGroups(userId, filters));
  const total = (field, source = rows) => round(source.reduce((sum, row) => sum + row[field], 0));
  return {
    rows,
    totals: {
      ...Object.fromEntries(quantityFields.map((field) => [field, total(field)])),
      hasRecordedKg: rows.some((row) => row.hasRecordedKg),
      goodMeter: total("meter", rows.filter((row) => row.grade === "a")),
      bGradeMeter: total("meter", rows.filter((row) => row.grade === "b")),
      rejectedMeter: total("meter", rows.filter((row) => row.grade === "rejected")),
    },
  };
}

async function getBalance({ userId, category: stockCategory = "normal", ownershipType = "own", exactSource, session, ...filters }) {
  const rows = await balanceGroups(userId, { ...filters, ownershipType, grade: stockCategory === "normal" ? "a" : stockCategory, exactBucket: exactSource }, session);
  const sum = (field) => round(rows.reduce((total, row) => total + row[field], 0));
  return { meter: sum("meter"), weightKg: sum("kg"), thanCount: sum("than"), pieceCount: sum("pieceCount") };
}

const documentSources = [
  ["purchaseInvoiceId", Purchase, "purchaseNo", "purchase"],
  ["salesInvoiceId", Sale, "invoiceNo", "sale"],
  ["kacchiId", Kacchi, "kacchiNo", "kacchi"],
  ["rejectionReceiptId", Recovery, "receiptNo", "recovery"],
];
const outgoingTypes = new Set(["kacchi_out", "sale_out", "quality_transfer_out", "rejection_reversal"]);

async function describeMovements(userId, movements) {
  const [folding, production, ...documents] = await Promise.all([
    selectDocs(Folding, userId, movements.filter((row) => row.movementType !== "folding").flatMap((row) => [row.sourceFoldingEntryId, ...(row.foldingEntryIds || [])]), "thanNo loomId loomNumberSnapshot beamNoSnapshot contractNoSnapshot status"),
    selectDocs(Production, userId, movements.map((row) => row.productionEntryId), "productionMode loomId stockMovementId status fabricQualityId godownId ownershipType ownerPartyId date meter weightKg thanCount"),
    ...documentSources.map(([field, Model, reference]) => selectDocs(Model, userId, movements.map((row) => row[field]), `${reference} status paidAmount`)),
  ]);
  const looms = await selectDocs(Loom, userId, [...folding.values(), ...production.values(), ...movements].map((row) => row.loomId), "loomNumber");
  return describeBuckets(userId, movements.map((row) => {
    const aggregate = production.get(id(row.productionEntryId));
    const physical = row.movementType === "folding" ? [row] : [row.sourceFoldingEntryId, ...(row.foldingEntryIds || [])].map((entryId) => folding.get(id(entryId))).filter(Boolean);
    const distinct = (items) => [...new Set(items.filter(Boolean))].join(", ");
    const sourceIndex = documentSources.findIndex(([field]) => row[field]);
    const [sourceField, , referenceField, sourceType] = documentSources[sourceIndex] || [];
    const document = documents[sourceIndex]?.get(id(row[sourceField]));
    const amount = values(row.amount);
    const issues = [];
    if (sourceField && !document) issues.push("Source document missing");
    if (row.direction !== (outgoingTypes.has(row.movementType) ? "out" : "in")) issues.push("Unexpected movement direction");
    if (!row.weightRecorded && amount.kg !== 0) issues.push("Stored KG conflicts with the unrecorded weight flag");
    if (row.ownershipType === "party" && !row.ownerPartyId) issues.push("Owner party missing");
    if (row.movementType === "production_in") {
      if (!aggregate) issues.push(row.sourceFoldingEntryId ? "Possible duplicate detailed production" : "Aggregate production link missing");
      else if (!row.inactive && (aggregate.status !== "posted" || row.direction !== "in" || row.grade !== "a" ||
        id(aggregate.stockMovementId) !== id(row._id) || ["fabricQualityId", "godownId", "ownershipType", "ownerPartyId", "date"].some((field) => id(aggregate[field]) !== id(row[field])) ||
        ["meter", "kg", "than"].some((field) => Math.abs(amount[field] - Number(aggregate[{ meter: "meter", kg: "weightKg", than: "thanCount" }[field]] || 0)) > 0.000001) ||
        row.weightRecorded !== (aggregate.weightKg != null))) issues.push("Aggregate production and stock movement differ");
    }
    if (row.movementType !== "folding" && physical.length < [row.sourceFoldingEntryId, ...(row.foldingEntryIds || [])].filter(Boolean).length) issues.push("Than reference missing");
    return {
      _id: row._id, date: row.date, movementType: row.movementType, direction: row.direction, inactive: row.inactive,
      fabricQualityId: row.fabricQualityId, grade: row.grade, godownId: row.godownId, ownershipType: row.ownershipType, ownerPartyId: row.ownerPartyId, quality: row.quality,
      reference: document?.[referenceField] || row.stockAdjustmentNo || row.thanNo || "",
      sourceType: document ? sourceType : row.movementType === "folding" ? "folding" : aggregate ? "aggregate" : row.stockAdjustmentId ? "transfer" : null,
      sourceId: document?._id || (row.movementType === "folding" ? row._id : aggregate?._id || row.stockAdjustmentId),
      sourceStatus: document?.status || aggregate?.status,
      sourcePaidAmount: document?.paidAmount,
      productionMode: aggregate?.productionMode,
      loom: distinct([...physical.map((entry) => entry.loomNumberSnapshot || looms.get(id(entry.loomId))?.loomNumber), looms.get(id(aggregate?.loomId))?.loomNumber]),
      beam: distinct(physical.map((entry) => entry.beamNoSnapshot)),
      than: distinct(physical.map((entry) => entry.thanNo)),
      contract: distinct(physical.map((entry) => entry.contractNoSnapshot)),
      amount, weightRecorded: row.weightRecorded || amount.kg !== 0,
      running: values(Object.fromEntries(quantityFields.map((field) => [field, row[`running_${field}`]]))),
      runningKgRecorded: row.runningKgRecorded > 0, issues,
    };
  }));
}

async function stockHistory(userId, filters = {}) {
  const metric = ["meter", "than", "kg"].includes(filters.metric) ? filters.metric : null;
  const exactBucket = !metric;
  if (exactBucket && (!filters.fabricQualityId || !filters.grade || !["own", "party", "unknown"].includes(filters.ownershipType))) {
    throw Object.assign(new Error("Select a fabric stock bucket or metric."), { statusCode: 400 });
  }
  const stages = stockPipelines(userId, { ...filters, exactBucket }, exactBucket);
  const page = Math.min(100000, Math.max(1, parseInt(filters.page, 10) || 1));
  const limit = 40;
  const sortBy = { date: 1, createdAt: 1, _id: 1, grade: 1 };
  const window = { documents: ["unbounded", "current"] };
  const accumulators = Object.fromEntries(quantityFields.map((field) => [`running_${field}`, { $sum: `$signed.${field}`, window }]));
  const rows = await Folding.aggregate([
    ...stages.folding,
    { $unionWith: { coll: Movement.collection.name, pipeline: stages.movements } },
    ...(metric ? [{ $match: metric === "kg" ? { $or: [{ weightRecorded: true }, { "amount.kg": { $ne: 0 } }] } : { [`amount.${metric}`]: { $ne: 0 } } }] : []),
    { $setWindowFields: { sortBy, output: { ...accumulators, runningKgRecorded: { $sum: "$kgRecorded", window } } } },
    { $sort: { date: -1, createdAt: -1, _id: -1, grade: -1 } },
    { $skip: (page - 1) * limit },
    { $limit: limit + 1 },
  ]).allowDiskUse(true);
  return { rows: await describeMovements(userId, rows.slice(0, limit)), hasMore: rows.length > limit };
}

module.exports = { getBalance, stockHistory, stockSummary };
