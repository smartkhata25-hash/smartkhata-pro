const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
  {
    tradingPostingVersion: { type: Number },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },
    phone: {
      type: String,
      trim: true,
      default: "",
    },
    address: {
      type: String,
      default: "",
    },
    creditLimit: {
      type: Number,
      default: 0,
    },

    type: {
      type: String,
      enum: ["regular", "vip", "blocked", "supplier"],
      default: "regular",
    },
    moduleScope: {
      type: String,
      enum: ["trading", "travel", "both"],
      default: "trading",
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    hiddenReason: {
      type: String,
      enum: ["deleted", "converted", "merged", null],
      default: null,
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
    convertedPartyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Party",
      default: null,
    },
    convertedAt: { type: Date, default: null },
    convertedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    openingBalance: {
      type: Number,
      default: 0,
    },
    account: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      required: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

customerSchema.index({ createdBy: 1, name: 1, phone: 1 });

customerSchema.index({ createdBy: 1, isActive: 1, hiddenReason: 1 });
customerSchema.index({ createdBy: 1, moduleScope: 1, isActive: 1 });

module.exports = mongoose.model("Customer", customerSchema);
