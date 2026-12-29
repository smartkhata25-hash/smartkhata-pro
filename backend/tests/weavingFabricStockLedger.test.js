const assert = require("node:assert/strict");
const test = require("node:test");
const { Types } = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const Folding = require("../models/WeavingFoldingEntry");
const Movement = require("../models/WeavingFabricMovement");
const Production = require("../models/WeavingProductionEntry");
const Party = require("../models/WeavingParty");
const Quality = require("../models/WeavingFabricQuality");
const Godown = require("../models/WeavingGodown");
const { stockSummary, stockHistory, getBalance } = require("../services/weaving/weavingFabricStockLedger");
const { createFabricTransfer, reverseAdjustment } = require("../services/weaving/weavingStockControlService");
const production = require("../services/weaving/weavingProductionEntryService");

const binary = process.env.SMARTKHATA_TEST_MONGOD;
const newId = () => new Types.ObjectId();

test("fabric summary, availability and paginated history reconcile across production modes", { skip: !binary }, async (t) => {
  await isolatedMongo(t, binary, "fabricledger");
  const userId = newId(), otherTenant = newId(), fabricQualityId = newId(), godownId = newId(), party = newId(), otherParty = newId();
  const bucket = { userId, fabricQualityId, godownId, ownershipType: "own", ownerPartyId: null };
  const posted = { ...bucket, status: "posted", grade: "partial", meter: 100, goodMeter: 70, bGradeMeter: 30, date: "2026-01-01" };
  const than = newId();
  await Folding.collection.insertMany([
    { ...posted, _id: than, thanNo: "TH-001", loomNumberSnapshot: "4", beamNoSnapshot: "BM-01", contractId: newId() },
    { ...posted, thanNo: "TH-002", contractId: newId(), weightKg: 0 },
    { ...posted, thanNo: "TH-003", ownershipType: "party", ownerPartyId: party },
    { ...posted, thanNo: "TH-004", ownershipType: null },
    { ...posted, thanNo: "TH-005", userId: otherTenant },
    { ...posted, thanNo: "TH-006", status: "void", date: "2026-01-08" },
    { ...posted, thanNo: "TH-007", ownershipType: "party", ownerPartyId: otherParty },
  ]);
  await Party.collection.insertMany([{ _id: party, userId, name: "Party A" }, { _id: otherParty, userId, name: "Party B" }]);
  const inflow = { ...bucket, movementType: "production_in", category: "normal", direction: "in", date: "2026-01-03", stockIdentity: "untracked" };
  const sources = {};
  for (const [productionMode, meter, thanCount] of [["loom_wise", 200, 4], ["quality_total", 300, 6]]) {
    const movementId = newId();
    const sourceId = newId();
    sources[productionMode] = sourceId;
    await Production.collection.insertOne({ ...bucket, _id: sourceId, stockMovementId: movementId, productionMode, meter, thanCount, weightKg: 0, status: "posted", date: inflow.date });
    await Movement.collection.insertOne({ ...inflow, _id: movementId, productionEntryId: sourceId, meter, thanCount, weightKg: 0, weightRecorded: true });
  }
  await Movement.collection.insertMany([
    ...Array.from({ length: 41 }, () => ({ ...bucket, date: "2026-01-02", movementType: "purchase_in", category: "normal", direction: "in", meter: 1, weightRecorded: false })),
    { ...bucket, date: "2026-01-05", movementType: "sale_out", direction: "out", category: "normal", meter: 30, weightRecorded: false },
    { ...bucket, date: "2026-01-06", movementType: "sale_return", direction: "in", category: "normal", meter: 9, weightRecorded: false },
    { ...bucket, date: "2026-01-07", movementType: "kacchi_out", direction: "out", category: "normal", meter: 100, isVoided: true },
    { ...bucket, date: "2026-01-07", movementType: "purchase_in", direction: "in", category: "normal", meter: 0, thanCount: 2, godownId: null, weightRecorded: false },
  ]);
  const filters = { fabricQualityId: String(fabricQualityId), godownId: String(godownId), grade: "a", ownershipType: "own" };
  const summary = await stockSummary(userId, filters);
  assert.equal(summary.rows.length, 1);
  assert.deepEqual([summary.totals.meter, summary.totals.than, summary.totals.kg, summary.totals.hasRecordedKg], [660, 11.4, 0, true]);
  assert.deepEqual(await getBalance({ ...bucket, exactSource: true }), { meter: 660, thanCount: 11.4, weightKg: 0, pieceCount: 0 });
  const page = await stockHistory(userId, filters);
  assert.equal(page.rows.length, 40);
  assert.equal(page.hasMore, true);
  assert.equal(page.rows[0].inactive, true);
  assert.equal(page.rows[0].running.meter, summary.totals.meter);
  assert.deepEqual(page.rows.filter((row) => row.productionMode).map((row) => row.productionMode).sort(), ["loom_wise", "quality_total"]);
  assert.ok(page.rows.filter((row) => row.productionMode).every((row) => !row.than && row.issues.length === 0));
  const older = await stockHistory(userId, { ...filters, page: 2 });
  const oldest = older.rows.find((row) => String(row._id) === String(than));
  assert.deepEqual([oldest.loom, oldest.beam, oldest.than, oldest.weightRecorded], ["4", "BM-01", "TH-001", false]);
  const kg = await stockHistory(userId, { ...filters, metric: "kg" });
  assert.equal(kg.rows.length, 3);
  assert.ok(kg.rows.every((row) => row.weightRecorded && row.amount.kg === 0));
  const all = await stockSummary(userId, { fabricQualityId, grade: "a" });
  assert.deepEqual(all.rows.map((row) => row.ownershipType).sort(), ["own", "own", "party", "party", "unknown"]);
  assert.deepEqual(all.rows.filter((row) => row.ownershipType === "party").map((row) => row.ownerName).sort(), ["Party A", "Party B"]);
  assert.equal(all.rows.find((row) => !row.godownId).than, 2);

  const targetGodownId = newId();
  await Quality.collection.insertOne({ _id: fabricQualityId, userId, name: "Grey fabric", isActive: true });
  await Godown.collection.insertMany([
    { _id: godownId, userId, name: "Main", normalizedName: "main", isActive: true },
    { _id: targetGodownId, userId, name: "Overflow", normalizedName: "overflow", isActive: true },
  ]);
  const transfer = { requestKey: "aggregate-transfer", date: "2026-01-09", sourceFabricQualityId: fabricQualityId, targetFabricQualityId: fabricQualityId,
    sourceGodownId: godownId, targetGodownId, ownershipType: "own", category: "normal", stockIdentity: "untracked", meter: 20, thanCount: 1, reason: "Fixture transfer" };
  const adjustment = await createFabricTransfer(userId, transfer, userId);
  assert.equal(adjustment.thanDetails.length, 0);
  assert.equal(String((await createFabricTransfer(userId, transfer, userId))._id), String(adjustment._id));
  assert.equal((await getBalance({ ...bucket, exactSource: true })).meter, 640);
  assert.equal((await getBalance({ ...bucket, godownId: targetGodownId, exactSource: true })).thanCount, 1);
  await assert.rejects(createFabricTransfer(userId, { ...transfer, requestKey: "excess-transfer", thanCount: 999 }, userId), /Insufficient/);
  await reverseAdjustment(userId, adjustment._id, userId, "Fixture reversal");
  assert.equal((await getBalance({ ...bucket, exactSource: true })).meter, 660);
  assert.equal((await getBalance({ ...bucket, godownId: targetGodownId, exactSource: true })).thanCount, 0);
  assert.deepEqual((await production.list(userId, { date: inflow.date, productionMode: "quality_total" })).map((row) => String(row._id)), [String(sources.quality_total)]);
  assert.deepEqual(await production.list(userId, { date: posted.date, productionMode: "quality_total" }), []);
  await production.update(userId, userId, sources.loom_wise, { meter: 220, thanCount: 5, weightKg: "" });
  assert.equal(await Movement.countDocuments({ userId, productionEntryId: sources.loom_wise }), 1);
  assert.equal((await getBalance({ ...bucket, exactSource: true })).meter, 680);
  await production.voidEntry(userId, userId, sources.quality_total, "Fixture void");
  assert.equal((await getBalance({ ...bucket, exactSource: true })).meter, 380);
  assert.equal(await Movement.countDocuments({ userId, productionEntryId: sources.quality_total, isVoided: true }), 1);
});
