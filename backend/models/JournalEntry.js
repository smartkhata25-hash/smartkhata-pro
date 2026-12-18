const mongoose = require("mongoose");

const journalEntrySchema = new mongoose.Schema(
  {
    date: {
      type: Date,
      required: true,
    },
    time: {
      type: String,
      default: "",
    },
    description: {
      type: String,
    },
    note: {
      type: String,
      default: "",
    },

    lines: [
      {
        account: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Account",
          required: true,
        },
        type: {
          type: String,
          enum: ["debit", "credit"],
          required: true,
        },
        amount: {
          type: Number,
          required: true,
          min: 0.01,
        },
        paymentType: {
          type: String,
          enum: ["cash", "online", "cheque"],
        },
      },
    ],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },
    supplierId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Supplier",
      default: null,
    },

    partyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Party",
      default: null,
    },
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employee",
      default: null,
    },
    billNo: {
      type: String,
      default: "",
      trim: true,
    },

    sourceType: {
      type: String,
      enum: [
        "opening_balance",

        "sale_invoice",
        "opening_sale_invoice",

        "refund_invoice",
        "opening_refund_invoice",

        "purchase_invoice",
        "opening_purchase_invoice",
        "purchase_discount",
        "purchase_return",
        "opening_purchase_return",

        "receive_payment",
        "pay_bill",
        "purchase_payment",
        "refund_payment",
        "purchase_return_payment",
        "sale_discount",
        "receive_payment_discount",

        "payment",
        "adjustment",
        "account_transfer",
        "owner_money_in",
        "owner_money_out",
        "manual",
        "expense",
        "reversal",

        "travel_booking",
        "travel_customer_advance",
        "travel_vendor_cost",
        "travel_vendor_advance",
        "travel_vendor_return",
        "travel_commission",
        "travel_refund",
        "travel_adjustment",
        "business_asset_purchase",
        "business_asset_sale",
        "installments_customer_receipt",
        "installments_customer_advance",
        "installments_supplier_payment",
        "installments_savings_payout",
        "installments_advance_allocation",
      ],
      default: "manual",
    },

    originModule: {
      type: String,
      default: "",
    },

    moduleScope: {
      type: String,
      enum: ["trading", "travel", "weaving", "installments", "both"],
      default: "trading",
      index: true,
    },

    attachmentUrl: {
      type: String,
      default: "",
    },
    attachmentType: {
      type: String,
      default: "",
    },
    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      refPath: "invoiceModel",
      default: null,
    },
    invoiceModel: {
      type: String,
      default: null,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    referenceId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    paymentComponentId: {
      type: String,
      trim: true,
      default: null,
      index: true,
    },
    idempotencyKey: { type: String, trim: true, default: null },
    offlinePostingRule: { type: String },
    isReversed: {
      type: Boolean,
      default: false,
    },
    reversalOf: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "JournalEntry",
      default: null,
    },
    isReversal: {
      type: Boolean,
      default: false,
    },
    accounts: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Account",
      },
    ],
  },
  {
    timestamps: true,
  },
);

// Ensure journal has at least 2 lines
journalEntrySchema.pre("validate", function (next) {
  if (!this.lines || this.lines.length < 2) {
    return next(new Error("Journal entry must contain at least two lines."));
  }
  next();
});

// Double Entry Accounting Validation
journalEntrySchema.pre("save", function (next) {
  let totalDebit = 0;
  let totalCredit = 0;
  const useMinorUnits = Boolean(this.offlinePostingRule);

  for (const line of this.lines) {
    const amount = useMinorUnits ? Math.round(line.amount * 100) : line.amount;
    if (line.type === "debit") totalDebit += amount;
    if (line.type === "credit") totalCredit += amount;
  }

  if (totalDebit !== totalCredit) {
    return next(
      new Error(
        `Journal entry not balanced: Debit (${totalDebit}) ≠ Credit (${totalCredit})`,
      ),
    );
  }

  next();
});

// Auto trim safety
journalEntrySchema.pre("save", function (next) {
  const accountIds = this.lines.map((l) => l.account);
  this.accounts = [...new Set(accountIds)];

  // trim text fields
  if (this.description) this.description = this.description.trim();
  if (this.note) this.note = this.note.trim();
  if (this.billNo) this.billNo = this.billNo.trim();

  next();
});

// 🔹 Performance Indexes
journalEntrySchema.index({
  createdBy: 1,
  accounts: 1,
  isDeleted: 1,
});

journalEntrySchema.index({
  createdBy: 1,
  accounts: 1,
  isDeleted: 1,
  date: 1,
});

journalEntrySchema.index({ createdBy: 1, isDeleted: 1 });
journalEntrySchema.index({ createdBy: 1, moduleScope: 1, isDeleted: 1 });
journalEntrySchema.index({
  createdBy: 1,
  "lines.account": 1,
  isDeleted: 1,
});
journalEntrySchema.index({ sourceType: 1 });
journalEntrySchema.index(
  { createdBy: 1, moduleScope: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } },
);

// Customer Ledger queries
journalEntrySchema.index({
  createdBy: 1,
  customerId: 1,
  isDeleted: 1,
  date: 1,
});

// Supplier Ledger queries
journalEntrySchema.index({
  createdBy: 1,
  supplierId: 1,
  isDeleted: 1,
  date: 1,
});

// Party Ledger queries
journalEntrySchema.index({
  createdBy: 1,
  partyId: 1,
  isDeleted: 1,
  date: 1,
});

// Employee Ledger queries
journalEntrySchema.index({
  createdBy: 1,
  employeeId: 1,
  isDeleted: 1,
  date: 1,
});
// Sorting optimization
journalEntrySchema.index({
  createdBy: 1,
  date: 1,
  time: 1,
});

// Source lookup
journalEntrySchema.index({
  invoiceId: 1,
});

module.exports = mongoose.model("JournalEntry", journalEntrySchema);
