const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    moduleScope: { type: String, enum: ["trading", "travel", "weaving"], required: true, index: true },
    assetId: { type: mongoose.Schema.Types.ObjectId, ref: "BusinessAsset", required: true, index: true },
    transactionType: { type: String, enum: ["registration", "purchase", "sale"], required: true },
    status: { type: String, enum: ["active", "reversed"], default: "active" },
    quantity: { type: Number, required: true, min: 0.01 },
    remainingQuantity: { type: Number, required: true, min: 0 },
    unitAmount: { type: Number, required: true, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    carryingValue: { type: Number, default: 0, min: 0 },
    gainLoss: { type: Number, default: 0 },
    paymentMethod: { type: String, enum: ["existing", "cash", "bank", "credit"], default: "existing" },
    paymentAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    counterpartyType: { type: String, enum: ["customer", "supplier", "party", "weaving_party", ""], default: "" },
    counterpartyId: { type: mongoose.Schema.Types.ObjectId, default: null },
    counterpartyAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    journalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: "JournalEntry", default: null },
    reversalJournalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: "JournalEntry", default: null },
    transactionDate: { type: Date, required: true },
    notes: { type: String, trim: true, maxlength: 500, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    reversedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reversedAt: { type: Date, default: null },
    idempotencyKey: { type: String, trim: true, default: null },
  },
  { timestamps: true },
);

schema.index({ userId: 1, moduleScope: 1, assetId: 1, createdAt: -1 });
schema.index({ journalEntryId: 1 }, { unique: true, sparse: true });
schema.index({ userId: 1, moduleScope: 1, idempotencyKey: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model("BusinessAssetTransaction", schema);
