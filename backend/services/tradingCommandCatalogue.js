const { masterRules } = require("./tradingMasterRecords");

const accountingRules = Object.freeze({
  "stock.adjust": Object.freeze({ version: "trading-stock-adjust-v1", kind: "stock-adjustment", permission: "inventory.adjust",
    view: "inventory.view_history", series: "stock-adjustment" }),
  "stock.opening": Object.freeze({ version: "trading-zero-stock-opening-v1", kind: "stock-opening", ownerOnly: true, permission: "inventory.adjust",
    view: "inventory.view_history", series: "stock-opening" }),
  "journal.create": Object.freeze({ version: "trading-journal-add-v1", kind: "manual-journal", permission: "journal.create",
    view: "journal.view", series: "manual-journal" }),
  "journal.reverse": Object.freeze({ version: "trading-journal-reverse-v1", kind: "manual-journal", permission: "journal.delete",
    view: "journal.view", series: "journal-reversal" }),
  "opening.post": Object.freeze({ version: "trading-account-opening-v1", kind: "opening-balance", ownerOnly: true, permission: "accounts.edit",
    view: "accounts.view_transactions", series: "opening-balance" }),
  "opening.account": Object.freeze({ version: "trading-general-account-opening-v1", kind: "opening-balance", ownerOnly: true, permission: "accounts.edit",
    view: "accounts.view_transactions", series: "opening-balance" }),
  "asset.post": Object.freeze({ version: "trading-asset-purchase-v1", kind: "asset-purchase", permission: "business_assets.create",
    view: "business_assets.view", series: "asset-purchase" }),
  "asset.sell": Object.freeze({ version: "trading-asset-disposal-v1", kind: "asset-disposal", permission: "business_assets.edit",
    view: "business_assets.view", series: "asset-disposal" }),
});

const additionalTradingRules = Object.freeze({ ...masterRules, ...accountingRules });

module.exports = { additionalTradingRules, accountingRules };
