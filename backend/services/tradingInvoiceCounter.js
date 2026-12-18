const Counter = require("../models/Counter");

async function nextTradingInvoiceCounter(userId, type, session) {
  const counter = await Counter.findOneAndUpdate({ type, userId },
    { $inc: { seq: 1 }, $setOnInsert: { type, userId } },
    { new: true, upsert: true, session, setDefaultsOnInsert: true });
  if (!counter) throw new Error("Unable to generate invoice number.");
  return counter.seq;
}

module.exports = { nextTradingInvoiceCounter };
