const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const JournalEntry = require("../models/JournalEntry");
const {
  getTravelCustomerJournalFilter,
  getTravelEffectiveJournalFilter,
  getTravelPartyEffectiveJournalFilter,
  getTravelVendorJournalFilter,
} = require("../services/travel/travelAccountingMetricsService");
const {
  getCustomerJournalScopeFilter,
} = require("../services/customerLedgerCoreService");
const { createPaymentEntry } = require("../utils/paymentService");
const { createReversalEntry } = require("../utils/journalReversal");

const isVisibleWithFilter = (entry, filter) =>
  entry.isDeleted !== true &&
  entry.isReversed !== true &&
  entry.isReversal !== true &&
  entry.sourceType !== filter.sourceType.$ne;

test("Travel effective journal filter hides superseded originals and reversal rows", () => {
  const filter = getTravelEffectiveJournalFilter();
  const invoiceEntries = [
    { id: "original-v1", sourceType: "travel_booking", isReversed: true },
    { id: "reversal-v1", sourceType: "reversal", isReversed: false },
    { id: "original-v2", sourceType: "travel_booking", isReversed: true },
    { id: "reversal-v2", sourceType: "reversal", isReversed: false },
    { id: "latest", sourceType: "travel_booking", isReversed: false },
  ];

  assert.deepEqual(filter, {
    isDeleted: false,
    isReversed: { $ne: true },
    isReversal: { $ne: true },
    sourceType: { $ne: "reversal" },
  });
  assert.deepEqual(
    invoiceEntries.filter((entry) => isVisibleWithFilter(entry, filter)).map((entry) => entry.id),
    ["latest"],
  );
});

test("three voided reposts net to no visible invoice while two legacy-scoped receipts remain", () => {
  const filter = getTravelEffectiveJournalFilter();
  const entries = [
    ...[1, 2, 3].map((version) => ({
      id: `invoice-v${version}`,
      sourceType: "travel_booking",
      originModule: "travel_invoice",
      moduleScope: "trading",
      isReversed: true,
      debit: 16000,
      credit: 0,
    })),
    ...[1, 2, 3].map((version) => ({
      id: `reversal-v${version}`,
      sourceType: "reversal",
      originModule: "travel_invoice",
      moduleScope: "trading",
      isReversal: true,
      debit: 0,
      credit: 16000,
    })),
    ...[12, 13].map((receipt) => ({
      id: `receipt-${receipt}`,
      sourceType: "receive_payment",
      originModule: "travel_receive_payment",
      moduleScope: "trading",
      isReversed: false,
      debit: 0,
      credit: 16000,
    })),
  ];

  const visible = entries.filter((entry) => isVisibleWithFilter(entry, filter));
  assert.deepEqual(visible.map((entry) => entry.id), ["receipt-12", "receipt-13"]);
  assert.equal(visible.reduce((sum, entry) => sum + entry.debit, 0), 0);
  assert.equal(visible.reduce((sum, entry) => sum + entry.credit, 0), 32000);

  const openingBalance = 0;
  const runningBalances = visible.map((entry, index) =>
    visible
      .slice(0, index + 1)
      .reduce((balance, row) => balance + row.debit - row.credit, openingBalance),
  );

  assert.deepEqual(runningBalances, [-16000, -32000]);
  assert.equal(runningBalances.at(-1), -32000);
});

test("deleted and explicit reversal rows are never effective", () => {
  const filter = getTravelEffectiveJournalFilter();
  const entries = [
    { id: "deleted", sourceType: "receive_payment", isDeleted: true },
    { id: "flagged-reversal", sourceType: "manual", isReversal: true },
    { id: "active", sourceType: "receive_payment" },
  ];

  assert.deepEqual(
    entries.filter((entry) => isVisibleWithFilter(entry, filter)).map((entry) => entry.id),
    ["active"],
  );
});

