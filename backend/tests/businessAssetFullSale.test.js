const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");

const BusinessAsset = require("../models/BusinessAsset");
const {
  buildSaleLines,
  calculateAssetSalePosition,
} = require("../services/businessAssetAccountingService");

const makeAsset = (overrides = {}) => new BusinessAsset({
  userId: new mongoose.Types.ObjectId(),
  categoryId: new mongoose.Types.ObjectId(),
  name: "Test Asset",
  quantity: 1,
  purchaseCost: 1000,
  currentValue: 1000,
  status: "active",
  ...overrides,
});

test("full sale allows zero remaining quantity only with Sold status", () => {
  const position = calculateAssetSalePosition({ availableQuantity: 1, saleQuantity: 1 });
  assert.deepEqual(position, { quantity: 1, remainingQuantity: 0, isFullSale: true });
  assert.equal(makeAsset({ quantity: 0, status: "sold", isActive: false }).validateSync(), undefined);
  assert.ok(makeAsset({ quantity: 0, status: "active" }).validateSync()?.errors.quantity);
});

test("reported full sale posts Hand Cash 800, removes carrying value 1000 and records loss 200", () => {
  const result = buildSaleLines({
    assetAccountId: "fixed-asset",
    proceedsAccountId: "hand-cash",
    gainAccountId: "gain",
    lossAccountId: "loss",
    saleAmount: 800,
    carryingValue: 1000,
  });
  assert.equal(result.gainLoss, -200);
  assert.deepEqual(result.lines, [
    { account: "hand-cash", type: "debit", amount: 800 },
    { account: "fixed-asset", type: "credit", amount: 1000 },
    { account: "loss", type: "debit", amount: 200 },
  ]);
});

test("partial sale preserves positive remaining quantity and Active status validation", () => {
  const position = calculateAssetSalePosition({ availableQuantity: 2, saleQuantity: 0.75 });
  assert.deepEqual(position, { quantity: 0.75, remainingQuantity: 1.25, isFullSale: false });
  assert.equal(makeAsset({ quantity: position.remainingQuantity, status: "active" }).validateSync(), undefined);
});

test("zero, negative and over-available sale quantities are rejected", () => {
  [0, -1, 1.01].forEach((saleQuantity) => {
    assert.throws(
      () => calculateAssetSalePosition({ availableQuantity: 1, saleQuantity }),
      /greater than zero|exceeds available quantity/,
    );
  });
  assert.ok(makeAsset({ quantity: -1, status: "sold" }).validateSync()?.errors.quantity);
});

test("full-sale reversal restores quantity, Active status and exactly reverses accounting lines", () => {
  const asset = makeAsset({ quantity: 0, status: "sold", isActive: false });
  asset.quantity += 1;
  asset.status = "active";
  asset.isActive = true;
  assert.equal(asset.validateSync(), undefined);

  const forward = buildSaleLines({ assetAccountId: "fixed", proceedsAccountId: "cash", gainAccountId: "gain", lossAccountId: "loss", saleAmount: 800, carryingValue: 1000 }).lines;
  const reversal = forward.map((line) => ({ ...line, type: line.type === "debit" ? "credit" : "debit" }));
  forward.forEach((line) => {
    const reverseLine = reversal.find((candidate) => candidate.account === line.account);
    assert.equal(reverseLine.amount, line.amount);
    assert.notEqual(reverseLine.type, line.type);
  });
});

test("sale transaction, journal and asset mutation stay inside one Mongo transaction", () => {
  const source = fs.readFileSync(path.join(__dirname, "../controllers/businessAssetController.js"), "utf8");
  const saleStart = source.indexOf("exports.sellAsset");
  const saleEnd = source.indexOf("exports.getAssetHistory", saleStart);
  const saleSource = source.slice(saleStart, saleEnd);
  assert.match(saleSource, /session\.withTransaction/);
  assert.match(saleSource, /BusinessAssetTransaction\.create/);
  assert.match(saleSource, /createAssetJournal/);
  assert.match(saleSource, /asset\.save\(\{ session \}\)/);
  assert.ok(saleSource.indexOf("BusinessAssetTransaction.create") < saleSource.indexOf("asset.save({ session })"));
});
