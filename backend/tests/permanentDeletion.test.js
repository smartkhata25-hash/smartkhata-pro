const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const sift = require("sift").default;
const User = require("../models/User");
const UserDeletion = require("../models/UserDeletion");
const Installation = require("../models/Installation");
const LocalSession = require("../models/LocalSession");
const Notification = require("../models/Notification");
const InviteCode = require("../models/InviteCode");
const PasswordReset = require("../models/PasswordReset");
const { businessRecords, accountRecords, retainedRecordFiles } = require("../services/deletionRegistry");
const { Authority } = require("../models/FinancialAuthority");
const { ProvisionalBatch } = require("../models/FinancialSync");
const { execute, preview, startRecovery } = require("../services/permanentDeletion");
const { beginActivity } = require("../services/tenantActivity");
const { backupAllUsers } = require("../services/backupScheduler");
const { createBackup } = require("../services/backupService");
const { restoreBackup } = require("../services/restoreService");
const deletionController = require("../controllers/userDeletionController");
const protect = require("../middleware/authMiddleware");
const { S3Client } = require("@aws-sdk/client-s3");
const { BACKUP_DIR, TEMP_DIR } = require("../config/backupPaths");
const { cleanStorage, previewStorage } = require("../services/deletionStorage");
const { deleteTenantObject } = require("../services/cloudListService");

const id = () => String(new mongoose.Types.ObjectId());

function response() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.status = (status) => { res.statusCode = status; return res; };
  res.setHeader = () => {};
  res.json = (body) => { res.body = body; res.emit("finish"); return res; };
  return res;
}

function fixture(t) {
  const tables = new Map();
  const models = new Set([User, UserDeletion, InviteCode, PasswordReset, Authority, ProvisionalBatch, ...accountRecords,
    ...businessRecords.map(({ model }) => model)]);
  let failModel;

  function query(run) {
    let projection;
    let size;
    const operation = {
      select: (value) => { projection = value; return operation; },
      limit: (value) => { size = value; return operation; },
      session: () => operation,
      sort: () => operation,
      lean: () => operation,
      then: (resolve, reject) => Promise.resolve().then(() => {
        const value = run();
        if (!Array.isArray(value)) return structuredClone(value);
        const rows = structuredClone(value.slice(0, size));
        return projection === "_id" ? rows.map(({ _id }) => ({ _id })) : rows;
      }).then(resolve, reject),
    };
    return operation;
  }

  function set(row, key, value) {
    const keys = key.split(".");
    const last = keys.pop();
    const source = keys.reduce((object, part) => object[part] ??= {}, row);
    source[last] = value;
  }

  function update(row, changes) {
    for (const [key, value] of Object.entries(changes.$set || {})) set(row, key, value);
    for (const [key, value] of Object.entries(changes.$inc || {})) {
      const current = key.split(".").reduce((object, part) => object?.[part], row);
      set(row, key, (current || 0) + value);
    }
    for (const key of Object.keys(changes.$unset || {})) delete row[key];
    for (const [key, value] of Object.entries(changes.$push || {})) (row[key] ??= []).push(value);
    for (const [key, value] of Object.entries(changes.$addToSet || {})) {
      const list = row[key] ??= [];
      if (!list.includes(value)) list.push(value);
    }
    for (const [key, value] of Object.entries(changes.$pull || {})) {
      row[key] = (row[key] || []).filter((item) => value.$in ? !value.$in.includes(item) : item !== value);
    }
  }

  function matcher(filter) {
    assert.ok(Object.keys(filter).length, "A destructive or scoped fixture query must have a filter");
    return sift(filter);
  }

  for (const model of models) {
    tables.set(model, []);
    const rows = (filter) => tables.get(model).filter(matcher(filter));
    t.mock.method(model, "find", (filter = { _id: { $exists: true } }) => query(() => rows(filter)));
    t.mock.method(model, "findOne", (filter) => query(() => rows(filter)[0] || null));
    t.mock.method(model, "findById", (_id) => query(() => rows({ _id })[0] || null));
    t.mock.method(model, "exists", (filter) => query(() => rows(filter)[0] || null));
    t.mock.method(model, "countDocuments", (filter) => query(() => rows(filter).length));
    t.mock.method(model, "create", async (data) => {
      const documents = (Array.isArray(data) ? data : [data]).map((item) => ({ _id: id(), ...item }));
      tables.get(model).push(...documents);
      return Array.isArray(data) ? documents : documents[0];
    });
    t.mock.method(model, "updateOne", (filter, changes) => query(() => {
      const found = rows(filter)[0];
      if (found) update(found, changes);
      return { matchedCount: found ? 1 : 0 };
    }));
    t.mock.method(model, "updateMany", (filter, changes) => query(() => {
      const found = rows(filter);
      for (const row of found) update(row, changes);
      return { matchedCount: found.length };
    }));
    t.mock.method(model, "findOneAndUpdate", (filter, changes) => query(() => {
      const found = rows(filter)[0];
      if (found) update(found, changes);
      return found || null;
    }));
    t.mock.method(model, "deleteMany", (filter) => query(() => {
      if (model === failModel) throw Object.assign(new Error("fixture rollback"), { code: "FixtureFailure" });
      const found = rows(filter);
      tables.set(model, tables.get(model).filter((row) => !found.includes(row)));
      return { deletedCount: found.length };
    }));
  }
  // Transactions use a fixture snapshot so committed progress and rollback can
  // be checked without starting an application server or connecting to Mongo.
  let previous = Promise.resolve();
  t.mock.method(mongoose.connection, "transaction", (callback) => {
    const transaction = previous.then(async () => {
      const snapshot = [...tables].map(([model, data]) => [model, structuredClone(data)]);
      try {
        return await callback({ inTransaction: () => true });
      } catch (error) {
        for (const [model, data] of snapshot) tables.set(model, data);
        throw error;
      }
    });
    previous = transaction.catch(() => {});
    return transaction;
  });
  return { tables, failOn: (model) => { failModel = model; } };
}

