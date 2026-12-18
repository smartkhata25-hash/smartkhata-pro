// One authorization rule for every Party ledger view (JSON, balance, detailed ledger, HTML preview, PDF).
// The scope is resolved by the same strict resolver the ledger controllers use, so the permission checked
// always matches the data returned: Trading needs parties.view_ledger, Travel its own permission, a combined
// scope both. Any other explicit scope (all, weaving, installments, shared, unknown) is refused with 400.
const { requirePermission, requireAllPermissions } = require("./permissionMiddleware");
const { MODULE_SCOPES } = require("../utils/moduleScope");
const { resolvePartyLedgerScope } = require("../utils/partyLedgerScope");

const guards = {
  [MODULE_SCOPES.TRADING]: requirePermission("parties.view_ledger"),
  [MODULE_SCOPES.TRAVEL]: requirePermission("travel.parties.view"),
  [MODULE_SCOPES.BOTH]: requireAllPermissions("parties.view_ledger", "travel.parties.view"),
};

const requirePartyLedgerAccess = (req, res, next) => {
  const guard = guards[resolvePartyLedgerScope(req.query)];
  if (!guard) return res.status(400).json({ message: "Invalid module scope" });
  return guard(req, res, next);
};

module.exports = { requirePartyLedgerAccess, resolvePartyLedgerScope };
