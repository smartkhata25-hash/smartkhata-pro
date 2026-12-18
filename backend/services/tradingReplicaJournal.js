const { Authority } = require("../models/FinancialAuthority");
const { ReplicaChange } = require("../models/FinancialSync");
const { isSyntheticFinancialDatabase, businessMayUseOffline, entitlementHosted } = require("./financialFence");
const { key } = require("./syncProtocol");

const retention = 7 * 86400000;
const maximumBatch = 128;
const oid = /^[a-f0-9]{24}$/;
const idList = (values = []) => [...new Set(values.filter(Boolean).map(String))];

async function recordTradingReplicaChange(owner, details, session) {
  const tenantId = String(owner);
  if (!isSyntheticFinancialDatabase()) return;
  // On a production host only businesses the Super Admin enabled have a connected-writer authority row (checked below), so no
  // separate lookup is needed; isolated test hosts use their explicit cohort.
  if (!entitlementHosted() && !await businessMayUseOffline(tenantId, process.env.SMARTKHATA_TRADING_OFFLINE_TENANTS, session)) return;
  if (!session?.inTransaction()) throw new Error("A Trading replica change requires the posting transaction.");
  const authority = await Authority.findById(tenantId).select("fence").session(session).lean();
  if (!Number.isSafeInteger(authority?.fence) || authority.fence < 1) return;
  const { fence } = authority;
  const { saleCounter = false, references = [] } = details;
  const change = { saleCounter, references: references.filter(({ partyId, reference }) => partyId && reference)
    .map(({ partyId, reference }) => ({ partyId: String(partyId), reference: String(reference).trim() })) };
  for (const field of ["products", "accounts", "sales", "purchases", "receipts", "payments"]) change[field] = idList(details[field]);
  // Oversized or unclassifiable operations leave a detectable gap instead of publishing a partial revision.
  if (Object.values(change).some((ids) => Array.isArray(ids) && ids.length > 256) ||
      Object.entries(change).some(([field, ids]) => Array.isArray(ids) && field !== "references" && ids.some((id) => !oid.test(id)))) return;
  await ReplicaChange.create([{ _id: key("trading-replica-change", tenantId, fence), tenantId, fence, change,
    expiresAt: new Date(Date.now() + retention) }], { session });
}

async function tradingReplicaChanges(tenantId, from, through, session) {
  if (from >= through || through - from > maximumBatch) return null;
  const rows = await ReplicaChange.find({ tenantId, fence: { $gt: from, $lte: through }, expiresAt: { $gt: new Date() } })
    .sort({ fence: 1 }).limit(maximumBatch).select("fence change").session(session).lean();
  if (rows.length !== through - from || rows.some(({ fence }, index) => fence !== from + index + 1)) return null;
  const changes = rows.map(({ change }) => change);
  return {
    ...Object.fromEntries(["products", "accounts", "sales", "purchases", "receipts", "payments"].map((field) =>
      [field, idList(changes.flatMap((change) => change[field]))])),
    saleCounter: changes.some((change) => change.saleCounter),
    references: [...new Map(changes.flatMap((change) => change.references)
      .map((row) => [JSON.stringify([row.partyId, row.reference]), row])).values()],
  };
}

module.exports = { recordTradingReplicaChange, tradingReplicaChanges };
