const mongoose = require("mongoose");

const PurchaseReturnItemSchema = new mongoose.Schema({
  postedProduct: { name: String, unit: String, description: String },
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Product",
    required: true,
  },
  quantity: {
    type: Number,
    required: true,
    min: 0.01,
  },
  price: {
    type: Number,
    default: 0,
  },
  total: {
    type: Number,
    default: 0,
  },
});

const PurchaseReturnSchema = new mongoose.Schema(
  {
    originalInvoiceNumber: { type: String, immutable: true },
    originalSupplierReference: { type: String, immutable: true },
    billNo: {
      type: String,
      required: true,
      trim: true,
    },

    returnDate: {
      type: Date,
      required: true,
    },

    returnTime: {
      type: String,
      default: "",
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

    supplierName: {
      type: String,
      required: true,
      trim: true,
    },

    supplierPhone: {
      type: String,
      default: "",
    },
    originalInvoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PurchaseInvoice",
      required: false, // 🔥 Invoice se link karne ke liye
    },
    accountingRuleVersion: String,
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    paidAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    paymentType: {
      type: String,
      enum: ["cash", "bank", "cheque", "online", ""],
      default: "",
    },

    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      default: null,
    },

    notes: {
      type: String,
      default: "",
    },

    items: [PurchaseReturnItemSchema],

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

    attachmentUrl: {
      type: String,
      default: "",
    },

    attachmentType: {
      type: String,
      default: "",
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    isOpening: {
      type: Boolean,
      default: false,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  },
);

PurchaseReturnSchema.index({ createdBy: 1, returnDate: 1 });
PurchaseReturnSchema.index({ createdBy: 1, supplierId: 1 });
PurchaseReturnSchema.index({
  createdBy: 1,
  partyId: 1,
});
PurchaseReturnSchema.index({ billNo: 1 });
PurchaseReturnSchema.index({ createdBy: 1, isDeleted: 1 });

// ✅ Purchase Return List Performance
PurchaseReturnSchema.index({
  createdBy: 1,
  isDeleted: 1,
  createdAt: -1,
});

// ✅ Purchase Return Date Filter
PurchaseReturnSchema.index({
  createdBy: 1,
  isDeleted: 1,
  returnDate: -1,
});
module.exports = mongoose.model("PurchaseReturn", PurchaseReturnSchema);
