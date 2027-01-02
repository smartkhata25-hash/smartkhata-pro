const mongoose = require("mongoose");
const UmrahVoucher = require("./UmrahVoucher");

module.exports = mongoose.model("GeneralTravelVoucher", UmrahVoucher.schema.clone());
