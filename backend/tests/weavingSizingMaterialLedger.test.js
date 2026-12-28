const test = require("node:test");
const assert = require("node:assert/strict");

const {
  _test: {
    buildMaterialLedgerRows,
    validateSizingOutgoingAvailability,
  },
} = require("../services/weaving/weavingSizingService");
const { lbsFromKg } = require("../services/weaving/weavingOperationsUtils");

const identity = {
  sizingPartyId: { _id: "sizing-1", name: "Sizer" },
  yarnId: { _id: "yarn-1", name: "20/1 Cotton" },
  ownershipType: "party",
  ownerPartyId: { _id: "owner-1", name: "Owner A" },
};

test("date-filtered ledger carries prior movements into opening and running balances", () => {
  const rows = buildMaterialLedgerRows(
    [
      { ...identity, _id: "1", date: "2026-01-01", movementType: "sizing_issue", quantityKg: 10, packageQty: 2, smallCones: 10, largeCones: 0 },
      { ...identity, _id: "2", date: "2026-01-05", movementType: "sizing_receipt", quantityKg: 4, packageQty: 0, smallCones: 0, largeCones: 0 },
      { ...identity, _id: "3", date: "2026-01-06", movementType: "sizing_return", quantityKg: 1, packageQty: 1, smallCones: 5, largeCones: 0 },
    ],
    { from: "2026-01-05", to: "2026-01-06" },
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].balanceKg, 6);
  assert.equal(rows[0].balanceLbs, lbsFromKg(6));
  assert.equal(rows[1].balanceKg, 5);
  assert.equal(rows[1].balancePackages, 1);
  assert.equal(rows[1].balanceSmallCones, 5);
  assert.equal(rows[1].outLbs, lbsFromKg(1));
});

test("running balances remain separate for every owner identity", () => {
  const rows = buildMaterialLedgerRows([
    { ...identity, date: "2026-01-01", movementType: "sizing_issue", quantityKg: 10 },
    { ...identity, ownerPartyId: { _id: "owner-2" }, date: "2026-01-01", movementType: "sizing_issue", quantityKg: 7 },
    { ...identity, date: "2026-01-02", movementType: "sizing_return", quantityKg: 2 },
  ]);

  assert.equal(rows[1].balanceKg, 7);
  assert.equal(rows[2].balanceKg, 8);
  assert.notEqual(rows[0].stockIdentity, rows[1].stockIdentity);
});

test("new and edited returns cannot exceed matching KG, package or cone stock", () => {
  const available = { kg: 10, packages: 2, small: 5, large: 3 };

  assert.doesNotThrow(() =>
    validateSizingOutgoingAvailability(
      available,
      { kg: 10, packages: 2, small: 5, large: 3 },
    ),
  );
  assert.throws(
    () => validateSizingOutgoingAvailability(available, { kg: 10.1 }),
    /Insufficient matching Sizing stock/,
  );
  assert.throws(
    () => validateSizingOutgoingAvailability(available, { kg: 1, small: 6 }),
    /5 small cones/,
  );
  assert.doesNotThrow(() =>
    validateSizingOutgoingAvailability(
      available,
      { kg: 12, packages: 3 },
      { kg: 2, packages: 1 },
    ),
  );
});
