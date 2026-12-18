const mongoose = require("mongoose");

const payBillSchema = new mongoose.Schema(
  {
    supplier: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Supplier",
      default: null,
    },

    partyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Party",
      default: null,
    },
    date: {
      type: String,
      required: true,
    },
    time: {
      type: String,
      default: "",
    },
    amount: {
      type: Number,
      required: true,
      validate: {
        validator(value) {
          return (
            Number(value) > 0 ||
            (Number(value) === 0 &&
              this.originModule === "travel_vendor_payment" &&
              this.adjustmentType === "additional_charges" &&
              Number(this.adjustmentAmount) > 0)
          );
        },
        message: "Payment amount must be greater than zero",
      },
    },

    adjustmentType: {
      type: String,
      enum: ["none", "discount", "additional_charges"],
      default: "none",
    },
    adjustmentAmount: { type: Number, default: 0, min: 0 },
    actualCashAmount: { type: Number, default: 0, min: 0 },
    balanceAdjustmentAmount: { type: Number, default: 0, min: 0 },
    notes: { type: String, default: "", trim: true },
    reference: { type: String, default: "", trim: true },

    discountAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    finalAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    paymentType: {
      type: String,
      enum: ["cash", "online", "cheque"],
      required: true,
    },

    billNo: {
      type: String,
      default: "",
    },
    createRequestHash: { type: String, select: false },

    account: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      required: false,
    },
    description: {
      type: String,
      default: "",
    },
    originModule: {
      type: String,
      default: "",
      trim: true,
    },
    attachments: [
      {
        key: {
          type: String,
          default: "",
        },

        type: {
          type: String,
          default: "",
        },

        size: {
          type: Number,
          default: 0,
        },

        originalName: {
          type: String,
          default: "",
        },
      },
    ],

    attachment: {
      type: String,
      default: "",
    },
    journalEntryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "JournalEntry",
      default: null,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    deleteReason: {
      type: String,
      trim: true,
      default: "",
    },
    isReversed: {
      type: Boolean,
      default: false,
    },
    reversedAt: {
      type: Date,
      default: null,
    },
    reversedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reversalJournalEntryIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "JournalEntry",
      },
    ],
  },
  {
    timestamps: true,
  },
);

payBillSchema.index({
  userId: 1,
  isDeleted: 1,
  createdAt: -1,
});

payBillSchema.index({
  userId: 1,
  isDeleted: 1,
  date: -1,
});

payBillSchema.index({
  userId: 1,
  isDeleted: 1,
  supplier: 1,
  createdAt: -1,
});

payBillSchema.index({
  userId: 1,
  isDeleted: 1,
  partyId: 1,
  createdAt: -1,
});

payBillSchema.index({
  userId: 1,
  billNo: 1,
});

payBillSchema.index({
  userId: 1,
  originModule: 1,
  isDeleted: 1,
});

module.exports = mongoose.model("PayBill", payBillSchema);
