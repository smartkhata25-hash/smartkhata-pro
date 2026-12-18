// Single source of truth for Party ledger scopes, used by the access middleware and every Party ledger
// controller (JSON, balance, detailed JSON, HTML, PDF), so the permission checked always matches the data read.
const { MODULE_SCOPES, getRequestedModuleScope } = require("./moduleScope");
const { TRAVEL_PARTY_BALANCE_ORIGINS, getTravelPartyEffectiveJournalFilter } = require("../services/travel/travelAccountingMetricsService");

const PARTY_LEDGER_SCOPES = Object.freeze([MODULE_SCOPES.TRADING, MODULE_SCOPES.TRAVEL, MODULE_SCOPES.BOTH]);

// Explicit values are validated before any normalization: an absent scope means Trading, the legacy
// forTravel/travel=true flags mean Travel, and anything else (all, nonsense, weaving, ...) is rejected (null).
const resolvePartyLedgerScope = (query = {}) => {
  const raw = query.moduleScope || query.scope || query.module;
  if (query.forTravel === "true" || query.travel === "true") return MODULE_SCOPES.TRAVEL;
  if (raw === undefined || raw === null || raw === "") return getRequestedModuleScope({}, MODULE_SCOPES.TRADING);
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return PARTY_LEDGER_SCOPES.includes(value) ? value : null;
};

const requirePartyLedgerScope = (query) => {
  const scope = resolvePartyLedgerScope(query);
  if (!scope) throw Object.assign(new Error("Invalid module scope"), { status: 400 });
  return scope;
};

// Travel ledgers read only Travel-origin effective journals; every other ledger scope excludes them.
const applyPartyLedgerJournalScope = (match, moduleScope) => {
  if (moduleScope === MODULE_SCOPES.TRAVEL) {
    Object.assign(match, getTravelPartyEffectiveJournalFilter());
    return match;
  }
  match.$and = [
    ...(match.$and || []),
    {
      $or: [
        { originModule: { $exists: false } },
        { originModule: null },
        { originModule: "" },
        { originModule: { $nin: TRAVEL_PARTY_BALANCE_ORIGINS } },
      ],
    },
  ];
  return match;
};

module.exports = { PARTY_LEDGER_SCOPES, resolvePartyLedgerScope, requirePartyLedgerScope, applyPartyLedgerJournalScope };
