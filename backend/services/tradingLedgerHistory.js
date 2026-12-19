const mongoose = require("mongoose");
const { chunkSize, maxAccounts, accountRowLimit, maxChunks, digestOf, rootOf } = require("./ledgerChunks");
const Account = require("../models/Account");
const JournalEntry = require("../models/JournalEntry");
const { chunkSignature, syncError } = require("./syncProtocol");
const { getCustomerJournalScopeFilter, resolveCustomerSourceLabel } = require("./customerLedgerCoreService");

// Complete Trading ledger history for the Windows offline copy. A ledger is cut into fixed chunks of consecutive rows; the
// device lists the chunk digests it already holds, so only new or changed chunks travel (and the answer names only the digests
// that differ). The same journal filters as the online customer / account ledgers are used. Rows are streamed from the
// database, so memory stays bounded by one chunk plus the chunks being sent, however long the ledger is.
const replyRows = 1500;
const objectId = /^[a-f0-9]{24}$/;
const digestPattern = /^[a-f0-9]{16}$/;
const refuse = (code, message, status) => { throw syncError(code, message, status); };
const cents = (value) => Math.round(Number(value) * 100);
const text = (value, length) => (typeof value === "string" ? value.slice(0, length) : "");
const reference = (value) => (value ? String(value) : null);

function readRequest(request) {
  if (!request || typeof request !== "object" || request.protocol !== 1 || !Array.isArray(request.accounts) ||
      !request.accounts.length || request.accounts.length > maxAccounts) refuse("INVALID_LEDGER_REQUEST", "The ledger request is invalid.", 400);
  const seen = new Set();
  return request.accounts.map((item) => {
    if (!item || !objectId.test(item.id) || seen.has(item.id) || !["party", "account"].includes(item.kind) || !Array.isArray(item.have) ||
        item.have.length > maxChunks || item.have.some((value) => value !== null && !digestPattern.test(value))) {
      refuse("INVALID_LEDGER_REQUEST", "The ledger request is invalid.", 400);
    }
    seen.add(item.id);
    return { id: item.id, kind: item.kind, have: item.have };
  });
}

function compact(entry, line) {
  const amount = cents(line.amount);
  return [String(entry._id), entry.date instanceof Date ? entry.date.toISOString() : null, text(entry.time, 20), text(entry.billNo, 60),
    text(entry.description, 400), text(entry.sourceType, 60), text(entry.originModule, 60), resolveCustomerSourceLabel(entry),
    line.type === "debit" ? amount : 0, line.type === "credit" ? amount : 0, text(line.paymentType || entry.paymentType, 20) || "-",
    reference(entry.invoiceId), text(entry.invoiceModel, 40) || null, reference(entry.referenceId)];
}

function ledgerFilter(owner, id, kind) {
  // Every posted entry of the account is sent, reversal entries included (they carry sourceType "reversal"). The online party
  // ledger hides them, the account balance counts them: the device decides which presentation reconciles with the verified
  // balance, so nothing is dropped on the server and nothing is shown that does not add up.
  const { getJournalScopeFilter } = require("../controllers/journalEntryController")._test;
  return { createdBy: owner, isDeleted: false, "lines.account": id,
    ...(kind === "party" ? getCustomerJournalScopeFilter("") : getJournalScopeFilter("trading")) };
}

// Streams one account's ledger in date order and cuts it into chunks. `want(index, digest, size)` decides whether a chunk's rows
// are kept for the reply; the others are discarded as soon as their digest is known.
async function scanLedger({ owner, id, kind, session, keep }) {
  const target = String(id);
  const digests = [];
  const kept = {};
  let rows = [];
  let count = 0;
  let debit = 0;
  let credit = 0;
  const close = () => {
    const index = digests.length;
    const digest = digestOf(rows);
    digests.push(digest);
    if (keep(index, digest, rows.length)) kept[index] = rows;
    rows = [];
  };
  const cursor = JournalEntry.find(ledgerFilter(owner, id, kind))
    .select("date time billNo description sourceType originModule paymentType invoiceId invoiceModel referenceId lines.account lines.type lines.amount lines.paymentType")
    .sort({ date: 1, time: 1, _id: 1 }).allowDiskUse(true).session(session).lean().cursor();
  for await (const entry of cursor) {
    for (const line of entry.lines || []) {
      if (String(line.account) !== target) continue;
      if (!Number.isFinite(line.amount) || !["debit", "credit"].includes(line.type)) refuse("LEDGER_ENTRY_INCOMPLETE", "A ledger entry is incomplete.", 409);
      if (count >= accountRowLimit) refuse("LEDGER_TOO_LARGE", "This ledger exceeds the supported offline size.", 413);
      const row = compact(entry, line);
      rows.push(row);
      count += 1;
      debit += row[8];
      credit += row[9];
      if (rows.length === chunkSize) close();
    }
  }
  if (rows.length) close();
  return { count, debit, credit, digests, kept };
}

async function tradingLedgerHistory({ device, tenantId, actorId, request, signer, session }) {
  const items = readRequest(request);
  const owner = new mongoose.Types.ObjectId(tenantId);
  const ids = items.map(({ id }) => new mongoose.Types.ObjectId(id));
  if (await Account.countDocuments({ _id: { $in: ids }, userId: owner }).session(session) !== ids.length) {
    refuse("LEDGER_ACCOUNT_INVALID", "A requested account is unavailable for this business.", 403);
  }
  let budget = replyRows;
  let sent = 0;
  const accounts = [];
  for (const { id, kind, have } of items) {
    const pending = [];
    // A chunk is sent when the device lacks it and the reply still has room (at least one chunk always travels so progress is made).
    const keep = (index, digest, size) => {
      if (have[index] === digest) return false;
      if (size <= budget || (sent === 0 && budget === replyRows)) { budget -= size; sent += 1; return true; }
      pending.push(index);
      return false;
    };
    const found = await scanLedger({ owner: owner, id: new mongoose.Types.ObjectId(id), kind, session, keep });
    // Digests the device already holds are not repeated: null means "same as your copy" and the root verifies the whole list.
    accounts.push({ id, count: found.count, debit: found.debit, credit: found.credit, root: rootOf(found.digests),
      chunks: found.digests.map((digest, index) => (have[index] === digest ? null : digest)), send: found.kept, pending });
  }
  const who = { tenantId, actorId, deviceId: String(device._id), installationId: device.offlineRead.installationId,
    generation: device.offlineRead.generation };
  return chunkSignature("trading-ledger-history", { asOf: Date.now(), accounts }, who, signer);
}

module.exports = { tradingLedgerHistory };
