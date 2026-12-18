const { hashPayload } = require("../backend/services/accountingCommand");
const { offlineVerifier, publicDeviceKey } = require("../backend/services/offlineReadTokens");
const { validateChunk, syncError, writerBootstrapLimits } = require("../backend/services/syncProtocol");
const { applyAccountingChanges, applyAccountingDelta } = require("../backend/services/tradingReplicaProtocol");

function createAccountingReplicaClient({ api, anchor, store, clock = Date.now }) {
  const verifier = offlineVerifier(publicDeviceKey(anchor));
  const bad = (code = "REPLICA_INTEGRITY") => { throw syncError(code, "The encrypted accounting data could not be verified."); };
  let active;

  async function request(owner, token, packet, priorProof, fastCursor) {
    const { identity, binding } = owner;
    const challenge = priorProof?.claims.exp > clock() + 5000 ? priorProof.challenge :
      (await api("/challenge", token, { purpose: "trading-replica", deviceId: binding.id,
        ...(fastCursor && { cursor: fastCursor }) })).challenge;
    const claims = verifier.read(challenge);
    if (claims?.type !== "trading-replica" || claims.publicKey !== identity.publicKey || claims.deviceId !== binding.id ||
        claims.tenantId !== binding.tenantId || claims.actorId !== binding.actorId || claims.exp <= clock() ||
        !Number.isSafeInteger(claims.generation) || claims.generation < 1) bad();
    if (fastCursor && claims.checked === hashPayload(fastCursor)) return { unchanged: true, claims };
    const proof = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey,
      Buffer.from(`${challenge}.${hashPayload(packet)}`))).toString("base64url");
    const wire = await api("/trading-replica", token, { challenge, proof, request: packet });
    const scope = { ...binding, clientDeviceId: binding.id, installationId: identity.id, installationGeneration: claims.generation };
    return { wire, scope, claims, challenge };
  }

  function verifyTime({ asOf, validUntil }, prior) {
    if (!Number.isSafeInteger(asOf) || !Number.isSafeInteger(validUntil) || asOf > clock() + 120000 ||
        validUntil <= Math.max(clock(), asOf) || prior?.asOf > asOf || validUntil - asOf > 12 * 3600000) bad();
  }

  async function update(token, initial) {
    const owner = await store.owner();
    if (!owner?.binding?.id || owner.binding.tenantId !== owner.binding.actorId) bad("ENROLLMENT_REQUIRED");
    const prior = await store.read(owner);
    if (!prior && !initial) return { state: "preparation-required" };
    if (prior?.observedAt > clock()) bad("CLOCK_ROLLBACK");
    // A copy taken before offline Trading Parties existed is replaced once by a full verified copy that includes them.
    const current = prior?.records?.metadata?.partyVersion === 1;
    const fastCursor = current && prior?.validUntil > clock() + 3600000 ? prior.cursor : null;
    let result = await request(owner, token, { protocol: 2, features: ["parties"], cursor: current ? prior.cursor ?? null : null }, null, fastCursor);
    if (result.unchanged) {
      if (result.claims.generation !== prior.generation) bad();
      return { state: "data-ready", asOf: prior.asOf, validUntil: prior.validUntil, changed: 0 };
    }
    const first = result;
    const { wire, scope } = first;
    const claims = verifier.read(wire.token);
    verifyTime(wire.data, prior);
    if (claims?.type === "trading-accounting-unchanged") {
      validateChunk(wire, verifier, claims.type, scope);
      if (!prior || wire.data.id !== prior.id || wire.data.digest !== prior.digest) bad();
      const next = { ...prior, ...wire.data, asOf: prior.asOf, generation: scope.installationGeneration, observedAt: clock() };
      await store.publish(owner, next, prior);
      return { state: "data-ready", asOf: next.asOf, validUntil: next.validUntil, changed: 0 };
    }
    if (claims?.type === "trading-accounting-delta") {
      validateChunk(wire, verifier, claims.type, scope);
      const { cursor, digest, ...packet } = wire.data;
      if (!prior || !/^[a-f0-9-]{36}$/.test(packet.id) || packet.from !== prior.digest ||
          prior.generation !== scope.installationGeneration || typeof cursor !== "string" ||
          digest !== hashPayload(packet)) bad();
      const records = applyAccountingDelta(prior.records, packet);
      const { id, asOf, validUntil } = packet;
      await store.publish(owner, { id, asOf, validUntil, digest, records, cursor,
        observedAt: clock(), generation: scope.installationGeneration }, prior);
      return { state: "data-ready", asOf, validUntil, changed: packet.upsert.length + packet.remove.length };
    }
    const { id, pages, wireDigest, from, digest, asOf, validUntil, transferUntil, cursor } = wire.data;
    const { pageBytes } = writerBootstrapLimits;
    if (!/^[a-f0-9-]{36}$/.test(id) || !Number.isInteger(pages) || pages < 1 || pages > writerBootstrapLimits.pages ||
        transferUntil <= clock() || (from !== null && from !== prior?.digest)) bad();
    const parts = [];
    for (let page = 0; page < pages; page++) {
      if (page) result = await request(owner, token, { transfer: id, page }, result);
      validateChunk(result.wire, verifier, "trading-accounting-page", scope);
      const entry = result.wire.data;
      if (Object.entries({ id, pages, wireDigest, from, digest, asOf, validUntil, transferUntil, cursor, page })
        .some(([field, value]) => entry[field] !== value) || typeof entry.bytes !== "string") bad();
      const bytes = Buffer.from(entry.bytes, "base64");
      if (bytes.toString("base64") !== entry.bytes || bytes.length < 1 || bytes.length > pageBytes ||
          (page < pages - 1 && bytes.length !== pageBytes)) bad();
      parts.push(bytes);
    }
    const delta = JSON.parse(Buffer.concat(parts).toString());
    if (hashPayload(delta) !== wireDigest || delta.from !== from || delta.to !== digest) bad();
    const records = applyAccountingChanges(prior?.records ?? {}, delta);
    const next = { id, digest, asOf, validUntil, ...(cursor && { cursor }),
      observedAt: clock(), records, generation: scope.installationGeneration };
    await store.publish(owner, next, prior);
    return { state: "data-ready", asOf, validUntil, changed: delta.upsert.length + delta.remove.length };
  }

  return Object.freeze({
    refresh(token, initial = false) {
      if (!active) {
        active = { initial, token, pending: update(token, initial).finally(() => { active = undefined; }) };
        return active.pending;
      }
      if (active.token === token && (!initial || active.initial)) return active.pending;
      return active.pending.catch(() => {}).then(() => this.refresh(token, initial));
    },
    async status() {
      const owner = await store.owner();
      const prior = owner?.binding?.id ? await store.read(owner) : null;
      if (!prior) return { state: "preparation-required" };
      if (prior.observedAt > clock()) return { state: "recovery-required", asOf: prior.asOf };
      return { state: active ? "updating" : prior.validUntil > clock() ? "data-ready" : "data-outdated",
        asOf: prior.asOf, validUntil: prior.validUntil };
    },
  });
}

module.exports = { createAccountingReplicaClient };
