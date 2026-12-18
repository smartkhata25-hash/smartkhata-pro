// The indexes that keep offline numbering, receipts, journal coverage and canonical documents unique.
// The offline models never create them at startup (autoIndex off); they are provisioned once by
// backend/scripts/ensureOfflineFinancialIndexes.js and verified before the production offline mode opens.
const requiredIndexes = Object.freeze([
  { collection: "financialauthorityevents", key: { tenantId: 1, version: 1 } },
  { collection: "financialnumberallocations", key: { seriesId: 1, start: 1 }, unique: true },
  { collection: "financialnumberallocations", key: { tenantId: 1, epoch: 1, status: 1 } },
  { collection: "financialsyncinboxes", key: { tenantId: 1, epoch: 1, sequence: 1 }, unique: true },
  { collection: "financialsyncconsumednumbers", key: { tenantId: 1, seriesId: 1, number: 1 }, unique: true },
  { collection: "financialsyncchanges", key: { tenantId: 1, sequence: 1 }, unique: true },
  { collection: "financialsyncdrainseals", key: { tenantId: 1, epoch: 1 }, unique: true },
  { collection: "financialwriterbootstraps", key: { expiresAt: 1 }, ttl: true },
  { collection: "tradingaccountingreplicachanges", key: { tenantId: 1, fence: 1 }, unique: true },
  { collection: "tradingaccountingreplicachanges", key: { expiresAt: 1 }, ttl: true },
  { collection: "tradingprovisionalreceipts", key: { tenantId: 1, batchId: 1 } },
  { collection: "counters", key: { type: 1, userId: 1 }, unique: true },
  { collection: "invoices", key: { createdBy: 1, billNo: 1 }, unique: true },
].map((spec) => Object.freeze({ unique: false, ttl: false, ...spec })));

const sameKey = (actual, expected) => JSON.stringify(Object.entries(actual)) === JSON.stringify(Object.entries(expected));

// An existing index satisfies a requirement only with the exact key order and options (no partial filter).
function matches(index, spec) {
  return sameKey(index.key, spec.key) && Boolean(index.unique) === spec.unique && !index.partialFilterExpression &&
    (spec.ttl ? index.expireAfterSeconds === 0 : index.expireAfterSeconds === undefined);
}

async function existingIndexes(db, collection) {
  try {
    return await db.collection(collection).listIndexes().toArray();
  } catch (error) {
    if (error.code === 26 || error.codeName === "NamespaceNotFound") return [];
    throw error;
  }
}

// Read-only. present: satisfied; missing: no index on that key; conflicts: same key with different options (never dropped automatically).
async function inspectOfflineIndexes(db) {
  const cache = new Map();
  const result = { present: [], missing: [], conflicts: [] };
  for (const spec of requiredIndexes) {
    if (!cache.has(spec.collection)) cache.set(spec.collection, await existingIndexes(db, spec.collection));
    const indexes = cache.get(spec.collection);
    if (indexes.some((index) => matches(index, spec))) result.present.push(spec);
    else if (indexes.some((index) => sameKey(index.key, spec.key))) {
      result.conflicts.push({ ...spec, existing: indexes.filter((index) => sameKey(index.key, spec.key)).map(({ name }) => name) });
    } else result.missing.push(spec);
  }
  return result;
}

module.exports = { requiredIndexes, inspectOfflineIndexes, matches };
