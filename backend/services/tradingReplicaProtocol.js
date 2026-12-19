const { hashPayload } = require("./accountingCommand");
const { syncError } = require("./syncProtocol");

const collections = Object.freeze({
  products: (record) => record.id,
  accounts: (record) => record.id,
  parties: (record) => record.id,
  references: ({ partyId, reference }) => hashPayload([partyId, reference]).slice(7),
  originals: (record) => record.id,
  assetCategories: (record) => record.id,
  assets: (record) => record.id,
  manualJournals: (record) => record.id,
  receipts: (record) => record.id,
  payments: (record) => record.id,
});
const maps = new Set(["products", "accounts"]);
const masterTypes = ["product", "customer", "supplier", "party"];
const validKey = /^(?:metadata|(?:products|accounts|parties|references|originals|assetCategories|assets|manualJournals|receipts|payments|categories|missingHistory):[a-f0-9]{24,64}|(?:master|name)-(?:product|customer|supplier|party):[a-f0-9]{24,64})$/;

function accountingRecords(baseline, counters) {
  const { state, ...header } = JSON.parse(JSON.stringify(baseline));
  const records = new Map();
  for (const [name, identity] of Object.entries(collections)) {
    for (const record of Object.values(state[name] ?? [])) records.set(`${name}:${identity(record)}`, record);
    delete state[name];
  }
  if (state.masters) {
    const { entities, categories, missingHistory } = state.masters;
    for (const entity of masterTypes.filter((type) => Object.hasOwn(entities, type))) {
      const { records: rows, names } = entities[entity];
      for (const row of rows) records.set(`master-${entity}:${row.id}`, row);
      for (const [name, ids] of names) records.set(`name-${entity}:${hashPayload(name).slice(7)}`, { name, ids: ids.sort() });
    }
    for (const row of categories) records.set(`categories:${row.id}`, row);
    for (const id of missingHistory) records.set(`missingHistory:${id}`, { id });
    state.masters = { types: Object.keys(entities).sort() };
  }
  state.lockedPeriods?.sort();
  records.set("metadata", { ...header, state, counters });
  return Object.fromEntries(records);
}

function changesBetween(previous, next) {
  const upsert = Object.entries(next).filter(([key, value]) => !Object.hasOwn(previous, key) || hashPayload(value) !== hashPayload(previous[key]));
  const remove = Object.keys(previous).filter((key) => !Object.hasOwn(next, key));
  return { upsert, remove };
}

function applyAccountingChanges(previous, packet) {
  const reject = () => { throw syncError("REPLICA_INTEGRITY", "Trading accounting changes do not match the signed checkpoint."); };
  if (!packet || !Array.isArray(packet.upsert) || !Array.isArray(packet.remove) ||
      (packet.from !== null && hashPayload(previous) !== packet.from)) reject();
  const records = new Map(packet.from === null ? [] : Object.entries(previous));
  const seen = new Set();
  for (const key of packet.remove) {
    if (!validKey.test(key) || seen.has(key) || !records.delete(key)) reject();
    seen.add(key);
  }
  for (const row of packet.upsert) {
    if (!Array.isArray(row) || row.length !== 2 || !validKey.test(row[0]) || seen.has(row[0]) ||
        typeof row[1] !== "object" || row[1] === null || Array.isArray(row[1])) reject();
    records.set(row[0], row[1]);
    seen.add(row[0]);
  }
  const next = Object.fromEntries(records);
  if (!next.metadata?.state || hashPayload(next) !== packet.to) reject();
  return next;
}

// Document-series counters (RCV, PB, R, PR, EXP, ...) in an incremental packet. Counters only ever move forward.
const seriesKey = /^[a-z]+(?:-[a-z]+)*\.[a-z]+$/;
function seriesCounters(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length <= 16 &&
    Object.entries(value).every(([name, seq]) => seriesKey.test(name) && Number.isSafeInteger(seq) && seq >= 0);
}
function raisedCounters(current = {}, incoming = {}) {
  return Object.fromEntries(Object.entries(incoming).map(([name, seq]) => [name, Math.max(current[name] ?? 0, seq)]));
}

function applyAccountingDelta(previous, packet) {
  const reject = () => { throw syncError("REPLICA_INTEGRITY", "The incremental accounting records are invalid."); };
  if (!previous.metadata?.state || !Array.isArray(packet.upsert) || !Array.isArray(packet.remove) ||
      (packet.purchaseCounter != null && (!Number.isSafeInteger(packet.purchaseCounter) || packet.purchaseCounter < 1)) ||
      (packet.saleCounter !== null && (!Number.isSafeInteger(packet.saleCounter) || packet.saleCounter < 1)) ||
      (packet.system !== null && (typeof packet.system !== "object" || !packet.system || Array.isArray(packet.system) ||
        Object.values(packet.system).some((id) => typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id)))) ||
      (packet.counters !== undefined && !seriesCounters(packet.counters))) reject();
  const next = new Map(Object.entries(previous));
  const visited = new Set();
  for (const key of packet.remove) {
    if (typeof key !== "string" || key === "metadata" || !validKey.test(key) || visited.has(key)) reject();
    visited.add(key);
    next.delete(key);
  }
  for (const row of packet.upsert) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string" || row[0] === "metadata" ||
        !validKey.test(row[0]) || visited.has(row[0]) || typeof row[1] !== "object" || !row[1] || Array.isArray(row[1])) reject();
    const [name, value] = row;
    visited.add(name);
    next.set(name, value);
    if (name.startsWith("products:")) {
      const key = "master-product:" + value.id;
      if (next.has(key)) next.set(key, { ...next.get(key), unitCost: value.unitCost, salePrice: value.salePrice, version: value.version ?? next.get(key).version });
    }
  }
  const { metadata } = previous;
  next.set("metadata", { ...metadata, state: { ...metadata.state, ...(packet.system && { system: packet.system }) },
    counters: { ...metadata.counters, ...raisedCounters(metadata.counters, packet.counters), ...(packet.purchaseCounter != null && {
      "purchase.create": Math.max(metadata.counters["purchase.create"] ?? 0, packet.purchaseCounter),
    }), ...(packet.saleCounter !== null && {
      "sale.create": Math.max(metadata.counters["sale.create"] ?? 0, packet.saleCounter),
    }) } });
  return Object.fromEntries(next);
}

function postingBaseline(records) {
  const { state: header, counters, ...meta } = records.metadata;
  const state = { ...header };
  for (const name of Object.keys(collections)) state[name] = maps.has(name) ? {} : [];
  if (Array.isArray(header.masters?.types)) {
    state.masters = { entities: Object.fromEntries(header.masters.types.map((type) => [type, { records: [], names: [] }])),
      categories: [], missingHistory: [] };
  }
  for (const [key, value] of Object.entries(records)) {
    if (key === "metadata") continue;
    const [name, id] = key.split(":");
    if (maps.has(name)) state[name][id] = value;
    else if (Object.hasOwn(collections, name)) state[name].push(value);
    else if (name === "categories") state.masters.categories.push(value);
    else if (name === "missingHistory") state.masters.missingHistory.push(value.id);
    else {
      const [kind, type] = name.split("-");
      const entry = state.masters.entities[type];
      if (kind === "master") entry.records.push(value);
      else entry.names.push([value.name, value.ids]);
    }
  }
  return { ...meta, state, counters };
}

module.exports = { accountingRecords, changesBetween, applyAccountingChanges, applyAccountingDelta, postingBaseline };
