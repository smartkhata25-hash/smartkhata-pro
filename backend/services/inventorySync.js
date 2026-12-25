const mongoose = require("mongoose");
const Product = require("../models/Product");
const Category = require("../models/Category");
const InventoryTransaction = require("../models/InventoryTransaction");
const itemCodes = require("./itemCodeService");
const { hasPermission } = require("../utils/permissionList");
const { digest, sendCompact } = require("./tradingLedgerTransport");

// Same signed sum as GET /products. Group before joining product metadata;
// a missing transaction group represents zero, including the last reversal.
function stockPipeline(userId, productIds) {
  return [
    { $match: { userId, ...(productIds ? { productId: { $in: productIds } } : {}) } },
    {
      $group: {
        _id: "$productId",
        stock: {
          $sum: {
            $switch: {
              branches: [
                // Purchase / Refund
                {
                  case: { $eq: ["$type", "IN"] },
                  then: "$quantity",
                },
                // Sale
                {
                  case: { $eq: ["$type", "OUT"] },
                  then: { $multiply: ["$quantity", -1] },
                },
                // Inventory Adjust +
                {
                  case: { $eq: ["$type", "ADJUST_IN"] },
                  then: "$quantity",
                },
                // Inventory Adjust -
                {
                  case: { $eq: ["$type", "ADJUST_OUT"] },
                  then: { $multiply: ["$quantity", -1] },
                },
              ],
              default: 0,
            },
          },
        },
      },
    },
  ];
}

const history = new Map();
const maxEntries = 120000;
let entries = 0;
function remember(revision, scope, hashes) {
  if (hashes.size > maxEntries || history.has(revision)) return;
  while (history.size >= 96 || entries + hashes.size > maxEntries) {
    const first = history.keys().next().value;
    entries -= history.get(first).hashes.size;
    history.delete(first);
  }
  history.set(revision, { scope, hashes });
}

// Rows consist only of fields consumed by the table, filters, low-stock and edit form.
// A trailing item code is absent for businesses where codes are disabled.
function pack(product, category, stock, withCost, enabled) {
  return [
    String(product._id), product.name, product.rackNo || "", product.description || "",
    category ? String(category._id) : null, category?.name || "", product.unit || "",
    withCost ? product.unitCost : null, product.salePrice ?? 0, product.lowStockThreshold ?? 5,
    stock, product.image?.url || "", product.image?.mimeType || "",
    ...(enabled && product.itemCode ? [product.itemCode] : []),
  ];
}

function inventoryPayload({ products, stock, categories, settings, scope, withCost }, previous) {
  const revisionScope = digest(JSON.stringify([1, scope]));
  const manifest = history.get(previous);
  const before = manifest?.scope === revisionScope ? manifest.hashes : null;
  const hashes = new Map();
  const rows = [];
  const changes = [];
  let position = 0;
  for (const p of products) {
    const id = String(p._id);
    const tuple = pack(p, categories.get(String(p.categoryId)), stock.get(id) || 0, withCost, settings.enabled);
    const fingerprint = digest(JSON.stringify([p.createdAt, tuple]));
    hashes.set(id, fingerprint);
    rows.push(tuple);
    if (before && before.get(id) !== fingerprint) changes.push([position, tuple]);
    position++;
  }
  // Hash the ordered manifest itself, not a clock or sequence advanced by writers.
  const revision = digest(JSON.stringify([revisionScope, settings, [...hashes.values()]]));
  if (revision === previous) return { revision };
  remember(revision, revisionScope, hashes);
  const common = { revision, settings, count: rows.length };
  if (!before || (rows.length && changes.length === rows.length)) return { ...common, rows };
  const removed = [];
  for (const id of before.keys()) if (!hashes.has(id)) removed.push(id);
  return { ...common, base: previous, changes, removed };
}

async function readInventory(user, session) {
  const userId = new mongoose.Types.ObjectId(user.id);
  // The edit form submits the stored cost, so editors keep receiving it as from GET /products.
  const withCost = user.accountRole === "owner" ||
    ["products.view_cost", "products.edit"].some(permission => hasPermission(user.permissions || [], permission));
  // All queries read the same point in time. Do not run concurrent commands on a ClientSession.
  const settings = await itemCodes.settings(userId, session);
  const projection = {
    createdAt: 1, name: 1, rackNo: 1, description: 1, unit: 1, categoryId: 1, salePrice: 1,
    lowStockThreshold: 1, "image.url": 1, "image.mimeType": 1,
    ...(withCost ? { unitCost: 1 } : {}), ...(settings.enabled ? { itemCode: 1 } : {}),
  };
  const products = await Product.find({ userId, isDeleted: { $ne: true } }, projection)
    .sort({ createdAt: -1, _id: -1 }).session(session).lean();
  const categoryIds = [...new Set(products.map(p => p.categoryId && String(p.categoryId)).filter(Boolean))];
  const groups = categoryIds.length ? await Category.find({ userId, _id: { $in: categoryIds } }, "name").session(session).lean() : [];
  // Direct writes and physical deletes have no common durable change journal.
  // Re-group this tenant's movements even on warm reads; only fingerprints survive the request.
  const totals = products.length
    ? await InventoryTransaction.aggregate(stockPipeline(userId)).session(session)
    : [];
  return {
    scope: [String(userId), String(user.actorId || user.id), user.accountRole, withCost, "trading"],
    products, withCost, settings,
    categories: new Map(groups.map(row => [String(row._id), row])),
    stock: new Map(totals.map(row => [String(row._id), row.stock])),
  };
}

async function syncInventory(req, res, next) {
  let session;
  try {
    const previous = typeof req.query.revision === "string" && /^[a-zA-Z0-9_-]{43}$/.test(req.query.revision)
      ? req.query.revision : null;
    let inventory;
    try {
      session = Product.db.getClient().startSession({ snapshot: true });
      inventory = await readInventory(req.user, session);
    } catch (error) {
      // Standalone servers (local development) cannot serve snapshot reads. The
      // stock is still the authoritative sum; a later sync corrects any overlap.
      if (!/snapshot|replica set|transaction numbers/i.test(error?.message || "")) throw error;
      await session?.endSession();
      session = null;
      inventory = await readInventory(req.user, null);
    }
    if (session) await session.endSession();
    session = null;
    return await sendCompact(req, res, inventoryPayload(inventory, previous));
  } catch (error) {
    return next(error);
  } finally {
    if (session) await session.endSession();
  }
}

module.exports = { stockPipeline, inventoryPayload, readInventory, syncInventory };