async function user(overrides = {}) {
  const _id = id();
  return User.create({ _id, email: `${_id}@example.test`, name: "Fixture", role: "staff", accountRole: "owner", ...overrides });
}

const storage = {
  previewStorage: async () => ({ backupCount: 2, storageBytes: 100 }),
  cleanStorage: async (_id, checkpoint) => { await checkpoint(); return { status: "cleaned" }; },
};

test("registry classifies every current model and uses explicit ownership fields", () => {
  const registered = new Set([...businessRecords.map(({ model }) => model.modelName),
    ...accountRecords.map((model) => model.modelName), ...retainedRecordFiles, "User", "UserDeletion", "InviteCode", "PasswordReset", "SystemMigration"]);
  const names = fs.readdirSync(path.join(__dirname, "../models")).map((file) => path.basename(file, ".js"));
  assert.deepEqual([...registered].sort(), names.sort());
  for (const { model, field } of businessRecords) {
    assert.equal(model.schema.path(field).instance, "ObjectId");
  }
});

test("tenant preview and deletion preserve other data, revoke access, and resume after failures", async (t) => {
  const { tables, failOn } = fixture(t);
  const admin = await user({ role: "admin" });
  const owner = await user();
  const other = await user();
  const otherAdmin = await user({ role: "admin" });
  const staff = await user({ accountRole: "staff", businessOwnerId: owner._id });
  const request = { targetId: owner._id, tenantId: owner._id, adminId: admin._id, email: owner.email };
  await assert.rejects(preview(owner._id, admin._id, storage), /Block this account/);
  await assert.rejects(preview(admin._id, admin._id, storage), /Privileged/);
  await assert.rejects(preview(otherAdmin._id, admin._id, storage), /Privileged/);
  await Installation.create({ userId: owner._id, isActive: false });
  await Installation.create({ userId: staff._id, isActive: true });
  await LocalSession.create({ userId: staff._id });
  await InviteCode.create({ email: owner.email });
  await PasswordReset.create({ email: staff.email });
  await User.updateOne({ _id: staff._id }, { $set: { deletionHold: true } });
  await assert.rejects(preview(owner._id, admin._id, storage), /hold/);
  await User.updateOne({ _id: staff._id }, { $unset: { deletionHold: 1 } });
  const shared = await Notification.create({ userId: null, seenBy: [owner._id, staff._id, other._id] });
  await Notification.create({ userId: staff._id });
  for (const { model, field } of businessRecords) {
    await model.create([{ [field]: owner._id }, { [field]: other._id }]);
  }
  const info = await preview(owner._id, admin._id, storage);
  assert.equal(info.staffCount, 1);
  assert.equal(info.recordCount, businessRecords.length);
  assert.equal(info.backupCount, 4);
  assert.equal(info.storageBytes, 200);
  const authority = await Authority.create({ _id: owner._id, domain: "connected-financial", state: "transferred", epoch: 3 });
  await assert.rejects(execute(request, storage), /retained accounting evidence/);
  assert.equal((await Authority.findById(authority._id)).epoch, 3);
  assert.equal(await UserDeletion.findById(owner._id), null);
  await Authority.deleteMany({ _id: owner._id });
  await assert.rejects(execute({ ...request, email: owner.email.toUpperCase() }, storage), /no longer matches/);

  const release = await beginActivity(owner._id);
  await assert.rejects(execute(request, storage), /work in progress/);
  await release();

  let releaseStorage;
  let enteredStorage;
  const storageStarted = new Promise((resolve) => { enteredStorage = resolve; });
  const storagePaused = new Promise((resolve) => { releaseStorage = resolve; });
  const first = execute(request, {
    cleanStorage: async (targetId, checkpoint) => {
      assert.equal(targetId, owner._id);
      await checkpoint();
      enteredStorage();
      await storagePaused;
      throw Object.assign(new Error("temporary failure"), { code: "FixtureStorageFailure" });
    },
  });
  await storageStarted;
  assert.equal(await LocalSession.countDocuments({ userId: staff._id }), 0);
  assert.equal(await Installation.countDocuments({ userId: owner._id }), 0);
  await assert.rejects(beginActivity(owner._id), /unavailable/);
  await assert.rejects(execute(request, storage), /already running/);
  const scheduled = await backupAllUsers({ reason: "fixture", userIds: [owner._id] });
  assert.equal(scheduled.skipped, 1);
  releaseStorage();
  await assert.rejects(first, /FixtureStorageFailure/);
  assert.equal((await UserDeletion.findById(owner._id)).status, "failed");
  assert.equal((await User.findById(owner._id)).deletionPending, true);

  failOn(businessRecords[1].model);
  await assert.rejects(execute(request, storage), /FixtureFailure/);
  assert.equal(await businessRecords[0].model.countDocuments({ [businessRecords[0].field]: owner._id }), 0);
  assert.equal(await businessRecords[1].model.countDocuments({ [businessRecords[1].field]: owner._id }), 1);
  failOn(null);
  const result = await execute(request, { cleanStorage: async () => assert.fail("Storage checkpoint was lost") });
  assert.equal(result.status, "deleted");
  assert.equal(result.counts.User, 2);
  assert.equal(result.counts.LocalSession, 1);
  assert.equal(result.storage.status, "cleaned");
  assert.equal(await User.findById(owner._id), null);
  assert.equal(await User.findById(staff._id), null);
  assert.ok(await User.findById(other._id));
  assert.deepEqual((await Notification.findById(shared._id)).seenBy, [other._id]);
  assert.equal(tables.get(InviteCode).length, 0);
  assert.equal(tables.get(PasswordReset).length, 0);
  for (const { model, field } of businessRecords) {
    assert.equal(result.counts[model.modelName], 1);
    assert.equal(await model.countDocuments({ [field]: owner._id }), 0);
    assert.equal(await model.countDocuments({ [field]: other._id }), 1);
  }
  assert.equal((await createBackup(owner._id)).success, false);
  assert.equal((await restoreBackup(owner._id)).success, false);
});

