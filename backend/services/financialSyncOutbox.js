const { offlineVerifier } = require("./offlineReadTokens");
const { protocol, key, syncError, bindDraft, canonicalEnvelope, syntheticEffects, validateChunk, receiptHash, businessDuplicateKeys } = require("./syncProtocol");
const { hashPayload } = require("./accountingCommand");

const headKey = "head";
const projectionIndexKey = "projection-index";
const baselineStageKey = "baseline-stage";
const baselinePageKey = (page) => `baseline-page-${page}`;

function clearBaselineStage(tx, stage) {
  if (!stage) return;
  for (let page = 0; page < stage.nextPage; page++) tx.put(baselinePageKey(page), null);
  tx.put(baselineStageKey, null);
}
const entryKey = (sequence) => `q-${sequence}`;
const identityKey = (commandId) => `id-${key(commandId)}`;
const statusOpen = new Set(["pending", "sending", "awaiting-acknowledgement", "retry-scheduled", "dependency-blocked"]);
const transitions = Object.freeze({
  pending: ["sending", "retry-scheduled", "dependency-blocked", "quarantined"],
  sending: ["accepted", "awaiting-acknowledgement", "retry-scheduled", "dependency-blocked", "quarantined"],
  "awaiting-acknowledgement": ["sending", "retry-scheduled", "quarantined"],
  "retry-scheduled": ["sending", "retry-scheduled", "dependency-blocked", "quarantined"],
  "dependency-blocked": ["pending", "quarantined"],
  accepted: ["resolved"], quarantined: [], resolved: [],
});
const fail = (code, message) => { throw syncError(code, message); };
const capacity = 10000;
const emptyHead = () => ({ schema: protocol, sequence: 0, sealed: false, lastSuccessful: null,
  checkpoint: null, projectionKeys: [] });

function head(tx) {
  const value = tx.get(headKey) || emptyHead();
  if (value.schema !== protocol) fail("SYNC_MIGRATION_REQUIRED", "Preserve the encrypted queue until a compatible upgrade is available.");
  if (!Number.isSafeInteger(value.sequence) || value.sequence < 0 || value.sequence > capacity || !Array.isArray(value.projectionKeys)) {
    fail("SYNC_QUEUE_DAMAGED", "The encrypted queue metadata is invalid.");
  }
  return value;
}

function commands(tx, state) {
  return Array.from({ length: state.sequence }, (_, index) => queueEntry(tx, index + 1));
}

function queueEntry(tx, sequence) {
  const item = tx.get(entryKey(sequence));
  if (!item || item.sequence !== sequence || !Object.hasOwn(transitions, item.state)) fail("SYNC_QUEUE_DAMAGED", "An encrypted queue entry is missing or invalid.");
  return item;
}

function increment(progress, item, sign) {
  if (statusOpen.has(item.state)) progress.pending += sign;
  if (accepted(item)) progress.accepted += sign;
  if (item.reconciled) progress.reconciled += sign;
  if (item.state === "quarantined") progress.quarantined += sign;
  if (item.state === "sending") progress.sending += sign;
  if (sign > 0 && accepted(item)) progress.latestReceipt = Math.max(progress.latestReceipt, item.receipt.data.cursor);
}

function progressFor(tx, state) {
  if (state.progress) {
    const { prefix, pending, accepted, reconciled, quarantined, sending, latestReceipt } = state.progress;
    if (![prefix, pending, accepted, reconciled, quarantined, sending, latestReceipt].every((value) =>
      Number.isSafeInteger(value) && value >= 0) || prefix > state.sequence || pending + accepted + quarantined !== state.sequence ||
      reconciled > accepted || sending > pending || (pending && (prefix === state.sequence ||
        !statusOpen.has(queueEntry(tx, prefix + 1).state)))) {
      fail("SYNC_QUEUE_DAMAGED", "Encrypted queue progress disagrees with its preserved records.");
    }
    return { ...state.progress };
  }
  const progress = { prefix: 0, pending: 0, accepted: 0, reconciled: 0, quarantined: 0, sending: 0, latestReceipt: 0 };
  for (const entry of commands(tx, state)) {
    increment(progress, entry, 1);
    if (entry.sequence === progress.prefix + 1 && !statusOpen.has(entry.state)) progress.prefix++;
  }
  return progress;
}

