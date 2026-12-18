const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const { checkIsolatedOfflineHost, checkProductionOfflineHost, verifyIsolatedOfflineReplica } = require("../services/isolatedOfflineHost");
const { isSyntheticFinancialDatabase, withConnectedFinancialExclusion } = require("../services/financialFence");
const { effectivePackage, offlineKillSwitchActive } = require("../services/offlinePackage");
const { requiredIndexes, inspectOfflineIndexes } = require("../services/offlineFinancialIndexes");
const { ensureOfflineFinancialIndexes } = require("../scripts/ensureOfflineFinancialIndexes");
const { Authority } = require("../models/FinancialAuthority");

const cohort = "6a0000000000000000000001";
const outsider = "6a0000000000000000000002";
const database = "smartkhata_production_test";

function productionEnv(uri, extra = {}) {
  return { SMARTKHATA_OFFLINE_HOST_MODE: "production", MONGO_URI: uri, SMARTKHATA_OFFLINE_PRODUCTION_DATABASE: database,
    SMARTKHATA_OFFLINE_READ_PRIVATE_KEY: "fixture", JWT_SECRET: "fixture", ...extra };
}

test("production offline mode configuration is explicit and fail-closed", () => {
  const uri = `mongodb+srv://app:secret@cluster.example.mongodb.net/${database}?retryWrites=true`;
  const env = productionEnv(uri);
  assert.equal(checkIsolatedOfflineHost({}), false);
  assert.throws(() => checkIsolatedOfflineHost({ SMARTKHATA_TRADING_PROVISIONAL_TENANTS: cohort }), { code: "ISOLATED_OFFLINE_HOST_INVALID" });
  // Production verification is deferred until the database connects; it never stops the online service.
  assert.equal(checkIsolatedOfflineHost(env), true);
  assert.equal(checkProductionOfflineHost(env), database);
  assert.equal(checkProductionOfflineHost(productionEnv(`mongodb://app:secret@h1:27017,h2:27017/${database}?replicaSet=rs`)), database);
  for (const bad of [{ SMARTKHATA_OFFLINE_PRODUCTION_DATABASE: "" }, { SMARTKHATA_OFFLINE_PRODUCTION_DATABASE: "other" },
    { MONGO_URI: uri.replace(database, "other") }, { MONGO_URI: uri.replace(`/${database}`, "") },
    { SMARTKHATA_OFFLINE_READ_PRIVATE_KEY: "" }, { JWT_SECRET: "" }]) {
    assert.throws(() => checkProductionOfflineHost({ ...env, ...bad }), { code: "ISOLATED_OFFLINE_HOST_INVALID" });
  }
});

test("emergency kill switch disables every offline entitlement without a database read", async () => {
  for (const value of [undefined, "", "off", "0", "false", " OFF "]) assert.equal(offlineKillSwitchActive({ SMARTKHATA_OFFLINE_KILL_SWITCH: value }), false);
  for (const value of ["on", "1", "true", "yes", "emergency"]) assert.equal(offlineKillSwitchActive({ SMARTKHATA_OFFLINE_KILL_SWITCH: value }), true);
  process.env.SMARTKHATA_OFFLINE_KILL_SWITCH = "on";
  try {
    // No connection exists in this test: the switch answers before any package lookup.
    assert.deepEqual(await effectivePackage(cohort), { state: "suspended", read: false, write: false });
  } finally { delete process.env.SMARTKHATA_OFFLINE_KILL_SWITCH; }
});

