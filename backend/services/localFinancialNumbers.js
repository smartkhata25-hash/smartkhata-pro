const { createHash, randomBytes } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { offlineVerifier } = require("./offlineReadTokens");
const { DOMAIN } = require("./financialCoverage");
const { formatNumber, validSeriesPart } = require("./documentNumberFormat");
const { additionalTradingRules } = require("./tradingCommandCatalogue");

const continuityRecord = "number-continuity";
const named = (code, message) => Object.assign(new Error(message), { code });
const refuse = (code, message) => { throw named(code, message); };
const decode = (record) => record === undefined ? undefined : JSON.parse(record.toString("utf8"));
const encode = (value) => Buffer.from(JSON.stringify(value));
const digest = (value) => createHash("sha256").update(value).digest("hex");
const identity = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const trustedClocks = new WeakSet();

function beginNumberClock(publicKey, { wall = Date.now, monotonic = () => performance.now() } = {}) {
  const verifier = offlineVerifier(publicKey);
  const challenge = randomBytes(24).toString("base64url");
  const startedAt = monotonic();
  let used = false;
  return Object.freeze({
    challenge,
    establish(token, { tenantId, epoch, installationId }) {
      const claims = verifier.read(token);
      const sampledAt = monotonic();
      if (used || !claims || claims.type !== "synthetic-write-time" || claims.challenge !== challenge ||
          claims.tenantId !== tenantId || claims.epoch !== epoch || claims.installationId !== installationId ||
          !Number.isSafeInteger(claims.at) || !Number.isFinite(sampledAt) || sampledAt < startedAt || sampledAt - startedAt > 120000) {
        refuse("WRITER_TIME_UNVERIFIED", "A fresh online trusted-time response is required.");
      }
      used = true;
      let lastWall = wall();
      let lastElapsed = sampledAt;
      const clock = Object.freeze({ tenantId, epoch, installationId,
        now() {
          const currentWall = wall();
          const elapsed = monotonic();
          if (!Number.isFinite(elapsed) || !Number.isFinite(currentWall) || currentWall < lastWall || elapsed < lastElapsed) {
            refuse("WRITER_TIME_UNVERIFIED", "The local clock moved backward. Verify the writer online.");
          }
          lastWall = currentWall;
          lastElapsed = elapsed;
          // Include the full round trip so transport latency cannot extend a grant.
          return claims.at + Math.ceil(elapsed - startedAt);
        },
      });
      trustedClocks.add(clock);
      return clock;
    },
  });
}

function assertTime(clock, context) {
  if (!trustedClocks.has(clock) || clock.tenantId !== context.tenantId || clock.epoch !== context.epoch ||
      clock.installationId !== context.installationId) refuse("WRITER_TIME_UNVERIFIED", "The writer needs a fresh trusted clock.");
  return clock.now();
}

const authorityFields = ["tenantId", "domain", "epoch", "holderId", "installationId", "installationGeneration"];
const matches = (record, context, fields) => fields.every((field) => record[field] === context[field]);

function assertGrant(record, context, command, clock) {
  const now = assertTime(clock, context);
  if (!record || record.type !== "synthetic-write-grant" || context.domain !== DOMAIN ||
      !matches(record, context, [...authorityFields, "actorId", "clientDeviceId"])) {
    refuse("STALE_AUTHORITY", "The grant does not match the current writer or actor.");
  }
  if (!Number.isSafeInteger(record.issuedAt) || !Number.isSafeInteger(record.exp) || record.issuedAt > now ||
      record.exp <= now || record.exp - record.issuedAt > 48 * 3600000) refuse("WRITER_GRANT_EXPIRED", "The write grant expired. Ownership was not transferred.");
  if (!record.operations?.some(({ module, operation, ruleVersion }) => module === command.module &&
      operation === command.operation && ruleVersion === command.ruleVersion)) {
    refuse("FORBIDDEN", "This grant does not permit the requested operation or accounting rule.");
  }
}

function localReceiptKey(seriesId, number) {
  if (!/^[a-f\d]{64}$/.test(seriesId) || !Number.isSafeInteger(number) || number < 1) refuse("NUMBER_INVALID", "Invalid document number.");
  return `num-${seriesId}-${number}`;
}