function move(tx, sequence, to, changes = {}) {
  const item = tx.get(entryKey(sequence));
  if (!item || !transitions[item.state]?.includes(to)) fail("SYNC_STATE_CONFLICT", "The queue entry changed state.");
  const state = head(tx);
  const progress = progressFor(tx, state);
  const next = { ...item, ...changes, state: to };
  tx.put(entryKey(sequence), next);
  increment(progress, item, -1);
  increment(progress, next, 1);
  while (progress.prefix < state.sequence && !statusOpen.has(queueEntry(tx, progress.prefix + 1).state)) progress.prefix++;
  tx.put(headKey, { ...state, progress });
  return next;
}

const accepted = (item) => item?.receipt && ["accepted", "resolved"].includes(item.state);

function conflictEvidence(entry, owner) {
  const receipt = accepted(entry) ? entry.receipt.data : null;
  return { number: entry.effects.source.number, type: entry.envelope.draft.type, date: entry.envelope.draft.businessDate,
    amount: entry.effects.source.net, state: entry.state, stock: owner ? entry.effects.stock : entry.effects.stock.map(({ rate, ...movement }) => movement),
    deviceId: entry.context.clientDeviceId, actorId: entry.context.actorId,
    receipt: receipt ? { sequence: receipt.sequence, committedAt: receipt.committedAt, number: receipt.number } : null,
    ...(owner ? { journal: entry.effects.journal, payments: entry.effects.payments } : {}) };
}

function reviewDetails(entry, original) {
  if (entry.state === "quarantined" && entry.lastError) return { code: entry.lastError, decision: "retained" };
  if (entry.possibleDuplicate && accepted(entry) && accepted(original)) {
    return { code: "POSSIBLE_BUSINESS_DUPLICATE", decision: "confirmed-distinct", originalCommandId: original.commandId };
  }
  return null;
}

function projectionKey(module, type, id) { return `v-${key(module, type, id)}`; }

function applyProjection(tx, input, indexes, delta) {
  if (typeof input.module !== "string" || typeof input.entityId !== "string" || !Number.isSafeInteger(input.version) ||
      input.version < 1 || !["document", "posting-summary"].includes(input.entityType) ||
      typeof input.tombstone !== "boolean" || (input.tombstone ? input.value !== null : !input.value)) {
    fail("SYNC_INTEGRITY", "A signed projection entry has an invalid shape.");
  }
  const rowKey = projectionKey(input.module, input.entityType, input.entityId);
  const previous = delta ? tx.get(rowKey) : null;
  if (previous) {
    if (input.version === previous.version && hashPayload(previous) === hashPayload(input)) return;
    if (input.version !== previous.version + 1) fail("CURSOR_REBASELINE", "An authoritative projection version is missing or inconsistent.");
  } else if (delta && input.version !== 1) fail("CURSOR_REBASELINE", "An authoritative projection is missing its baseline.");
  tx.put(rowKey, input);
  indexes.add(rowKey);
}

