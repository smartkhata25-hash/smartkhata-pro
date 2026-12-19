const { hashPayload } = require("../backend/services/accountingCommand");
const { offlineVerifier, publicDeviceKey } = require("../backend/services/offlineReadTokens");
const { validateChunk, syncError } = require("../backend/services/syncProtocol");
const { chunkSize, digestOf, rootOf, maxAccounts, maxChunks, ledgerRequestBytes } = require("../backend/services/ledgerChunks");

// Complete Trading ledger history, kept in the same encrypted local database as the accounting copy. A ledger is stored as
// chunks of consecutive rows; a refresh asks only for the ledgers whose verified balance or version changed and receives only
// the chunks whose digest differs. Nothing is shown as complete unless every chunk was received and verified.
const indexId = "ledger-index";
const chunkId = (account, index) => `ledger-${account}-${index}`;
const rowShape = (row) => Array.isArray(row) && row.length === 14 && typeof row[0] === "string" &&
  Number.isSafeInteger(row[8]) && Number.isSafeInteger(row[9]) && row[8] >= 0 && row[9] >= 0;
const bad = () => { throw syncError("LEDGER_INTEGRITY", "The encrypted ledger history could not be verified."); };

// Customer, supplier and party accounts, plus cash and bank accounts, with a change stamp taken from the verified copy.
function ledgerTargets(records) {
  const found = new Map();
  for (const [key, row] of Object.entries(records ?? {})) if (key.startsWith("parties:") && /^[a-f0-9]{24}$/.test(row?.account)) found.set(row.account, "party");
  for (const [key, row] of Object.entries(records ?? {})) {
    if (key.startsWith("accounts:") && ["cash", "bank"].includes(row?.category) && !found.has(row.id)) found.set(row.id, "account");
  }
  return [...found].flatMap(([id, kind]) => {
    const account = records[`accounts:${id}`];
    return account && Number.isFinite(account.balance) ? [{ id, kind, stamp: `${account.version ?? 0}:${Math.round(account.balance * 100)}` }] : [];
  });
}

