const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, required: true },
  defaultProfileId: mongoose.Schema.Types.ObjectId,
  profiles: { type: [mongoose.Schema.Types.Mixed], default: [] },
});

module.exports = mongoose.model("UmrahVoucherProfile", schema);
