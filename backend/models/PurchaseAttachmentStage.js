const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  keys: [String],
  cleanupAfter: { type: Date, required: true, index: true },
  cleaning: { type: Boolean, default: false },
});

module.exports = mongoose.model("PurchaseAttachmentStage", schema);
