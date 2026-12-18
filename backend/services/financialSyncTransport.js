const { setTimeout: delay } = require("node:timers/promises");
const { hashPayload } = require("./accountingCommand");
const { protocol, syncError } = require("./syncProtocol");

function createFixtureSyncTransport({ origin, deviceId, getToken, sign, fetcher = fetch }) {
  const url = new URL(origin);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) throw new TypeError("The synchronization fixture must use an isolated loopback origin.");
  let uploadProof;
  async function request(path, body, signal) {
    const token = await getToken();
    if (!token) throw syncError("AUTHENTICATION_REQUIRED", "Sign in online to continue.", 401);
    let response;
    try {
      response = await fetcher(new URL(`/fixture-sync/${path}`, url), { method: "POST", signal, cache: "no-store",
        redirect: "error", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      signal?.throwIfAborted();
      throw syncError("NETWORK_UNAVAILABLE", "The synchronization endpoint could not be reached.", 503);
    }
    const reader = response.body.getReader();
    const pieces = [];
    let bytes = 0;
    try {
      for (;;) {
        const result = await reader.read();
        if (result.done) break;
        bytes += result.value.length;
        if (bytes > 4 * 1024 * 1024) throw syncError("API_UNAVAILABLE", "The synchronization response exceeds its bound.", 503);
        pieces.push(Buffer.from(result.value));
      }
    } catch (cause) {
      signal?.throwIfAborted();
      if (cause.statusCode) throw cause;
      throw syncError("NETWORK_UNAVAILABLE", "The synchronization response was interrupted.", 503);
    } finally { await reader.cancel().catch(() => {}); }
    let parsed;
    try { parsed = JSON.parse(Buffer.concat(pieces).toString("utf8")); }
    catch { throw syncError("API_UNAVAILABLE", "The synchronization API returned an unreadable response.", 503); }
    if (!response.ok) throw syncError(parsed.code || (response.status === 401 ? "AUTHENTICATION_REQUIRED" : "API_UNAVAILABLE"),
      "The synchronization request was rejected.", response.status);
    return parsed;
  }
  async function submit(purpose, body, signal) {
    const { challenge } = await request("challenge", { deviceId, purpose, v: protocol }, signal);
    const proof = await sign(`${challenge}.${hashPayload(body)}`);
    return request(purpose, { challenge, proof, body, v: protocol }, signal);
  }
  async function upload(body, signal) {
    for (let retry = 0; ; retry++) {
      if (!uploadProof || performance.now() >= uploadProof.until) {
        const { challenge } = await request("challenge", { deviceId, purpose: "upload", v: protocol }, signal);
        uploadProof = { challenge, until: performance.now() + 15000 };
      }
      const { challenge } = uploadProof;
      const proof = await sign(`${challenge}.${hashPayload(body)}`);
      try { return await request("upload", { challenge, proof, body, v: protocol }, signal); }
      catch (cause) {
        if (cause.code !== "DEVICE_PROOF_REQUIRED" || retry) throw cause;
        if (uploadProof?.challenge === challenge) uploadProof = undefined;
      }
    }
  }
  async function recovery(body, signal = AbortSignal.timeout(15000)) {
    for (let attempt = 0;; attempt++) {
      try { return await submit("recovery", body, signal); }
      catch (cause) {
        if (attempt === 2 || !["NETWORK_UNAVAILABLE", "API_UNAVAILABLE"].includes(cause.code)) throw cause;
        await delay(200 * (attempt + 1), undefined, { signal });
      }
    }
  }
  return Object.freeze({
    health: async (signal) => {
      const result = await request("challenge", { deviceId, purpose: "feed", v: protocol }, signal);
      return { ok: typeof result.challenge === "string" };
    },
    upload,
    feed: (cursor, signal) => submit("feed", { cursor }, signal),
    baseline: (signal) => submit("baseline", {}, signal),
    baselinePage: (continuation, signal) => submit("baseline", { paged: true, continuation: continuation ?? null }, signal),
    recovery,
    review: (body, signal = AbortSignal.timeout(15000)) => submit("review", body, signal),
    tradingStart: (epoch, signal) => submit("trading-start", { epoch }, signal),
    tradingStartPage: (epoch, page, transferId, signal) => submit("trading-start", { epoch, paged: true, page, transferId }, signal),
    drain: (proof, signal) => submit("drain", proof, signal),
  });
}

module.exports = { createFixtureSyncTransport };
