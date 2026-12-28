const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
  _test: { buildDashboardAggregation, buildDashboardResponse },
} = require("../controllers/travel/bookings/bookingDashboardController");
const {
  calculateTravelProfitMath,
} = require("../services/travel/travelReportService");

const CARD_FIELDS = [
  "totalBookings",
  "tickets",
  "visaCases",
  "umrahBookings",
  "hotelBookings",
  "upcomingDepartures",
  "netTravelRevenue",
  "received",
  "customerDue",
  "vendorPayable",
  "employeeRecoverable",
  "employeePayable",
  "netProfit",
];

const accountingFixture = {
  totalSales: 1140,
  netTravelRevenue: 1140,
  netTravelCost: 600,
  received: 700,
  refundPaid: 60,
  vendorPayments: 400,
  vendorReturnCashReceived: 40,
  travelExpensePaid: 90,
  travelCashIn: 700,
  travelCashOut: 450,
  netTravelCashMovement: 250,
  customerDue: 440,
  customerCredit: 0,
  totalReceivable: 450,
  receivableDetails: [],
  vendorPayable: 200,
  vendorCredit: 0,
  totalPayable: 230,
  payableDetails: [],
  employeeRecoverable: 10000,
  employeePayable: 30000,
  grossProfit: 540,
  travelExpenses: 90,
  netProfit: 450,
  cashInHand: 100,
  bankBalance: 150,
  cashAccounts: [],
  bankAccounts: [],
};

test("dashboard API contract maps every card including both employee positions", () => {
  const response = buildDashboardResponse({
    req: { user: { accountRole: "owner" } },
    summary: {
      total: [{ count: 2 }],
      upcomingDepartures: [{ count: 1 }],
      pendingVisas: [{ count: 1 }],
      itemCounts: [
        { _id: "air_ticket", count: 2 },
        { _id: "visit_visa", count: 1 },
        { _id: "umrah_package", count: 1 },
        { _id: "hotel", count: 2 },
      ],
    },
    accounting: accountingFixture,
    upcomingBookings: [],
  });

  CARD_FIELDS.forEach((field) => assert.ok(Object.hasOwn(response, field), field));
  assert.equal(response.employeePayable, 30000);
  assert.equal(response.employeeRecoverable, 10000);
  assert.equal(response.totalBookings, 2);
  assert.equal(response.tickets, 2);
  assert.equal(response.hotelBookings, 2);
});

test("operational pipeline excludes draft, quotation and cancelled records before counting", () => {
  const userId = new mongoose.Types.ObjectId();
  const now = new Date("2026-11-28T00:00:00.000Z");
  const next30Days = new Date("2026-12-28T00:00:00.000Z");
  const pipeline = buildDashboardAggregation({ userId, now, next30Days });

  assert.deepEqual(pipeline[0].$match.status.$in, [
    "confirmed",
    "processing",
    "completed",
  ]);
  assert.deepEqual(
    pipeline[1].$facet.upcomingDepartures[0].$match.status.$in,
    ["confirmed", "processing"],
  );
  assert.equal(pipeline[1].$facet.total[0].$count, "count");
  assert.deepEqual(pipeline[1].$facet.itemCounts[0], {
    $unwind: "$bookingItems",
  });
});

test("staff financial values are redacted unless their matching permission exists", () => {
  const response = buildDashboardResponse({
    req: {
      user: {
        accountRole: "staff",
        permissions: ["travel.bookings.view"],
      },
    },
    summary: {},
    accounting: accountingFixture,
    upcomingBookings: [],
  });

  assert.equal(response.received, 700);
  assert.equal(response.customerDue, 440);
  assert.equal(response.vendorPayable, null);
  assert.equal(response.employeePayable, null);
  assert.equal(response.netProfit, null);
});

test("Travel profit definition reconciles adjustments, expenses and asset disposal", () => {
  const result = calculateTravelProfitMath({
    grossSales: 1200,
    discounts: 100,
    grossRefunds: 50,
    customerPenalties: 90,
    originalTravelCost: 700,
    vendorRecoveries: 50,
    vendorReturns: 50,
    travelExpenses: 90,
    assetDisposalGain: 20,
    assetDisposalLoss: 10,
  });

  assert.equal(result.netRevenue, 1140);
  assert.equal(result.netTravelCost, 600);
  assert.equal(result.grossProfit, 550);
  assert.equal(result.netProfit, 460);
});
