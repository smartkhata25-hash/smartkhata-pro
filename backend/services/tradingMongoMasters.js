const Account = require("../models/Account");
const Category = require("../models/Category");
const Customer = require("../models/Customer");
const Product = require("../models/Product");
const Supplier = require("../models/Supplier");
const Party = require("../models/Party");
const Invoice = require("../models/Invoice");
const PurchaseInvoice = require("../models/PurchaseInvoice");
const RefundInvoice = require("../models/RefundInvoice");
const PurchaseReturn = require("../models/PurchaseReturn");
const { getMultipleProductsStock } = require("../utils/stockHelper");
const { syncError, writerBootstrapLimits } = require("./syncProtocol");
const { normalizeMaster, masterEffects, nameKey } = require("./tradingMasterRecords");
const { applyModuleScopeFilter, MODULE_SCOPES } = require("../utils/moduleScope");

const models = {
  customer: { model: Customer, owner: "createdBy", duplicate: { isActive: true }, eligible: { type: { $in: ["regular", "vip"] } } },
  supplier: { model: Supplier, owner: "userId", duplicate: { isDeleted: false },
    eligible: { supplierType: { $in: ["vendor", "other"] }, isTravelVendor: { $ne: true } } },
  product: { model: Product, owner: "userId", duplicate: {}, eligible: { isDeleted: { $ne: true } } },
  // Same scope as the online Trading Parties page (its duplicate-name check and list).
  party: { model: Party, owner: "userId", duplicate: applyModuleScopeFilter({ isDeleted: false }, MODULE_SCOPES.TRADING),
    eligible: { isActive: true, hiddenReason: null } },
};
const limit = writerBootstrapLimits.rows;
const fail = (code, message) => { throw syncError(code, message); };

function editable(entity) {
  return { ...models[entity].eligible, ...models[entity].duplicate,
    ...(entity === "product" ? {} : { moduleScope: { $in: ["trading", null] } }) };
}

function recordFrom(entity, row) {
  const base = { id: String(row._id), name: row.name, version: row.tradingPostingVersion ?? 0 };
  if (entity === "product") return { ...base, rackNo: row.rackNo ?? "", description: row.description ?? "", unit: row.unit ?? "",
    categoryId: row.categoryId ? String(row.categoryId) : null, unitCost: row.unitCost ?? null, salePrice: row.salePrice ?? 0,
    lowStockThreshold: row.lowStockThreshold ?? 5 };
  return { ...base, kind: entity, account: String(row.account), phone: row.phone ?? "", address: row.address ?? "", email: row.email ?? "",
    ...(entity === "party" ? { role: row.role, notes: row.notes ?? "" } :
      entity === "supplier" ? { supplierType: row.supplierType, notes: row.notes ?? "" } : { type: row.type }) };
}

async function bounded(query, session) {
  const found = await query.limit(limit + 1).session(session).lean();
  if (found.length > limit) fail("BASELINE_LIMIT", "The development Trading master records exceed the bounded writer baseline.");
  return found;
}

async function namesFor(entity, tenantId, session) {
  const { model, owner, duplicate } = models[entity];
  return bounded(model.find({ [owner]: tenantId, ...duplicate }).select("name"), session);
}

async function historyWithoutDetails(tenantId, productIds, session) {
  const missing = new Set();
  for (const [model, owner] of [[Invoice, "createdBy"], [PurchaseInvoice, "userId"], [RefundInvoice, "createdBy"], [PurchaseReturn, "createdBy"]]) {
    const matches = await model.aggregate([
      { $match: { [owner]: model.schema.path(owner).cast(tenantId),
        items: { $elemMatch: { productId: { $in: productIds }, "postedProduct.name": { $exists: false } } } } },
      { $unwind: "$items" },
      { $match: { "items.productId": { $in: productIds }, "items.postedProduct.name": { $exists: false } } },
      { $group: { _id: "$items.productId" } },
    ]).session(session);
    for (const { _id } of matches) missing.add(String(_id));
  }
  return [...missing];
}

