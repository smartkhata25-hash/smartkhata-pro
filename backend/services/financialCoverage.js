const DOMAIN = "connected-financial";
const cloudStates = Object.freeze(["cloud", "preparing", "transferred"]);

const coverage = Object.freeze({
  "trading.purchase.create": "transactional",
  "trading.purchase.edit": "transactional",
  "trading.purchase.delete": "transactional",
  "trading.purchase-return.corrected-create": "transactional",
  "trading.purchase-return.corrected-delete": "transactional",
  "trading.purchase-return.legacy": "blocked-activation",
  "trading.sale.create": "transactional",
  "trading.sale.edit": "transactional",
  "trading.sale.delete": "transactional",
  "trading.sale.payment": "transactional",
  "trading.receipt.create": "transactional",
  "trading.payment.create": "transactional",
  "trading.sale-returns": "blocked-activation",
  "trading.inventory-stock-cost": "blocked-activation",
  "trading.receipts-payments-expenses": "blocked-activation",
  "trading.accounts-journals-parties-assets": "blocked-activation",
  "travel.bookings-vendors-money-payroll": "blocked-activation",
  "weaving.production-stock-money-payroll-attendance": "blocked-activation",
  "installments.invoices-collections-committees": "blocked-activation",
  "shared.import-restore-administration": "blocked-activation",
  "shared.jobs-provisioning-read-side-effects": "blocked-activation",
  "shared.period-lock-writers": "blocked-activation",
});
const activationBlockers = Object.freeze(Object.keys(coverage).filter((entry) => coverage[entry] !== "transactional"));

module.exports = { DOMAIN, coverage, cloudStates, activationBlockers };
