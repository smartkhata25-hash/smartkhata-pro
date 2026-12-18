const { createHash } = require("node:crypto");
const mongoose = require("mongoose");
const Counter = require("../models/Counter");
const ReceivePayment = require("../models/ReceivePayment");
const PayBill = require("../models/PayBill");

const series = { receipt: { prefix: "RCV-", model: ReceivePayment }, payment: { prefix: "PB-", model: PayBill } };

async function nextOnlinePaymentNumber(kind, userId, { session = null, initializeOnly = false } = {}) {
  if (!Object.hasOwn(series, kind) || !mongoose.isObjectIdOrHexString(userId)) throw new TypeError("Invalid payment number scope.");
  const { prefix, model } = series[kind];
  const owner = new mongoose.Types.ObjectId(userId);
  const type = `trading-online-${kind}`;
  const _id = new mongoose.Types.ObjectId(createHash("sha256").update(`${owner}:${type}`).digest("hex").slice(0, 24));
  const identity = { _id, type, userId: owner };
  if (!session && !await Counter.exists(identity)) {
    const [historical] = await model.aggregate([
      { $match: { userId: owner, billNo: { $regex: `^${prefix}[0-9]+$` } } },
      { $group: { _id: null, floor: { $max: { $convert: { input: { $substrCP: ["$billNo", prefix.length, 30] }, to: "double",
        onError: 0, onNull: 0 } } } } },
    ]);
    const floor = Math.max(1000, historical?.floor ?? 0);
    if (!Number.isSafeInteger(floor) || floor >= Number.MAX_SAFE_INTEGER) throw new Error("The historical payment counter requires review.");
    try { await Counter.create([{ ...identity, seq: floor }], { writeConcern: { w: "majority" } }); }
    catch (cause) { if (cause.code !== 11000 || !await Counter.exists(identity)) throw cause; }
  }
  if (initializeOnly) return;
  const next = await Counter.findOneAndUpdate({ ...identity, seq: { $gte: 1000, $lt: Number.MAX_SAFE_INTEGER } },
    { $inc: { seq: 1 } }, { new: true, session }).select("seq").lean();
  if (!Number.isSafeInteger(next?.seq)) throw new Error("The payment counter requires review.");
  return `${prefix}${next.seq}`;
}

module.exports = { nextOnlinePaymentNumber };