function createFinancialOutbox({ store, numbering, identity, publicKey, clock = Date.now, posting }) {
  if (numbering && numbering.storeId !== store.id) throw new TypeError("The outbox and number ledger must share one SQLite database.");
  const who = Object.freeze({ ...identity });
  const verifier = offlineVerifier(publicKey);
  store.read(head);

  return Object.freeze({
    id: store.id,
    startOffline(grant) {
      const approved = verifier.read(grant);
      if (!numbering || !posting || !approved || approved.type !== "synthetic-write-grant" || approved.numberMode !== "continuous" ||
          ["tenantId", "actorId", "epoch", "clientDeviceId", "holderId", "installationId", "installationGeneration"].some((field) =>
            approved[field] !== who[field]) || approved.exp <= clock()) fail("OFFLINE_NOT_READY", "A prepared financial writer and a valid grant are required.");
      posting.catalogue({ limit: 1 });
      return store.transact((tx) => {
        const state = head(tx);
        if (state.sealed || (state.manual && state.manual !== "active")) fail("SYNC_QUEUE_CLOSED", "The writer is frozen for reconciliation.");
        if (!state.manual) tx.put(headKey, { ...state, manual: "active" });
        return "active";
      });
    },
    recordBackendDisconnection() {
      return store.transact((tx) => {
        const state = head(tx);
        if (state.manual === "active" && !state.observedDisconnection) {
          tx.put(headKey, { ...state, observedDisconnection: true });
        }
      });
    },
    freezeForSync() {
      return store.transact((tx) => {
        const state = head(tx);
        if (!["active", "frozen", "verified"].includes(state.manual)) fail("OFFLINE_NOT_READY", "Start the prepared offline writer before synchronization.");
        if (state.manual === "active") tx.put(headKey, { ...state, manual: "frozen" });
        return { finalSequence: state.sequence };
      });
    },
    enqueue({ draft, grant, certificate }, fixtureHook = () => {}) {
      if (!numbering) fail("OFFLINE_DISABLED", "This session cannot issue fixture commands.");
      const before = store.read(head);
      if (posting && draft.commandId) {
        const saved = store.read((tx) => tx.get(entryKey(tx.get(identityKey(draft.commandId)))));
        if (saved) {
          if (saved.intentHash !== hashPayload(draft)) fail("COMMAND_IDENTITY_CONFLICT", "This save already has a different committed invoice.");
          return saved;
        }
      }
      if (before.sealed || before.sequence >= capacity) fail("SYNC_QUEUE_CLOSED", "The local queue is sealed or has reached its configured limit.");
      const manual = verifier.read(grant)?.numberMode === "continuous";
      if (manual && before.manual !== "active") fail("OFFLINE_NOT_READY", "Start the prepared offline writer before posting.");
      const sequence = before.sequence + 1;
      if (draft.localSequence !== undefined || draft.numberAllocation !== undefined) fail("INVALID_ENVELOPE", "The store allocates the number and sequence.");
      return numbering.issue({ fixture: "synthetic", grant, allocation: certificate, command: {
        id: draft.commandId, documentId: draft.documentId, module: draft.module, operation: draft.type, ruleVersion: draft.ruleVersion,
      } }, (write, number, tx) => {
        const state = head(tx);
        if (state.sequence !== before.sequence || state.sealed || (manual && state.manual !== "active")) fail("SYNC_STATE_CONFLICT", "The local queue advanced or froze during issuance.");
        const previous = before.sequence && tx.get(entryKey(before.sequence));
        const prepared = posting ? posting.prepare(draft, tx, previous) : draft;
        const allocatedDraft = { ...prepared, localSequence: sequence, numberAllocation: {
          allocationId: number.allocationId, seriesId: number.seriesId, number: String(number.number),
        } };
        const command = bindDraft(allocatedDraft, who);
        for (const dependency of command.dependencies) {
          const predecessor = tx.get(identityKey(dependency));
          if (!predecessor || predecessor >= sequence) fail("INVALID_DEPENDENCY_GRAPH", "A dependency must already exist earlier in the queue.");
        }
        const effects = posting ? posting.apply(command, number.printedNumber, tx) : syntheticEffects(command, number.printedNumber);
        let possibleDuplicate;
        if (manual) {
          const { source } = effects;
          for (const candidate of businessDuplicateKeys(source)) {
            possibleDuplicate ||= tx.get(candidate);
            tx.put(candidate, { documentId: source.id, number: source.number });
          }
        }
        const packet = { draft: { ...allocatedDraft, payloadHash: command.payloadHash }, grant, allocation: certificate,
          printedNumber: number.printedNumber, effectsHash: hashPayload(effects) };
        const { identityHash, value } = canonicalEnvelope(packet, who);
        write(`${sequence}-source`, Buffer.from(JSON.stringify(effects.source)));
        for (const kind of ["journal", "stock", "payments", "account", "party"]) write(`${sequence}-${kind}`, Buffer.from(JSON.stringify(effects[kind])));
        const entry = { sequence, commandId: command.commandId, context: who, envelope: value, identityHash,
          ...(posting ? { intentHash: hashPayload(draft) } : {}), ...(possibleDuplicate && { possibleDuplicate }),
          effects, state: "pending", retryCount: 0, nextAttemptAt: 0, lastError: null, enqueuedAt: clock(),
          receipt: null, reconciled: false, uncertainSince: null, history: [] };
        tx.put(entryKey(sequence), entry);
        tx.put(identityKey(command.commandId), sequence);
        const progress = progressFor(tx, state);
        increment(progress, entry, 1);
        tx.put(headKey, { ...state, sequence, identity: who, progress });
        fixtureHook();
        return entry;
      });
    },
    list() { return store.read((tx) => commands(tx, head(tx))); },
    entry(commandId) {
      return store.read((tx) => {
        const sequence = tx.get(identityKey(commandId));
        return sequence ? queueEntry(tx, sequence) : undefined;
      });
    },
    pendingBatch({ limit, due = Infinity, excludeBlocked = false, retryBlocked = false }) {
      return store.read((tx) => {
        const state = head(tx);
        const { prefix } = progressFor(tx, state);
        const entries = [];
        const scheduled = new Set();
        for (let sequence = prefix + 1; sequence <= state.sequence && entries.length < limit; sequence++) {
          const entry = queueEntry(tx, sequence);
          if (!statusOpen.has(entry.state) || entry.nextAttemptAt > due) continue;
          if (entry.state === "dependency-blocked") {
            if (excludeBlocked) continue;
            if (!retryBlocked && entry.envelope.draft.dependencies.some((id) => {
              const parent = tx.get(identityKey(id));
              return parent && !scheduled.has(id) && statusOpen.has(queueEntry(tx, parent).state);
            })) continue;
          }
          entries.push(entry);
          scheduled.add(entry.commandId);
        }
        return entries;
      });
    },
    status() {
      return store.read((tx) => {
        const state = head(tx);
        const { prefix, pending, accepted, reconciled, quarantined, latestReceipt } = progressFor(tx, state);
        return { pending, accepted, reconciled, quarantined,
          oldestPending: pending ? queueEntry(tx, prefix + 1).enqueuedAt : null, lastSuccessful: state.lastSuccessful, sealed: state.sealed,
          authorityHolder: who.holderId, authorityEpoch: who.epoch, checkpoint: state.checkpoint?.position ?? null, manual: state.manual ?? null,
          observedDisconnection: state.observedDisconnection === true,
          drainReady: !pending && !quarantined && reconciled === state.sequence && state.checkpoint?.expiresAt > clock() &&
            !state.projectionSuspended && latestReceipt <= state.checkpoint.position };
      });
    },
    conflicts() {
      return store.read((tx) => {
        const owner = who.tenantId === who.actorId;
        const entries = commands(tx, head(tx));
        const documents = new Map(entries.map((entry) => [entry.effects.source.id, entry]));
        return entries.filter(({ state, possibleDuplicate }) => state === "quarantined" || possibleDuplicate).slice(-100).reverse().map((entry) => {
          const original = entry.possibleDuplicate && documents.get(entry.possibleDuplicate.documentId);
          const review = entry.history.findLast((event) => event.reviewId);
          return { commandId: entry.commandId, ...conflictEvidence(entry, owner), code: entry.lastError ?? "POSSIBLE_BUSINESS_DUPLICATE",
            originalNumber: entry.possibleDuplicate?.number, original: original && conflictEvidence(original, owner), review,
            reviewAction: !owner || review ? null : reviewDetails(entry, original)?.decision ?? null };
        });
      });
    },
    reviewRequest(commandId, decision) {
      return store.read((tx) => {
        const sequence = tx.get(identityKey(commandId));
        const entry = sequence && tx.get(entryKey(sequence));
        const original = entry?.possibleDuplicate && commands(tx, head(tx)).find((candidate) =>
          candidate.effects.source.id === entry.possibleDuplicate.documentId);
        const action = entry && reviewDetails(entry, original);
        if (!action || action.decision !== decision) fail("SYNC_REVIEW_INVALID", "The record does not qualify for this review.");
        return { commandId, identityHash: entry.identityHash, epoch: who.epoch, ...action };
      });
    },
    recoverSending() {
      if (!store.read((tx) => progressFor(tx, head(tx)).sending)) return;
      return store.transact((tx) => {
        const state = head(tx);
        const { prefix, sending } = progressFor(tx, state);
        for (let sequence = prefix + 1, remaining = sending; sequence <= state.sequence && remaining; sequence++) {
          const item = queueEntry(tx, sequence);
          if (item.state !== "sending") continue;
          move(tx, sequence, "awaiting-acknowledgement", { nextAttemptAt: clock(), lastError: "COMMIT_UNRESOLVED",
            uncertainSince: item.uncertainSince ?? clock() });
          remaining--;
        }
      });
    },
    claim(sequence) {
      return store.transact((tx) => {
        if (head(tx).sealed) fail("SYNC_QUEUE_CLOSED", "The queue is sealed for surrender.");
        const item = tx.get(entryKey(sequence));
        return move(tx, sequence, "sending", { retryCount: item.retryCount + 1 });
      });
    },
    defer(sequence, code, nextAttemptAt, uncertain = false) {
      return store.transact((tx) => {
        const item = tx.get(entryKey(sequence));
        const unresolved = item?.uncertainSince ?? (uncertain ? clock() : null);
        return move(tx, sequence, unresolved === null ? "retry-scheduled" : "awaiting-acknowledgement", {
          lastError: code, nextAttemptAt, uncertainSince: unresolved });
      });
    },
    dependency(sequence, blocked) {
      return store.transact((tx) => move(tx, sequence, blocked ? "dependency-blocked" : "pending", { lastError: blocked ? "MISSING_DEPENDENCY" : null }));
    },
    quarantine(sequence, code, evidence) {
      return store.transact((tx) => move(tx, sequence, "quarantined", { lastError: code, quarantinedAt: clock(),
        response: { code, status: Number.isInteger(evidence?.statusCode) ? evidence.statusCode : null } }));
    },
    acknowledge(sequence, receipt) {
      validateChunk(receipt, verifier, "financial-receipt", who);
      return store.transact((tx) => {
        const item = tx.get(entryKey(sequence));
        const value = receipt.data;
        if (!item || value.sequence !== item.sequence || value.commandId !== item.commandId || value.epoch !== who.epoch ||
            value.identityHash !== item.identityHash || value.effectsHash !== hashPayload(item.effects) ||
            value.documentId !== item.envelope.draft.documentId || value.number !== item.envelope.printedNumber) {
          fail("EFFECTS_MISMATCH", "The committed receipt cannot reconcile with the preserved command.");
        }
        if (accepted(item)) return item;
        const next = move(tx, sequence, "accepted", { receipt, reconciled: true, acceptedAt: clock(), lastError: null, uncertainSince: null });
        if (item.observedCursor === value.cursor) move(tx, sequence, "resolved");
        return next;
      });
    },
    checkpoint() { return store.read((tx) => head(tx).checkpoint); },
    baselineProgress() { return store.read((tx) => tx.get(baselineStageKey)); },
    discardBaseline() { return store.transact((tx) => clearBaselineStage(tx, tx.get(baselineStageKey))); },
    suspendProjection() {
      return store.transact((tx) => {
        const state = head(tx);
        if (state.checkpoint && !state.sealed) tx.put(headKey, { ...state, projectionSuspended: true });
      });
    },
    readProjection(module, entityId, entityType = "document") {
      return store.read((tx) => {
        const state = head(tx);
        const now = clock();
        if (state.projectionSuspended || !state.checkpoint || now < state.checkpoint.asOf || now >= state.checkpoint.expiresAt) return undefined;
        const current = tx.get(projectionKey(module, entityType, entityId));
        return current?.tombstone ? undefined : current?.value;
      });
    },
    apply(bundle, kind, fixtureHook = () => {}) {
      if (!["financial-baseline", "financial-baseline-page", "financial-feed"].includes(kind)) fail("SYNC_INTEGRITY", "Unknown signed data kind.");
      const claims = validateChunk(bundle, verifier, kind, who);
      const incoming = bundle.data;
      const cursor = verifier.read(incoming.cursor);
      if (!cursor || cursor.type !== "financial-cursor" || cursor.v !== protocol || cursor.tenantId !== who.tenantId ||
          cursor.actorId !== who.actorId || cursor.deviceId !== who.clientDeviceId || cursor.permissionRevision !== claims.permissionRevision ||
          cursor.installationId !== who.installationId || cursor.generation !== who.installationGeneration ||
          !Number.isSafeInteger(cursor.asOf) || !Number.isSafeInteger(cursor.exp) || cursor.asOf > clock() + 120000 || cursor.exp <= clock() ||
          cursor.sequence !== incoming.to || !Number.isSafeInteger(incoming.to) || incoming.to < 0) {
        fail("SYNC_INTEGRITY", "The authoritative cursor does not match this signed response.");
      }
      return store.transact((tx) => {
        const state = head(tx);
        if (state.sealed) fail("SYNC_QUEUE_CLOSED", "The reconciliation checkpoint is sealed.");
        const previousIndex = tx.get(projectionIndexKey) ?? state.projectionKeys;
        let indexes;
        const delta = kind === "financial-feed";
        const staged = tx.get(baselineStageKey);
        const paged = kind === "financial-baseline-page";
        if (paged) {
          if (!Number.isInteger(incoming.page) || incoming.page < 0 || incoming.page >= 256 || !Array.isArray(incoming.records) ||
              incoming.records.length > 256 || !Number.isSafeInteger(incoming.expiresAt) || incoming.expiresAt <= clock() ||
              incoming.page !== (staged?.nextPage ?? 0) || (staged && (staged.generation !== incoming.generation ||
                staged.cursor !== incoming.cursor || staged.expiresAt !== incoming.expiresAt))) {
            fail("SYNC_INTEGRITY", "The signed baseline page is out of sequence or does not match the staged revision.");
          }
          if (incoming.after) {
            tx.put(baselinePageKey(incoming.page), incoming.records);
            tx.put(baselineStageKey, { nextPage: incoming.page + 1, generation: incoming.generation,
              cursor: incoming.cursor, continuation: incoming.after, expiresAt: incoming.expiresAt });
            return null;
          }
        }
        if (delta) {
          if (!state.checkpoint || state.projectionSuspended || state.checkpoint.permissionRevision !== claims.permissionRevision) {
            fail("CURSOR_REBASELINE", "Permission scope changed.");
          }
          if (incoming.to < state.checkpoint.position || cursor.asOf < state.checkpoint.asOf ||
              (incoming.to === state.checkpoint.position && incoming.from < incoming.to)) return state.checkpoint;
          if (incoming.from !== state.checkpoint.position) fail("CURSOR_REBASELINE", "The next feed range does not start at the local checkpoint.");
          indexes = new Set(previousIndex);
          let prior = incoming.from;
          for (const group of incoming.groups) {
            if (!Number.isSafeInteger(group.cursor) || group.cursor <= prior || group.cursor > incoming.to) fail("SYNC_INTEGRITY", "Change groups are out of order.");
            for (const projection of group.changes) applyProjection(tx, projection, indexes, true);
            const sequence = tx.get(identityKey(group.commandId));
            if (sequence) {
              const command = tx.get(entryKey(sequence));
              if (command.receipt && command.receipt.data.cursor !== group.cursor) fail("EFFECTS_MISMATCH", "The feed disagrees with the committed receipt.");
              const source = group.changes.find((change) => change.entityType === "document");
              if (source && (source.module !== command.envelope.draft.module || source.entityId !== command.envelope.draft.documentId ||
                  (!source.tombstone && source.value.number !== command.envelope.printedNumber))) {
                fail("EFFECTS_MISMATCH", "The authoritative projection disagrees with the issued invoice.");
              }
              if (command.state === "accepted") move(tx, sequence, "resolved", { observedCursor: group.cursor });
              else tx.put(entryKey(sequence), { ...command, observedCursor: group.cursor });
            }
            prior = group.cursor;
          }
        } else {
          if (state.checkpoint?.position > incoming.to || state.checkpoint?.asOf > cursor.asOf ||
              (state.checkpoint?.permissionRevision !== claims.permissionRevision && state.checkpoint?.asOf === cursor.asOf)) {
            fail("CURSOR_REBASELINE", "The replacement baseline is older than the active checkpoint.");
          }
          indexes = new Set();
          if (paged) {
            for (let page = 0; page < incoming.page; page++) {
              const records = tx.get(baselinePageKey(page));
              if (!Array.isArray(records)) fail("SYNC_QUEUE_DAMAGED", "An authenticated baseline page is missing.");
              for (const projection of records) applyProjection(tx, projection, indexes, false);
            }
          }
          for (const projection of incoming.records) applyProjection(tx, projection, indexes, false);
          for (const old of previousIndex) if (!indexes.has(old)) tx.put(old, null);
          clearBaselineStage(tx, staged);
        }
        const checkpoint = { position: incoming.to, cursor: incoming.cursor, permissionRevision: claims.permissionRevision,
          asOf: cursor.asOf, expiresAt: cursor.exp, generation: delta ? state.checkpoint.generation : incoming.generation,
          coverage: delta ? state.checkpoint.coverage : incoming.coverage };
        const fresh = head(tx);
        const progress = progressFor(tx, fresh);
        const reconciled = fresh.sequence && progress.accepted === fresh.sequence && progress.reconciled === fresh.sequence &&
          progress.latestReceipt <= incoming.to;
        tx.put(projectionIndexKey, [...indexes]);
        tx.put(headKey, { ...fresh, progress, checkpoint, projectionSuspended: false, projectionKeys: [],
          lastSuccessful: reconciled ? clock() : state.lastSuccessful });
        fixtureHook();
        return checkpoint;
      });
    },
    seal() {
      return store.transact((tx) => {
        const state = head(tx);
        if (state.manual === "active") fail("DRAIN_UNVERIFIED", "Freeze local posting before final reconciliation.");
        const entries = commands(tx, state);
        if (!state.checkpoint || state.projectionSuspended || state.checkpoint.expiresAt <= clock() ||
            entries.some((row) => !accepted(row) || !row.reconciled || row.receipt.data.cursor > state.checkpoint.position)) {
          fail("DRAIN_UNVERIFIED", "Active, quarantined or unreconciled commands prevent surrender.");
        }
        tx.put(headKey, { ...state, sealed: true, ...(state.manual && { manual: "verified" }) });
        return { epoch: who.epoch, finalSequence: state.sequence, checkpoint: state.checkpoint.position,
          commandHash: receiptHash(entries.map((row) => row.receipt.data)) };
      });
    },
    recordReview(review) {
      validateChunk(review, verifier, "financial-conflict-review", who);
      return store.transact((tx) => {
        const data = review.data;
        const sequence = tx.get(identityKey(data.commandId));
        const entry = sequence && tx.get(entryKey(sequence));
        const priorSequence = data.originalCommandId && tx.get(identityKey(data.originalCommandId));
        const original = priorSequence && tx.get(entryKey(priorSequence));
        const acceptedReview = data.decision === "confirmed-distinct" && data.epoch === who.epoch &&
          accepted(entry) && accepted(original) && entry.possibleDuplicate?.documentId === original.effects.source.id;
        const retainedReview = entry?.state === "quarantined" && ["retained", "approved-correction-reference"].includes(data.decision) &&
          (data.epoch === undefined || (data.epoch === who.epoch && entry.lastError === data.code));
        if ((!acceptedReview && !retainedReview) || entry.identityHash !== data.identityHash || typeof data.reviewId !== "string") {
          fail("SYNC_REVIEW_INVALID", "The review does not match the original quarantined command.");
        }
        if (entry.history.some((event) => event.reviewId === data.reviewId)) return;
        tx.put(entryKey(sequence), { ...entry, history: [...entry.history, data] });
      });
    },
  });
}

module.exports = { createFinancialOutbox, statusOpen, accepted, capacity };
