const assert = require("node:assert/strict");
const { generateKeyPairSync } = require("node:crypto");
const { test } = require("node:test");
const { createReplica, generateIdentity, seal, unseal } = require("../frontend/src/offline/replica.mjs");
const { offlineSigner, nonce, verifyProof } = require("../backend/services/offlineReadTokens");
const { digest } = require("../backend/services/offlineReadPolicy");

const password = "synthetic-only passphrase";
const tenantId = "100000000000000000000001";
const actorId = "100000000000000000000002";
const deviceId = "100000000000000000000003";

function fixture() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signer = offlineSigner(privateKey.export({ type: "pkcs8", format: "pem" }));
  const jwk = publicKey.export({ format: "jwk" });
  const anchor = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  let now = Date.now();
  let durable;
  let device;
  let mode;
  let revision = "policy1";
  let failedWrite = false;
  const store = {
    makeIdentity: generateIdentity,
    async load() { return durable; },
    async save(state) { durable = state; },
    async clear() { durable = undefined; },
    async discard({ packed, meta, ...state }) { durable = state; return state; },
    async publish(state, envelope, key) {
      const packed = await seal(key, JSON.stringify(envelope), "test-replica");
      if (failedWrite) throw new Error("injected store failure");
      durable = { ...state, packed };
    },
    async read(state, key) { return JSON.parse(await unseal(key, state.packed, "test-replica")); },
  };

  async function api(route, token, body) {
    if (token === "revoked") throw Object.assign(new Error("denied"), { code: "DENIED" });
    if (route === "/status") return { tenantId, actorId, enabled: true };
    if (route === "/challenge") {
      const key = body.purpose === "enroll" ? body : device;
      return { challenge: signer.issue({ tenantId, actorId, deviceId, type: body.purpose, revision,
        exp: now + 60000, installationId: key.installationId, publicKey: key.publicKey, platform: "browser" }) };
    }
    const challenge = signer.read(body.challenge);
    assert.ok(verifyProof(challenge.publicKey, body.challenge, body.proof));
    if (route === "/enroll") {
      device = challenge;
      return { id: deviceId, actorId, platform: "browser" };
    }
    if (mode === "interrupt") throw new Error("interrupted download");
    const asOf = now;
    const snapshot = JSON.stringify({ module: "trading", asOf: new Date(asOf).toISOString(),
      from: new Date(asOf - 86400000).toISOString(), projections: { products: [{ id: "item", name: "PRIVATE-SYNTHETIC", sellingRate: 0,
        ...(mode === "browser-financial" ? { purchaseRate: 1000 } : {}),
        ...(mode === "invalid-quantity" ? { sellingRate: { amount: 1000 } } : {}) }] } });
    const grant = signer.issue({ type: "offline-read", platform: "browser", version: 1, tenantId,
      actorId: mode === "cross-actor" ? tenantId : actorId, deviceId, installationId: device.installationId, publicKey: device.publicKey,
      permissionRevision: revision, generation: 2, scope: ["catalog"], snapshotId: nonce(),
      hash: digest(snapshot), asOf, exp: now + 86400000 });
    return { grant: mode === "bad-signature" ? grant.slice(0, -10) + "AAAAAAAAAA" : grant, snapshot };
  }

  const open = () => createReplica({ store, api, anchor, platform: "browser", clock: () => now });
  return { open, advance: (ms) => { now += ms; }, state: () => durable,
    mode: (value) => { mode = value; }, revision: (value) => { revision = value; }, failWrite: () => { failedWrite = true; },
    clearStorage: () => { durable = undefined; } };
}

