const assert = require("node:assert/strict");
const { generateKeyPairSync, randomUUID, sign } = require("node:crypto");
const { test } = require("node:test");
const mongoose = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const User = require("../models/User");
const UserDevice = require("../models/UserDevice");
const Installation = require("../models/Installation");
const { Authority, AuthorityEvent, DocumentSeries, NumberAllocation } = require("../models/FinancialAuthority");
const { createFinancialAuthority, classifyReplay, expiryWindow } = require("../services/financialAuthority");
const { DOMAIN, activationBlockers } = require("../services/financialCoverage");
const { touchCloudAuthority } = require("../services/financialFence");
const { hashPayload } = require("../services/accountingCommand");
const { createOfflinePolicy } = require("../services/offlineCapabilities");
const { shouldRenew, defaultSettings } = require("../services/documentNumbers");
const { offlineVerifier } = require("../services/offlineReadTokens");

const binary = process.env.PURCHASE_TEST_MONGOD;
const series = { module: "trading", type: "purchase-internal", series: "TRD-P" };
const operations = [
  { module: "trading", operation: "purchase.create", ruleVersion: "trading-purchase-gross-discount-v2" },
  { module: "trading", operation: "sale.create", ruleVersion: "synthetic-sale-v1" },
];

test("exclusive authority and ranges on an isolated MongoDB replica set", {
  skip: !binary && "Set PURCHASE_TEST_MONGOD to the bundled test executable",
}, async (t) => {
  await isolatedMongo(t, binary, "authority");
  await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).init()));
  for (const model of [Authority, AuthorityEvent, DocumentSeries, NumberAllocation]) {
    await model.createCollection();
    await model.createIndexes();
  }
  const evidence = mongoose.connection.collection("authority_test_evidence");
  const ledger = mongoose.connection.collection("authority_test_financial_mutations");
  await Promise.all([evidence.createIndex({ type: 1 }), ledger.createIndex({ tenantId: 1 })]);
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const verification = offlineVerifier(key.publicKey);
  let now = Date.now();
  let observedBaseline;
  const engine = createFinancialAuthority({
    clock: () => now,
    signingKey: key.privateKey.export({ format: "pem", type: "pkcs8" }),
    approvedSeries: new Map([[JSON.stringify([series.module, series.type, series.series]), { fiscal: false }]]),
    ranges: { standard: 5, lowVolume: 2, maximum: 12 },
    syntheticEvidence: {
      async baseline(tenantId, activationId, session) {
        const result = await evidence.findOne({ _id: `baseline:${tenantId}:${activationId}` }, { session });
        observedBaseline?.();
        return result;
      },
      drain: (tenantId, epoch, session) => evidence.findOne({ _id: `drain:${tenantId}:${epoch}` }, { session }),
      recovery: (tenantId, epoch, session) => evidence.findOne({ _id: `recovery:${tenantId}:${epoch}` }, { session }),
    },
  });

  async function user(attrs = {}) {
    return User.create({ name: "Fixture", email: `${randomUUID()}@example.test`, password: "synthetic", ...attrs });
  }

  async function tenant() {
    const owner = await user();
    const id = String(owner._id);
    const installation = await Installation.create({ userId: owner._id, deviceId: randomUUID() });
    return { id, owner, request: () => ({ user: { id, accountRole: "owner" }, actorId: id,
      onlineAuthentication: { at: now, installationId: String(installation._id) } }) };
  }

  async function device(tenantId, actor) {
    const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = keys.publicKey.export({ format: "jwk" });
    const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
    const online = await Installation.create({ userId: actor._id, deviceId: randomUUID() });
    const row = await UserDevice.create({ userId: actor._id, deviceId: randomUUID(), offlineRead: {
      tenantId, loginInstallation: online._id, installationId: randomUUID(), publicKey: point.toString("base64url"),
      platform: "windows", status: "approved", generation: 3,
    } });
    return { id: String(row._id), generation: 3, proof: (challenge) => sign("sha256", Buffer.from(challenge), {
      key: keys.privateKey, dsaEncoding: "ieee-p1363",
    }).toString("base64url") };
  }

  const step = (f, action, row, input = {}) => engine.step(f.request(), action, { version: row.version, ...input });
  const prepare = (f, d, row) => step(f, "prepare", row, { deviceId: d.id, installationGeneration: d.generation, operations });
  async function setBaseline(f, row, changes = {}) {
    const current = await Authority.findById(f.id).lean();
    await evidence.replaceOne({ _id: `baseline:${f.id}:${row.activationId}` }, {
      type: "baseline", runtime: true, encrypted: true, backup: true, snapshotId: "snapshot-1", checkpointId: "checkpoint-1",
      digest: hashPayload({ snapshot: "synthetic-final" }), fence: current.fence, ...changes,
    }, { upsert: true });
  }
  async function activation(f, d) {
    const row = await prepare(f, d, await engine.initialize(f.request()));
    await setBaseline(f, row);
    const pending = await step(f, "barrier", row);
    return step(f, "activate", pending, { challenge: pending.challenge, proof: d.proof(pending.challenge), series: [series] });
  }

  async function cloudWrite(tenantId, path, afterFence = () => {}) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await touchCloudAuthority(tenantId, session, { provisioned: true });
        await afterFence();
        await ledger.insertOne({ tenantId, path, synthetic: true }, { session });
      }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
    } finally { await session.endSession(); }
  }

  await t.test("implicit cloud ownership and the unavailable production management surface", async () => {
    const f = await tenant();
    const production = createFinancialAuthority();
    const initial = await production.status(f.request());
    assert.deepEqual([initial.state, initial.epoch, initial.productionActivationEnabled, initial.offlinePostingEnabled], ["cloud", 1, false, false]);
    assert.ok(initial.blockers.includes("shared.import-restore-administration"));
    assert.ok(activationBlockers.includes("shared.jobs-provisioning-read-side-effects"));
    await assert.rejects(production.initialize(f.request()), { code: "AUTHORITY_ACTIVATION_UNAVAILABLE" });
    assert.equal(await Authority.countDocuments({ _id: f.id }), 0);
    assert.equal(createOfflinePolicy({ enabled: true, grants: [{ tenantId: f.id, module: "trading", operation: "purchase.create" }] })
      .assess({ tenantId: f.id }, "trading", "purchase.create").allowed, false);
    const staff = await user({ accountRole: "staff", businessOwnerId: f.id });
    await assert.rejects(engine.initialize({ ...f.request(), actorId: String(staff._id), user: { id: f.id, accountRole: "staff" } }), { code: "FORBIDDEN" });
    await assert.rejects(engine.initialize({ ...f.request(), onlineAuthentication: {} }), { code: "OWNER_REAUTH_REQUIRED" });
    const ownerRequest = f.request();
    ownerRequest.onlineAuthentication.at -= 310000;
    await assert.rejects(engine.initialize(ownerRequest), { code: "OWNER_REAUTH_REQUIRED" });
  });

  await t.test("device proof, tenant and generation checks, interrupted activation and one winner", async () => {
    const f = await tenant();
    const other = await tenant();
    const d = await device(f.id, f.owner);
    const wrong = await device(other.id, other.owner);
    const cloud = await engine.initialize(f.request());
    await assert.rejects(prepare(f, wrong, cloud), { code: "WRITER_DEVICE_INVALID" });
    await assert.rejects(prepare(f, { ...d, generation: 2 }, cloud), { code: "WRITER_GENERATION_CHANGED" });
    const preparing = await prepare(f, d, cloud);
    await assert.rejects(step(f, "activate", preparing), { code: "AUTHORITY_STATE_CONFLICT" });
    await assert.rejects(step(f, "barrier", preparing), { code: "BASELINE_UNVERIFIED" });
    await setBaseline(f, preparing, { backup: false });
    await assert.rejects(step(f, "barrier", preparing), { code: "BASELINE_UNVERIFIED" });
    await setBaseline(f, preparing);
    const barrier = await step(f, "barrier", preparing);
    assert.equal((await engine.status(f.request())).state, "activation_pending");
    assert.equal(await NumberAllocation.countDocuments({ tenantId: f.id }), 0);
    await assert.rejects(cloudWrite(f.id, "background"), { code: "AUTHORITY_CONFLICT" });
    const challenge = await engine.challenge(f.request());
    await assert.rejects(step(f, "activate", barrier, { challenge, proof: wrong.proof(challenge), series: [series] }), { code: "WRITER_PROOF_REQUIRED" });
    await UserDevice.updateOne({ _id: d.id }, { $inc: { "offlineRead.generation": 1 } });
    await assert.rejects(step(f, "activate", barrier, { challenge, proof: d.proof(challenge), series: [series] }), { code: "WRITER_GENERATION_CHANGED" });
    await UserDevice.updateOne({ _id: d.id }, { $set: { "offlineRead.generation": 3 } });
    const invoke = () => step(f, "activate", barrier, { challenge, proof: d.proof(challenge), series: [series] });
    const attempts = await Promise.allSettled([invoke(), invoke()]);
    assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
    assert.equal(attempts.find(({ status }) => status === "rejected").reason.code, "AUTHORITY_STATE_CONFLICT");
    const active = attempts.find(({ status }) => status === "fulfilled").value;
    assert.equal(verification.read(active.activationResult).checkpointId, "checkpoint-1");
    assert.equal(active.epoch, 2);
    assert.equal(await NumberAllocation.countDocuments({ tenantId: f.id }), 1);
    assert.equal((await engine.status(other.request())).state, "cloud");
  });

  await t.test("in-flight transaction invalidates a stale barrier and reserved state fences cloud, import and jobs", async () => {
    const f = await tenant();
    const d = await device(f.id, f.owner);
    const preparing = await prepare(f, d, await engine.initialize(f.request()));
    await setBaseline(f, preparing);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const attempted = Promise.withResolvers();
    observedBaseline = attempted.resolve;
    const inFlight = cloudWrite(f.id, "in-flight", async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    const crossing = step(f, "barrier", preparing).then((value) => value, (error) => error);
    await attempted.promise;
    release.resolve();
    await inFlight;
    observedBaseline = undefined;
    assert.equal((await crossing).code, "BASELINE_UNVERIFIED");
    assert.equal((await engine.status(f.request())).state, "preparing");
    await setBaseline(f, preparing);
    const pending = await step(f, "barrier", preparing);
    const active = await step(f, "activate", pending, { challenge: pending.challenge, proof: d.proof(pending.challenge), series: [series] });
    assert.equal(active.state, "active");
    for (const writer of ["online-device-B", "direct-api", "scheduled-job", "administrative-import", "period-lock-fixture"]) {
      await assert.rejects(cloudWrite(f.id, writer), { code: "AUTHORITY_CONFLICT" });
    }
    assert.deepEqual((await ledger.find({ tenantId: f.id }).toArray()).map(({ path }) => path), ["in-flight"]);
  });

  await t.test("concurrent ranges never overlap, preserve tenant isolation and enforce writer actor permissions", async () => {
    const f = await tenant();
    const other = await tenant();
    const staff = await user({ accountRole: "staff", businessOwnerId: f.id, permissions: ["purchases.create"] });
    const d = await device(f.id, staff);
    const active = await activation(f, d);
    const grant = verification.read(await engine.fixtureWriteGrant(f.request(), { epoch: active.epoch }));
    assert.equal(grant.actorId, String(staff._id));
    assert.deepEqual(grant.operations, [operations[0]]);
    assert.equal(grant.exp - grant.issuedAt, expiryWindow);
    const time = verification.read(await engine.fixtureWriteTime(f.request(), { epoch: active.epoch, challenge: "X".repeat(32) }));
    assert.deepEqual([time.type, time.at, time.epoch, time.installationId], ["synthetic-write-time", now, active.epoch, grant.installationId]);
    await User.updateOne({ _id: staff._id }, { $set: { permissions: [] } });
    await assert.rejects(engine.fixtureWriteGrant(f.request(), { epoch: active.epoch }), { code: "FORBIDDEN" });
    const reserve = (lowVolume) => engine.reserve(f.request(), { epoch: active.epoch, series, lowVolume });
    await Promise.all([reserve(true), reserve(false)]);
    await assert.rejects(reserve(true), { code: "NUMBER_RANGE_LIMIT" });
    const numbers = await NumberAllocation.find({ tenantId: f.id }).sort("start").lean();
    assert.equal(numbers[0].start, 1);
    assert.equal(numbers[2].end, 12);
    assert.ok(numbers.slice(1).every((row, i) => row.start === numbers[i].end + 1));
    await assert.rejects(NumberAllocation.create({ ...numbers[0], _id: randomUUID() }), { code: 11000 });
    assert.equal((await DocumentSeries.findOne({ tenantId: f.id })).highWater, 12);
    const otherActive = await activation(other, await device(other.id, other.owner));
    assert.equal(otherActive.ranges[0].start, 1);
    assert.notEqual(otherActive.ranges[0].seriesId, active.ranges[0].seriesId);
    assert.equal(defaultSettings.standard, 100);
    assert.equal(defaultSettings.lowVolume, 25);
    assert.equal(defaultSettings.maximum, 500);
    assert.equal(shouldRenew(25, 100), true);
    assert.equal(shouldRenew(26, 100), false);
  });

  await t.test("expired grants, authenticated surrender and exceptional recovery preserve epochs and allocations", async () => {
    const f = await tenant();
    const d = await device(f.id, f.owner);
    const active = await activation(f, d);
    now += expiryWindow + 1;
    await assert.rejects(engine.fixtureWriteGrant(f.request(), { epoch: active.epoch }), { code: "AUTHORITY_STATE_CONFLICT" });
    await assert.rejects(cloudWrite(f.id, "expiry-must-not-transfer"), { code: "AUTHORITY_CONFLICT" });
    const frozen = await step(f, "freeze", active);
    const draining = await step(f, "drain", frozen);
    await assert.rejects(step(f, "verifyDrain", draining, { pending: 0, acknowledged: true }), { code: "DRAIN_UNVERIFIED" });
    const ranges = await DocumentSeries.find({ tenantId: f.id }).sort({ _id: 1 }).lean();
    await evidence.insertOne({ _id: `drain:${f.id}:${active.epoch}`, type: "drain", durablyDrained: true, finalSequence: 29,
      serverReceiptThrough: 29, checkpointId: "reconciled-29", numberHighWaterDigest: hashPayload(ranges.map(({ _id, highWater }) => [_id, highWater])) });
    const pending = await step(f, "verifyDrain", draining);
    await assert.rejects(step(f, "surrender", pending, { challenge: pending.challenge, proof: "bad" }), { code: "WRITER_PROOF_REQUIRED" });
    const surrendered = await step(f, "surrender", pending, { challenge: pending.challenge, proof: d.proof(pending.challenge) });
    assert.equal(surrendered.epoch, active.epoch + 1);
    assert.equal((await NumberAllocation.findById(active.ranges[0].allocationId)).status, "retired");
    await cloudWrite(f.id, "cloud-restored");
    await assert.rejects(prepare(f, d, surrendered), { code: "WRITER_INSTALLATION_RETIRED" });
    const d2 = await device(f.id, f.owner);
    const next = await activation(f, d2);
    assert.equal(next.ranges[0].start, 6);
    assert.equal(next.epoch, surrendered.epoch + 1);
    await assert.rejects(step(f, "beginRecovery", next, { reason: "lost" }), { code: "RECOVERY_EVIDENCE_REQUIRED" });
    await evidence.insertOne({ _id: `recovery:${f.id}:${next.epoch}`, type: "recovery", cloudCheckpoint: "last-cloud-29", backup: "outdated" });
    const recovery = await step(f, "beginRecovery", next, { reason: "outdated-backup" });
    await assert.rejects(step(f, "retire", recovery, { decision: "force" }), { code: "RECOVERY_APPROVAL_REQUIRED" });
    const audit = await AuthorityEvent.findOne({ tenantId: f.id, action: "beginRecovery" }).lean();
    assert.equal(audit.detail.previousEpoch, next.epoch);
    assert.equal(audit.detail.backup, "outdated");
    assert.equal(audit.detail.allocations.length, 1);
    const retired = await step(f, "retire", recovery, { recoveryId: audit.detail.id, decision: "quarantine-old-epoch" });
    assert.equal(retired.epoch, next.epoch + 1);
    assert.equal(classifyReplay(next.epoch, retired.epoch).disposition, "quarantine");
    await assert.rejects(cloudWrite(f.id, "no-automatic-release"), { code: "AUTHORITY_CONFLICT" });
    const restored = await step(f, "release", retired, { recoveryId: audit.detail.id });
    assert.equal(restored.epoch, retired.epoch);
    await cloudWrite(f.id, "authorized-recovery-cloud");
  });
});
