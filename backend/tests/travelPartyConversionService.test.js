const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
  assertTravelOnlyScope,
  getConvertedPartyBalance,
  replaceVendorReferences,
} = require("../services/travel/travelPartyConversionService");

test("customer and vendor balances keep the correct Party direction", () => {
  assert.equal(getConvertedPartyBalance("customer", 125.5), 125.5);
  assert.equal(getConvertedPartyBalance("customer", -40), -40);
  assert.equal(getConvertedPartyBalance("customer", 0), 0);
  assert.equal(getConvertedPartyBalance("vendor", 125.5), -125.5);
  assert.equal(getConvertedPartyBalance("vendor", -40), 40);
  assert.equal(getConvertedPartyBalance("vendor", 0), 0);
});

test("shared source or account scope is blocked", () => {
  assert.doesNotThrow(() => assertTravelOnlyScope("travel", "travel"));
  assert.throws(
    () => assertTravelOnlyScope("both", "travel"),
    (error) => error.code === "SHARED_RECORD_CONVERSION_BLOCKED",
  );
  assert.throws(
    () => assertTravelOnlyScope("travel", "both"),
    (error) => error.code === "SHARED_RECORD_CONVERSION_BLOCKED",
  );
});

test("all nested vendor references are relinked without changing unrelated vendors", () => {
  const sourceId = "64b000000000000000000001";
  const partyId = "64b000000000000000000099";
  const otherId = "64b000000000000000000002";
  const input = {
    vendorId: sourceId,
    nested: [
      { vendorId: sourceId, amount: 10 },
      { vendorId: otherId, amount: 20 },
      { deeper: { vendorId: sourceId } },
    ],
  };

  const output = replaceVendorReferences(input, sourceId, partyId);
  assert.equal(output.vendorId, null);
  assert.equal(String(output.vendorPartyId), partyId);
  assert.equal(output.vendorType, "party");
  assert.equal(output.nested[0].vendorId, null);
  assert.equal(output.nested[0].vendorType, "party");
  assert.equal(output.nested[1].vendorId, otherId);
  assert.equal(output.nested[2].deeper.vendorId, null);
  assert.equal(input.vendorId, sourceId);
});

test("relinking preserves BSON ids and dates in the historical document", () => {
  const sourceId = new mongoose.Types.ObjectId();
  const partyId = new mongoose.Types.ObjectId();
  const unrelatedId = new mongoose.Types.ObjectId();
  const createdAt = new Date("2025-01-02T00:00:00.000Z");
  const output = replaceVendorReferences(
    { vendorId: sourceId, unrelatedId, createdAt },
    sourceId,
    partyId,
  );

  assert.equal(output.vendorId, null);
  assert.equal(output.vendorPartyId, partyId);
  assert.equal(output.unrelatedId, unrelatedId);
  assert.equal(output.createdAt, createdAt);
});