test("expired deletion resumes from persisted checkpoints exactly once", async (t) => {
  fixture(t);
  const admin = await user({ role: "admin" });
  const owner = await user({ deletionPending: true, adminBlocked: true });
  const unrelated = await user();
  const first = businessRecords[0];
  const next = businessRecords[1];
  const leaseUntil = new Date(Date.now() + 60000);
  await UserDeletion.create({
    _id: owner._id, administratorId: admin._id, tenantId: owner._id,
    status: "deleting", lease: "old-worker", leaseUntil,
    finishedCollections: [first.model.modelName], counts: { [first.model.modelName]: 7 },
    storage: { status: "cleaned" },
  });
  await next.model.create([{ [next.field]: owner._id }, { [next.field]: unrelated._id }]);
  const request = { targetId: owner._id, tenantId: owner._id, adminId: admin._id, email: owner.email };
  const noStorage = { cleanStorage: () => assert.fail("Storage was already verified clean") };
  const listFirst = first.model.find;
  t.mock.method(first.model, "find", (...args) => {
    assert.notEqual(String(args[0][first.field]), owner._id, "Completed collections must be skipped");
    return listFirst(...args);
  });
  await assert.rejects(execute(request, noStorage), /already running/);
  assert.equal((await UserDeletion.findById(owner._id)).lease, "old-worker");
  await UserDeletion.updateOne({ _id: owner._id }, { $set: { leaseUntil: new Date(0) } });
  const interrupted = response();
  await deletionController.status({ params: { id: owner._id } }, interrupted);
  assert.equal(interrupted.body.state, "interrupted");
  assert.equal(interrupted.body.completedCollections, 1);
  assert.equal(interrupted.body.lease, undefined);

  await User.updateOne({ _id: owner._id }, { $set: { deletionHold: true } });
  await assert.rejects(execute(request, noStorage), /hold/);
  await User.updateOne({ _id: owner._id }, { $unset: { deletionHold: 1 } });
  await assert.rejects(execute({ ...request, tenantId: unrelated._id }, noStorage), /no longer matches/);
  await Authority.create({ _id: owner._id, domain: "connected-financial", state: "cloud", epoch: 1, legacyWriter: "retained-lock" });
  await assert.rejects(execute(request, noStorage), /retained accounting evidence/);
  assert.equal((await Authority.findById(owner._id)).legacyWriter, "retained-lock");
  assert.match((await UserDeletion.findById(owner._id)).failure, /Financial authority/);
  assert.ok(await User.findById(owner._id));
  // Only the fixture removes this authority record. Deletion recovery never clears a stale writer.
  await Authority.deleteMany({ _id: owner._id });

  const claims = await Promise.allSettled([execute(request, noStorage), execute(request, noStorage)]);
  assert.equal(claims.filter(({ status }) => status === "fulfilled").length, 1);
  const result = claims.find(({ status }) => status === "fulfilled").value;
  assert.equal(result.state, "deleted");
  assert.equal(result.completedCollections, businessRecords.length);
  assert.equal(result.counts[first.model.modelName], 7);
  assert.equal(result.counts[next.model.modelName], 1);
  assert.equal(await User.findById(owner._id), null);
  assert.ok(await User.findById(unrelated._id));
  assert.equal(await next.model.countDocuments({ [next.field]: unrelated._id }), 1);
});

