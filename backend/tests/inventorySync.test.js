// Items page synchronization: authoritative stock, revision deltas and response sizes
// (isolated local MongoDB replica set, synthetic business; not a browser or production measurement).
const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const zlib = require("node:zlib");
const mongoose = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const { syncInventory } = require("../services/inventorySync");

const oid = () => new mongoose.Types.ObjectId();
const binary = process.env.SMARTKHATA_TEST_MONGOD || path.resolve(__dirname, "../../resources/mongodb/mongod.exe");

// The pipeline GET /products used before this change, kept verbatim as the reference.
const originalStock = (userId, productIds) => [
  { $match: { productId: { $in: productIds }, userId } },
  { $group: { _id: "$productId", stock: { $sum: { $switch: { branches: [
    { case: { $eq: ["$type", "IN"] }, then: "$quantity" },
    { case: { $eq: ["$type", "OUT"] }, then: { $multiply: ["$quantity", -1] } },
    { case: { $eq: ["$type", "ADJUST_IN"] }, then: "$quantity" },
    { case: { $eq: ["$type", "ADJUST_OUT"] }, then: { $multiply: ["$quantity", -1] } },
  ], default: 0 } } } } },
];

async function call(user, revision) {
  let body;
  let status = 200;
  const req = { user, query: revision ? { revision } : {}, acceptsEncodings: () => false };
  const res = { set() { return res; }, vary() { return res; }, type() { return res; }, status(code) { status = code; return res; },
    send(value) { body = value; return res; } };
  let failure;
  await syncInventory(req, res, (error) => { failure = error; });
  if (failure) throw failure;
  assert.equal(status, 200);
  return { data: JSON.parse(body), bytes: Buffer.byteLength(body), gzip: zlib.gzipSync(body, { level: 4 }).length };
}

// Mirrors frontend/src/utils/inventoryCache.js patch(): positions are final indexes.
function apply(rows, data) {
  if (data.rows) return data.rows;
  assert.equal(data.count - rows.length, data.changes.filter(([, row]) => !rows.some((r) => r[0] === row[0])).length - data.removed.length);
  const skip = new Set([...data.removed, ...data.changes.map(([, row]) => row[0])]);
  const next = new Array(data.count);
  for (const [position, row] of data.changes) next[position] = row;
  let pos = 0;
  for (const row of rows) {
    if (skip.has(row[0])) continue;
    while (next[pos]) pos++;
    next[pos++] = row;
  }
  return next;
}

