const { randomUUID } = require("node:crypto");
const { DocumentSeries, NumberAllocation } = require("../models/FinancialAuthority");
const { hashPayload } = require("./accountingCommand");
const { authorityError } = require("./financialFence");
const { DOMAIN } = require("./financialCoverage");
const { validSeriesPart } = require("./documentNumberFormat");
const { additionalTradingRules } = require("./tradingCommandCatalogue");

const documentTypes = Object.freeze({
  trading: Object.freeze(["sale-invoice", "purchase-internal", "sale-return", "purchase-return", "receipt", "payment", "transfer", "expense",
    ...new Set(Object.values(additionalTradingRules).map(({ series }) => series))]),
  travel: Object.freeze(["booking", "invoice", "refund", "receipt", "payment"]),
  weaving: Object.freeze(["purchase", "sale", "receipt", "payment", "beam-tag", "folding-tag", "stock-tag"]),
  installments: Object.freeze(["invoice", "collection", "receipt", "payment"]),
});
const defaultSettings = Object.freeze({ standard: 100, lowVolume: 25, renewalRatio: 0.25, maximum: 500 });

function documentSeries(tenantId, spec, approved) {
  const { module, type, series, fiscalPeriod = null } = spec || {};
  const key = JSON.stringify([module, type, series]);
  const policy = approved.get(key);
  if (!/^[a-f\d]{24}$/.test(tenantId) || !Object.hasOwn(documentTypes, module) ||
      !documentTypes[module].includes(type) || !validSeriesPart(series) || !policy ||
      (policy.fiscal ? !validSeriesPart(fiscalPeriod) || !policy.periods.includes(fiscalPeriod) : fiscalPeriod !== null)) {
    throw authorityError("NUMBER_SERIES_UNAPPROVED", "This document series or period is unavailable.", 400);
  }
  const fields = { tenantId, module, type, series, fiscalPeriod };
  return { _id: hashPayload(fields).slice(7), ...fields };
}

function numberSettings(overrides = {}) {
  const settings = { ...defaultSettings, ...overrides };
  if (![settings.standard, settings.lowVolume, settings.maximum].every((n) => Number.isSafeInteger(n) && n > 0) ||
      settings.standard > settings.maximum || settings.lowVolume > settings.maximum ||
      !(settings.renewalRatio > 0 && settings.renewalRatio < 1)) throw new TypeError("Invalid number range settings.");
  return Object.freeze(settings);
}

function shouldRenew(remaining, count, settings = defaultSettings) {
  return Number.isSafeInteger(remaining) && remaining >= 0 && Number.isSafeInteger(count) &&
    count > 0 && remaining <= count * settings.renewalRatio;
}

async function reserveRange(authority, spec, { approved, settings, lowVolume = false, session, now }) {
  if (!session?.inTransaction() || authority.state !== "active" || authority.domain !== DOMAIN || authority.holder.numberMode === "continuous") {
    throw authorityError("NUMBER_RESERVATION_UNAVAILABLE", "Number reservation requires an active fenced transaction.");
  }
  const series = documentSeries(authority._id, spec, approved);
  if (await DocumentSeries.exists({ _id: series._id, continuous: { $ne: null } }).session(session)) {
    throw authorityError("NUMBER_SERIES_UNAPPROVED", "The continuous counter has unverified authority history.");
  }
  const count = lowVolume ? settings.lowVolume : settings.standard;
  const [unused] = await NumberAllocation.aggregate([
    { $match: { tenantId: authority._id, seriesId: series._id, status: "reserved" } },
    { $group: { _id: null, count: { $sum: "$remaining" } } },
  ]).session(session);
  if ((unused?.count ?? 0) + count > settings.maximum) throw authorityError("NUMBER_RANGE_LIMIT", "This series has reached its unconsumed allocation limit.");
  const { _id, ...seriesFields } = series;
  const high = await DocumentSeries.findOneAndUpdate({ _id }, { $inc: { highWater: count }, $setOnInsert: seriesFields },
    { new: true, upsert: true, setDefaultsOnInsert: false, session }).lean();
  if (!Number.isSafeInteger(high.highWater)) throw authorityError("NUMBER_SERIES_EXHAUSTED", "This document series is exhausted.");
  const [range] = await NumberAllocation.create([{
    _id: randomUUID(), tenantId: authority._id, domain: DOMAIN, seriesId: _id, epoch: authority.epoch,
    holderId: authority.holder.id, installationId: authority.holder.installationId, installationGeneration: authority.holder.installationGeneration,
    start: high.highWater - count + 1, end: high.highWater, remaining: count, status: "reserved", reservedAt: new Date(now),
  }], { session });
  return { ...range.toObject(), series: { ...seriesFields } };
}

async function retireRanges(authority, reason, session, now) {
  await NumberAllocation.updateMany({ tenantId: authority._id, epoch: authority.epoch, status: "reserved" },
    { $set: { status: "retired", retiredAt: new Date(now), retirement: reason } }, { session });
  const continuous = { tenantId: authority._id, "continuous.epoch": authority.epoch };
  if (reason === "surrender") await DocumentSeries.updateMany(continuous, { $unset: { continuous: "" } }, { session });
  else await DocumentSeries.updateMany(continuous, { $set: { "continuous.uncertain": true } }, { session });
}

async function assignContinuousCounter(authority, spec, { approved, session }) {
  if (!session?.inTransaction() || authority.state !== "active" || authority.domain !== DOMAIN) {
    throw authorityError("NUMBER_RESERVATION_UNAVAILABLE", "Counter transfer requires an active fenced transaction.");
  }
  const { _id, ...fields } = documentSeries(authority._id, spec, approved);
  const observed = approved.get(JSON.stringify([fields.module, fields.type, fields.series])).onlineFloor;
  const saved = await DocumentSeries.findById(_id).session(session).lean();
  if (saved?.continuous || !Number.isSafeInteger(observed) || observed < 0 ||
      await NumberAllocation.exists({ tenantId: authority._id, seriesId: _id, status: "reserved" }).session(session)) {
    throw authorityError("NUMBER_SERIES_UNAPPROVED", "Reconcile the online high-water mark and previously reserved numbers first.");
  }
  const highWater = Math.max(saved?.highWater ?? 0, observed);
  if (!Number.isSafeInteger(highWater) || highWater >= Number.MAX_SAFE_INTEGER - 1) {
    throw authorityError("NUMBER_SERIES_EXHAUSTED", "This document series is exhausted.");
  }
  const continuous = { _id: randomUUID(), mode: "continuous", tenantId: authority._id, domain: DOMAIN, seriesId: _id,
    epoch: authority.epoch, holderId: authority.holder.id, installationId: authority.holder.installationId,
    installationGeneration: authority.holder.installationGeneration, start: highWater + 1,
    end: Number.MAX_SAFE_INTEGER - 1, status: "reserved" };
  await DocumentSeries.updateOne({ _id }, { $setOnInsert: fields, $set: { highWater, continuous } }, { upsert: true, session });
  return { ...continuous, series: fields };
}

module.exports = { documentTypes, documentSeries, defaultSettings, numberSettings, shouldRenew, reserveRange, retireRanges, assignContinuousCounter };