function createLedgerHistoryClient({ api, anchor, store, clock = Date.now }) {
  const verifier = offlineVerifier(publicDeviceKey(anchor));
  let active;

  // One device challenge (valid 45 s, bound to each request's own hash by the proof) serves all batches of a refresh.
  async function request(owner, token, packet, session) {
    const { identity, binding } = owner;
    if (!(session.claims?.exp > clock() + 5000)) {
      const { challenge: issued } = await api("/challenge", token, { purpose: "trading-ledger", deviceId: binding.id });
      session.challenge = issued;
      session.claims = verifier.read(issued);
    }
    const { challenge, claims } = session;
    if (claims?.type !== "trading-ledger" || claims.publicKey !== identity.publicKey || claims.deviceId !== binding.id ||
        claims.tenantId !== binding.tenantId || claims.actorId !== binding.actorId || claims.exp <= clock() ||
        !Number.isSafeInteger(claims.generation) || claims.generation < 1) bad();
    const proof = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey,
      Buffer.from(`${challenge}.${hashPayload(packet)}`))).toString("base64url");
    const wire = await api("/trading-ledger", token, { challenge, proof, request: packet });
    validateChunk(wire, verifier, "trading-ledger-history",
      { ...binding, clientDeviceId: binding.id, installationId: identity.id, installationGeneration: claims.generation });
    return wire.data;
  }

  function accept(entry, answer, target) {
    const { id, count, debit, credit, root, send, pending } = answer;
    const pieces = Math.ceil(count / chunkSize);
    if (id !== target.id || !Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(debit) || !Number.isSafeInteger(credit) ||
        !Array.isArray(answer.chunks) || answer.chunks.length !== pieces || answer.chunks.length > maxChunks ||
        answer.chunks.some((digest) => digest !== null && !/^[a-f0-9]{16}$/.test(digest)) || !/^[a-f0-9]{16}$/.test(root) ||
        !send || typeof send !== "object" || Array.isArray(send) || !Array.isArray(pending)) bad();
    // A null digest means the server found the chunk identical to the one this device sent as held; that is only believed when the
    // device really holds it, and the root over the complete list must then match.
    const held = entry?.local ?? [];
    const chunks = answer.chunks.map((digest, index) => digest ?? held[index] ?? bad());
    if (rootOf(chunks) !== root) bad();
    const writes = [];
    const local = chunks.map((digest, index) => {
      const rows = send[index];
      if (rows === undefined) return entry?.local?.[index] === digest ? digest : null;
      const expected = Math.min(chunkSize, count - index * chunkSize);
      if (!Array.isArray(rows) || rows.length !== expected || !rows.every(rowShape) || digestOf(rows) !== digest) bad();
      writes.push([chunkId(id, index), rows]);
      return digest;
    });
    if (Object.keys(send).some((key) => !(Number(key) >= 0 && Number(key) < pieces))) bad();
    const complete = local.every((digest) => digest !== null);
    return { writes, entry: { stamp: complete ? target.stamp : null, count, debit, credit, chunks, local, complete } };
  }

  async function update(token) {
    const owner = await store.owner();
    if (!owner?.binding?.id || owner.binding.tenantId !== owner.binding.actorId) return { state: "unavailable" };
    const checkpoint = await store.read(owner);
    if (!checkpoint) return { state: "unavailable" };
    const wanted = ledgerTargets(checkpoint.records);
    const loaded = await store.ledger(owner, ({ get }) => get(indexId));
    let index = loaded?.accounts ? loaded : { accounts: {} };
    let queue = wanted.filter((target) => index.accounts[target.id]?.stamp !== target.stamp);
    let received = 0;
    const session = {};
    const alone = new Set();
    for (let round = 0; queue.length && round < 400; round++) {
      let batch = alone.has(queue[0].id) ? [queue[0]] : queue.slice(0, maxAccounts);
      const describe = () => ({ protocol: 1, accounts: batch.map((target) => ({ id: target.id, kind: target.kind, have: index.accounts[target.id]?.local ?? [] })) });
      let packet = describe();
      // Very long ledgers carry long digest lists: keep each request small.
      while (batch.length > 1 && JSON.stringify(packet).length > ledgerRequestBytes - 2000) { batch = batch.slice(0, Math.ceil(batch.length / 2)); packet = describe(); }
      let data;
      try { data = await request(owner, token, packet, session); } catch (error) {
        if (error?.reason !== "LEDGER_TOO_LARGE") throw error;
        if (batch.length > 1) {
          // One ledger in the batch is above the technical ceiling: ask for them one by one to find it.
          batch.forEach((target) => alone.add(target.id));
          continue;
        }
        // That ledger is never presented as complete; the rest of the business continues normally.
        const [target] = batch;
        index = { accounts: { ...index.accounts, [target.id]: { stamp: target.stamp, count: 0, debit: 0, credit: 0, chunks: [], local: [],
          complete: false, tooLarge: true } } };
        await store.ledger(owner, ({ put }) => put([[indexId, index]]));
        queue = queue.filter((item) => item.id !== target.id);
        continue;
      }
      if (!Number.isSafeInteger(data.asOf) || data.asOf > clock() + 120000 || !Array.isArray(data.accounts) || data.accounts.length !== batch.length) bad();
      const writes = [];
      const accounts = { ...index.accounts };
      batch.forEach((target, position) => {
        const result = accept(accounts[target.id], data.accounts[position], target);
        writes.push(...result.writes);
        accounts[target.id] = { ...result.entry, asOf: data.asOf };
        received += result.writes.length;
      });
      index = { accounts };
      await store.ledger(owner, ({ put }) => put([...writes, [indexId, index]]));
      queue = [...queue.filter((target) => !batch.includes(target)), ...batch.filter((target) => !index.accounts[target.id].complete)];
    }
    return { state: queue.length ? "partial" : "complete", accounts: wanted.length, chunks: received };
  }

  return Object.freeze({
    refresh(token) {
      if (!active) active = update(token).finally(() => { active = undefined; });
      return active;
    },
  });
}

// The stored ledger of one account when it is complete and intact, otherwise null (the caller must say so).
async function readLedgerHistory(store, owner, accountId) {
  if (typeof store.ledger !== "function") return null;
  return store.ledger(owner, ({ get }) => {
    const entry = get(indexId)?.accounts?.[accountId];
    if (!entry?.complete || entry.local?.length !== entry.chunks?.length) return null;
    const rows = [];
    for (const [position, digest] of entry.chunks.entries()) {
      const chunk = get(chunkId(accountId, position));
      if (!Array.isArray(chunk) || digestOf(chunk) !== digest) return null;
      rows.push(...chunk);
    }
    return rows.length === entry.count ? { rows, debit: entry.debit, credit: entry.credit, asOf: entry.asOf, stamp: entry.stamp } : null;
  });
}

module.exports = { createLedgerHistoryClient, readLedgerHistory, ledgerTargets };