function requireContinuity(database, journal, context) {
  const anchorRevision = journal.metadata().revision;
  const meta = database.metadata();
  const mark = decode(journal.readRecord(continuityRecord));
  if (!mark || mark.storeId !== meta.storeId || !matches(mark, context, authorityFields) || mark.pending !== null || mark.revision !== meta.revision) {
    refuse("LOCAL_NUMBER_RECOVERY_REQUIRED", "The local number ledger is stale or a write was interrupted. Reconcile before retrying.");
  }
  return { mark, anchorRevision };
}

function writeMark(journal, expectedRevision, mark) {
  journal.transact(expectedRevision, (tx) => tx.put(continuityRecord, encode(mark)));
}

function initializeNumberContinuity(database, journal, context, clock) {
  assertTime(clock, context);
  const meta = database.metadata();
  if (context.domain !== DOMAIN || database === journal || meta.revision !== 0 || journal.metadata().revision !== 0 ||
      journal.metadata().storeId === meta.storeId) refuse("LOCAL_NUMBER_RECOVERY_REQUIRED", "Initialize continuity only on independently created empty stores.");
  // The continuity store lives outside the numbered database and its backup path.
  writeMark(journal, 0, { ...Object.fromEntries(authorityFields.map((key) => [key, context[key]])),
    storeId: meta.storeId, revision: 0, pending: null });
}

function numberedTransaction(database, journal, context, work) {
  const { mark, anchorRevision } = requireContinuity(database, journal, context);
  const pending = { ...mark, pending: mark.revision + 1 };
  writeMark(journal, anchorRevision, pending);
  let result;
  try {
    result = database.transact(mark.revision, work);
  } catch (error) {
    // An interrupted process leaves the pending mark durable. A confirmed synchronous rollback may clear it.
    if (database.metadata().revision === mark.revision) writeMark(journal, anchorRevision + 1, mark);
    throw error;
  }
  writeMark(journal, anchorRevision + 1, { ...mark, revision: pending.pending, pending: null });
  return result;
}

function syncRecords(tx) {
  const keyOf = (key) => {
    if (!identity(key) || key.length > 120) throw new TypeError("Invalid sync record key.");
    return `sync-${key}`;
  };
  return Object.freeze({ get: (key) => decode(tx.get(keyOf(key))), put: (key, value) => tx.put(keyOf(key), encode(value)) });
}

function openNumberedSyncStore(database, continuity, context) {
  const expected = Object.freeze({ ...context });
  requireContinuity(database, continuity, expected);
  return Object.freeze({
    id: database.metadata().storeId,
    transact: (work) => numberedTransaction(database, continuity, expected, (tx) => work(syncRecords(tx))),
    read(work) {
      const before = requireContinuity(database, continuity, expected);
      const result = work(syncRecords({ get: (key) => database.readRecord(key) }));
      const after = requireContinuity(database, continuity, expected);
      if (before.anchorRevision !== after.anchorRevision) refuse("LOCAL_VERSION_CONFLICT", "The local sync store changed during inspection.");
      return result;
    },
  });
}

function recoverCommittedNumberContinuity(database, continuity, context) {
  const revision = continuity.metadata().revision;
  const mark = decode(continuity.readRecord(continuityRecord));
  const active = database.metadata();
  if (!mark || mark.storeId !== active.storeId || !matches(mark, context, authorityFields) ||
      mark.pending !== mark.revision + 1 || active.revision !== mark.pending) {
    refuse("LOCAL_NUMBER_RECOVERY_REQUIRED", "Only a verifiably committed pending revision can be recovered in place.");
  }
  writeMark(continuity, revision, { ...mark, revision: active.revision, pending: null });
}

const allowedSeries = Object.freeze({
  ...Object.fromEntries(Object.entries(additionalTradingRules).map(([type, { series }]) => [`trading:${type}`, series])),
  "trading:purchase.create": "purchase-internal", "trading:sale.create": "sale-invoice",
  "trading:receipt.create": "receipt", "trading:pay-bill.create": "payment",
  "trading:transfer.create": "transfer", "trading:expense.post": "expense",
  "trading:sale-return.create": "sale-return", "trading:purchase-return.create": "purchase-return",
  "travel:booking.create": "booking", "weaving:purchase.create": "purchase", "installments:invoice.post": "invoice",
});

