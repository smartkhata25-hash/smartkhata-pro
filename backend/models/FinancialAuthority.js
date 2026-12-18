const mongoose = require("mongoose");
const { Schema } = mongoose;
// Production startup does not provision these collections or indexes.
const options = { versionKey: false, autoCreate: false, autoIndex: false };

const financialAuthority = new Schema({
  _id: String, // One authority record per tenant for the entire connected domain.
  domain: { type: String, required: true },
  state: { type: String, required: true },
  epoch: { type: Number, required: true },
  version: { type: Number, required: true },
  fence: { type: Number, required: true },
  legacyWriter: String,
  legacyRevision: Number,
  holder: Schema.Types.Mixed,
  activation: Schema.Types.Mixed,
  drain: Schema.Types.Mixed,
  recovery: Schema.Types.Mixed,
}, options);

const authorityEvent = new Schema({
  _id: String,
  tenantId: { type: String, required: true },
  domain: String,
  version: Number,
  epoch: Number,
  actorId: String,
  action: String,
  from: String,
  to: String,
  at: Date,
  detail: Schema.Types.Mixed,
}, options);

const series = new Schema({
  _id: String,
  tenantId: { type: String, required: true },
  module: String,
  type: String,
  series: String,
  fiscalPeriod: String,
  highWater: { type: Number, required: true },
  continuous: Schema.Types.Mixed,
}, options);

const allocation = new Schema({
  _id: String,
  tenantId: { type: String, required: true },
  seriesId: { type: String, required: true },
  domain: String,
  epoch: Number,
  holderId: String,
  installationId: String,
  installationGeneration: Number,
  start: Number,
  end: Number,
  remaining: Number,
  status: String,
  reservedAt: Date,
  retiredAt: Date,
  retirement: String,
}, options);
allocation.index({ seriesId: 1, start: 1 }, { unique: true });
allocation.index({ tenantId: 1, epoch: 1, status: 1 });
authorityEvent.index({ tenantId: 1, version: 1 });

module.exports = {
  Authority: mongoose.model("FinancialAuthority", financialAuthority),
  AuthorityEvent: mongoose.model("FinancialAuthorityEvent", authorityEvent),
  DocumentSeries: mongoose.model("FinancialDocumentSeries", series),
  NumberAllocation: mongoose.model("FinancialNumberAllocation", allocation),
};
