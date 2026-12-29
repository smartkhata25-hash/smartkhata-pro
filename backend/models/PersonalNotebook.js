const mongoose = require("mongoose");

const note = new mongoose.Schema({
  id: String,
  title: String,
  text: String,
  revision: Number,
  lastOperation: String,
  deleted: Boolean,
}, { _id: false });

// Business backup archives are tenant-shared. Keep personal notes and their
// offline cache keys outside that export and restore scope.
module.exports = mongoose.model("PersonalNotebook", new mongoose.Schema({
  _id: String,
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  deviceKey: { type: String, required: true, select: false },
  version: { type: Number, default: 0 },
  notes: { type: [note], default: [] },
}, { timestamps: true }));
