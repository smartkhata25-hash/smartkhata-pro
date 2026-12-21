const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const mongoose = require('mongoose');
const { isolatedMongo } = require('./isolatedReplica');
const Product = require('../models/Product');
require('../models/Category');
const Counter = require('../models/Counter');
const codes = require('../services/itemCodeService');
const { ownerOnly } = require('../middleware/permissionMiddleware');

test('owner-only inventory configuration permission', () => {
  let next = false;
  const res = { status(code) { assert.equal(code, 403); return this; }, json() {} };
  ownerOnly({ user: { accountRole: 'staff' } }, res, () => { next = true; });
  assert.equal(next, false);
  ownerOnly({ user: { accountRole: 'owner' } }, res, () => { next = true; });
  assert.equal(next, true);
});

test('business item code numbering, rollback, and legacy products', { timeout: 60000 }, async t => {
  await isolatedMongo(t, path.resolve(__dirname, '../../resources/mongodb', process.platform === 'win32' ? 'mongod.exe' : 'mongod'), 'itemcodes');
  await Promise.all([Product.init(), Counter.init()]);
  const owner = new mongoose.Types.ObjectId();
  const other = new mongoose.Types.ObjectId();
  const create = (userId, names) => codes.create(userId, names.map(name => ({ userId, name, unitCost: 0 })), (docs, session) => Product.insertMany(docs, { session }));
  const [legacy] = await create(owner, ['Legacy 99']);
  assert.equal(legacy.itemCode, undefined);
  assert.equal((await codes.settings(owner)).enabled, false);
  await codes.configure(owner, { enabled: true, lastUsed: 112 });
  assert.equal((await create(owner, ['Single']))[0].itemCode, '113');
  assert.deepEqual((await create(owner, ['Bulk A', 'Bulk B'])).map(p => p.itemCode), ['114', '115']);
  const rows = await Promise.all(Array.from({ length: 6 }, (_, i) => create(owner, ['Concurrent ' + i])));
  assert.deepEqual(rows.flat().map(p => Number(p.itemCode)).sort((a,b) => a-b), [116,117,118,119,120,121]);
  await assert.rejects(create(owner, ['Single']));
  assert.equal((await codes.settings(owner)).lastUsed, 121);
  assert.equal((await Product.findById(legacy._id)).itemCode, undefined);
  assert.equal((await codes.assign(owner, legacy._id, '110', {})).itemCode, '110');
  await assert.rejects(codes.configure(owner, { enabled: true, lastUsed: 100 }));
  await codes.configure(owner, { enabled: false });
  assert.equal((await create(owner, ['Disabled']))[0].itemCode, undefined);
  await codes.configure(owner, { enabled: true });
  assert.equal((await create(owner, ['Resumed']))[0].itemCode, '122');
  await codes.configure(other, { enabled: true, lastUsed: 112 });
  assert.equal((await create(other, ['Other']))[0].itemCode, '113');
  await Product.updateOne({ userId: owner, itemCode: '113' }, { isDeleted: true });
  await assert.rejects(Product.create({ userId: owner, name: 'Duplicate code', unitCost: 0, itemCode: '113' }));
  assert.equal((await Product.findById(legacy._id)).name, 'Legacy 99');
});