async function masterBaseline(operations, state, tenantId, session) {
  const entities = {};
  for (const [entity, { model, owner }] of Object.entries(models)) {
    if (!operations[`${entity}.create`] && !operations[`${entity}.update`]) continue;
    const names = new Map();
    for (const { _id, name } of await namesFor(entity, tenantId, session)) {
      const key = nameKey(entity, name);
      const records = names.get(key) ?? [];
      records.push(String(_id));
      names.set(key, records);
    }
    const records = operations[`${entity}.update`] ?
      (await bounded(model.find({ [owner]: tenantId, ...editable(entity) }), session)).map((row) => recordFrom(entity, row))
        .filter((row) => entity === "product" ? state.products[row.id] : state.accounts[row.account]) : [];
    entities[entity] = { records, names: [...names] };
  }
  const categories = entities.product ? (await bounded(Category.find({ userId: tenantId }).select("name"), session))
    .map(({ _id, name }) => ({ id: String(_id), name })) : [];
  const editIds = entities.product?.records.map(({ id }) => Product.schema.path("_id").cast(id)) ?? [];
  return { entities, categories, missingHistory: editIds.length ? await historyWithoutDetails(tenantId, editIds, session) : [] };
}

async function calculateMaster(command, number, rule, session) {
  const input = normalizeMaster(rule, command.payload);
  const { entity } = rule;
  const { model, owner } = models[entity];
  const id = input.recordId ?? command.documentId;
  const row = await model.findOne({ _id: id, [owner]: command.tenantId, ...editable(entity) }).session(session).lean();
  const previous = row && recordFrom(entity, row);
  if (row && entity !== "product" && !await Account.exists({ _id: row.account, userId: command.tenantId, isActive: { $ne: false },
    moduleScope: { $in: ["trading", "both", "shared", null] } }).session(session)) {
    fail("FINANCIAL_STATE_UNAVAILABLE", "The Trading party account is unavailable.");
  }
  const name = nameKey(entity, input.profile.name ?? previous?.name ?? "");
  const names = (await namesFor(entity, command.tenantId, session)).filter((candidate) => nameKey(entity, candidate.name) === name)
    .map(({ _id }) => String(_id));
  const category = input.profile.categoryId && await Category.exists({ _id: input.profile.categoryId, userId: command.tenantId }).session(session);
  const quantity = row && entity === "product" ? (await getMultipleProductsStock([row._id], command.tenantId, { session }))[id] ?? 0 : 0;
  const missingHistory = row && entity === "product" && (await historyWithoutDetails(command.tenantId, [row._id], session)).length > 0;
  return masterEffects(command, number, rule, input, { previous, names, category, quantity: Math.round(quantity * 1000000), missingHistory });
}

async function persistMaster(command, { master: { record, account } }, rule, session, versionGuard) {
  const { entity, action } = rule;
  const { model, owner } = models[entity];
  const { id, version, kind, ...profile } = record;
  const tenantId = command.tenantId;
  if (action === "create") {
    if (await model.exists({ _id: id }).session(session)) fail("DOCUMENT_IDENTITY_CONFLICT", "The Trading record identity is already assigned.");
    if (account) {
      const { id: accountId, code, name, type, normalBalance, category } = account;
      if (await Account.exists({ $or: [{ _id: accountId }, { userId: tenantId, moduleScope: "trading", code }] }).session(session)) {
        fail("DOCUMENT_IDENTITY_CONFLICT", "The linked account identity is already assigned.");
      }
      await Account.create([{ _id: accountId, userId: tenantId, code, name, type, normalBalance, category, moduleScope: "trading" }], { session });
    }
    await model.create([{ ...profile, _id: id, [owner]: tenantId, tradingPostingVersion: version,
      ...(account ? { moduleScope: "trading" } : {}) }], { session });
    return;
  }
  const { account: linkedAccount, ...fields } = profile;
  const saved = await model.updateOne({ _id: id, [owner]: tenantId, ...editable(entity), ...versionGuard(version - 1) },
    { $set: { ...fields, tradingPostingVersion: version } }, { session, runValidators: true });
  if (!saved.matchedCount) fail("VERSION_CONFLICT", "The Trading master record changed during synchronization.");
  // The online Party update keeps the linked account's name equal to the party name.
  if (entity === "party" && fields.name) {
    await Account.updateOne({ _id: linkedAccount, userId: tenantId }, { $set: { name: fields.name } }, { session });
  }
}

module.exports = { masterBaseline, calculateMaster, persistMaster };
