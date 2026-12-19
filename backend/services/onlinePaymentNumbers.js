const { createHash } = require("node:crypto");
const mongoose = require("mongoose");
const Counter = require("../models/Counter");
const ReceivePayment = require("../models/ReceivePayment");
const PayBill = require("../models/PayBill");
const RefundInvoice = require("../models/RefundInvoice");

const series = { receipt: { prefix: "RCV-", model: ReceivePayment }, payment: { prefix: "PB-", model: PayBill } };

function scope(kind, userId) {
  if (!Object.hasOwn(series, kind) || !mongoose.isObjectIdOrHexString(userId)) throw new TypeError("Invalid payment number scope.");
  const owner = new mongoose.Types.ObjectId(userId);
  const type = `trading-online-${kind}`;
  const _id = new mongoose.Types.ObjectId(createHash("sha256").update(`${owner}:${type}`).digest("hex").slice(0, 24));
  return { ...series[kind], owner, identity: { _id, type, userId: owner } };
}

// The first number of a business continues from its highest existing number (never below 1000).
async function historicalFloor({ prefix, model, owner }, session = null) {
  const [historical] = await model.aggregate([
    { $match: { userId: owner, billNo: { $regex: `^${prefix}[0-9]+$` } } },
    { $group: { _id: null, floor: { $max: { $convert: { input: { $substrCP: ["$billNo", prefix.length, 30] }, to: "double",
      onError: 0, onNull: 0 } } } } },
  ]).session(session);
  const floor = Math.max(1000, historical?.floor ?? 0);
  if (!Number.isSafeInteger(floor) || floor >= Number.MAX_SAFE_INTEGER) throw new Error("The historical payment counter requires review.");
  return floor;
}

// The last number already issued for this business (read only): what the next online or offline document continues from.
async function onlinePaymentFloor(kind, userId, session = null) {
  const found = scope(kind, userId);
  const counter = await Counter.findOne(found.identity).select("seq").session(session).lean();
  return Number.isSafeInteger(counter?.seq) ? counter.seq : historicalFloor(found, session);
}

async function nextOnlinePaymentNumber(kind, userId, { session = null, initializeOnly = false } = {}) {
  const found = scope(kind, userId);
  const { prefix, identity } = found;
  if (!session && !await Counter.exists(identity)) {
    const floor = await historicalFloor(found);
    try { await Counter.create([{ ...identity, seq: floor }], { writeConcern: { w: "majority" } }); }
    catch (cause) { if (cause.code !== 11000 || !await Counter.exists(identity)) throw cause; }
  } else if (session && !await Counter.exists(identity).session(session)) {
    // Offline reconciliation shares the online counter. A concurrent first initialization conflicts and the transaction retries.
    await Counter.updateOne(identity, { $setOnInsert: { seq: await historicalFloor(found, session) } },
      { upsert: true, session, setDefaultsOnInsert: false });
  }
  if (initializeOnly) return;
  const next = await Counter.findOneAndUpdate({ ...identity, seq: { $gte: 1000, $lt: Number.MAX_SAFE_INTEGER } },
    { $inc: { seq: 1 } }, { new: true, session }).select("seq").lean();
  if (!Number.isSafeInteger(next?.seq)) throw new Error("The payment counter requires review.");
  return `${prefix}${next.seq}`;
}

// Sale returns already have an online series: the per-business "refund_invoice" counter printed as R-<n> (first number R-1001).
// Offline returns draw from that same counter; the online controller and its counter record are left exactly as they are.
const returnCounter = "refund_invoice";

async function saleReturnFloor(owner, session) {
  const [historical] = await RefundInvoice.aggregate([
    { $match: { createdBy: owner, billNo: { $regex: "^R-[0-9]+$" } } },
    { $group: { _id: null, floor: { $max: { $convert: { input: { $substrCP: ["$billNo", 2, 30] }, to: "double", onError: 0, onNull: 0 } } } } },
  ]).session(session);
  const floor = Math.max(1000, historical?.floor ?? 0);
  if (!Number.isSafeInteger(floor) || floor >= Number.MAX_SAFE_INTEGER - 1) throw new Error("The sale return counter requires review.");
  return floor;
}

// The last sale-return number already issued for this business (read only).
async function onlineSaleReturnFloor(userId, session = null) {
  if (!mongoose.isObjectIdOrHexString(userId)) throw new TypeError("Invalid sale return number scope.");
  const owner = new mongoose.Types.ObjectId(userId);
  const counter = await Counter.findOne({ userId: owner, type: returnCounter }).select("seq").session(session).lean();
  return Number.isSafeInteger(counter?.seq) ? counter.seq : saleReturnFloor(owner, session);
}

// Allocates inside the posting transaction. A number that already exists on a stored return (for example after an online
// counter fault) is skipped, never reused.
async function nextOnlineSaleReturnNumber(userId, { session }) {
  if (!session?.inTransaction() || !mongoose.isObjectIdOrHexString(userId)) throw new TypeError("A sale return number requires the posting transaction.");
  const owner = new mongoose.Types.ObjectId(userId);
  const identity = { userId: owner, type: returnCounter };
  if (!await Counter.exists(identity).session(session)) {
    await Counter.updateOne(identity, { $setOnInsert: { seq: await saleReturnFloor(owner, session) } },
      { upsert: true, session, setDefaultsOnInsert: false });
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const next = await Counter.findOneAndUpdate({ ...identity, seq: { $gte: 0, $lt: Number.MAX_SAFE_INTEGER - 1 } },
      { $inc: { seq: 1 } }, { new: true, session }).select("seq").lean();
    if (!Number.isSafeInteger(next?.seq)) throw new Error("The sale return counter requires review.");
    const printed = `R-${next.seq}`;
    if (!await RefundInvoice.exists({ createdBy: owner, billNo: printed }).session(session)) return printed;
  }
  throw new Error("The sale return counter requires review.");
}

module.exports = { nextOnlinePaymentNumber, onlinePaymentFloor, nextOnlineSaleReturnNumber, onlineSaleReturnFloor };
