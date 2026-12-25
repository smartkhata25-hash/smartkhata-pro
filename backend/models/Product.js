const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    itemCode: { type: String },
    rackNo: {
      type: String,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: false,
    },

    unit: {
      type: String,
      trim: true,
    },

    unitCost: {
      type: Number,
      required: true,
      min: 0,
    },
    tradingPostingVersion: { type: Number },

    salePrice: {
      type: Number,
      default: 0,
      min: 0,
    },

    lowStockThreshold: {
      type: Number,
      default: 5,
      min: 0,
    },

    image: {
      key: {
        type: String,
        default: "",
      },
      url: {
        type: String,
        default: "",
      },
      originalName: {
        type: String,
        default: "",
      },
      mimeType: {
        type: String,
        default: "",
      },
      size: {
        type: Number,
        default: 0,
      },
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  {
    timestamps: true,
  },
);

// 🔐 Prevent duplicate product names per user
productSchema.index({ userId: 1, createdAt: -1, _id: -1 });
productSchema.index({ name: 1, userId: 1 }, { unique: true });

// ⚡ Faster queries
productSchema.index({ userId: 1 });
productSchema.index({ userId: 1, isDeleted: 1 });
productSchema.index({ categoryId: 1 });

productSchema.index({ userId: 1, itemCode: 1 }, { unique: true, partialFilterExpression: { itemCode: { $type: "string" } } });

module.exports = mongoose.model("Product", productSchema);
