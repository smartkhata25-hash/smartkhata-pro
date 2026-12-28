const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  administratorId: { type: mongoose.Schema.Types.ObjectId, required: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  status: { type: String, enum: ["pending", "deleting", "failed", "deleted"], required: true },
  counts: { type: Object, default: {} },
  finishedCollections: { type: [String], default: undefined },
  storage: Object,
  failure: String,
  completedAt: Date,
  lastProgressAt: Date,
  authorization: { type: Object, select: false },
  recoveryAttempts: { type: Number, default: 0 },
  recoveryBlocked: Boolean,
  lease: String,
  leaseUntil: Date,
}, { timestamps: true });
schema.index({ "authorization.environment": 1, "storage.status": 1, status: 1, leaseUntil: 1 });

module.exports = mongoose.model("UserDeletion", schema);
