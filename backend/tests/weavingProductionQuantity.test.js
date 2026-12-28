const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const WeavingProductionEntry = require("../models/WeavingProductionEntry");
const WeavingFoldingEntry = require("../models/WeavingFoldingEntry");
const { calculateManualStock } = require("../services/weaving/weavingManualStockService");
const aggregate = require("../services/weaving/weavingProductionEntryService")._test;
const detailed = require("../services/weaving/weavingFoldingService")._test;
const reports = require("../services/weaving/weavingOperationalReportService")._test;

const objectId = () => new mongoose.Types.ObjectId();

test("aggregate production accepts Meter alone and optional Than/KG combinations", () => {
  assert.deepEqual(aggregate.productionQuantities({ meter: 500 }), { meter: 500, thanCount: null, weightKg: null });
  assert.deepEqual(aggregate.productionQuantities({ meter: 500, thanCount: 5 }), { meter: 500, thanCount: 5, weightKg: null });
  assert.deepEqual(aggregate.productionQuantities({ meter: 500, weightKg: 80 }), { meter: 500, thanCount: null, weightKg: 80 });
  assert.deepEqual(aggregate.productionQuantities({ meter: 500, thanCount: 5, weightKg: 80 }), { meter: 500, thanCount: 5, weightKg: 80 });
  assert.deepEqual(aggregate.productionQuantities({ meter: 500, thanCount: 0, weightKg: 0 }), { meter: 500, thanCount: 0, weightKg: 0 });
});

test("aggregate quantities reject negative, fractional Than and missing Meter", () => {
  assert.throws(() => aggregate.productionQuantities({ meter: 0 }), /Meter must be greater/);
  assert.throws(() => aggregate.productionQuantities({ meter: 10, thanCount: -1 }), /cannot be negative/);
  assert.throws(() => aggregate.productionQuantities({ meter: 10, thanCount: 1.5 }), /whole number/);
  assert.throws(() => aggregate.productionQuantities({ meter: 10, weightKg: -1 }), /cannot be negative/);
});

test("aggregate stock movement records actual Than and distinguishes unrecorded KG", () => {
  assert.deepEqual(aggregate.stockQuantities({ meter: 500, thanCount: 5, weightKg: null }), { meter: 500, thanCount: 5, weightKg: 0, weightRecorded: false });
  assert.deepEqual(aggregate.stockQuantities({ meter: 500, thanCount: 5, weightKg: 80 }), { meter: 500, thanCount: 5, weightKg: 80, weightRecorded: true });
  const [stock] = calculateManualStock([{ _id: "production", movementType: "production_in", direction: "in", fabricQualityId: "quality", godownId: "godown", category: "normal", ownershipType: "own", ownerPartyId: null, meter: 500, thanCount: 5, weightKg: 0 }]);
  assert.equal(stock.meter, 500);
  assert.equal(stock.thanCount, 5);
  assert.equal(stock.weightKg, 0);
});

test("production reduction and void safeguards cover Meter, KG and Than", () => {
  assert.doesNotThrow(() => aggregate.assertStockAvailable({ meter: 100, weightKg: 0, thanCount: 1 }, { meter: 100, weightKg: 0, thanCount: 1 }, "blocked"));
  assert.throws(() => aggregate.assertStockAvailable({ meter: 101, weightKg: 0, thanCount: 1 }, { meter: 100, weightKg: 0, thanCount: 1 }, "blocked"), /blocked/);
  assert.throws(() => aggregate.assertStockAvailable({ meter: 100, weightKg: 0, thanCount: 2 }, { meter: 100, weightKg: 0, thanCount: 1 }, "blocked"), /blocked/);
});

test("aggregate and detailed models accept optional KG without changing Than identity", () => {
  const aggregateEntry = new WeavingProductionEntry({ userId: objectId(), productionMode: "quality_total", date: "2026-11-28", fabricQualityId: objectId(), ownershipType: "own", meter: 500 });
  assert.equal(aggregateEntry.validateSync(), undefined);
  assert.equal(aggregateEntry.thanCount, null);
  assert.equal(aggregateEntry.weightKg, null);

  const detailedEntry = new WeavingFoldingEntry({ userId: objectId(), thanNo: "TH-000001", date: "2026-11-28", loomId: objectId(), fabricQualityId: objectId(), meter: 100 });
  assert.equal(detailedEntry.validateSync(), undefined);
  assert.equal(detailedEntry.thanNo, "TH-000001");
  assert.equal(detailedEntry.weightKg, null);
  assert.equal(detailed.optionalWeightKg(""), null);
  assert.equal(detailed.optionalWeightKg(0), 0);
  assert.throws(() => detailed.optionalWeightKg(-1), /cannot be negative/);
});

test("reports keep legacy aggregate Than/KG unrecorded but count detailed Than identity", () => {
  const legacyAggregate = reports.entryTotals([{ productionMode: "quality_total", meter: 500, goodMeter: 500 }]);
  assert.equal(legacyAggregate.than, null);
  assert.equal(legacyAggregate.kg, null);
  const aggregateWithThan = reports.entryTotals([{ productionMode: "quality_total", meter: 500, thanCount: 5, goodMeter: 500 }]);
  assert.equal(aggregateWithThan.than, 5);
  assert.equal(aggregateWithThan.kg, null);
  const detailedLegacy = reports.entryTotals([{ meter: 100, weightKg: 20, goodMeter: 100 }]);
  assert.equal(detailedLegacy.than, 1);
  assert.equal(detailedLegacy.kg, 20);
});
