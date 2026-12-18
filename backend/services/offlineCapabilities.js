const { additionalTradingRules } = require("./tradingCommandCatalogue");

const catalogue = Object.freeze({
  trading: Object.freeze(["sale.create", "purchase.create", "receipt.create", "pay-bill.create", "transfer.create", "sale-return.create",
    "purchase-return.create", "return.post", "payment.post", "expense.post", ...Object.keys(additionalTradingRules)]),
  travel: Object.freeze(["booking.create", "booking.issue", "payment.post", "refund.post", "vendor-return.post", "payroll.post"]),
  weaving: Object.freeze(["purchase.create", "sizing.post", "beam.post", "folding.post", "production.post", "sale.post", "payment.post", "attendance.record", "payroll.post", "stock.transfer"]),
  installments: Object.freeze(["invoice.post", "collection.post", "payment.post", "committee.adjust", "invoice.correct"]),
});

const hasCapability = (module, operation) =>
  typeof module === "string" && Object.hasOwn(catalogue, module) && catalogue[module].includes(operation);

// Supply deployment-owned configuration, never a body, header or preference.
function createOfflinePolicy({ enabled = false, grants = [] } = {}) {
  const configured = new Map();
  for (const grant of Array.isArray(grants) ? grants : []) {
    const { tenantId, module, operation } = grant || {};
    if (typeof tenantId !== "string" || !tenantId || !hasCapability(module, operation)) continue;
    if (!configured.has(tenantId)) configured.set(tenantId, new Set());
    configured.get(tenantId).add(`${module}:${operation}`);
  }
  return Object.freeze({
    assess(context, module, operation) {
      if (!hasCapability(module, operation)) {
        return { allowed: false, configured: false, code: "UNSUPPORTED_OPERATION" };
      }
      if (enabled !== true || !configured.get(context?.tenantId)?.has(`${module}:${operation}`)) {
        return { allowed: false, configured: false, code: "OFFLINE_DISABLED" };
      }
      // A configured cohort still has no executable offline handler in Phase 1B.
      return { allowed: false, configured: true, code: "OFFLINE_NOT_READY" };
    },
  });
}

module.exports = { catalogue, hasCapability, createOfflinePolicy };