function createSyntheticNumberLedger({ database, continuity, publicKey, context, clock }) {
  assertTime(clock, context);
  requireContinuity(database, continuity, context);
  const verifier = offlineVerifier(publicKey);
  const expected = Object.freeze({ ...context });

  return Object.freeze({
    storeId: database.metadata().storeId,
    issue({ grant, allocation, command, fixture }, effect) {
      if (fixture !== "synthetic" || typeof effect !== "function" || !identity(command?.id) || !identity(command?.documentId)) {
        refuse("OFFLINE_DISABLED", "Only isolated synthetic transactions are enabled.");
      }
      const claims = verifier.read(grant);
      assertGrant(claims, expected, command, clock);
      const range = verifier.read(allocation);
      if (!range || range.type !== "synthetic-number-range" || !matches(range, expected, authorityFields) ||
          !identity(range.allocationId) || !validSeriesPart(range.series?.series) || range.series.module !== command.module ||
          (claims.numberMode === "continuous") !== (range.mode === "continuous") ||
          range.series.type !== allowedSeries[`${command.module}:${command.operation}`] || !range.series.type ||
          (range.series.fiscalPeriod !== null && !validSeriesPart(range.series.fiscalPeriod)) ||
          !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 1 || range.end < range.start) {
        refuse("STALE_NUMBER_ALLOCATION", "The allocation does not match the operation, epoch or installation.");
      }
      return numberedTransaction(database, continuity, expected, (tx) => {
        const commandKey = `cmd-${digest(command.id)}`;
        const documentKey = `doc-${digest(command.documentId)}`;
        if (tx.get(commandKey) || tx.get(documentKey)) refuse("NUMBER_DUPLICATE", "The command or document already has an issued number.");
        const cursorKey = `cursor-${range.allocationId}`;
        const number = decode(tx.get(cursorKey)) ?? range.start;
        if (!Number.isSafeInteger(number) || number < range.start || number > range.end) {
          refuse("NUMBER_RANGE_EXHAUSTED", "No final numbers are available. Reconnect to renew the range.");
        }
        const id = localReceiptKey(range.seriesId, number);
        if (tx.get(id)) refuse("NUMBER_DUPLICATE", "This final number already has an issued document.");
        const receipt = Object.freeze({ status: "issued", seriesId: range.seriesId, allocationId: range.allocationId,
          epoch: expected.epoch, number, printedNumber: formatNumber(range.series, number),
          commandId: command.id, documentId: command.documentId });
        tx.put(id, encode(receipt));
        tx.put(commandKey, encode(id));
        tx.put(documentKey, encode(id));
        tx.put(cursorKey, encode(number + 1));
        // Fixture effects share the same SQLite transaction. They cannot overwrite a number ledger key.
        const write = (key, value) => {
          if (!identity(key) || !Buffer.isBuffer(value)) throw new TypeError("Invalid synthetic fixture record.");
          tx.put(`effect-${digest(key)}`, value);
        };
        return effect(write, receipt, syncRecords(tx));
      });
    },
    void({ seriesId, number, reason, grant, command }) {
      assertGrant(verifier.read(grant), expected, command, clock);
      if (!identity(reason)) refuse("NUMBER_INVALID", "A void reason is required.");
      const id = localReceiptKey(seriesId, number);
      return numberedTransaction(database, continuity, expected, (tx) => {
        const receipt = decode(tx.get(id));
        if (!receipt || receipt.epoch !== expected.epoch || receipt.commandId !== command.id || tx.get(`void-${id}`)) {
          refuse("NUMBER_VOID_UNAVAILABLE", "Only an existing issued number can be voided once.");
        }
        tx.put(`void-${id}`, encode({ reason, at: clock.now() }));
        return receipt;
      });
    },
    lookup(seriesId, number) {
      requireContinuity(database, continuity, expected);
      const id = localReceiptKey(seriesId, number);
      const receipt = decode(database.readRecord(id));
      if (!receipt) return undefined;
      const cancellation = decode(database.readRecord(`void-${id}`));
      return cancellation ? { ...receipt, status: "voided", cancellation } : receipt;
    },
    remaining(certificate) {
      requireContinuity(database, continuity, expected);
      const range = verifier.read(certificate);
      if (!range || range.type !== "synthetic-number-range" || !matches(range, expected, authorityFields) || !identity(range.allocationId)) {
        refuse("STALE_NUMBER_ALLOCATION", "The number range is unavailable.");
      }
      const next = decode(database.readRecord(`cursor-${range.allocationId}`)) ?? range.start;
      return Math.max(0, range.end - next + 1);
    },
  });
}

module.exports = { beginNumberClock, initializeNumberContinuity, createSyntheticNumberLedger,
  openNumberedSyncStore, recoverCommittedNumberContinuity };
