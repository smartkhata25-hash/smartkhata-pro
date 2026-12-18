const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    message: {
      type: String,
      required: true,
      trim: true,
    },

    // null = ALL users
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    type: {
      type: String,
      enum: ["info", "warning", "danger", "success"],
      default: "info",
    },

    tradingInvoice: {
      documentId: mongoose.Schema.Types.ObjectId,
      kind: { type: String, enum: ["sale", "purchase", "receipt", "payment"] },
      expectedNumber: String,
      finalNumber: String,
    },
    seenBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
  },
  { timestamps: true },
);

module.exports = mongoose.model("Notification", notificationSchema);
