const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const TravelBooking = require("../models/TravelBooking");
const { buildPaymentLines } = require("../utils/paymentService");
const { hasAccountingChanges } = require("../services/travel/travelInvoiceAccountingService");
const {
  removeTravelBookingPaymentComponent,
} = require("../services/travel/travelPaymentComponentService");

const accountIds = [0, 1, 2, 3, 4].map(() => new mongoose.Types.ObjectId());

test("split customer and same-vendor payment rows keep stable unique component identities", () => {
  const ownerId = new mongoose.Types.ObjectId();
  const booking = new TravelBooking({
    userId: ownerId,
    createdBy: ownerId,
    bookingNumber: "TRV-SPLIT-1",
    customerPayments: [
      { receivedAmount: 20000, paymentType: "online", accountId: accountIds[0] },
      { receivedAmount: 30000, paymentType: "online", accountId: accountIds[1] },
      { receivedAmount: 20000, paymentType: "cash", accountId: accountIds[2] },
    ],
    vendorPayments: [
      { vendorId: accountIds[4], paidAmount: 25000, paymentType: "online", accountId: accountIds[0] },
      { vendorId: accountIds[4], paidAmount: 20000, paymentType: "online", accountId: accountIds[1] },
      { vendorId: accountIds[4], paidAmount: 10000, paymentType: "cash", accountId: accountIds[2] },
    ],
  });

  assert.equal(booking.validateSync(), undefined);
  assert.equal(new Set(booking.customerPayments.map((row) => row.componentId)).size, 3);
  assert.equal(new Set(booking.vendorPayments.map((row) => row.componentId)).size, 3);
  assert.equal(booking.customerPayments.reduce((sum, row) => sum + row.receivedAmount, 0), 70000);
  assert.equal(booking.vendorPayments.reduce((sum, row) => sum + row.paidAmount, 0), 55000);
});

test("every split receipt and vendor payment produces balanced lines in the correct direction", () => {
  const customerAccount = accountIds[3];
  const vendorAccount = accountIds[4];
  const receiptAmounts = [20000, 30000, 20000];
  const vendorAmounts = [25000, 20000, 10000];

  receiptAmounts.forEach((amount, index) => {
    const lines = buildPaymentLines({
      sourceType: "receive_payment",
      accountId: accountIds[index],
      counterPartyAccountId: customerAccount,
      amount,
      paymentType: index === 2 ? "cash" : "online",
    });
    assert.deepEqual(lines.map((line) => line.type), ["debit", "credit"]);
    assert.equal(String(lines[0].account), String(accountIds[index]));
    assert.equal(String(lines[1].account), String(customerAccount));
    assert.equal(
      lines.reduce(
        (sum, line) => sum + (line.type === "debit" ? line.amount : -line.amount),
        0,
      ),
      0,
    );
  });

  vendorAmounts.forEach((amount, index) => {
    const lines = buildPaymentLines({
      sourceType: "pay_bill",
      accountId: accountIds[index],
      counterPartyAccountId: vendorAccount,
      amount,
      paymentType: index === 2 ? "cash" : "online",
    });
    assert.deepEqual(lines.map((line) => line.type), ["debit", "credit"]);
    assert.equal(String(lines[0].account), String(vendorAccount));
    assert.equal(String(lines[1].account), String(accountIds[index]));
    assert.equal(
      lines.reduce(
        (sum, line) => sum + (line.type === "debit" ? line.amount : -line.amount),
        0,
      ),
      0,
    );
  });
});

test("editing or removing one component is detected as a financial repost while legacy scalar invoices remain valid", () => {
  const original = {
    invoiceDate: new Date("2026-11-01T00:00:00.000Z"),
    customerId: String(accountIds[3]),
    sellingTotal: 70000,
    netSale: 70000,
    receivedAmount: 70000,
    customerPayments: [
      { componentId: "receipt-a", receivedAmount: 20000, paymentType: "online", accountId: String(accountIds[0]) },
      { componentId: "receipt-b", receivedAmount: 50000, paymentType: "cash", accountId: String(accountIds[2]) },
    ],
    vendorPaidTotal: 0,
    bookingItems: [],
  };
  const updated = structuredClone(original);
  updated.customerPayments[0].receivedAmount = 15000;
  updated.receivedAmount = 65000;
  assert.equal(hasAccountingChanges(original, updated), true);

  const removed = structuredClone(original);
  removed.customerPayments.splice(0, 1);
  removed.receivedAmount = 50000;
  assert.equal(hasAccountingChanges(original, removed), true);

  const ownerId = new mongoose.Types.ObjectId();
  const legacy = new TravelBooking({
    userId: ownerId,
    createdBy: ownerId,
    bookingNumber: "TRV-LEGACY-1",
    receivedAmount: 1000,
    paymentType: "cash",
    accountId: accountIds[0],
  });
  assert.equal(legacy.validateSync(), undefined);
  assert.equal(legacy.customerPayments, undefined);
});

test("invoice-linked deletion removes only the exact split component and blocks ambiguous identities", () => {
  const customerJournalA = new mongoose.Types.ObjectId();
  const customerJournalB = new mongoose.Types.ObjectId();
  const vendorJournalA = new mongoose.Types.ObjectId();
  const vendorJournalB = new mongoose.Types.ObjectId();
  const booking = {
    customerPayments: [
      { componentId: "customer-a", journalEntryId: customerJournalA, receivedAmount: 20000 },
      { componentId: "customer-b", journalEntryId: customerJournalB, receivedAmount: 30000 },
    ],
    receivedAmount: 50000,
    vendorPayments: [
      { componentId: "vendor-a", journalEntryId: vendorJournalA, paidAmount: 12000 },
      { componentId: "vendor-b", journalEntryId: vendorJournalB, paidAmount: 8000 },
    ],
    vendorPaymentJournalEntryIds: [vendorJournalA, vendorJournalB],
    vendorPaidTotal: 20000,
  };

  assert.equal(
    removeTravelBookingPaymentComponent(booking, {
      _id: customerJournalA,
      sourceType: "receive_payment",
      paymentComponentId: "customer-a",
    }),
    "customer payment",
  );
  assert.deepEqual(booking.customerPayments.map((row) => row.componentId), ["customer-b"]);
  assert.equal(booking.receivedAmount, 30000);

  assert.equal(
    removeTravelBookingPaymentComponent(booking, {
      _id: vendorJournalB,
      sourceType: "pay_bill",
      paymentComponentId: "vendor-b",
    }),
    "vendor payment",
  );
  assert.deepEqual(booking.vendorPayments.map((row) => row.componentId), ["vendor-a"]);
  assert.equal(booking.vendorPaidTotal, 12000);

  assert.throws(
    () =>
      removeTravelBookingPaymentComponent(booking, {
        _id: customerJournalB,
        sourceType: "receive_payment",
        paymentComponentId: "missing-component",
      }),
    (error) => error.statusCode === 409 && /cannot be resolved safely/.test(error.message),
  );

  const legacy = {
    paymentJournalEntryId: customerJournalB,
    receivedAmount: 5000,
    paymentType: "cash",
    accountId: accountIds[0],
  };
  assert.equal(
    removeTravelBookingPaymentComponent(legacy, {
      _id: customerJournalB,
      sourceType: "receive_payment",
    }),
    "customer payment",
  );
  assert.equal(legacy.receivedAmount, 0);
  assert.equal(legacy.accountId, null);
});
