import refreshReplica from "./refreshReplica.js";

const day = 86400000;
const maximumSnapshotBytes = 4 * 1024 * 1024;
const idleLimit = 5 * 60000;
const encoder = { encode: (value) => new TextEncoder().encode(value) };
const decoder = { decode: (value) => new TextDecoder("utf-8", { fatal: true }).decode(value) };
const idPattern = /^[a-f0-9]{24}$/;
const browserFeatures = ["catalog", "stock"];

function error(code) {
  return Object.assign(new Error(code), { code });
}

function base64(bytes) {
  let value = "";
  for (const byte of new Uint8Array(bytes)) value += String.fromCharCode(byte);
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytes(encoded) {
  return Uint8Array.from(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
}

async function openSigned(token, anchor) {
  if (typeof token !== "string" || token.length > 8000 || !/^[\w-]+\.[\w-]{86}$/.test(token)) throw error("INVALID_GRANT");
  const [encoded, signature] = token.split(".");
  const verifier = await crypto.subtle.importKey("raw", bytes(anchor), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifier, bytes(signature), encoder.encode(encoded))) {
    throw error("INVALID_GRANT");
  }
  return JSON.parse(decoder.decode(bytes(encoded)));
}

async function generateIdentity(extractable = false) {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, extractable, ["sign", "verify"]);
  return {
    id: crypto.randomUUID(),
    publicKey: base64(await crypto.subtle.exportKey("raw", keys.publicKey)),
    privateKey: keys.privateKey,
  };
}

async function makeProof(identity, challenge) {
  return base64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey, encoder.encode(challenge)));
}

async function derive(passphrase, salt) {
  if (typeof passphrase !== "string" || passphrase.length < 12 || passphrase.length > 128) throw error("PASSPHRASE_LENGTH");
  const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: bytes(salt), iterations: 600000 },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

// Same key material as derive() (PBKDF2-SHA256, 600,000 iterations, 256 bits), returned as bytes so a Windows
// device can keep it inside its DPAPI-protected state after one successful passphrase unlock.
async function deriveRaw(passphrase, salt) {
  if (typeof passphrase !== "string" || passphrase.length < 12 || passphrase.length > 128) throw error("PASSPHRASE_LENGTH");
  const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(salt), iterations: 600000 }, material, 256));
}
const localAesKey = (raw) => crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);

async function seal(key, plaintext, purpose) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(purpose) }, key, encoder.encode(plaintext));
  return { iv: base64(iv), encrypted: base64(encrypted) };
}

async function unseal(key, envelope, purpose) {
  return decoder.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(envelope.iv), additionalData: encoder.encode(purpose) },
    key, bytes(envelope.encrypted)));
}

async function verifySnapshot(envelope, anchor, identity, binding, platform, now) {
  const claims = await openSigned(envelope?.grant, anchor);
  if (claims.type !== "offline-read" || claims.version !== 1 || claims.platform !== platform ||
      claims.installationId !== identity.id || claims.publicKey !== identity.publicKey ||
      claims.tenantId !== binding?.tenantId || claims.actorId !== binding.actorId || claims.deviceId !== binding.id ||
      !Array.isArray(claims.scope) || !claims.scope.length || !Number.isSafeInteger(claims.generation) ||
      !Number.isSafeInteger(claims.asOf) || !Number.isSafeInteger(claims.exp) || claims.asOf > now + 5 * 60000 ||
      claims.exp - claims.asOf > 7 * day || claims.exp <= claims.asOf || !claims.snapshotId || !claims.permissionRevision ||
      (platform === "browser" && (new Set(claims.scope).size !== claims.scope.length ||
        claims.scope.some((feature) => !browserFeatures.includes(feature))))) throw error("INVALID_GRANT");
  if (claims.exp <= now) throw error("EXPIRED");
  if (typeof envelope.snapshot !== "string" || envelope.snapshot.length > maximumSnapshotBytes) throw error("INVALID_SNAPSHOT");
  const encoded = encoder.encode(envelope.snapshot);
  if (encoded.byteLength > maximumSnapshotBytes || base64(await crypto.subtle.digest("SHA-256", encoded)) !== claims.hash) {
    throw error("INVALID_SNAPSHOT");
  }
  const snapshot = JSON.parse(envelope.snapshot);
  if (snapshot.module !== "trading" || Date.parse(snapshot.asOf) !== claims.asOf ||
      !Number.isFinite(Date.parse(snapshot.from)) || Date.parse(snapshot.from) >= claims.asOf || !snapshot.projections) {
    throw error("INVALID_SNAPSHOT");
  }
  if (platform === "browser") {
    const fields = new Set(["id", "name", "unit"]);
    if (claims.scope.includes("catalog")) fields.add("sellingRate");
    if (claims.scope.includes("stock")) fields.add("quantity");
    if (Object.keys(snapshot.projections).some((key) => key !== "products") || !Array.isArray(snapshot.projections.products) ||
        snapshot.projections.products.some((product) => !product || Array.isArray(product) || typeof product !== "object" ||
          Object.entries(product).some(([field, value]) => !fields.has(field) || (value !== null &&
            (["sellingRate", "quantity"].includes(field) ? !Number.isFinite(value) : typeof value !== "string"))))) throw error("INVALID_SNAPSHOT");
  }
  return { claims, snapshot };
}

