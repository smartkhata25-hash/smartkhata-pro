const mongoose = require("mongoose");
const { Schema } = mongoose;
const options = { autoCreate: false, autoIndex: false, versionKey: false };
const body = Schema.Types.Mixed;
const model = (name, fields, indexes = []) => {
  const schema = new Schema({ _id: String, tenantId: { type: String, required: true }, ...fields }, options);
  for (const [fields, constraints] of indexes) schema.index(fields, constraints);
  return mongoose.model(name, schema);
};

module.exports = {
  Inbox: model("FinancialSyncInbox", { epoch: Number, sequence: Number, commandId: String, identityHash: String, actorId: String,
    receipt: body, deviceId: String, installationId: String, generation: Number, createdAt: Date },
  [[{ tenantId: 1, epoch: 1, sequence: 1 }, { unique: true }]]),
  Document: model("FinancialSyncFixtureDocument", { module: String, permission: String, entityId: String,
    commandId: String, source: body, value: body, summary: body, version: Number, tombstone: Boolean }, [[{ tenantId: 1, _id: 1 }, {}]]),
  Effects: model("FinancialSyncFixtureEffects", { commandId: String, journal: [body], inventory: [body], payments: [body], accounts: [body], parties: [body], costing: [body] }),
  Stock: model("FinancialSyncFixtureStock", { module: String, entityId: String, quantity: Number, version: Number }),
  Consumed: model("FinancialSyncConsumedNumber", { seriesId: String, number: Number, commandId: String, epoch: Number },
    [[{ tenantId: 1, seriesId: 1, number: 1 }, { unique: true }]]),
  Cursor: model("FinancialSyncCursor", { sequence: Number }),
  Change: model("FinancialSyncChange", { sequence: Number, module: String, permission: String, commandId: String,
    changes: [body] }, [[{ tenantId: 1, sequence: 1 }, { unique: true }]]),
  Conflict: model("FinancialSyncConflict", { commandId: String, identityHash: String, epoch: Number, code: String, at: Date, binding: body, review: body }),
  Bootstrap: model("FinancialWriterBootstrap", { expiresAt: Date, manifest: body, bytes: String }, [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }]]),
  ReplicaChange: model("TradingAccountingReplicaChange", { fence: Number, change: body, expiresAt: Date },
    [[{ tenantId: 1, fence: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]]),
  ProvisionalBatch: model("TradingProvisionalBatch", { batchId: String, epoch: Number, binding: body, state: String, manifest: [body],
    checkpoint: String, recovery: body, next: Number, total: Number, issuedAt: Date, expiresAt: Date, seal: body, lost: body, closure: String, closedAt: Date }),
  ProvisionalReceipt: model("TradingProvisionalReceipt", { batchId: String, commandId: String, binding: body, amendment: body, reentry: body, draftHash: String,
    receipt: body }, [[{ tenantId: 1, batchId: 1 }, {}]]),
  Seal: model("FinancialSyncDrainSeal", { epoch: Number, commandHash: String, finalSequence: Number, checkpoint: Number,
    evidence: body }, [[{ tenantId: 1, epoch: 1 }, { unique: true }]]),
};