test("automatic deletion recovery is closed without verified database isolation", async (t) => {
  fixture(t);
  const env = { SMARTKHATA_DELETION_RECOVERY: "true", SMARTKHATA_DELETION_RECOVERY_ID: "a".repeat(32),
    SMARTKHATA_OFFLINE_HOST_MODE: "isolated-loopback" };
  assert.equal(startRecovery(false, env), undefined);
  assert.equal(startRecovery(true, env), undefined);
  assert.equal(startRecovery(true, {}), undefined);
  await assert.rejects(execute({ targetId: id(), tenantId: id(), adminId: id(), recovery: true }), /unavailable/);
});

test("the verified recovery worker resumes only bound, storage-cleaned jobs and stops scheduling", async (t) => {
  fixture(t);
  const connection = mongoose.connection;
  for (const [key, value] of Object.entries({ readyState: 1, host: "127.0.0.1", name: "smartkhata_authority_test" })) {
    const descriptor = Object.getOwnPropertyDescriptor(connection, key);
    Object.defineProperty(connection, key, { configurable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(connection, key, descriptor);
      else delete connection[key];
    });
  }
  const client = { options: { directConnection: true } };
  t.mock.method(connection, "getClient", () => client);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const environment = "a".repeat(32);
  const env = { SMARTKHATA_DELETION_RECOVERY: "true", SMARTKHATA_DELETION_RECOVERY_ID: environment,
    SMARTKHATA_OFFLINE_HOST_MODE: "isolated-loopback" };
  const admin = await user({ role: "admin" });
  async function staged(overrides) {
    const owner = await user({ deletionPending: true, adminBlocked: true });
    await UserDeletion.create({
      _id: owner._id, administratorId: admin._id, tenantId: owner._id, status: "deleting",
      lease: "interrupted-worker", leaseUntil: new Date(0), recoveryAttempts: 0, counts: {},
      storage: { status: "cleaned" },
      authorization: { environment, email: owner.email, members: owner._id },
      ...overrides,
    });
    return owner._id;
  }
  const authorized = await staged();
  const legacy = await staged({ authorization: undefined });
  const unclean = await staged({ storage: { status: "incomplete" } });
  const active = await staged({ leaseUntil: new Date(Date.now() + 60000) });
  await Authority.create({ _id: authorized, domain: "connected-financial", state: "cloud", epoch: 1, fence: 0, legacyWriter: null });
  const stop = startRecovery(true, env);
  assert.equal(typeof stop, "function");
  t.mock.timers.tick(5000);
  await new Promise(setImmediate);
  await stop();
  const recovered = await UserDeletion.findById(authorized);
  assert.equal(recovered.status, "deleted", recovered.failure);
  assert.equal(await User.findById(authorized), null);
  t.mock.timers.tick(10 * 60 * 1000);
  for (const excluded of [legacy, unclean, active]) {
    assert.ok(await User.findById(excluded));
    assert.equal((await UserDeletion.findById(excluded)).recoveryAttempts, 0);
  }
});