function offlineApi(base, fetcher = fetch) {
  const url = new URL(base);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) {
    throw error("UNTRUSTED_API");
  }
  const root = url.href.replace(/\/$/, "") + "/api/offline-read";
  return async (path, token, body, method = body === undefined ? "GET" : "POST") => {
    if (typeof token !== "string" || !token || token.length > 4096) throw error("ONLINE_LOGIN_REQUIRED");
    let result;
    try {
      result = await fetcher(root + path, {
        method, cache: "no-store", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(30000),
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (cause) {
      // The request never produced a reply: an internet or timeout problem, not a server or account decision.
      const reason = cause?.name === "TimeoutError" || cause?.name === "AbortError" ? "NETWORK_TIMEOUT" : "NETWORK_UNREACHABLE";
      throw Object.assign(error("REFRESH_FAILED"), { reason });
    }
    if (!result.ok) {
      // The code stays DENIED so revocation still clears local data; the server's specific reason
      // (for example DEVICE_PENDING_APPROVAL) travels separately so the owner sees the right next step.
      const reply = await result.json().catch(() => null);
      const code = reply?.code;
      const stated = typeof code === "string" && /^[A-Z_]{4,32}$/.test(code) ? code : undefined;
      // A reply without a stated reason is classified by its status so a server fault is never shown as a connection or access problem.
      const reason = stated ?? (result.status >= 500 ? "SERVER_FAILURE" : result.status === 429 ? "RATE_LIMITED" : result.status === 401 ? "LOGIN_REQUIRED" : undefined);
      const details = reply?.details && typeof reply.details === "object" && !Array.isArray(reply.details) ?
        { unsynced: reply.details.unsynced, posted: reply.details.posted, state: reply.details.state } : undefined;
      throw Object.assign(error(result.status === 401 || result.status === 403 ? "DENIED" : "REFRESH_FAILED"),
        { status: result.status, ...(reason && { reason }), ...(details && { details }) });
    }
    // Keep bounded before parsing and before passing any data to local storage.
    const reader = result.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 2 * maximumSnapshotBytes + 16384) throw error("INVALID_SNAPSHOT");
        chunks.push(value);
      }
      const data = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
      return JSON.parse(decoder.decode(data));
    } finally { await reader.cancel().catch(() => {}); }
  };
}

