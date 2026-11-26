const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const PayBill = require("../models/PayBill");
const ReceivePayment = require("../models/ReceivePayment");

const {
  ADJUSTMENT_TYPES,
  TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES,
  buildTravelAdjustmentLines,
  calculateTravelPaymentAdjustment,
} = require("../services/travel/travelPaymentAdjustmentService");
const {
  calculateTravelInvoiceTotals,
} = require("../services/travel/travelBookingService");

test("receive additional charges: cash 35, balance reduction 30", () => {
  assert.deepEqual(
    calculateTravelPaymentAdjustment({
      direction: "receive",
      amount: 30000,
      adjustmentType: ADJUSTMENT_TYPES.ADDITIONAL_CHARGES,
      adjustmentAmount: 5000,
    }),
    {
      adjustmentType: "additional_charges",
      adjustmentAmount: 5000,
      principalAmount: 30000,
      actualCashAmount: 35000,
      balanceAdjustmentAmount: 30000,
    },
  );
});

test("receive discount: cash 30, balance reduction 35", () => {
  const result = calculateTravelPaymentAdjustment({
    direction: "receive",
    amount: 30000,
    adjustmentType: "discount",
    adjustmentAmount: 5000,
  });
  assert.equal(result.actualCashAmount, 30000);
  assert.equal(result.balanceAdjustmentAmount, 35000);
});

test("vendor additional charges: cash 35, payable reduction 30", () => {
  const result = calculateTravelPaymentAdjustment({
    direction: "vendor",
    amount: 30000,
    adjustmentType: "additional_charges",
    adjustmentAmount: 5000,
  });
  assert.equal(result.actualCashAmount, 35000);
  assert.equal(result.balanceAdjustmentAmount, 30000);
});

test("vendor discount: cash 30, payable reduction 35", () => {
  const result = calculateTravelPaymentAdjustment({
    direction: "vendor",
    amount: 30000,
    adjustmentType: "discount",
    adjustmentAmount: 5000,
  });
  assert.equal(result.actualCashAmount, 30000);
  assert.equal(result.balanceAdjustmentAmount, 35000);
});

test("normal and standalone additional-charge payments remain valid", () => {
  const normal = calculateTravelPaymentAdjustment({
    direction: "receive",
    amount: 1000,
    adjustmentType: "none",
  });
  assert.equal(normal.actualCashAmount, 1000);
  assert.equal(normal.balanceAdjustmentAmount, 1000);

  const standalone = calculateTravelPaymentAdjustment({
    direction: "receive",
    amount: 0,
    adjustmentType: "additional_charges",
    adjustmentAmount: 500,
  });
  assert.equal(standalone.actualCashAmount, 500);
  assert.equal(standalone.balanceAdjustmentAmount, 0);
});

test("adjustment journals are balanced and use the required accounting direction", () => {
  const counterparty = new mongoose.Types.ObjectId();
  const adjustment = new mongoose.Types.ObjectId();
  const cases = [
    ["receive", "additional_charges", "debit", "credit"],
    ["receive", "discount", "credit", "debit"],
    ["vendor", "additional_charges", "credit", "debit"],
    ["vendor", "discount", "debit", "credit"],
  ];

  cases.forEach(([direction, type, counterpartyType, adjustmentType]) => {
    const lines = buildTravelAdjustmentLines({
      direction,
      adjustmentType: type,
      adjustmentAmount: 500,
      counterPartyAccountId: counterparty,
      adjustmentAccountId: adjustment,
    });
    assert.equal(lines.reduce((sum, line) => sum + (line.type === "debit" ? line.amount : -line.amount), 0), 0);
    assert.equal(lines.find((line) => String(line.account) === String(counterparty)).type, counterpartyType);
    assert.equal(lines.find((line) => String(line.account) === String(adjustment)).type, adjustmentType);
  });
});

test("invoice additional charges are counted once and increase profit", () => {
  const totals = calculateTravelInvoiceTotals({
    serviceSellingTotal: 100000,
    additionalCharges: 5000,
    costTotal: 90000,
  });
  assert.equal(totals.serviceSellingTotal, 100000);
  assert.equal(totals.sellingTotal, 105000);
  assert.equal(totals.netSale, 105000);
  assert.equal(totals.grossProfit, 15000);

  const legacy = calculateTravelInvoiceTotals({ serviceSellingTotal: 100000, costTotal: 90000 });
  assert.equal(legacy.additionalCharges, 0);
  assert.equal(legacy.sellingTotal, 100000);
});

test("payment reversal configuration includes both cash and adjustment journals", () => {
  assert.deepEqual(TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES.receive, [
    "receive_payment",
    "travel_receive_payment_adjustment",
  ]);
  assert.deepEqual(TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES.vendor, [
    "pay_bill",
    "travel_vendor_payment_adjustment",
  ]);
});

test("zero principal is schema-valid only for standalone Travel additional charges", () => {
  const travelReceive = new ReceivePayment({
    amount: 0,
    adjustmentType: "additional_charges",
    adjustmentAmount: 500,
    originModule: "travel_receive_payment",
  });
  const tradingReceive = new ReceivePayment({
    amount: 0,
    adjustmentType: "none",
    originModule: "trading",
  });
  const travelVendor = new PayBill({
    amount: 0,
    adjustmentType: "additional_charges",
    adjustmentAmount: 500,
    originModule: "travel_vendor_payment",
  });
  const tradingVendor = new PayBill({
    amount: 0,
    adjustmentType: "none",
    originModule: "trading",
  });

  assert.equal(travelReceive.validateSync()?.errors?.amount, undefined);
  assert.ok(tradingReceive.validateSync()?.errors?.amount);
  assert.equal(travelVendor.validateSync()?.errors?.amount, undefined);
  assert.ok(tradingVendor.validateSync()?.errors?.amount);
});