test("staff deletion removes account data and preserves tenant business and activity", async (t) => {
  fixture(t);
  const admin = await user({ role: "admin" });
  const owner = await user();
  const staff = await user({ accountRole: "staff", businessOwnerId: owner._id, staffStatus: "blocked" });
  const { model, field } = businessRecords[0];
  const business = await model.create({ [field]: owner._id, createdBy: staff._id });
  await LocalSession.create({ userId: staff._id });
  assert.equal((await preview(staff._id, admin._id, storage)).recordCount, 0);
  const result = await execute({ targetId: staff._id, adminId: admin._id, email: staff.email, tenantId: owner._id }, storage);
  assert.equal(result.counts.User, 1);
  assert.ok(await User.findById(owner._id));
  assert.ok(await model.findById(business._id));
  assert.equal(await LocalSession.countDocuments({ userId: staff._id }), 0);
});

test("authorization, password recheck, and exact target binding reject unauthorized deletion", async (t) => {
  fixture(t);
  const administrator = await user({ role: "admin", password: await bcrypt.hash("fixture-secret", 4) });
  const owner = await user();
  const adminRequest = { user: { id: administrator._id, role: "admin", accountRole: "owner" }, actorId: administrator._id };
  const forbidden = response();
  const succeeded = response();
  deletionController.systemAdminOnly({ user: { role: "staff" } }, forbidden, () => assert.fail());
  assert.equal(forbidden.statusCode, 403);
  deletionController.systemAdminOnly(adminRequest, succeeded, () => { succeeded.passed = true; });
  assert.equal(succeeded.passed, true);

  const params = { id: owner._id };
  const locked = response();
  await deletionController.remove({ ...adminRequest, params, body: { email: owner.email, confirmed: true } }, locked);
  assert.equal(locked.statusCode, 400);

  const reauth = response();
  await deletionController.reauthenticate({ ...adminRequest, params, body: { password: "fixture-secret" } }, reauth);
  assert.match(reauth.body.proof, /^[0-9a-f]{64}$/);
  const mismatched = response();
  await deletionController.remove({
    ...adminRequest, params: { id: id() }, body: { email: owner.email, tenantId: owner._id, confirmed: true, proof: reauth.body.proof },
  }, mismatched);
  assert.equal(mismatched.statusCode, 403);

  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "isolated-token-fixture";
  try {
    const token = jwt.sign({ id: owner._id }, process.env.JWT_SECRET);
    await User.updateOne({ _id: owner._id }, { $set: { deletionPending: true } });
    const denied = response();
    await protect({ headers: { authorization: `Bearer ${token}` } }, denied, () => assert.fail());
    assert.equal(denied.statusCode, 403);
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test("cloud and local backup cleanup use exact tenant scopes and retain shared and sibling data", async (t) => {
  const owner = id();
  const other = id();
  const regular = `smartkhata-backup-${owner}-123.zip`;
  const legacyCloud = `users/${owner}/${regular}`;
  const unrelatedCloud = `users/${other}/files/sibling.pdf`;
  const attachment = `users/${owner}/files/attachment.pdf`;
  const objects = new Map([[legacyCloud, 25], [attachment, 15], [unrelatedCloud, 50]]);
  const dirs = new Map([
    [BACKUP_DIR, new Map([[regular, false], [`smartkhata-backup-${other}-123.zip`, false], ["shared-snapshot.zip", false]])],
    [TEMP_DIR, new Map([[`regular-${owner}-123-abc`, true], [`regular-${other}-123-abc`, true]])],
  ]);
  t.mock.method(fsPromises, "lstat", async (directory) => {
    if (!dirs.has(directory)) throw Object.assign(new Error("fixture directory absent"), { code: "ENOENT" });
    return { isDirectory: () => true, isSymbolicLink: () => false };
  });
  t.mock.method(fsPromises, "readdir", async (directory) => [...dirs.get(directory)].map(([name, directoryEntry]) =>
    ({ name, isDirectory: () => directoryEntry, isFile: () => !directoryEntry })));
  t.mock.method(fsPromises, "stat", async () => ({ size: 20 }));
  t.mock.method(fsPromises, "rm", async (location) => {
    assert.ok(dirs.get(path.dirname(location)).delete(path.basename(location)));
  });
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "ListObjectsV2Command") {
      assert.equal(command.input.Prefix, `users/${owner}/`);
      return { Contents: [...objects].map(([Key, Size]) => ({ Key, Size })) };
    }
    assert.equal(command.constructor.name, "DeleteObjectCommand");
    assert.ok(command.input.Key.startsWith(`users/${owner}/`));
    objects.delete(command.input.Key);
    return {};
  });
  const previous = { bucket: process.env.R2_BUCKET, endpoint: process.env.R2_ENDPOINT };
  process.env.R2_BUCKET = "fixture-bucket";
  process.env.R2_ENDPOINT = "https://example.test";
  try {
    const inventory = await previewStorage(owner);
    assert.equal(inventory.backupCount, 2);
    assert.equal(inventory.storageBytes, 60);
    await assert.rejects(deleteTenantObject(owner, unrelatedCloud), /outside the tenant namespace/);
    assert.equal((await cleanStorage(owner, async () => {})).status, "cleaned");
    assert.deepEqual([...objects.keys()], [unrelatedCloud]);
    assert.deepEqual([...dirs.get(BACKUP_DIR).keys()], [`smartkhata-backup-${other}-123.zip`, "shared-snapshot.zip"]);
    assert.deepEqual([...dirs.get(TEMP_DIR).keys()], [`regular-${other}-123-abc`]);
  } finally {
    if (previous.bucket === undefined) delete process.env.R2_BUCKET; else process.env.R2_BUCKET = previous.bucket;
    if (previous.endpoint === undefined) delete process.env.R2_ENDPOINT; else process.env.R2_ENDPOINT = previous.endpoint;
  }
});