test("inventory sync: authoritative stock, unchanged, edits, deletions, reversals, restore, new items, devices", { timeout: 240000 }, async (t) => {
  await isolatedMongo(t, binary, "inventory");
  const db = mongoose.connection;
  const business = oid();
  const other = oid();
  const owner = { id: String(business), actorId: String(business), accountRole: "owner", permissions: [] };
  const category = oid();
  await db.collection("categories").insertOne({ _id: category, userId: business, name: "General" });
  const base = Date.UTC(2026, 0, 1);
  const products = Array.from({ length: 2000 }, (_, n) => ({ _id: oid(), userId: business, name: `Item ${n}`, unit: "piece", unitCost: 100 + n,
    salePrice: 120 + n, lowStockThreshold: 5, categoryId: n % 3 ? category : null, rackNo: n % 7 ? `R${n % 9}` : "", description: n % 5 ? "" : "Imported",
    isDeleted: n % 50 === 49, createdAt: new Date(base + n * 60000), updatedAt: new Date(base + n * 60000),
    image: n % 10 ? undefined : { url: `https://example.invalid/i${n}.webp`, mimeType: "image/webp", key: `k${n}` } }));
  await db.collection("products").insertMany(products);
  const types = ["IN", "OUT", "ADJUST_IN", "ADJUST_OUT", "IN", "OUT", "UNKNOWN"];
  const movements = products.flatMap((p, n) => Array.from({ length: 10 }, (_, k) => ({ _id: oid(), userId: business, productId: p._id,
    type: types[(n + k) % types.length], quantity: Math.round(((n % 13) + k * 1.25 + 0.5) * 1000) / 1000, createdAt: new Date(base + k) })));
  await db.collection("inventorytransactions").insertMany(movements);
  await db.collection("products").insertOne({ _id: oid(), userId: other, name: "Other", createdAt: new Date(), unitCost: 1 });

  const expected = async () => {
    const active = await db.collection("products").find({ userId: business, isDeleted: { $ne: true } }).sort({ createdAt: -1, _id: -1 }).toArray();
    const totals = await db.collection("inventorytransactions").aggregate(originalStock(business, active.map((p) => p._id))).toArray();
    const stock = new Map(totals.map((row) => [String(row._id), row.stock]));
    return active.map((p) => [String(p._id), stock.get(String(p._id)) || 0]);
  };
  const actual = (rows) => rows.map((row) => [row[0], row[10]]);

  // 1. First open: one request, the full list with the same stock as the original aggregation.
  const first = await call(owner);
  assert.ok(first.data.rows && first.data.revision);
  assert.deepEqual(actual(first.data.rows), await expected());
  assert.equal(first.data.settings.enabled, false);
  let rows = first.data.rows;

  // 2. Reopen with nothing changed: revision only.
  const same = await call(owner, first.data.revision);
  assert.deepEqual(Object.keys(same.data), ["revision"]);

  // 3. A physically deleted movement (an edited or deleted invoice) and a reversal entry.
  const [a, b] = rows.map((row) => new mongoose.Types.ObjectId(row[0]));
  await db.collection("inventorytransactions").deleteOne({ productId: a });
  await db.collection("inventorytransactions").insertOne({ userId: business, productId: b, type: "OUT", quantity: 2.375 });
  const edited = await call(owner, first.data.revision);
  assert.equal(edited.data.base, first.data.revision);
  assert.equal(edited.data.changes.length, 2);
  rows = apply(rows, edited.data);
  assert.deepEqual(actual(rows), await expected());

  // 4. Item deleted, then another device restores a different one and adds a new item.
  const deleted = rows[5][0];
  await db.collection("products").updateOne({ _id: new mongoose.Types.ObjectId(deleted) }, { $set: { isDeleted: true } });
  const restored = products.find((p) => p.isDeleted)._id;
  await db.collection("products").updateOne({ _id: restored }, { $set: { isDeleted: false } });
  const created = oid();
  await db.collection("products").insertOne({ _id: created, userId: business, name: "New Item", unitCost: 9.5, salePrice: 12, lowStockThreshold: 5, createdAt: new Date(base + 9e9) });
  await db.collection("inventorytransactions").insertOne({ userId: business, productId: created, type: "IN", quantity: 0.25 });
  const moved = await call(owner, edited.data.revision);
  assert.deepEqual(moved.data.removed, [deleted]);
  assert.ok(moved.data.changes.some(([position, row]) => position === 0 && row[0] === String(created) && row[10] === 0.25));
  assert.ok(moved.data.changes.some(([, row]) => row[0] === String(restored)));
  rows = apply(rows, moved.data);
  assert.deepEqual(actual(rows), await expected());

  // 5. A device that was offline since the first open catches up in one delta.
  const behind = apply(first.data.rows, await call(owner, first.data.revision).then((r) => r.data));
  assert.deepEqual(behind, rows);

  // 6. Last movement of an item reversed away: zero, not the previous value.
  await db.collection("inventorytransactions").deleteMany({ productId: created });
  const cleared = await call(owner, moved.data.revision);
  rows = apply(rows, cleared.data);
  assert.equal(rows.find((row) => row[0] === String(created))[10], 0);
  assert.deepEqual(actual(rows), await expected());

  // 7. Unknown revision (server restart) gets a full snapshot; staff without cost or edit never get cost.
  const unknown = await call(owner, "x".repeat(43));
  assert.ok(unknown.data.rows);
  const viewer = { ...owner, actorId: String(oid()), accountRole: "staff", permissions: ["products.view"] };
  const staff = await call(viewer, cleared.data.revision);
  assert.ok(staff.data.rows && staff.data.rows.every((row) => row[7] === null));
  const editor = await call({ ...viewer, permissions: ["products.view", "products.edit"] });
  assert.ok(editor.data.rows.every((row) => row[7] !== null));
  assert.ok(!unknown.data.rows.some((row) => row[1] === "Other"));

  const legacy = JSON.stringify(await db.collection("products").find({ userId: business, isDeleted: { $ne: true } }).toArray());
  t.diagnostic(`items ${first.data.count}: full ${first.bytes} B raw / ${first.gzip} B gzip; unchanged ${same.bytes} B; ` +
    `2-item delta ${edited.bytes} B; legacy product documents alone ${Buffer.byteLength(legacy)} B raw / ${zlib.gzipSync(legacy, { level: 4 }).length} B gzip`);
});