test("Travel Party list and ledger use one effective selector including converted openings and legacy scope", () => {
  const filter = getTravelPartyEffectiveJournalFilter();
  const origins = filter.originModule.$in;

  assert.equal(filter.isDeleted, false);
  assert.deepEqual(filter.isReversed, { $ne: true });
  assert.deepEqual(filter.isReversal, { $ne: true });
  assert.ok(origins.includes("travel_party_opening_balance"));
  assert.ok(origins.includes("travel_customer_opening_balance"));
  assert.ok(origins.includes("travel_vendor_opening_balance"));
  assert.ok(origins.includes("travel_business_receivable_loan_payment"));

  const entries = [
    {
      originModule: "travel_customer_opening_balance",
      sourceType: "travel_adjustment",
      moduleScope: "trading",
      debit: 20000,
      credit: 0,
    },
    {
      originModule: "travel_invoice",
      sourceType: "travel_booking",
      moduleScope: "trading",
      isReversed: true,
      debit: 7500,
      credit: 0,
    },
    {
      originModule: "travel_invoice",
      sourceType: "travel_booking",
      moduleScope: "travel",
      debit: 30000,
      credit: 0,
    },
    {
      originModule: "travel_invoice",
      sourceType: "receive_payment",
      paymentComponentId: "split-receipt-1",
      moduleScope: "travel",
      debit: 0,
      credit: 12000,
    },
    {
      originModule: "travel_invoice",
      sourceType: "receive_payment",
      paymentComponentId: "split-receipt-2",
      moduleScope: "travel",
      debit: 0,
      credit: 8000,
    },
    {
      originModule: "travel_invoice",
      sourceType: "reversal",
      isReversal: true,
      debit: 0,
      credit: 7500,
    },
  ];

  const visible = entries.filter(
    (entry) => origins.includes(entry.originModule) && isVisibleWithFilter(entry, filter),
  );
  const balance = visible.reduce(
    (sum, entry) => sum + entry.debit - entry.credit,
    0,
  );

  assert.equal(balance, 30000);
  assert.ok(visible.some((entry) => entry.moduleScope === "trading"));
  assert.equal(visible.some((entry) => entry.isReversed), false);
  assert.equal(visible.some((entry) => entry.isReversal), false);
});

test("Travel customer and vendor list selectors retain active invoices, split payments and converted openings", () => {
  const customerList = JSON.stringify(getTravelCustomerJournalFilter());
  const customerLedger = JSON.stringify(getCustomerJournalScopeFilter("travel"));
  const vendorListAndLedger = JSON.stringify(getTravelVendorJournalFilter());

  for (const marker of ["travel_booking", "receive_payment"]) {
    assert.match(customerList, new RegExp(marker));
    assert.match(customerLedger, new RegExp(marker));
  }
  assert.match(customerList, /travel_customer_opening_balance/);
  assert.match(customerLedger, /travel_adjustment/);

  for (const marker of [
    "travel_vendor_cost",
    "travel_vendor_opening_balance",
    "pay_bill",
  ]) {
    assert.match(vendorListAndLedger, new RegExp(marker));
  }
});

test("voided latest invoice leaves no visible invoice journal while valid payments remain", () => {
  const filter = getTravelEffectiveJournalFilter();
  const entries = [
    { id: "invoice", sourceType: "travel_booking", isReversed: true },
    { id: "invoice-reversal", sourceType: "reversal", isReversed: false },
    { id: "standalone-payment", sourceType: "receive_payment", isReversed: false },
  ];

  assert.deepEqual(
    entries.filter((entry) => isVisibleWithFilter(entry, filter)).map((entry) => entry.id),
    ["standalone-payment"],
  );
});

test("new Travel payments and reversals keep explicit Travel module scope", async () => {
  const originalJournalSave = JournalEntry.prototype.save;
  JournalEntry.prototype.save = async function saveWithoutDatabase() {
    return this;
  };

  try {
    const userId = new mongoose.Types.ObjectId();
    const payment = await createPaymentEntry({
      userId,
      referenceId: new mongoose.Types.ObjectId(),
      sourceType: "receive_payment",
      originModule: "travel_receive_payment",
      moduleScope: "travel",
      billNo: "fixture-payment",
      accountId: new mongoose.Types.ObjectId(),
      counterPartyAccountId: new mongoose.Types.ObjectId(),
      amount: 16000,
      paymentType: "cash",
      session: {},
    });
    assert.equal(payment.moduleScope, "travel");

    const legacyTravelJournal = {
      _id: new mongoose.Types.ObjectId(),
      sourceType: "travel_booking",
      originModule: "travel_invoice",
      moduleScope: "trading",
      lines: [
        {
          account: new mongoose.Types.ObjectId(),
          type: "debit",
          amount: 16000,
        },
        {
          account: new mongoose.Types.ObjectId(),
          type: "credit",
          amount: 16000,
        },
      ],
      save: async () => legacyTravelJournal,
    };
    const reversal = await createReversalEntry(legacyTravelJournal, userId, {
      moduleScope: "travel",
      originModule: "travel_invoice",
      session: {},
    });

    assert.equal(reversal.moduleScope, "travel");
    assert.equal(reversal.reversalOf.toString(), legacyTravelJournal._id.toString());
    assert.equal(legacyTravelJournal.isReversed, true);
  } finally {
    JournalEntry.prototype.save = originalJournalSave;
  }
});
