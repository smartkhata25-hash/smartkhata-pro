const mongoose = require("mongoose");

const voucherSchema = new mongoose.Schema({
  _id: String,
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  bookingId: { type: mongoose.Schema.Types.ObjectId, required: true },
  number: { type: String, required: true },
  revision: { type: Number, required: true },
  issuedAt: { type: Date, required: true },
  revokedAt: Date,
  tokenDigest: { type: String, required: true, select: false, unique: true },
  token: { type: String, required: true, select: false },
  snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
});
voucherSchema.index({ bookingId: 1, revision: -1 });

module.exports = mongoose.model("UmrahVoucher", voucherSchema);
