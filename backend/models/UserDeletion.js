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
  lease: String,
  leaseUntil: Date,
}, { timestamps: true });

module.exports = mongoose.model("UserDeletion", schema);
