const { createHash } = require("node:crypto");
const { gzip } = require("node:zlib");
const { promisify } = require("node:util");
const compress = promisify(gzip);
const digest = value => createHash("sha256").update(value).digest("base64url");

// Retain fingerprints only. A restart, eviction or routing to another worker yields a full snapshot.
const manifests = new Map();
let fingerprints = 0;
function remember(key, hashes) {
  if (hashes.length > 100000) return;
  while (manifests.size >= 96 || fingerprints + hashes.length > 100000) {
    const oldest = manifests.keys().next().value;
    fingerprints -= manifests.get(oldest).length;
    manifests.delete(oldest);
  }
  manifests.set(key, hashes);
  fingerprints += hashes.length;
}

function ledgerPayload(ledger, context, previous) {
  const rows = ledger.map(row => [
    row._id, row.date, row.time, row.billNo, row.description, row.sourceType, row.originModule,
    row.sourceLabel, row.debit, row.credit, row.paymentType,
    /^data:/i.test(row.attachmentUrl) ? "" : row.attachmentUrl,
    row.attachmentType, row.invoiceId, row.invoiceModel, row.referenceId,
    row.partyId, row.customerId, row.supplierId,
    ...(row.billBookNo ? [Boolean(row.refundBlocked), row.billBookNo] : row.refundBlocked ? [true] : []),
  ]);
  return deltaPayload(rows, context, previous);
}

// `head` carries values that change with any row (balances), so they never invalidate the unchanged rows.
function deltaPayload(rows, context, previous, head) {
  const hashes = rows.map(row => digest(JSON.stringify(row)));
  const meta = head === undefined ? {} : { head };
  const revision = digest(JSON.stringify(head === undefined ? [context, hashes] : [context, hashes, head]));
  if (previous === revision) return { revision };
  const prior = manifests.get(context + previous);
  if (!manifests.has(context + revision)) remember(context + revision, hashes);
  if (!prior) return { revision, ...meta, rows };

  // Splice the changed middle only. Balances are derived locally so a backdate does not
  // invalidate the unchanged suffix. Indexes refer to this exact authenticated revision.
  let prefix = 0;
  while (prefix < prior.length && prior[prefix] === hashes[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(prior.length, hashes.length) - prefix &&
    prior[prior.length - suffix - 1] === hashes[hashes.length - suffix - 1]) suffix++;
  return { revision, ...meta, base: previous, prefix, suffix, rows: rows.slice(prefix, rows.length - suffix) };
}

async function sendCompact(req, res, payload) {
  res.set("Cache-Control", "private, no-store");
  res.vary("Accept-Encoding");
  const json = JSON.stringify(payload);
  if (json.length > 512 && req.acceptsEncodings("gzip")) {
    const bytes = await compress(json, { level: 4 });
    return res.type("application/json").set("Content-Encoding", "gzip").send(bytes);
  }
  return res.type("application/json").send(json);
}

async function sendLedger(req, res, type, entity, ledger) {
  if (req.user?.billBookEnabled) {
    const refs = await require("./billBook").references(req.user.id, ledger);
    for (const row of ledger) {
      if (row.sourceType === "sale_invoice") row.billBookNo = refs.get(String(row.invoiceId));
    }
  }
  const context = digest(JSON.stringify([req.user.id, req.actorId, req.user.permissions, req.headers.authorization,
    "trading", type, entity._id, entity.account?._id || entity.account]));
  const result = ledgerPayload(ledger, context, req.query.revision);
  if (req.user?.billBookEnabled) result.bookEnabled = true;
  return sendCompact(req, res, result);
}

module.exports = { deltaPayload, digest, ledgerPayload, sendCompact, sendLedger };