test("signed replica persists ciphertext, a nonextractable identity and offline-only unlock", async () => {
  const f = fixture();
  const client = f.open();
  await assert.rejects(client.unlock(password), { code: "ENROLLMENT_REQUIRED" });
  await client.enroll("online", password);
  await client.refresh("online");
  assert.equal(JSON.stringify(f.state()).includes("PRIVATE-SYNTHETIC"), false);
  assert.equal(f.state().identity.privateKey.extractable, false);
  const reopened = f.open();
  await assert.rejects(reopened.read(), { code: "LOCKED" });
  await reopened.unlock(password);
  const result = await reopened.read();
  assert.equal(result.snapshot.projections.products[0].sellingRate, 0);
  assert.equal(result.snapshot.projections.products[0].purchaseRate, undefined);
  assert.equal(result.offlinePostingEnabled, false);
  f.advance(5 * 60000);
  await assert.rejects(reopened.read(), { code: "LOCKED" });
});

test("attempt delays and the five-attempt lock survive reloading, and cleared storage requires enrollment", async () => {
  const f = fixture();
  await f.open().enroll("online", password);
  for (let attempt = 1; attempt <= 5; attempt++) {
    await assert.rejects(f.open().unlock("fixture wrong passphrase"), { code: attempt === 5 ? "ATTEMPT_LIMIT" : "UNLOCK_FAILED" });
    if (attempt < 5) await assert.rejects(f.open().unlock(password), { code: "RETRY_LATER" });
    f.advance(35000);
  }
  await assert.rejects(f.open().unlock(password), { code: "ATTEMPT_LIMIT" });
  f.clearStorage();
  await assert.rejects(f.open().unlock(password), { code: "ENROLLMENT_REQUIRED" });
  assert.ok((await f.open().enroll("online", password)).enrolled);
});

test("invalid, mismatched, browser-restricted and interrupted refreshes preserve the same verified snapshot", async () => {
  const f = fixture();
  const client = f.open();
  await client.enroll("online", password);
  await client.refresh("online");
  f.advance(2000);
  const original = f.state().packed;
  for (const mode of ["interrupt", "cross-actor", "bad-signature", "browser-financial", "invalid-quantity"]) {
    f.mode(mode);
    await assert.rejects(client.refresh("online"));
    assert.deepEqual(f.state().packed, original);
  }
  f.mode(undefined);
  f.failWrite();
  await assert.rejects(client.refresh("online"), /injected store failure/);
  assert.deepEqual(f.state().packed, original);
});

test("policy revision, revocation, clock rollback, expiry and logout withdraw snapshot access", async () => {
  const f = fixture();
  const client = f.open();
  await client.enroll("online", password);
  await client.refresh("online");
  f.advance(3000);
  f.revision("policy2");
  f.mode("interrupt");
  await assert.rejects(client.refresh("online"));
  assert.equal(f.state().packed, undefined);
  f.mode(undefined);
  await client.refresh("online");
  f.advance(-4000);
  await assert.rejects(client.read(), { code: "CLOCK_ROLLBACK" });
  f.advance(8000);
  await client.unlock(password);
  await client.refresh("online");
  f.advance(86400000);
  assert.equal((await client.status()).expired, true);
  await client.unlock(password);
  await client.refresh("online");
  await assert.rejects(client.authorize("revoked"), { code: "DENIED" });
  assert.equal(f.state(), undefined);
  await client.enroll("online", password);
  await client.logout();
  await assert.rejects(client.unlock(password), { code: "ENROLLMENT_REQUIRED" });
});

test("a different open tab locks its former snapshot after refresh or logout replaces shared storage", async () => {
  const f = fixture();
  const first = f.open();
  await first.enroll("online", password);
  await first.refresh("online");
  const other = f.open();
  await other.unlock(password);
  await other.read();
  f.advance(1500);
  f.revision("policy2");
  await first.refresh("online");
  assert.equal((await other.status()).unlocked, false);
  await assert.rejects(other.read(), { code: "LOCKED" });
  await other.unlock(password);
  await other.read();
  await first.logout();
  assert.equal((await other.status()).enrolled, false);
  await assert.rejects(other.read(), { code: "LOCKED" });
});