test("admin block, unblock, messaging and invite still work with isolated fixtures", async (t) => {
  fixture(t);
  const admin = await user({ role: "admin" });
  const owner = await user();
  const oldResendKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = "fixture-no-email";
  try {
    const { deactivateDevice, activateDevice } = require("../controllers/authController");
    const { sendNotification } = require("../controllers/notificationController");
    const mailer = require.resolve("../utils/sendInviteEmail");
    require(mailer);
    const send = require.cache[mailer].exports;
    require.cache[mailer].exports = async (email) => assert.equal(email, "invite-fixture@example.test");
    const invitePath = require.resolve("../controllers/inviteController");
    try {
      const { generateCode } = require(invitePath);
      const adminUser = { role: "admin", accountRole: "owner", id: admin._id };
      const req = { user: adminUser, body: { userId: owner._id } };
      const blocked = response();
      await deactivateDevice(req, blocked);
      assert.equal(blocked.statusCode, 200);
      assert.equal((await User.findById(owner._id)).adminBlocked, true);
      assert.equal((await backupAllUsers({ reason: "fixture", userIds: [owner._id] })).skipped, 1);
      const unblocked = response();
      await activateDevice(req, unblocked);
      assert.equal(unblocked.statusCode, 200);
      assert.equal((await User.findById(owner._id)).adminBlocked, false);
      assert.ok(await Installation.exists({ userId: owner._id, isActive: true }));
      const message = response();
      await sendNotification({ user: adminUser, body: { userId: owner._id, message: "Hello test" } }, message);
      assert.equal(message.statusCode, 200);
      assert.ok(await Notification.exists({ userId: owner._id }));
      const invite = response();
      await generateCode({ user: adminUser, body: { email: "invite-fixture@example.test" } }, invite);
      assert.equal(invite.statusCode, 200);
      assert.match(invite.body.code, /^\d{6}$/);
    } finally {
      require.cache[mailer].exports = send;
      delete require.cache[invitePath];
    }
  } finally {
    if (oldResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = oldResendKey;
  }
});
