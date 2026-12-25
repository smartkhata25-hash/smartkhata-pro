const Counter = require('../models/Counter');
const Product = require('../models/Product');
const mongoose = require('mongoose');

const key = userId => ({ userId, type: 'tradingItemCode' });

const settings = async (userId, session = null) => {
  const query = Counter.findOne(key(userId));
  if (session) query.session(session);
  const row = await query.lean();
  return {
    enabled: row?.enabled === true,
    lastUsed: row?.seq ?? 0,
    updatedAt: row?.updatedAt?.getTime() || 0,
  };
};

const configure = async (userId, body) => {
  if (typeof body.enabled !== 'boolean') throw new Error('Invalid setting');
  const seq = body.lastUsed;
  if (seq !== undefined && (!Number.isSafeInteger(seq) || seq < 0 || seq >= Number.MAX_SAFE_INTEGER)) {
    throw new Error('Invalid last used code');
  }
  if (body.enabled) await Product.init();
  const filter = key(userId);
  await Counter.updateOne(filter, { $setOnInsert: { seq: 0 } }, { upsert: true });
  if (seq !== undefined) filter.seq = { $lte: seq };
  const result = await Counter.updateOne(filter, {
    $set: { enabled: body.enabled, ...(seq !== undefined ? { seq } : {}) },
  });
  if (!result.matchedCount) throw new Error('Last used code cannot be lowered');
  return settings(userId);
};

// Allocate and persist products within the same transaction, so failed saves roll back the sequence.
const create = async (userId, docs, write) => {
  if (!(await settings(userId)).enabled) return write(docs);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const counter = await Counter.findOneAndUpdate(
        { ...key(userId), enabled: true, seq: { $lte: Number.MAX_SAFE_INTEGER - docs.length } },
        { $inc: { seq: docs.length } },
        { new: true, session },
      );
      if (!counter && (await Counter.findOne(key(userId)).session(session))?.enabled) {
        throw new Error('Item code sequence exhausted');
      }
      const coded = docs.map((doc, index) => ({
        ...doc,
        ...(counter ? { itemCode: String(counter.seq - docs.length + index + 1) } : {}),
      }));
      result = await write(coded, session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};

const assign = async (userId, productId, code, update, writeStock = async () => {}) => {
  if (!/^[1-9]\d*$/.test(code) || !Number.isSafeInteger(Number(code))) {
    throw new Error('Invalid item code');
  }
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const counter = await Counter.findOneAndUpdate(
        { ...key(userId), enabled: true },
        { $max: { seq: Number(code) } },
        { session, new: true },
      );
      if (!counter) throw new Error('Auto Item Code is disabled');
      result = await Product.findOneAndUpdate(
        { _id: productId, userId, itemCode: { $exists: false }, isDeleted: { $ne: true } },
        { ...update, itemCode: code },
        { new: true, runValidators: true, session },
      ).populate('categoryId', 'name');
      if (!result) throw new Error('Item code already assigned');
      await writeStock(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};

module.exports = { settings, configure, create, assign };
