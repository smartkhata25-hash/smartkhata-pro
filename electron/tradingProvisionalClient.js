const { randomBytes, randomUUID } = require("node:crypto");
const { offlineVerifier, publicDeviceKey } = require("../backend/services/offlineReadTokens");
const { hashPayload } = require("../backend/services/accountingCommand");
const { validateChunk } = require("../backend/services/syncProtocol");
const { postingBaseline } = require("../backend/services/tradingReplicaProtocol");
const { oid, PURCHASE_RULE, SALE_RULE, servesAs } = require("../backend/services/tradingPostingRules");
const local = require("../backend/services/tradingProvisionalEffects");
const { eligibleManualAccount, eligibleOpeningAccount } = require("../backend/services/tradingAccountingOperations");
const { getBusinessDateKey } = require("../backend/utils/businessDate");
const { reviewable, maxPosts, operations, maxCommands, maxQueue, finalNumber, finalPrefix, provisionalCommand, reconciliationHash, provisionalNumber, receiptsHash, reject } =
  require("../backend/services/tradingProvisionalProtocol");

const { readLedgerHistory } = require("./tradingLedgerClient");

const inProgress = new Set(["active", "frozen", "verified"]);
// The online Parties page shows a party balance as debit minus credit (positive receivable, negative payable) whatever the
// role; customer and supplier balances keep their own account direction.
const shownBalance = (party, account) => account?.balance === undefined ? undefined :
  party.kind === "party" && account.normalBalance === "credit" ? -account.balance : account.balance;
// The customer's total account balance after a sale or sale return is saved: the verified local account balance with this entry
// applied (the same figure the online print reads from the accounting entries). Never requested from the network and never
// guessed: unknown when the party or its verified account is missing; a sale with no party has no account (online prints 0).
function totalBalanceAfter(state, effects) {
  const { source } = effects;
  if (!["sale.create", "sale-return.create"].includes(source.type)) return undefined;
  if (!source.partyId) return 0;
  const party = state.parties.find(({ id }) => id === source.partyId);
  const account = party && state.accounts[party.account];
  if (!account || account.balance === undefined) return undefined;
  const after = effects.account?.find(({ id }) => id === party.account);
  const shown = shownBalance(party, { ...account, balance: after?.balance ?? account.balance });
  return Number.isFinite(shown) ? shown : undefined;
}
const draftHash = ({ draft, effectHash }) => hashPayload([draft, effectHash]);
// Rows for one account: the verified balance when the offline copy was taken, then every local entry posting to it.
// The result must end at the current local balance, otherwise it is refused rather than shown incomplete.
// The downloaded historical rows are used only when every chunk is present and their total equals the verified balance of the
// offline copy; otherwise the ledger says that its history is incomplete instead of presenting a partial list as complete.
//
// Reversal entries: the online party ledger hides them while the account balance counts them. Whichever presentation adds up to
// the verified balance is the one shown (party ledgers prefer the online presentation, cash and bank ledgers show every entry);
// when neither does, the history is treated as incomplete.
function usableHistory(history, account, carried, showReversals) {
  if (!history?.rows || !carried) return null;
  const sign = account.normalBalance === "debit" ? 1 : -1;
  if (!history.rows.every((row) => typeof row[1] === "string" && Number.isFinite(Date.parse(row[1])))) return null;
  const target = Math.round((carried.balance ?? NaN) * 100);
  const total = (rows) => sign * rows.reduce((sum, row) => sum + row[8] - row[9], 0);
  const everything = history.rows;
  const withoutReversals = everything.filter((row) => row[5] !== "reversal");
  const choices = showReversals ? [everything, withoutReversals] : [withoutReversals, everything];
  const rows = choices.find((candidate) => total(candidate) === target);
  return rows ? { rows, sign } : null;
}

function journalLedger(batch, accountId, account, carried, range, history, showReversals = false) {
  if (!Number.isSafeInteger(batch.baselineAsOf) || batch.baselineAsOf <= 0) {
    reject("FINANCIAL_STATE_UNAVAILABLE", "The verified accounting date is unavailable.");
  }
  const fromDay = getBusinessDateKey(new Date(batch.baselineAsOf));
  if (range.from && range.through && range.from > range.through) reject("INVALID_DATE_RANGE", "The start date is after the end date.");
  // An account created on this computer has no earlier history: its ledger is exactly the entries saved here (opening balance 0),
  // and a failed reconciliation below still refuses to show it.
  const full = carried ? usableHistory(history, account, carried, showReversals) :
    { rows: [], sign: account.normalBalance === "debit" ? 1 : -1 };
  // Without the downloaded history, coverage starts on the verified copy's business date: its balance carries everything before it.
  if (!full && ((range.through && range.through < fromDay) || (range.from && range.from < fromDay))) {
    reject("LEDGER_BEFORE_OFFLINE_COPY", `Offline ledgers start on ${fromDay}, the date of the verified offline copy. Earlier history needs an online connection.`);
  }
  const openingCents = Math.round((carried?.balance ?? 0) * 100);
  let running = full ? 0 : openingCents;
  let opening = running;
  const ledger = [];
  for (const row of full?.rows ?? []) {
    const date = getBusinessDateKey(new Date(row[1]));
    running += full.sign * (row[8] - row[9]);
    if (range.from && date < range.from) { opening = running; continue; }
    if (range.through && date > range.through) continue;
    ledger.push({ _id: row[0], date: row[1], time: row[2], billNo: row[3], description: row[4], sourceType: row[5], originModule: row[6],
      sourceLabel: row[7], debit: row[8] / 100, credit: row[9] / 100, paymentType: row[10], invoiceId: row[11], invoiceModel: row[12],
      referenceId: row[13], moduleScope: "trading", balance: running / 100 });
  }
  const ordered = [...batch.entries].sort((a, b) => a.draft.businessDate.localeCompare(b.draft.businessDate) ||
    a.draft.localSequence - b.draft.localSequence);
  for (const entry of ordered) {
    const date = entry.draft.businessDate;
    const lines = entry.journal.flatMap((journal) => journal.lines).filter((line) => String(line.account) === accountId);
    if (!lines.length) continue;
    const debit = lines.filter(({ type }) => type === "debit").reduce((sum, { amount }) => sum + Math.round(amount * 100), 0);
    const credit = lines.filter(({ type }) => type === "credit").reduce((sum, { amount }) => sum + Math.round(amount * 100), 0);
    running += account.normalBalance === "debit" ? debit - credit : credit - debit;
    if (range.from && date < range.from) { opening = running; continue; }
    if (range.through && date > range.through) continue;
    ledger.push({ _id: entry.draft.commandId, date, billNo: entry.invoice.source.number, type: entry.draft.type,
      sourceType: entry.journal[0]?.kind, description: "Offline pending", debit: debit / 100, credit: credit / 100, balance: running / 100 });
  }
  if (running !== Math.round(account.balance * 100)) reject("FINANCIAL_STATE_UNAVAILABLE", "The local ledger could not be reconciled.");
  return { ledger, openingBalance: opening / 100, asOf: batch.baselineAsOf, coverageFrom: full ? null : fromDay, historyComplete: Boolean(full) };
}

