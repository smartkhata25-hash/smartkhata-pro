const { createHash } = require("node:crypto");
const { hasPermission, isPermissionAvailable } = require("../utils/permissionList");
const { isModuleEnabled } = require("../utils/moduleConfig");

const day = 86400000;
const features = Object.freeze({
  catalog: ["products.view"], stock: ["products.view", "inventory.view"],
  purchaseRates: ["products.view", "products.view_cost"],
  customers: ["customers.view"], suppliers: ["suppliers.view"],
  customerContacts: ["customers.view"], supplierContacts: ["suppliers.view"],
  customerLedger: ["customers.view", "customers.view_ledger"],
  supplierLedger: ["suppliers.view", "suppliers.view_ledger"],
  sales: ["sales.view"], purchases: ["purchases.view"],
  receipts: ["receive_payments.view"], payments: ["pay_bills.view"],
  cash: ["accounts.view", "accounts.view_transactions"],
  bank: ["accounts.view", "accounts.view_transactions"],
  accountLedger: ["accounts.view", "accounts.view_transactions"],
  receivables: ["customers.view", "customers.view_ledger"],
  payables: ["suppliers.view", "suppliers.view_ledger"],
  // Trading Parties (customer, supplier or both). Existing device selections and their policy revisions are unchanged;
  // a device receives these only when the owner selects them and the user holds the Party permissions.
  parties: ["parties.view"], partyContacts: ["parties.view"],
  partyLedger: ["parties.view", "parties.view_ledger"],
  partyBalances: ["parties.view", "parties.view_ledger"],
  expenses: ["expenses.view"],
  assets: ["business_assets.view"],
  summaries: ["dashboard.summary_cards"],
});

const projections = Object.freeze({
  trading: Object.freeze(Object.keys(features)),
  travel: Object.freeze(["bookings", "customers", "vendors", "ledgers", "summaries"]),
  weaving: Object.freeze(["yarn", "sizing", "beams", "folding", "fabric", "attendance", "payroll"]),
  installments: Object.freeze(["members", "customers", "schedules", "collections", "balances", "reports"]),
});

const ordinary = new Set(["catalog", "stock", "customers", "suppliers", "parties"]);
const browserFeatures = Object.freeze(["catalog", "stock"]);
const digest = (input) => createHash("sha256").update(input).digest("base64url");

function effectiveReadPolicy(user, device) {
  const available = user && ["owner", "staff"].includes(user.accountRole) && isModuleEnabled(user, "trading");
  const scope = available && device.status === "approved" ? projections.trading.filter((key) =>
    device.features.includes(key) && (device.platform === "windows" || browserFeatures.includes(key)) &&
    features[key].every((permission) => isPermissionAvailable(permission, user) &&
      (user.accountRole === "owner" || hasPermission(user.permissions, permission)))) : [];

  const days = Math.min(device.days, scope.some((key) => !ordinary.has(key)) ? 1 : 7);
  return {
    scope,
    ttl: days * day,
    revision: digest(JSON.stringify([device.generation, days, scope, user?.accountRole, user?.enabledModules,
      [...(user?.permissions || [])].sort()])),
  };
}

module.exports = { day, projections, browserFeatures, effectiveReadPolicy, digest };
