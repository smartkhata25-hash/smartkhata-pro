const { finalSequenceProof } = require("./financialAuthority");
const { syncError } = require("./syncProtocol");

// Both the supplied authority and transport enforce loopback fixture scope.
function createManualFinancialMode({ authority, transport, ownerRequest, sign, outbox, worker, epoch, checkInterval = 5000 }) {
  const fail = (code, message) => { throw syncError(code, message, 409); };
  let running = false;
  let monitoring = false;
  let timer;
  let probe;
  let connection = null;
  let barrierConfirmed = false;
  let verified = false;
  let lastError = null;

  async function state() {
    return authority.status(await ownerRequest());
  }

  function requireHeld(row) {
    if (row.epoch !== epoch || row.holder?.numberMode !== "continuous") fail("STALE_AUTHORITY", "The prepared writer no longer holds this authority.");
  }

  async function step(row, action, detail = {}) {
    return authority.step(await ownerRequest(), action, { version: row.version, ...detail });
  }

  async function checkBackend() {
    if (!probe) probe = Promise.resolve().then(async () => {
      try {
        const result = await transport.health(AbortSignal.timeout(2500));
        return { ok: result?.ok === true, code: result?.code || "API_UNAVAILABLE" };
      } catch (cause) {
        return { ok: false, code: cause.code === "UND_ERR_ABORTED" || typeof cause.code !== "string"
          ? "NETWORK_UNAVAILABLE" : cause.code };
      }
    }).finally(() => { probe = undefined; });
    const result = await probe;
    connection = result.ok;
    return result;
  }

  function schedule(after) {
    if (!monitoring || timer || running) return;
    timer = setTimeout(async () => {
      timer = undefined;
      try {
        const local = outbox.status();
        if ((["active", "frozen"].includes(local.manual) || (local.manual === "verified" && !verified)) && !local.quarantined) {
          const health = await checkBackend();
          if (!monitoring) return;
          if (!health.ok && local.manual !== "active") lastError = health.code;
          if (!health.ok && ["NETWORK_UNAVAILABLE", "API_UNAVAILABLE"].includes(health.code) && !local.observedDisconnection) {
            outbox.recordBackendDisconnection();
          }
          if (health.ok && ((local.manual === "active" && local.observedDisconnection) || local.manual === "frozen" ||
              (local.manual === "verified" && !verified))) await mode.synchronize();
        }
      } catch (cause) { lastError = cause.code || "API_UNAVAILABLE"; }
      finally { schedule(checkInterval); }
    }, after);
    timer.unref?.();
  }

  const mode = Object.freeze({
    status: state,
    async connection() { return (await checkBackend()).ok; },
    progress: () => ({ connection, barrierConfirmed, lastError, running }),
    start() { monitoring = true; mode.notifyConnectivity(); },
    stop() { monitoring = false; clearTimeout(timer); timer = undefined; },
    notifyConnectivity() { clearTimeout(timer); timer = undefined; schedule(0); },
    async review(commandId, decision) {
      outbox.recordReview(await transport.review(outbox.reviewRequest(commandId, decision)));
      return outbox.conflicts();
    },
    async synchronize() {
      if (running) return { busy: true };
      running = true;
      try {
        const health = await checkBackend();
        if (!health.ok) {
          if (["NETWORK_UNAVAILABLE", "API_UNAVAILABLE"].includes(health.code)) outbox.recordBackendDisconnection();
          return { uploaded: 0, code: lastError = health.code };
        }
        const { finalSequence } = outbox.freezeForSync();
        let row = await state();
        if (row.state === "transferred" && row.epoch === epoch + 1 && outbox.status().manual === "verified") {
          barrierConfirmed = false; lastError = null;
          mode.stop();
          return { restored: true };
        }
        requireHeld(row);
        if (row.state === "surrender_pending") {
          barrierConfirmed = true; verified = true; lastError = null;
          return { verified: true };
        }
        if (row.state === "active") row = await step(row, "freeze", { finalSequence,
          proof: await sign(finalSequenceProof({ tenantId: row.tenantId, epoch, version: row.version, finalSequence })) });
        if (row.state === "frozen") row = await step(row, "drain");
        if (row.state !== "drain_pending" || row.frozenSequence !== finalSequence) fail("DRAIN_UNVERIFIED", "The final local and server sequences must match.");
        barrierConfirmed = true;
        if (!outbox.status().sealed) {
          for (let batch = 0; batch < 500; batch++) {
            const result = await worker.run({ manual: true });
            const local = outbox.status();
            if (local.quarantined) fail("REVIEW_REQUIRED", "Preserved records require financial review.");
            if (result.code || result.busy) { lastError = result.code || null; return result; }
            if (local.drainReady) break;
          }
        }
        await transport.drain(outbox.seal());
        await step(row, "verifyDrain");
        verified = true;
        lastError = null;
        return { verified: true };
      } catch (cause) {
        lastError = cause.code || "API_UNAVAILABLE";
        throw cause;
      } finally { running = false; schedule(checkInterval); }
    },
    async restore() {
      const restored = (row) => row.state === "transferred" && row.epoch === epoch + 1;
      const row = await state();
      if (restored(row) && outbox.status().manual === "verified") { mode.stop(); return row; }
      requireHeld(row);
      if (row.state !== "surrender_pending" || outbox.status().manual !== "verified") fail("DRAIN_UNVERIFIED", "Verify final reconciliation before restoring online mode.");
      const challenge = await authority.challenge(await ownerRequest());
      try {
        const current = await step(row, "surrender", { challenge, proof: await sign(challenge) });
        barrierConfirmed = false;
        mode.stop();
        return current;
      }
      catch (cause) {
        const current = await state();
        if (restored(current)) { barrierConfirmed = false; mode.stop(); return current; }
        throw cause;
      }
    },
  });
  return mode;
}

module.exports = { createManualFinancialMode };