function createReplica({ store, api, anchor, platform, clock = Date.now }) {
  let queue = Promise.resolve();
  let localKey;
  let unlockedUntil = 0;
  let grantView;
  let viewActive = false;
  let keyIdentity;
  let liveHigh = 0;
  // Windows: the state file is encrypted with DPAPI for the signed-in Windows user, so a random local key stored
  // inside it protects data as well as a passphrase would. Browsers keep the PBKDF2 passphrase.
  const deviceKeys = platform === "windows" && store.deviceKeyProtection === "dpapi";
  const lock = () => { localKey = undefined; keyIdentity = undefined; grantView = undefined; viewActive = false; unlockedUntil = 0; };
  const serial = (work) => (...args) => {
    const pending = queue.then(() => store.exclusive ? store.exclusive(() => work(...args)) : work(...args));
    queue = pending.catch(() => {});
    return pending;
  };
  async function clear() { lock(); await store.clear(); }
  async function stateAtTime() {
    const state = await store.load();
    const now = clock();
    if ((keyIdentity && keyIdentity !== state?.identity.id) ||
        (grantView && grantView.claims.snapshotId !== state?.meta?.id)) lock();
    if (state && (now < state.high || now < liveHigh)) {
      lock();
      if (state.meta) await store.discard(state);
      throw error("CLOCK_ROLLBACK");
    }
    liveHigh = now;
    if (state?.meta && now >= state.meta.exp) {
      lock();
      const updated = await store.discard({ ...state, high: now, expired: true });
      return { state: updated, now };
    }
    return { state, now };
  }
  function isUnlocked(now) {
    if (now >= unlockedUntil) lock();
    return Boolean(localKey);
  }
  function metadata(state, now) {
    return { enabled: true, enrolled: Boolean(state?.binding), actorId: state?.binding?.actorId, deviceId: state?.binding?.id, unlocked: isUnlocked(now),
      ready: Boolean(state?.meta), expired: Boolean(state?.expired), asOf: state?.meta?.asOf, from: state?.meta?.from,
      exp: state?.meta?.exp, scope: state?.meta?.scope || [], offlinePostingEnabled: false,
      passwordless: deviceKeys, deviceKey: Boolean(state?.localKey) };
  }
  async function proof(state, token, purpose) {
    const identity = state.identity;
    const { challenge } = await api("/challenge", token, purpose === "enroll" ? {
      purpose, platform, publicKey: identity.publicKey, installationId: identity.id,
    } : { purpose, deviceId: state.binding.id });
    const claims = await openSigned(challenge, anchor);
    if (claims.type !== purpose || claims.publicKey !== identity.publicKey || claims.exp <= clock() ||
        claims.actorId !== state.binding.actorId || claims.tenantId !== state.binding.tenantId ||
        (purpose === "enroll" ? claims.platform !== platform || claims.installationId !== identity.id : claims.deviceId !== state.binding.id)) {
      throw error("INVALID_GRANT");
    }
    return { proof: await makeProof(identity, challenge), challenge, revision: claims.revision };
  }
  return Object.freeze({
    status: serial(async () => { const { state, now } = await stateAtTime(); return metadata(state, now); }),
    enroll: serial(async (token, passphrase) => {
      const current = await api("/status", token);
      if (!idPattern.test(current.actorId) || !idPattern.test(current.tenantId)) throw error("ONLINE_LOGIN_REQUIRED");
      const previous = await store.load();
      if (previous?.binding?.actorId === current.actorId && previous.binding.tenantId === current.tenantId) throw error("ALREADY_ENROLLED");
      if (previous) {
        await clear();
        // A store that keeps its identity for pending financial reconciliation is never replaced by another account.
        if (await store.load()) throw error("OFFLINE_WORK_PRESERVED");
      }
      const now = clock();
      await store.preflight?.();
      const salt = base64(crypto.getRandomValues(new Uint8Array(32)));
      const raw = deviceKeys ? (passphrase ? await deriveRaw(passphrase, salt) : crypto.getRandomValues(new Uint8Array(32))) : null;
      const key = raw ? await localAesKey(raw) : await derive(passphrase, salt);
      const state = { identity: await store.makeIdentity(), high: now, binding: { tenantId: current.tenantId, actorId: current.actorId },
        salt, verifier: await seal(key, "offline-unlock-v1", "offline-unlock"), failures: 0, ...(raw && { localKey: base64(raw) }) };
      const device = await api("/enroll", token, await proof(state, token, "enroll"));
      if (!idPattern.test(device.id) || device.actorId !== current.actorId || device.platform !== platform) throw error("INVALID_GRANT");
      state.binding.id = device.id;
      await store.save(state);
      localKey = key;
      keyIdentity = state.identity.id;
      unlockedUntil = clock() + idleLimit;
      return { ...metadata(state, clock()), deviceId: device.id };
    }),
    unlock: serial(async (passphrase) => {
      const { state, now } = await stateAtTime();
      if (!state?.binding) throw error("ENROLLMENT_REQUIRED");
      if (state.failures >= 5) throw error("ATTEMPT_LIMIT");
      if (now < (state.retryAt || 0)) throw error("RETRY_LATER");
      lock();
      // A DPAPI device key needs no passphrase. A passphrase unlock on Windows migrates the device to its key once.
      const raw = state.localKey ? bytes(state.localKey) : deviceKeys ? await deriveRaw(passphrase, state.salt) : null;
      const key = raw ? await localAesKey(raw) : await derive(passphrase, state.salt);
      try {
        if (await unseal(key, state.verifier, "offline-unlock") !== "offline-unlock-v1") throw error("UNLOCK_FAILED");
      } catch {
        const failures = state.failures + 1;
        await store.save({ ...state, failures, high: now, retryAt: now + 2000 * 2 ** (failures - 1) });
        throw error(failures >= 5 ? "ATTEMPT_LIMIT" : "UNLOCK_FAILED");
      }
      if (state.meta) {
        const envelope = await store.read(state, key);
        grantView = await verifySnapshot(envelope, anchor, state.identity, state.binding, platform, now);
        if (grantView.claims.snapshotId !== state.meta.id) { lock(); throw error("INVALID_SNAPSHOT"); }
      }
      await store.save({ ...state, high: now, failures: 0, retryAt: 0, ...(raw && !state.localKey && { localKey: base64(raw) }) });
      localKey = key;
      keyIdentity = state.identity.id;
      unlockedUntil = clock() + idleLimit;
      return metadata(state, clock());
    }),
    refresh: serial(async (token) => {
      let { state, now } = await stateAtTime();
      if (!state?.binding) throw error("ENROLLMENT_REQUIRED");
      if (!isUnlocked(now)) throw error("LOCKED");
      try {
        const current = await api("/status", token);
        if (current.actorId !== state.binding.actorId || current.tenantId !== state.binding.tenantId) throw error("DENIED");
        const challenge = await proof(state, token, "refresh");
        if (state.meta && challenge.revision !== state.meta.revision) {
          grantView = undefined;
          viewActive = false;
          state = await store.discard(state);
        }
        return await refreshReplica({ baseline: () => api("/snapshot", token, challenge), async apply(envelope) {
          now = clock();
          if (now < liveHigh) throw error("CLOCK_ROLLBACK");
          const view = await verifySnapshot(envelope, anchor, state.identity, state.binding, platform, now);
          const { claims, snapshot } = view;
          if (claims.permissionRevision !== challenge.revision || (state.meta && claims.asOf <= state.meta.asOf)) throw error("INVALID_SNAPSHOT");
          const next = { ...state, expired: false, high: Math.max(now, state.high), meta: {
            id: claims.snapshotId, revision: claims.permissionRevision, from: snapshot.from, asOf: claims.asOf, exp: claims.exp, scope: claims.scope,
          } };
          await store.publish(next, envelope, localKey);
          grantView = view;
          unlockedUntil = clock() + idleLimit;
          return metadata(next, clock());
        } });
      } catch (cause) {
        if (cause.code === "DENIED") await clear();
        throw cause;
      }
    }),
    read: serial(async () => {
      const { state, now } = await stateAtTime();
      if (!isUnlocked(now)) throw error("LOCKED");
      if (!state?.meta || !grantView) throw error("MISSING_SNAPSHOT");
      if (state.meta.id !== grantView.claims.snapshotId) { lock(); throw error("LOCKED"); }
      if (!viewActive || now - state.high >= 10000) await store.save({ ...state, high: now });
      viewActive = true;
      unlockedUntil = now + idleLimit;
      return { ...metadata(state, now), snapshot: grantView.snapshot };
    }),
    authorize: serial(async (token) => {
      const { state, now } = await stateAtTime();
      try {
        const current = await api("/status", token);
        if (state?.binding && (state.binding.actorId !== current.actorId || state.binding.tenantId !== current.tenantId)) {
          await clear();
        } else if (state?.meta && current.enabled === false) {
          lock();
          await store.discard(state);
        } else if (state?.meta) {
          const challenge = await proof(state, token, "refresh");
          if (challenge.revision !== state.meta.revision) {
            grantView = undefined;
            viewActive = false;
            await store.discard(state);
          }
        }
        // A fresh sign-in re-binds this registered computer to the current login installation (it changes with app
        // updates or a new internet address). The device key proves it is the same computer; failures are ignored here.
        const kept = await store.load();
        if (kept?.binding?.id && kept.binding.actorId === current.actorId) {
          await proof(kept, token, "enroll").then((signed) => api("/enroll", token, signed)).catch(() => {});
        }
        const local = metadata(await store.load(), now);
        return { ...local, ...current, enabled: current.enabled ?? local.enabled };
      } catch (cause) {
        if (cause.code === "DENIED" && state) await clear();
        throw cause;
      }
    }),
    lock: serial(async () => { lock(); }),
    logout: serial(clear),
    devices: serial((token) => api("/devices", token)),
    heartbeat: serial(async (token) => {
      const { state } = await stateAtTime();
      if (!state?.binding?.id) return null;
      const { challenge, proof: signature } = await proof(state, token, "heartbeat");
      return api("/heartbeat", token, { challenge, proof: signature });
    }),
    prepareCheck: serial(async (token) => {
      const { state } = await stateAtTime();
      if (!state?.binding?.id) throw error("ENROLLMENT_REQUIRED");
      const { challenge, proof: signature } = await proof(state, token, "prepare-check");
      return api("/prepare-check", token, { challenge, proof: signature });
    }),
    rename: serial((token, id, name) => {
      if (!idPattern.test(id)) throw error("INVALID_DEVICE");
      return api(`/devices/${id}/identity`, token, { name }, "PATCH");
    }),
    prefer: serial((token, id) => {
      if (!idPattern.test(id)) throw error("INVALID_DEVICE");
      return api(`/devices/${id}/identity`, token, { prefer: true }, "PATCH");
    }),
    reportLost: serial((token, id, confirmation) => {
      if (!idPattern.test(id)) throw error("INVALID_DEVICE");
      return api(`/devices/${id}/lost`, token, confirmation);
    }),
    policy: serial((token, id, policy) => {
      if (!idPattern.test(id)) throw error("INVALID_DEVICE");
      return api(`/devices/${id}`, token, policy, "PATCH");
    }),
  });
}

export { createReplica, refreshReplica, offlineApi, generateIdentity, verifySnapshot, base64, bytes, seal, unseal };
