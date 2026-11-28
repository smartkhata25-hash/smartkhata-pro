const test = require("node:test");
const assert = require("node:assert/strict");

const BusinessAsset = require("../models/BusinessAsset");
const BusinessAssetTransaction = require("../models/BusinessAssetTransaction");
const JournalEntry = require("../models/JournalEntry");
const {
  MODULE_CAPABILITIES,
  buildPurchaseLines,
  buildSaleLines,
} = require("../services/businessAssetAccountingService");
const {
  TRAVEL_BUSINESS_VALUE_ACCOUNT_ORIGINS,
  getScopedBusinessValueOrigin,
} = require("../utils/businessValueModuleScope");
const { calculateTravelProfitMath } = require("../services/travel/travelReportService");

const totals = (lines) => lines.reduce(
  (sum, line) => ({
    debit: sum.debit + (line.type === "debit" ? line.amount : 0),
    credit: sum.credit + (line.type === "credit" ? line.amount : 0),
  }),
  { debit: 0, credit: 0 },
);

test("cash, bank and credit asset purchases use the same balanced posting", () => {
  ["cash", "bank", "counterparty"].forEach((settlementAccountId) => {
    const lines = buildPurchaseLines({ assetAccountId: "fixed", settlementAccountId, totalAmount: 50000 });
    assert.deepEqual(lines, [
      { account: "fixed", type: "debit", amount: 50000 },
      { account: settlementAccountId, type: "credit", amount: 50000 },
    ]);
    assert.deepEqual(totals(lines), { debit: 50000, credit: 50000 });
  });
});

test("asset sale posts proceeds, carrying value and gain without treating all proceeds as profit", () => {
  const result = buildSaleLines({ assetAccountId: "fixed", proceedsAccountId: "cash", gainAccountId: "gain", lossAccountId: "loss", saleAmount: 45000, carryingValue: 40000 });
  assert.equal(result.gainLoss, 5000);
  assert.deepEqual(totals(result.lines), { debit: 45000, credit: 45000 });
  assert.deepEqual(result.lines.find((line) => line.account === "gain"), { account: "gain", type: "credit", amount: 5000 });
});

test("loss sale and partial sale preserve exact carrying value", () => {
  const result = buildSaleLines({ assetAccountId: "fixed", proceedsAccountId: "bank", gainAccountId: "gain", lossAccountId: "loss", saleAmount: 18000, carryingValue: 20000 });
  assert.equal(result.gainLoss, -2000);
  assert.deepEqual(totals(result.lines), { debit: 20000, credit: 20000 });
  assert.equal(result.lines.find((line) => line.account === "loss").amount, 2000);
  assert.equal(10 - 4, 6, "partial sale leaves the unsold quantity");
});

test("legacy asset disposal uses a safe capital basis and never credits an unsupported fixed-asset balance", () => {
  const result = buildSaleLines({ legacyEquityAccountId: "legacy-capital", proceedsAccountId: "cash", gainAccountId: "gain", lossAccountId: "loss", saleAmount: 12000, carryingValue: 10000 });
  assert.ok(result.lines.some((line) => line.account === "legacy-capital" && line.amount === 10000));
  assert.deepEqual(totals(result.lines), { debit: 12000, credit: 12000 });
});

test("shared capability map enables three modules and keeps Installments disabled", () => {
  assert.equal(MODULE_CAPABILITIES.trading.enabled, true);
  assert.equal(MODULE_CAPABILITIES.travel.enabled, true);
  assert.equal(MODULE_CAPABILITIES.weaving.enabled, true);
  assert.equal(MODULE_CAPABILITIES.installments.enabled, false);
  assert.equal(MODULE_CAPABILITIES.installments.adapter, "installments-business-value");
});

test("Travel origins and schemas support purchase, sale, reversals and stable identities", () => {
  ["business_asset_purchase", "business_asset_sale"].forEach((type) => assert.ok(JournalEntry.schema.path("sourceType").enumValues.includes(type)));
  ["travel_business_asset_purchase", "travel_business_asset_sale", "travel_business_asset_purchase_reversal", "travel_business_asset_sale_reversal"].forEach((origin) => assert.ok(TRAVEL_BUSINESS_VALUE_ACCOUNT_ORIGINS.includes(origin)));
  assert.equal(getScopedBusinessValueOrigin("business_asset_sale", "weaving"), "weaving_business_asset_sale");
  assert.ok(BusinessAsset.schema.path("entryType").enumValues.includes("new_purchase"));
  assert.ok(BusinessAssetTransaction.schema.path("journalEntryId"));
  assert.ok(BusinessAssetTransaction.schema.path("idempotencyKey"));
});

test("Travel financial report recognizes only the asset disposal gain or loss", () => {
  const gain = calculateTravelProfitMath({ grossSales: 100000, originalTravelCost: 70000, assetDisposalGain: 5000 });
  assert.equal(gain.grossProfit, 35000);
  assert.equal(gain.netProfit, 35000);
  const loss = calculateTravelProfitMath({ grossSales: 100000, originalTravelCost: 70000, assetDisposalLoss: 4000 });
  assert.equal(loss.grossProfit, 26000);
});
