// Provision the 13 indexes required by the production offline financial mode.
//
// Usage (the connection string comes only from the MONGO_URI environment variable and is never printed):
//   node backend/scripts/ensureOfflineFinancialIndexes.js --database=<name>            dry run: reports, changes nothing
//   node backend/scripts/ensureOfflineFinancialIndexes.js --database=<name> --apply    creates only the missing indexes
//
// Safety: idempotent (present indexes are skipped); a unique index is never built over duplicate data (the duplicates are
// reported, nothing is renumbered or deleted); an index with the same key but different options is reported as a conflict
// and never dropped. Exit codes: 0 complete, 2 blocked (duplicates or conflicts), 3 dry run with missing indexes, 1 error.
const { requiredIndexes, inspectOfflineIndexes } = require("../services/offlineFinancialIndexes");

async function findDuplicates(db, spec, limit = 5) {
  const fields = Object.keys(spec.key);
  const group = Object.fromEntries(fields.map((field) => [field, `$${field}`]));
  return db.collection(spec.collection).aggregate([
    { $group: { _id: group, count: { $sum: 1 }, ids: { $push: "$_id" } } },
    { $match: { count: { $gt: 1 } } },
    { $limit: limit },
    { $project: { _id: 0, key: "$_id", count: 1, ids: { $slice: ["$ids", 5] } } },
  ], { allowDiskUse: true }).toArray();
}

const label = ({ collection, key, unique, ttl }) =>
  `${collection} ${JSON.stringify(key)}${unique ? " unique" : ""}${ttl ? " ttl(expireAfterSeconds 0)" : ""}`;

async function ensureOfflineFinancialIndexes(db, { apply = false } = {}) {
  const inspection = await inspectOfflineIndexes(db);
  const report = { apply, present: inspection.present.map(label), created: [], pending: [], duplicates: [],
    conflicts: inspection.conflicts.map((spec) => ({ index: label(spec), existing: spec.existing })), expiredRemovedByTtl: [] };
  for (const spec of inspection.missing) {
    if (spec.unique) {
      const duplicates = await findDuplicates(db, spec);
      if (duplicates.length) {
        report.duplicates.push({ index: label(spec), examples: duplicates });
        continue;
      }
    }
    if (!apply) {
      report.pending.push(label(spec));
      continue;
    }
    if (spec.ttl) {
      const expired = await db.collection(spec.collection).countDocuments({ expiresAt: { $lte: new Date() } });
      if (expired) report.expiredRemovedByTtl.push({ collection: spec.collection, documents: expired });
    }
    try {
      await db.collection(spec.collection).createIndex(spec.key, {
        ...(spec.unique && { unique: true }), ...(spec.ttl && { expireAfterSeconds: 0 }), writeConcern: { w: "majority" },
      });
      report.created.push(label(spec));
    } catch (error) {
      if (error.code === 11000) report.duplicates.push({ index: label(spec), examples: await findDuplicates(db, spec) });
      else if ([85, 86].includes(error.code)) report.conflicts.push({ index: label(spec), existing: [error.codeName || String(error.code)] });
      else throw error;
    }
  }
  // Final verification reads the server again; nothing is reported complete on the basis of the requests alone.
  const after = apply ? await inspectOfflineIndexes(db) : inspection;
  report.complete = after.present.length === requiredIndexes.length;
  report.exitCode = report.complete ? 0 : report.duplicates.length || report.conflicts.length ? 2 : apply ? 1 : 3;
  return report;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const mongoose = require("mongoose");
  const options = Object.fromEntries(argv.map((arg) => {
    const [name, ...value] = arg.replace(/^--/, "").split("=");
    return [name, value.length ? value.join("=") : true];
  }));
  const unknown = Object.keys(options).filter((name) => !["database", "apply"].includes(name));
  if (unknown.length || typeof options.database !== "string" || !/^[A-Za-z0-9_-]{1,63}$/.test(options.database)) {
    console.error("Usage: MONGO_URI=... node backend/scripts/ensureOfflineFinancialIndexes.js --database=<name> [--apply]");
    return 1;
  }
  if (!/^mongodb(\+srv)?:\/\//.test(env.MONGO_URI || "")) {
    console.error("Set MONGO_URI in the environment (it is never printed).");
    return 1;
  }
  try {
    await mongoose.connect(env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    // The operator names the database explicitly; a different connected database is refused before any read of its data.
    if (mongoose.connection.name !== options.database) {
      console.error("Refused: the connected database does not match --database.");
      return 1;
    }
    const report = await ensureOfflineFinancialIndexes(mongoose.connection.db, { apply: options.apply === true });
    console.log(JSON.stringify({ database: options.database, ...report }, null, 2));
    return report.exitCode;
  } catch (error) {
    console.error("Index provisioning failed:", error.codeName || error.code || error.name, error.message);
    return 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = { ensureOfflineFinancialIndexes, findDuplicates, main };