test("index provisioning, least privilege and cohort-only fencing on an isolated replica", { timeout: 120000 }, async (t) => {
  const uri = await isolatedMongo(t, process.env.SMARTKHATA_TEST_MONGOD || path.resolve(__dirname, "../../resources/mongodb/mongod.exe"),
    "production", { replicaName: "productionShape", authenticated: true });
  const { db } = mongoose.connection;
  assert.equal(mongoose.connection.name, database);
  assert.equal(isSyntheticFinancialDatabase(), false);

  // Existing data that a unique index would reject, and an index with the right key but other options.
  const owner = new mongoose.Types.ObjectId(cohort);
  await db.collection("counters").insertMany([{ type: "sale_invoice", userId: owner, seq: 7 }, { type: "sale_invoice", userId: owner, seq: 9 }]);
  await db.collection("financialauthorityevents").createIndex({ tenantId: 1, version: 1 }, { unique: true, name: "legacy_events" });

  const dry = await ensureOfflineFinancialIndexes(db);
  assert.equal(dry.exitCode, 2);
  assert.equal(dry.duplicates.length, 1);
  assert.match(dry.duplicates[0].index, /^counters /);
  assert.equal(dry.duplicates[0].examples[0].count, 2);
  assert.equal(dry.conflicts.length, 1);
  assert.equal(dry.pending.length, requiredIndexes.length - 2);
  assert.equal((await inspectOfflineIndexes(db)).present.length, 0, "a dry run changes nothing");

  const blocked = await ensureOfflineFinancialIndexes(db, { apply: true });
  assert.equal(blocked.exitCode, 2);
  assert.equal(blocked.created.length, requiredIndexes.length - 2);
  assert.equal(blocked.complete, false);
  assert.equal(await db.collection("counters").countDocuments(), 2, "duplicates are reported, never removed or renumbered");
  assert.ok((await db.collection("financialauthorityevents").listIndexes().toArray()).some(({ name }) => name === "legacy_events"),
    "a conflicting index is never dropped automatically");

  // The owner resolves both findings; the next run completes and further runs are no-ops.
  await db.collection("counters").deleteOne({ seq: 9 });
  await db.collection("financialauthorityevents").dropIndex("legacy_events");
  const applied = await ensureOfflineFinancialIndexes(db, { apply: true });
  assert.deepEqual([applied.exitCode, applied.complete, applied.created.length], [0, true, 2]);
  const again = await ensureOfflineFinancialIndexes(db, { apply: true });
  assert.deepEqual([again.exitCode, again.created.length, again.present.length], [0, 0, requiredIndexes.length]);

  // The command line refuses a database other than the one named by the operator.
  const script = path.resolve(__dirname, "../scripts/ensureOfflineFinancialIndexes.js");
  const run = async (args) => {
    const child = spawn(process.execPath, [script, ...args], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, MONGO_URI: uri },
      windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
    const [code] = await once(child, "close");
    assert.doesNotMatch(output, /syntheticFixtureApp:/, "the connection string is never printed");
    return { code, output };
  };
  assert.equal((await run(["--database=other"])).code, 1);
  assert.equal((await run([])).code, 1);
  const cli = await run([`--database=${database}`]);
  assert.equal(cli.code, 0, cli.output);
  assert.equal(JSON.parse(cli.output).complete, true);

  // A broad role (dbOwner) is refused: the mode stays closed and the online service keeps running.
  await db.collection("users").insertOne({ _id: owner, name: "Cohort owner", accountRole: "owner" });
  assert.equal(await verifyIsolatedOfflineReplica(mongoose.connection, productionEnv(uri)), false);
  assert.equal(isSyntheticFinancialDatabase(), false);

  // A login limited to readWrite on this database is accepted.
  const password = randomBytes(18).toString("hex");
  await db.command({ createUser: "offlineProductionApp", pwd: password, roles: [{ role: "readWrite", db: database }] });
  const limitedUri = uri.replace(/\/\/[^@]+@/, `//offlineProductionApp:${password}@`);
  await mongoose.disconnect();
  await mongoose.connect(limitedUri, { serverSelectionTimeoutMS: 3000 });
  assert.equal(await verifyIsolatedOfflineReplica(mongoose.connection, productionEnv(limitedUri, { SMARTKHATA_OFFLINE_PRODUCTION_DATABASE: "other" })), false);
  assert.equal(isSyntheticFinancialDatabase(), false);
  const env = productionEnv(limitedUri);
  assert.equal(await verifyIsolatedOfflineReplica(mongoose.connection, env), true);
  assert.equal(isSyntheticFinancialDatabase(), true);

  // No hosting list: only a business the Super Admin enabled (database entitlement) takes the connected-writer lease;
  // every other business keeps the unchanged online path, and enabling one needs no configuration change.
  assert.equal(await withConnectedFinancialExclusion(outsider, async () => "online"), "online");
  assert.equal(await withConnectedFinancialExclusion(cohort, async () => "online"), "online");
  assert.equal(await Authority.exists({ _id: outsider }), null);
  assert.equal(await Authority.exists({ _id: cohort }), null, "not enabled yet: no authority row");
  await mongoose.connection.db.collection("offlinepackages").insertOne({ _id: cohort, version: 1, settings: { mode: "entitlement", enabled: true, changedAt: Date.now() } });
  assert.equal(await withConnectedFinancialExclusion(cohort, async () => "fenced"), "fenced");
  const row = await Authority.findById(cohort).lean();
  assert.deepEqual([row.state, row.legacyWriter ?? null], ["cloud", null]);
  assert.equal(await withConnectedFinancialExclusion(outsider, async () => "online"), "online");
  assert.equal(await Authority.exists({ _id: outsider }), null);
  // Turning Offline off keeps the existing authority row, so the business stays fenced rather than bypassing a writer.
  await mongoose.connection.db.collection("offlinepackages").updateOne({ _id: cohort }, { $set: { "settings.enabled": false } });
  assert.equal(await withConnectedFinancialExclusion(cohort, async () => "still fenced"), "still fenced");
  assert.ok(await Authority.exists({ _id: cohort }));

  // A changed configuration closes the mode until the next verified start.
  env.SMARTKHATA_OFFLINE_READ_PRIVATE_KEY = "another";
  assert.equal(isSyntheticFinancialDatabase(), false);
});