const renewBefore = 6 * 3600000; // renew a prepared grant once less than half of its 12-hour window remains
const renewEvery = 120000; // at most one renewal attempt every two minutes

// The ordinary number the next entry of `type` receives: the verified counter floor, plus the entries already queued in
// the same printed series. Types that share one series (OB) share one sequence. Undefined when no verified counter exists.
function expectedNumber(baseline, batch, type) {
  const floor = baseline.numberingVersion === 1 ? baseline.counters?.[type] : undefined;
  if (!Number.isSafeInteger(floor)) return undefined;
  const series = (kind) => finalPrefix[kind] ?? kind;
  const number = floor + 1 + batch.entries.filter(({ draft }) => series(draft.type) === series(type)).length;
  if (!Number.isSafeInteger(number)) return undefined;
  return type === "purchase.create" ? "PUR-" + number : Object.hasOwn(finalPrefix, type) ? `${finalPrefix[type]}-${number}` : String(number);
}

function createTradingProvisionalClient({ api, anchor, store, refreshAccounting, clock = Date.now }) {
  const verifier = offlineVerifier(publicDeviceKey(anchor));
  let token;
  let timer;
  let stopped = false;
  let pending = Promise.resolve();
  let lastError;
  let connected;
  let lastRenewal = 0;
  let renewedAt;
  // In memory only: pauses automatic re-preparation while the owner changes this computer's permissions.
  // Cleared by the next prepare (and by any restart), so readiness can never stay off by accident.
  let held = false;
  const queue = (run) => {
    const job = pending.then(run);
    pending = job.catch(() => {});
    return job;
  };
  const read = (owner) => store.provisional(owner, ({ batch }) => batch);
  const writes = (owner, update) => store.provisional(owner, ({ batch, checkpoint, put }) => put(update(batch, checkpoint)));
  async function load() {
    const owner = await store.owner();
    const checkpoint = owner?.binding?.id && await store.read(owner);
    return { owner, checkpoint, batch: checkpoint && await read(owner) };
  }
  const scope = (owner, generation, batchId, epoch) => ({ ...owner.binding, clientDeviceId: owner.binding.id,
    installationId: owner.identity.id, installationGeneration: generation, batchId, epoch });
  async function challenge(owner, generation) {
    const result = await api("/challenge", token, { purpose: "trading-provisional", deviceId: owner.binding.id });
    const claims = verifier.read(result.challenge);
    if (claims?.type !== "trading-provisional" || claims.deviceId !== owner.binding.id || claims.tenantId !== owner.binding.tenantId ||
        claims.actorId !== owner.binding.actorId || claims.publicKey !== owner.identity.publicKey || claims.generation !== generation ||
        claims.exp <= clock()) reject("SYNC_INTEGRITY", "The provisional writer challenge could not be verified.");
    return result.challenge;
  }
  async function request(owner, generation, packet, kind) {
    const ticket = await challenge(owner, generation);
    const proof = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, owner.identity.privateKey,
      Buffer.from(`${ticket}.${hashPayload(packet)}`))).toString("base64url");
    const bundle = await api("/trading-provisional", token, { challenge: ticket, proof, request: packet });
    if (kind === "many") {
      if (!Array.isArray(bundle.receipts) || !bundle.receipts.length || bundle.receipts.length > packet.entries.length) {
        reject("SYNC_INTEGRITY", "Missing reconciliation receipts.");
      }
      for (const receipt of bundle.receipts) {
        validateChunk(receipt, verifier, "trading-provisional-receipt", scope(owner, generation));
        if (receipt.data.batchId !== packet.batchId) reject("SYNC_INTEGRITY", "Wrong receipt batch.");
      }
      return bundle.receipts;
    }
    if (kind === "review" && verifier.read(bundle.token)?.type === "trading-provisional-receipt") kind = "receipt";
    validateChunk(bundle, verifier, `trading-provisional-${kind}`, scope(owner, generation));
    if (packet.batchId && bundle.data.batchId !== packet.batchId) reject("SYNC_INTEGRITY", "The response belongs to another provisional batch.");
    return bundle;
  }
  // The provisional reference stays searchable; once posted, the final server number is shown and printed. Nothing is renumbered.
  const visible = (entry) => ({ ...entry.invoice, type: entry.draft.type, state: entry.receipt?.outcome === "rejected" ? "rejected" : entry.receipt ? "acknowledged" : "queued",
    provisionalNumber: entry.receipt?.provisionalNumber ?? entry.invoice.source.number,
    reason: entry.receipt?.reason, reentryOf: entry.draft.reentryOf, originalReference: entry.receipt?.originalReference,
    tenders: entry.receipt?.tenders ?? entry.invoice.tenders,
    expectedNumber: entry.draft.expectedDisplayNumber,
    source: { ...entry.invoice.source, ...entry.receipt?.source, number: entry.receipt?.number || entry.draft.expectedDisplayNumber || entry.invoice.source.number } });
  function data(batch) {
    if (!batch) reject("OFFLINE_NOT_READY", "Prepare encrypted accounting first.");
    const baseline = postingBaseline(batch.baseline);
    for (const entry of batch.entries) {
      if (entry.receipt?.outcome === "rejected" || entry.receipt?.outcome === "amended") continue;
      local.apply(baseline.state, entry.changes ?? { products: entry.products, account: entry.account });
    }
    return baseline;
  }
  function catalogueOf(state, query, review = false) {
      const needle = String(query).toLowerCase();
      const accounts = Object.values(state.accounts);
      // Returns are available for invoices that were already online when offline work began (their final numbers are known).
      const originals = (state.originals ?? []).slice(review ? 0 : -100).reverse().map(({ id, type, number, partyId, lines, returned = {} }) => {
        const remaining = new Map();
        for (const { productId, quantity } of lines) remaining.set(productId, (remaining.get(productId) ?? 0) + Math.round(quantity * 1000000));
        return { id, type, number, partyId, remaining: [...remaining].map(([productId, units]) => ({ productId,
          name: state.products[productId]?.name ?? productId, quantity: (units - (returned[productId] ?? 0)) / 1000000 })).filter(({ quantity }) => quantity > 0) };
      }).filter(({ remaining }) => remaining.length);
      return { products: Object.values(state.products).filter(({ name }) => name.toLowerCase().includes(needle)).slice(0, review ? undefined : 50),
        parties: state.parties.map((party) => ({ ...party, balance: shownBalance(party, state.accounts[party.account]) })), paymentAccounts: accounts.filter(({ tender }) => tender), originals,
        expenseCategories: accounts.filter(({ type }) => type === "Expense"), operations: Object.keys(operations),
        categories: state.masters?.categories ?? [],
        masterOptions: Object.fromEntries(Object.entries(state.masters?.entities ?? {}).map(([entity, { records }]) =>
          [entity, records.map(({ id, name }) => ({ id, name }))])) };
  }
  function authorized(owner, batch) {
    if (!batch) reject("OFFLINE_NOT_READY", "Prepare encrypted accounting first.");
    const { grant, generation, lastClock } = batch;
    validateChunk(grant, verifier, "trading-provisional-grant", scope(owner, generation));
    if (clock() < lastClock || grant.data.expiresAt <= clock()) reject("PROVISIONAL_RECOVERY_REQUIRED", "The local grant has expired or the Windows clock changed.");
  }
  function schedule(after = 12000) {
    if (!token || stopped || timer) return;
    timer = setTimeout(async () => {
      timer = undefined;
      try { await queue(async () => { if (!(await synchronize(false)).verified) await renew(); }); }
      catch (error) { lastError = error.code || "NETWORK_UNAVAILABLE"; }
      finally { schedule(); }
    }, after);
    timer.unref();
  }
  function checkReceipt(entry, receipt) {
    const { draft, effectHash } = entry;
    const rejected = receipt.outcome === "rejected";
    const amended = receipt.outcome === "amended";
    if (receipt.draftHash !== draftHash(entry) || receipt.commandId !== draft.commandId || receipt.documentId !== draft.documentId ||
        receipt.sequence !== draft.localSequence || receipt.provisionalNumber !== entry.invoice.source.number ||
        (!rejected && !amended && receipt.effectHash !== effectHash) ||
        (!rejected && receipt.reentryOf !== draft.reentryOf) ||
        (amended && (!receipt.amendmentHash || receipt.source?.id !== draft.documentId)) ||
        (rejected ? receipt.number !== "" : !finalNumber(draft.type, receipt.number))) {
      reject("SYNC_INTEGRITY", "The authoritative receipt does not match the saved entry.");
    }
  }
  async function saveReceipts(owner, entries, bundles) {
    const accepted = new Map();
    bundles.forEach(({ data }, index) => {
      checkReceipt(entries[index], data);
      accepted.set(data.commandId, data);
    });
    await writes(owner, (old) => ({ ...old, conflict: null, entries: old.entries.map((entry) => {
      const receipt = accepted.get(entry.draft.commandId);
      return receipt ? { ...entry, receipt } : entry;
    }) }));
  }
  async function resolveEntry(commandId, decision) {
    const { owner, batch } = await load();
    const entry = batch?.entries.find((item) => !item.receipt);
    if (!token || batch?.phase !== "frozen" || !entry || entry.draft.commandId !== commandId ||
        batch.conflict?.commandId !== commandId) reject("PROVISIONAL_REVIEW_STALE", "Reopen the pending transaction.");
    const { draft, effectHash } = entry;
    const packet = { action: decision ? decision.action : "review", batchId: batch.grant.data.batchId, draft, effectHash };
    if (decision) {
      if (!["amend", "reject"].includes(decision.action)) reject("REVIEW_REQUIRED", "Select an outcome.");
      Object.assign(packet, { revision: decision.revision, reason: decision.reason });
      if (decision.action === "amend") packet.payload = decision.payload;
      else packet.confirm = decision.confirm;
    }
    const result = await request(owner, batch.generation, packet, decision ? "receipt" : "review");
    if (result.data.draftHash !== draftHash(entry)) reject("SYNC_INTEGRITY", "Wrong review identity.");
    if (!decision && result.data.records) {
      const { revision, conflict, records } = result.data;
      return { commandId, revision, conflict, type: draft.type, businessDate: draft.businessDate, payload: draft.payload,
        catalogue: catalogueOf(postingBaseline(records).state, "", true) };
    }
    await saveReceipts(owner, [entry], [result]);
    lastError = null;
    clearTimeout(timer);
    timer = undefined;
    schedule(0);
    return { resolved: true, outcome: result.data.outcome || "posted" };
  }
  async function synchronize(manual, recoverExpired = false) {
    const { owner, batch } = await load();
    if (!token || !batch || !["active", "frozen"].includes(batch.phase) || (!manual && !batch.entries.length)) return {};
    if (batch.conflict && !manual) return {};
    const { grant, generation } = batch;
    const { batchId } = grant.data;
    if (batch.phase === "active") {
      await challenge(owner, generation);
      await writes(owner, (old) => ({ ...old, phase: "frozen" }));
    }
    connected = true;
    // Bounded segments: the server freezes the whole manifest before any entry posts; retries are idempotent.
    const manifest = batch.entries.map((entry) => ({ id: entry.draft.commandId, digest: draftHash(entry) }));
    for (let offset = 0; !batch.barrier && (offset === 0 || offset < manifest.length); offset += maxCommands) {
      const chunk = manifest.slice(offset, offset + maxCommands);
      const barrier = await request(owner, generation, { action: "freeze", batchId, manifest: chunk, offset, total: manifest.length,
        ...(offset === 0 && { grant, ...(recoverExpired && { recoverExpired: true }) }) }, "barrier");
      if (barrier.data.manifestHash !== hashPayload(chunk) || barrier.data.offset !== offset || barrier.data.total !== manifest.length) {
        reject("SYNC_INTEGRITY", "The server froze another manifest.");
      }
    }
    if (!batch.barrier) await writes(owner, (old) => ({ ...old, barrier: true }));
    const remaining = batch.entries.filter((entry) => !entry.receipt);
    while (remaining.length) {
      const entries = remaining.slice(0, maxPosts).map(({ draft, effectHash }) => ({ draft, effectHash }));
      while (entries.length > 1 && Buffer.byteLength(JSON.stringify(entries)) > 56000) entries.pop();
      try {
        const receipts = entries.length === 1
          ? [await request(owner, generation, { action: "post", batchId, ...entries[0] }, "receipt")]
          : await request(owner, generation, { action: "post-many", batchId, entries }, "many");
        await saveReceipts(owner, remaining, receipts);
        remaining.splice(0, receipts.length);
      } catch (error) {
        if (reviewable.has(error.code)) {
          const { draft, invoice } = remaining[0];
          const conflict = { commandId: draft.commandId, type: draft.type, number: invoice.source.number,
            party: invoice.source.partyName || draft.payload.name || "", code: error.code };
          await writes(owner, (old) => ({ ...old, conflict }));
        }
        throw error;
      }
    }
    const seal = await request(owner, generation, { action: "verify", batchId }, "seal");
    const final = await read(owner);
    if (seal.data.count !== final.entries.length || seal.data.digest !== receiptsHash(final.entries.map(({ receipt }) => receipt))) {
      reject("SYNC_INTEGRITY", "The reconciliation certificate does not match the local receipts.");
    }
    await writes(owner, (old) => ({ ...old, phase: "verified", seal }));
    lastError = null;
    return { verified: true };
  }

  async function prepareFrom(owner, checkpoint) {
    if (!checkpoint?.cursor || checkpoint.validUntil <= clock()) reject("OFFLINE_NOT_READY", "The encrypted accounting checkpoint is unavailable.");
    const { state } = postingBaseline(checkpoint.records);
    if (["sales", "inventory", "cogs"].some((role) => !state.accounts[state.system[role]])) {
      reject("FINANCIAL_STATE_UNAVAILABLE", "Resolve the system accounts before preparing offline invoices.");
    }
    const grant = await request(owner, checkpoint.generation, { action: "prepare", cursor: checkpoint.cursor }, "grant");
    if (grant.data.cursorHash !== hashPayload(checkpoint.cursor) || grant.data.issuedAt > clock() + 120000 ||
        grant.data.expiresAt <= clock()) reject("SYNC_INTEGRITY", "The prepared writer does not match the encrypted snapshot.");
    await writes(owner, (previous) => ({ phase: "prepared", generation: checkpoint.generation, grant, baseline: checkpoint.records,
      baselineAsOf: checkpoint.asOf, lastClock: clock(), entries: [],
      archive: [...(previous?.archive ?? []), ...(previous?.entries ?? [])].slice(-maxQueue) }));
    connected = true;
    renewedAt = clock();
    return { prepared: true };
  }

  // Continuous readiness: while online and idle, keep the prepared grant and its baseline current, and become
  // ready again after Online Restored. Uses the incremental checkpoint; never a full snapshot per refresh.
  async function renew() {
    if (!token || held) return;
    const view = await load();
    if (!view.batch || !["prepared", "closed"].includes(view.batch.phase)) return;
    const stale = view.checkpoint?.cursor && hashPayload(view.checkpoint.cursor) !== view.batch.grant.data.cursorHash;
    if (view.batch.phase === "prepared" && !stale && view.batch.grant.data.expiresAt - clock() > renewBefore) return;
    if (clock() - lastRenewal < (stale ? 15000 : renewEvery)) return;
    lastRenewal = clock();
    if (!stale) await refreshAccounting(token, false);
    const fresh = await load();
    if (!fresh.batch || !["prepared", "closed"].includes(fresh.batch.phase)) return;
    await prepareFrom(fresh.owner, fresh.checkpoint);
    lastError = null;
  }

  return {
    watch(value) { token = value; schedule(0); },
    stop() { stopped = true; token = undefined; clearTimeout(timer); },
    lock() { token = undefined; clearTimeout(timer); timer = undefined; },
    reconnect() { connected = true; clearTimeout(timer); timer = undefined; schedule(0); },
    async status(language) {
      const { batch, owner, checkpoint } = await load();
      if (!batch) return { available: false };
      let valid = true;
      try { authorized(owner, batch); } catch { valid = false; }
      if (batch.phase === "prepared" && checkpoint?.cursor && hashPayload(checkpoint.cursor) !== batch.grant.data.cursorHash) {
        valid = false;
      }
      const writable = valid && batch.phase === "active" && batch.entries.length < maxQueue;
      const mode = { prepared: "ready", active: "active", frozen: "frozen", verified: "verified", closed: "online-restored" };
      return { available: true, provisional: true, writable, manualMode: true, backup: { ready: valid }, online: connected,
        operationalState: mode[batch.phase], expiresAt: batch.grant.data.expiresAt,
        message: language === "ur" ? "عبوری آف لائن اندراج" : "Provisional offline posting",
        authorityHolder: language === "ur" ? "تصدیق شدہ Windows کمپیوٹر" : "Verified Windows device",
        numberRanges: Object.fromEntries(Object.keys(operations).map((type) => [type, maxQueue - batch.entries.length])),
        renewedAt: renewedAt || batch.grant.data.issuedAt, stale: Boolean(batch.phase === "prepared" && checkpoint?.cursor && hashPayload(checkpoint.cursor) !== batch.grant.data.cursorHash),
        conflict: batch.conflict, queueLimit: maxQueue, queued: batch.entries.length,
        operations: Object.fromEntries(Object.keys(operations).map((type) => [type, { print: !/^(customer|supplier|product|party)\./.test(type), payment: true }])),
        pending: batch.entries.filter(({ receipt }) => !receipt).length, accepted: batch.entries.filter(({ receipt }) => receipt && receipt.outcome !== "rejected").length,
        reconciled: batch.seal?.data?.count ?? 0, baselineAsOf: batch.baselineAsOf,
        lastSuccessful: batch.entries.at(-1)?.receipt?.committedAt,
        numberMappings: batch.entries.filter(({ receipt }) => receipt?.number).map(({ receipt }) => ({
          before: receipt.expectedNumber || receipt.provisionalNumber, after: receipt.number,
        })), synchronization: { lastError } };
    },
    // Pause automatic re-preparation only; it never touches a batch, its entries or its receipts.
    hold() { return queue(async () => { held = true; return { held: true }; }); },
    prepare(value) { return queue(async () => {
      token = value;
      held = false;
      let { owner, batch } = await load();
      if (batch && inProgress.has(batch.phase)) reject("PROVISIONAL_RECOVERY_REQUIRED", "Reconcile the existing batch before preparing.");
      await refreshAccounting(token, true);
      const view = await load();
      const result = await prepareFrom(view.owner, view.checkpoint);
      schedule();
      return result;
    }); },
    startOffline() { return queue(async () => {
      const { owner, batch } = await load();
      authorized(owner, batch);
      const checkpoint = await store.read(owner);
      if (!checkpoint?.cursor || hashPayload(checkpoint.cursor) !== batch.grant.data.cursorHash) {
        reject("PROVISIONAL_REFRESH_REQUIRED", "The latest accounting data is still being authorized.");
      }
      if (batch.phase !== "prepared") reject("OFFLINE_NOT_READY", "The writer is not prepared.");
      await writes(owner, (old) => ({ ...old, phase: "active", lastClock: clock() }));
      connected = false;
      return { state: "active" };
    }); },
    recoverExpired() { return queue(async () => {
      try { return await synchronize(true, true); } catch (error) { lastError = error.code || "NETWORK_UNAVAILABLE"; throw error; }
    }); },
    sync() { return queue(async () => {
      try { return await synchronize(true); } catch (error) { lastError = error.code || "NETWORK_UNAVAILABLE"; throw error; }
    }); },
    restoreOnline() { return queue(async () => {
      const { owner, batch } = await load();
      if (!batch || batch.phase !== "verified") reject("PROVISIONAL_PENDING", "Verify financial reconciliation before restoring online mode.");
      const { batchId, digest } = batch.seal.data;
      const result = await request(owner, batch.generation, { action: "restore", batchId, digest }, "restored");
      if (result.data.digest !== digest) reject("SYNC_INTEGRITY", "The release receipt does not match reconciliation.");
      // The verified release is recorded first: a refresh refused afterwards (for example while Offline is turned
      // off for the business) must not make a completed restore look failed. Background refresh catches up later.
      await writes(owner, (old) => ({ ...old, phase: "closed" }));
      try { await refreshAccounting(token, true); } catch (error) { lastError = error.code || "NETWORK_UNAVAILABLE"; }
      return { state: "transferred" };
    }); },
    // Read-only: the number the next entry of each type will receive. Nothing is reserved or consumed, and
    // a type whose verified counter is unavailable is omitted rather than guessed.
    // Print settings and company details of the verified local copy (for non-posting drafts).
    async printContext() {
      const { owner, batch } = await load();
      authorized(owner, batch);
      if (!['prepared', 'active'].includes(batch.phase)) reject('OFFLINE_NOT_READY', 'Offline posting is unavailable.');
      const baseline = data(batch);
      return { company: baseline.company, printing: baseline.printing };
    },
    async nextNumbers() {
      const { owner, batch } = await load();
      authorized(owner, batch);
      if (!["prepared", "active"].includes(batch.phase)) reject("OFFLINE_NOT_READY", "Offline posting is unavailable.");
      const baseline = data(batch);
      return Object.fromEntries(Object.keys(operations).map((type) => [type, expectedNumber(baseline, batch, type)]).filter(([, number]) => number));
    },
    async draft() { return { commandId: randomUUID(), documentId: randomBytes(12).toString("hex"), businessDate: getBusinessDateKey(new Date(clock())) }; },
    async reentry(id) {
      const { owner, batch } = await load();
      authorized(owner, batch);
      const original = batch.archive?.find(({ draft }) => draft.documentId === id);
      if (batch.phase !== "active" || original?.receipt?.outcome !== "rejected" || original.draft.reentryOf) {
        reject("REENTRY_NOT_ALLOWED", "Start offline work in a new batch to re-enter this transaction.");
      }
      if ([...batch.entries, ...batch.archive].some(({ draft, receipt }) =>
        draft.reentryOf === original.draft.commandId && receipt?.outcome !== "rejected")) {
        reject("REENTRY_NOT_ALLOWED", "This rejected entry already has a replacement.");
      }
      const { type, payload } = original.draft;
      return { type, payload, number: original.invoice.source.number, reentryOf: original.draft.commandId };
    },
    save(type, identity, payload) { return queue(async () => {
      const { owner, batch } = await load();
      authorized(owner, batch);
      if (batch.phase !== "active" || !Object.hasOwn(operations, type)) reject("OFFLINE_NOT_READY", "Offline posting is unavailable.");
      const previous = batch.entries.find(({ draft }) => draft.commandId === identity?.commandId);
      if (previous) {
        if (previous.draft.documentId !== identity.documentId || previous.draft.businessDate !== identity.businessDate ||
            previous.draft.type !== type || previous.draft.reentryOf !== identity.reentryOf || hashPayload(previous.draft.payload) !== hashPayload(payload)) reject("PROVISIONAL_IDENTITY_CONFLICT", "The invoice identity was used.");
        return visible(previous);
      }
      if (batch.entries.length >= maxQueue) reject("QUEUE_FULL", "Reconnect and synchronize before saving another entry.");
      if (!oid(identity?.documentId) || typeof identity.commandId !== "string" || typeof identity.businessDate !== "string") {
        reject("PROVISIONAL_COMMAND_INVALID", "The entry identity is invalid.", 422);
      }
      if (identity.reentryOf !== undefined) {
        const original = batch.archive?.find(({ draft }) => draft.commandId === identity.reentryOf);
        if (original?.receipt?.outcome !== "rejected" || original.draft.reentryOf || original.draft.type !== type ||
            [...batch.entries, ...batch.archive].some(({ draft, receipt }) =>
              draft.reentryOf === identity.reentryOf && receipt?.outcome !== "rejected")) {
          reject("REENTRY_NOT_ALLOWED", "There is no eligible rejected entry or a replacement already exists.");
        }
      }
      const baseline = data(batch);
      // Immutable local identity: documentId becomes the server record id, so later entries may reference it (ordered sync).
      const base = { commandId: identity.commandId, documentId: identity.documentId, businessDate: identity.businessDate, type, payload,
        idempotencyKey: identity.commandId, module: "trading", protocolVersion: 1, schemaVersion: 1, ruleVersion: operations[type],
        localSequence: batch.entries.length + 1, ...(identity.reentryOf && { reentryOf: identity.reentryOf }) };
      // Customer prints carry the ordinary expected number (never the internal provisional reference).
      const expected = expectedNumber(baseline, batch, type);
      if (expected) base.expectedDisplayNumber = expected;
      const draft = { ...base, expectedVersions: local.expectedVersions(base, baseline.state) };
      const { batchId, epoch } = batch.grant.data;
      const command = provisionalCommand(draft, scope(owner, batch.generation, batchId, epoch), draft.localSequence);
      if (command.businessDate !== getBusinessDateKey(new Date(clock()))) reject("PROVISIONAL_DATE_INVALID", "Use the current business date for provisional invoices.", 422);
      const number = provisionalNumber(batchId, draft.localSequence);
      const effects = local.calculate(command, number, baseline.state);
      const lines = effects.source.lines ?? [];
      const customerTotalBalance = totalBalanceAfter(baseline.state, effects);
      const invoice = { source: effects.source, company: baseline.company, printing: baseline.printing, warnings: [],
        ...(customerTotalBalance !== undefined && { customerTotalBalance }),
        products: Object.fromEntries(lines.filter(({ productId }) => productId).map(({ productId }) => [productId, baseline.state.products[productId]])),
        tenders: effects.payments.map(({ accountId, amount, tender }) => ({ amount, tender, account: baseline.state.accounts[accountId]?.name ?? "" })) };
      const entry = { draft, invoice, journal: effects.journal, changes: local.changesOf(command, effects, baseline.state), effectHash: reconciliationHash(effects) };
      await writes(owner, (old) => ({ ...old, lastClock: clock(), entries: [...old.entries, entry] }));
      schedule();
      return visible(entry);
    }); },
    async catalogue(query) {
      const { batch } = await load();
      if (batch?.entries.some(({ receipt }) => receipt?.outcome === "amended" || receipt?.outcome === "rejected")) {
        reject("PROVISIONAL_PENDING", "Refresh the authoritative accounting copy after reconciliation before viewing balances.");
      }
      const { state } = data(batch);
      return catalogueOf(state, query);
    },
    async invoiceOptions() {
      const { owner, batch } = await load();
      authorized(owner, batch);
      if (!["prepared", "active"].includes(batch.phase)) reject("OFFLINE_NOT_READY", "Wait for reconciliation to finish.");
      const { state } = data(batch);
      const accounts = Object.values(state.accounts);
      const masterProfiles = new Map(["customer", "supplier", "party", "product"].flatMap((kind) =>
        (state.masters?.entities[kind]?.records ?? []).map((record) => [kind + ':' + record.id, record])));
      if (Object.keys(state.products).length > 5000 || state.parties.length > 5000 || accounts.length > 5000) {
        reject("OFFLINE_CATALOGUE_LIMIT", "This accounting catalogue requires paginated offline search.");
      }
      return { products: Object.values(state.products).map((row) => ({ ...masterProfiles.get('product:' + row.id), ...row })), parties: state.parties.map((row) => ({
        ...masterProfiles.get(row.kind + ':' + row.id), ...row, editable: masterProfiles.has(row.kind + ':' + row.id),
        balance: shownBalance(row, state.accounts[row.account]),
      })), paymentAccounts: accounts.filter(({ tender }) => tender),
        categories: state.masters?.categories ?? [],
        expenseCategories: accounts.filter(({ type }) => type === 'Expense'),
        balanceAccounts: accounts.filter(({ category }) => ['cash', 'bank', 'online', 'cheque', 'wallet'].includes(category)),
        // Same eligibility rules the server applies, so the original forms only offer postable accounts.
        journalAccounts: accounts.filter((account) => eligibleManualAccount(account, state.system ?? {})),
        openingAccounts: accounts.filter((account) => eligibleOpeningAccount("opening.post", account, state.system ?? {}) ||
          eligibleOpeningAccount("opening.account", account, state.system ?? {})).map((account) => ({ ...account,
          openingType: eligibleOpeningAccount("opening.post", account, state.system ?? {}) ? "opening.post" : "opening.account" })) };
    },
    reviewEntry(commandId) { return queue(() => resolveEntry(commandId)); },
    resolveEntry(commandId, decision) { return queue(() => resolveEntry(commandId, decision)); },
    async conflicts() {
      const { batch } = await load();
      return batch?.conflict ? [{ ...batch.conflict, state: "queued", stock: [], journal: [] }] : [];
    },
    async partyLedger(kind, id, range) {
      if (!["customer", "supplier", "party"].includes(kind) || !oid(id) || !range ||
          ![range.from, range.through].every((date) => date === "" || /^\d{4}-\d{2}-\d{2}$/.test(date))) {
        reject("PROVISIONAL_COMMAND_INVALID", "Invalid ledger filter.");
      }
      const { owner, batch } = await load();
      authorized(owner, batch);
      if (!["prepared", "active"].includes(batch.phase) || batch.entries.some((entry) => entry.receipt || !Array.isArray(entry.journal))) {
        reject("PROVISIONAL_PENDING", "The queued journal history is unavailable until reconciliation finishes.");
      }
      const baseline = postingBaseline(batch.baseline).state;
      const present = data(batch).state;
      const party = present.parties.find((row) => row.id === id && row.kind === kind);
      const account = party && present.accounts[party.account];
      const carried = party && baseline.accounts[party.account];
      if (!account || !Number.isFinite(account.balance) || (!carried &&
          !batch.entries.some((entry) => entry.changes?.master?.create && entry.changes.master.account?.id === party.account))) {
        reject("FINANCIAL_STATE_UNAVAILABLE", "This Trading ledger is unavailable offline.");
      }
      if (!Number.isSafeInteger(batch.baselineAsOf) || batch.baselineAsOf <= 0) {
        reject("FINANCIAL_STATE_UNAVAILABLE", "The verified accounting date is unavailable.");
      }
      const history = await readLedgerHistory(store, owner, party.account).catch(() => null);
      if (kind !== "party") return journalLedger(batch, party.account, account, carried, range, history);
      // A Party ledger reads like the online one: debit minus credit, positive receivable and negative payable.
      const debitView = (row) => row && { ...row, balance: shownBalance(party, row), normalBalance: "debit" };
      const result = journalLedger(batch, party.account, debitView(account), debitView(carried), range, history);
      return { ...result, ledger: result.ledger.map((row) => ({ ...row, runningBalance: row.balance })) };
    },
    // Cash, bank and other Trading accounts: verified balance at the offline copy, then each entry saved on this computer.
    async accountLedger(id, range) {
      if (!oid(id) || !range || ![range.from, range.through].every((date) => date === "" || /^\d{4}-\d{2}-\d{2}$/.test(date))) {
        reject("PROVISIONAL_COMMAND_INVALID", "Invalid ledger filter.");
      }
      const { owner, batch } = await load();
      authorized(owner, batch);
      if (!["prepared", "active"].includes(batch.phase) || batch.entries.some((entry) => entry.receipt || !Array.isArray(entry.journal))) {
        reject("PROVISIONAL_PENDING", "The queued journal history is unavailable until reconciliation finishes.");
      }
      const account = data(batch).state.accounts[id];
      const carried = postingBaseline(batch.baseline).state.accounts[id];
      // An account opened on this computer (the account of a customer, supplier or party created offline) has no earlier history.
      const createdHere = batch.entries.some((entry) => entry.changes?.master?.create && entry.changes.master.account?.id === id);
      if (!account || (!carried && !createdHere) || !Number.isFinite(account.balance)) reject("FINANCIAL_STATE_UNAVAILABLE", "This account is unavailable offline.");
      const history = carried ? await readLedgerHistory(store, owner, id).catch(() => null) : null;
      return { ...journalLedger(batch, id, account, carried, range, history, true), account: { id, name: account.name, type: account.type,
        category: account.category, normalBalance: account.normalBalance, balance: account.balance } };
    },
    async productLedger(id, range) {
      const { owner, batch } = await load();
      authorized(owner, batch);
      if (!oid(id) || !range || ![range.from, range.through].every((date) => date === "" ||
          typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) || !["prepared", "active"].includes(batch.phase) ||
          batch.entries.some((entry) => entry.receipt || !entry.changes)) {
        reject("FINANCIAL_STATE_UNAVAILABLE", "The local stock ledger is unavailable.");
      }
      const asOf = Number.isSafeInteger(batch.baselineAsOf) && batch.baselineAsOf > 0 ? getBusinessDateKey(new Date(batch.baselineAsOf)) : null;
      if (!asOf || (range.through && range.through < asOf) || (range.from && range.through && range.from > range.through)) {
        reject("FINANCIAL_STATE_UNAVAILABLE", "Select a date range covered by the local copy.");
      }
      const current = data(batch).state.products[id];
      const baseline = postingBaseline(batch.baseline).state.products[id];
      if (!current || !Number.isSafeInteger(current.quantity)) reject("FINANCIAL_STATE_UNAVAILABLE", "This product is unavailable.");
      const movementTypes = { "purchase.create": "purchases", "sale.create": "sales", "sale-return.create": "refunds",
        "purchase-return.create": "purchaseReturns", "stock.adjust": "ledger", "stock.opening": "ledger" };
      const result = { openingStock: 0, purchases: [], sales: [], refunds: [], purchaseReturns: [], ledger: [], asOf: batch.baselineAsOf };
      let quantity = baseline?.quantity ?? 0;
      let opening = quantity;
      for (const entry of batch.entries) {
        const next = entry.changes.products?.find((product) => product.id === id)?.quantity;
        if (next == null || next === quantity) continue;
        const group = movementTypes[entry.draft.type];
        if (!group || !Number.isSafeInteger(next)) reject("FINANCIAL_STATE_UNAVAILABLE", "The local stock movement could not be verified.");
        const delta = next - quantity;
        quantity = next;
        const { source } = visible(entry);
        if (range.from && source.businessDate < range.from) { opening = quantity; continue; }
        if (range.through && source.businessDate > range.through) continue;
        result[group].push({ type: "adjust", date: source.businessDate, invoiceId: source.id, billNo: source.number,
          customerName: source.partyName, supplierName: source.partyName, quantity: (group === "ledger" ? delta : Math.abs(delta)) / 1000000 });
      }
      if (quantity !== current.quantity) reject("FINANCIAL_STATE_UNAVAILABLE", "The local stock ledger could not be reconciled.");
      result.openingStock = opening / 1000000;
      return result;
    },
    async returnSource(type, id) {
      if (!["purchase.create", "sale.create"].includes(type)) reject("PROVISIONAL_COMMAND_INVALID", "Invalid original invoice type.");
      const purchase = type === "purchase.create";
      const { owner, batch } = await load();
      authorized(owner, batch);
      if (!["active", "prepared"].includes(batch.phase) || !oid(id)) {
        reject("OFFLINE_NOT_READY", "Purchase return is unavailable during reconciliation.");
      }
      const { operations, state } = data(batch);
      if (!operations[purchase ? "purchase-return.create" : "sale-return.create"]) reject("FORBIDDEN", "Purchase returns are unavailable for this device.");
      const original = state.originals.find((row) => row.id === id && row.type === type && row.ruleVersion === (purchase ? PURCHASE_RULE : SALE_RULE));
      const party = original && state.parties.find((row) => row.id === original.partyId && servesAs(row, purchase ? "supplier" : "customer"));
      if (!party) reject("FINANCIAL_STATE_UNAVAILABLE", "Select a retained, posted invoice.");
      if (original.discount || original.net <= 0 || original.version > 0) {
        reject("RETURN_POLICY_REQUIRED", "This offline form requires an undiscounted invoice with no prior return.");
      }
      const items = new Map();
      for (const line of original.lines) {
        const product = state.products[line.productId];
        const previous = items.get(line.productId);
        if (!product || !Number.isFinite(line.price) || line.price < 0 || previous) {
          reject("RETURN_POLICY_REQUIRED", "The original purchase rate or product cannot be verified.");
        }
        items.set(line.productId, { productId: line.productId, name: product.name,
          price: line.price, quantity: line.quantity });
      }
      return { _id: original.id, billNo: original.supplierReference || original.number, items: [...items.values()],
        ...(purchase ? { supplier: party.id, supplierName: party.name, supplierPhone: party.phone } :
          { customerId: party.id, customerName: party.name, customerPhone: party.phone }),
        ...(party.kind === "party" && { partyId: party.id }) };
    },
    async searchInvoices(type, query, page) {
      if (!["sale.create", "purchase.create"].includes(type) || !query || Array.isArray(query) ||
          !Number.isSafeInteger(page) || page < 0 || page > 200) reject("PROVISIONAL_COMMAND_INVALID", "Invalid invoice search.");
      const filters = ["number", "party", "phone", "from", "through"];
      if (Object.keys(query).some((key) => !filters.includes(key) || typeof query[key] !== "string" || query[key].length > 120)) {
        reject("PROVISIONAL_COMMAND_INVALID", "Invalid search filter.");
      }
      const { batch } = await load();
      if (!batch) reject("OFFLINE_NOT_READY", "No verified offline accounting copy is available.");
      const { state } = postingBaseline(batch.baseline);
      const parties = new Map(state.parties.map((party) => [party.id, party]));
      const rows = new Map();
      for (const item of state.originals ?? []) {
        if (item.type !== type) continue;
        const party = parties.get(item.partyId);
        rows.set(item.id, { id: item.id, billNo: item.number, supplierReference: item.supplierReference,
          partyName: party?.name, phone: party?.phone, date: item.businessDate, amount: item.net, status: "retained", retained: true });
      }
      for (const entry of [...(batch.archive ?? []), ...batch.entries]) {
        if (entry.draft.type !== type) continue;
        const { source, expectedNumber, provisionalNumber, state: outcome } = visible(entry);
        rows.set(source.id, { id: source.id, billNo: source.number, supplierReference: source.supplierReference,
          partyName: source.partyName, phone: source.partyPhone, date: source.businessDate, amount: source.net,
          expectedNumber, provisionalNumber, retained: rows.get(source.id)?.retained === true, status: outcome, printable: outcome !== "rejected" });
      }
      const matches = (value, text) => !text || String(value ?? "").toLowerCase().includes(text.trim().toLowerCase());
      const numbers = (row) => [row.id, row.billNo, row.supplierReference, row.expectedNumber, row.provisionalNumber];
      const intersect = [...rows.values()].filter((row) => numbers(row).some((number) => matches(number, query.number)) &&
        matches(row.partyName, query.party) && matches(row.phone, query.phone) &&
        (!query.from || row.date >= query.from) && (!query.through || row.date <= query.through));
      const exact = (row) => Boolean(query.number && numbers(row).some((number) =>
        String(number ?? "").toLowerCase() === query.number.trim().toLowerCase()));
      intersect.sort((a, b) => Number(exact(b)) - Number(exact(a)) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
      return { rows: intersect.slice(page * 25, page * 25 + 25), more: intersect.length > page * 25 + 25 };
    },
    async invoices(query) {
      const { batch } = await load();
      const needle = String(query).toLowerCase();
      const fields = ({ source, expectedNumber, provisionalNumber: original }) => [source.number, source.partyName, source.supplierReference, original, expectedNumber, source.id]
        .map((s) => String(s ?? "").toLowerCase());
      // Exact provisional or final numbers come first, then other matches, newest first.
      return [...(batch?.entries ?? []), ...(batch?.archive ?? [])].map(visible).reverse()
        .filter((row) => fields(row).some((s) => s.includes(needle)))
        .sort((a, b) => Number(fields(b).includes(needle)) - Number(fields(a).includes(needle))).slice(0, 100);
    },
    async open(id) {
      if (!oid(id)) reject("PROVISIONAL_COMMAND_INVALID", "The invoice identity is invalid.");
      const { batch } = await load();
      const entry = [...(batch?.entries ?? []), ...(batch?.archive ?? [])].find(({ draft }) => draft.documentId === id);
      return entry ? visible(entry) : null;
    },
  };
}

module.exports = { createTradingProvisionalClient, journalLedger };
