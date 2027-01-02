const { counterpartyLedgerContext, getSnapshotProof, rememberSnapshotProof, sendCompact } = require("./tradingLedgerTransport");

// The MongoDB snapshot is a majority-committed point in database history. Equal pinned snapshots
// prove equality even for writes that bypass Mongoose. Wall-clock times and document counts never do.
const unsupportedUntil = new WeakMap();
const streamsUnavailable = new WeakSet();
const capabilityErrors = new Set([20, 72, 115, 303, 40573, 40602]);

async function proveNoChanges(database, before, through, collections, ownerId) {
  // Wait for no new writes. The first relevant event invalidates the proof. An event strictly
  // beyond the read snapshot proves the stream passed every event at that snapshot, including
  // all events in a transaction. An empty batch or missing history proves nothing.
  if (streamsUnavailable.has(database)) return false;
  let reply;
  try {
    reply = await database.command({
      aggregate: 1,
      pipeline: [
        { $changeStream: { startAtOperationTime: before } },
        { $match: { $or: [
          { clusterTime: { $gt: through } },
          { clusterTime: { $gt: before, $lte: through }, $or: [
            { operationType: { $in: ["dropDatabase", "invalidate"] } },
            { "to.coll": { $in: collections } },
            { "ns.coll": { $in: collections }, $or: [
              { operationType: { $ne: "insert" } },
              // Skip another tenant's insert only when an owner is present and different.
              { "fullDocument.userId": { $in: [ownerId, String(ownerId)] } },
              { "fullDocument.createdBy": { $in: [ownerId, String(ownerId)] } },
              { "fullDocument.businessOwnerId": { $in: [ownerId, String(ownerId)] } },
              { "fullDocument.userId": null, "fullDocument.createdBy": null, "fullDocument.businessOwnerId": null },
            ] },
          ] },
        ] } },
        { $project: { _id: 1, clusterTime: 1 } },
      ],
      cursor: { batchSize: 1 },
      maxTimeMS: 350,
    }, { readPreference: "primary", promoteLongs: false });
    return reply.cursor?.firstBatch?.[0]?.clusterTime?.compare(through) > 0;
  } catch (error) {
    if (error.code === 13 || capabilityErrors.has(error.code)) streamsUnavailable.add(database);
    return false;
  } finally {
    const cursor = reply?.cursor;
    if (cursor?.id && String(cursor.id) !== "0" && cursor.ns?.startsWith(database.databaseName + ".")) {
      const collection = cursor.ns.slice(database.databaseName.length + 1);
      await database.command({ killCursors: collection, cursors: [cursor.id] }, { readPreference: "primary" }).catch(() => {});
    }
  }
}

async function withTradingSnapshot({ req, res, model, ownerId, context, collections, read, unchanged = {} }) {
  const database = model.db.db;
  if (!database || unsupportedUntil.get(database) > Date.now()) return read();
  const session = model.db.getClient().startSession({ snapshot: true });
  try {
    try {
      // Establish the read timestamp with an indexed tenant lookup before touching the ledger.
      await model.findOne({ userId: ownerId }).select("_id").lean().session(session).read("primary");
    } catch (error) {
      if (capabilityErrors.has(error.code)) unsupportedUntil.set(database, Date.now() + 60000);
      return await read();
    }
    const time = session.snapshotTime;
    if (!time || typeof time.compare !== "function") return await read();

    const { revision } = req.query;
    const previous = getSnapshotProof(context, revision);
    if (previous?.database === database) {
      const compared = time.compare(previous.time);
      if (compared === 0 || (compared > 0 && await proveNoChanges(database, previous.time, time, collections, ownerId))) {
        rememberSnapshotProof(context, revision, { database, time });
        return await sendCompact(req, res, { revision, ...unchanged });
      }
    }
    try {
      return await read({ session, database, time });
    } catch (error) {
      // A primary can lose a historical snapshot during failover or a long read. Retry once using
      // the existing full verification, without publishing a checkpoint described by that snapshot.
      if (!res.headersSent && [239, 246, 286].includes(error.code)) return await read();
      throw error;
    }
  } finally {
    await session.endSession().catch(() => {});
  }
}

const atSnapshot = (query, proof) => proof ? query.session(proof.session).read("primary") : query;

function withCounterpartySnapshot(req, res, type, models, read) {
  const Account = require("../models/Account");
  const JournalEntry = require("../models/JournalEntry");
  const Invoice = require("../models/Invoice");
  const ownerId = Account.schema.path("userId").cast(req.user.id);
  const collections = [Account, JournalEntry, ...models, ...(req.user.billBookEnabled && type !== "supplier" ? [Invoice] : [])]
    .map(model => model.collection.name);
  return withTradingSnapshot({
    req, res, model: Account, ownerId, collections, context: counterpartyLedgerContext(req, type), read,
    unchanged: req.user.billBookEnabled && type !== "supplier" ? { bookEnabled: true } : {},
  });
}

module.exports = { atSnapshot, withTradingSnapshot, withCounterpartySnapshot };
