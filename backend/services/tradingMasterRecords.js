const { createHash } = require("node:crypto");

const definitions = {
  customer: { permission: "customers", fields: { phone: 80, email: 254, address: 500, type: ["regular", "vip"] } },
  supplier: { permission: "suppliers", fields: { phone: 80, email: 254, address: 500, notes: 1000, supplierType: ["vendor", "other"] } },
  product: { permission: "products", fields: { rackNo: 80, description: 500, unit: 40, categoryId: "id",
    unitCost: "amount", salePrice: "amount", lowStockThreshold: "amount" } },
  // Trading Parties: the role is chosen when the party is created. Changing it later changes the linked account's
  // type and normal balance, which stays an online action.
  party: { permission: "parties", fields: { phone: 80, email: 254, address: 500, notes: 1000, role: ["customer", "supplier", "both"] },
    createOnly: ["role"] },
};
// A Party's own account follows the online rule: Liability (credit) for supplier-only parties, Asset (debit) otherwise.
const partyAccountType = (role) => role === "supplier" ? { type: "Liability", normalBalance: "credit" } : { type: "Asset", normalBalance: "debit" };

const masterRules = Object.freeze(Object.fromEntries(Object.entries(definitions).flatMap(([entity, { permission }]) =>
  ["create", "update"].map((action) => [`${entity}.${action}`, Object.freeze({
    version: `trading-${entity}-${action}-v1`, kind: "master", entity, action,
    permission: `${permission}.${action === "create" ? "create" : "edit"}`, view: `${permission}.view`, series: `${entity}-record`,
  })]))));

const fail = (code, message) => { throw Object.assign(new Error(message), { code, statusCode: 422 }); };
const validId = (value) => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const nameKey = (entity, name) => entity === "product" ? name : name.toLowerCase();
const linkedAccountId = (tenant, id) => createHash("sha256").update(`trading-party-account:${tenant}:${id}`).digest("hex").slice(0, 24);

function normalizeMaster(rule, payload) {
  const create = rule.action === "create";
  const fields = { name: 160, ...definitions[rule.entity].fields };
  if (!create) for (const field of definitions[rule.entity].createOnly ?? []) delete fields[field];
  if (!payload || Array.isArray(payload) || typeof payload !== "object" ||
      Object.keys(payload).some((field) => !Object.hasOwn(fields, field) && (field !== "recordId" || create)) ||
      (!create && (!validId(payload.recordId) || Object.keys(payload).length < 2))) {
    fail("INVALID_ENVELOPE", "Invalid master record fields.");
  }
  const profile = {};
  for (const [field, value] of Object.entries(payload)) {
    if (field === "recordId") continue;
    const validation = fields[field];
    if (typeof validation === "number" && typeof value === "string" && value.trim().length <= validation) {
      profile[field] = field === "email" && ["customer", "party"].includes(rule.entity) ? value.trim().toLowerCase() : value.trim();
    } else if (Array.isArray(validation) && validation.includes(value) ||
        validation === "id" && (value === null || validId(value)) ||
        validation === "amount" && typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000000) {
      profile[field] = value;
    } else {
      fail("INVALID_ENVELOPE", "Invalid Trading master record value.");
    }
  }
  if ((create || Object.hasOwn(profile, "name")) && !profile.name ||
      (create && rule.entity === "product" && (profile.unitCost === undefined || !profile.unit)) ||
      (Object.hasOwn(profile, "unit") && !profile.unit)) fail("INVALID_ENVELOPE", "Required master record values are missing.");
  return { profile, recordId: payload.recordId };
}

function masterEffects(command, number, rule, input, { previous, names, category, quantity, missingHistory }) {
  const create = rule.action === "create";
  const product = rule.entity === "product";
  const supplier = rule.entity === "supplier";
  const party = rule.entity === "party";
  const id = create ? command.documentId : input.recordId;
  if (!validId(command.documentId) || (create && previous) || (!create && !previous)) {
    fail("FINANCIAL_STATE_UNAVAILABLE", "The Trading master record identity is unavailable.");
  }
  if (create ? command.expectedVersions.length :
      command.expectedVersions.length !== 1 || command.expectedVersions[0].recordId !== id ||
      command.expectedVersions[0].version !== previous.version) fail("VERSION_CONFLICT", "The Trading master record has changed.");
  if (names.some((other) => other !== id)) fail("DUPLICATE_MASTER_RECORD", "A Trading record already has this name.");
  if (input.profile.categoryId && !category) fail("FINANCIAL_STATE_UNAVAILABLE", "The category is unavailable.");
  if (!create && product && missingHistory && ["name", "unit", "description"].some((field) =>
    Object.hasOwn(input.profile, field) && input.profile[field] !== previous[field])) {
    fail("HISTORICAL_PRODUCT_DETAILS_REQUIRED", "Some historical invoices rely on the product's current description.");
  }
  if (!create && product && quantity !== 0 && ["unit", "unitCost"].some((field) =>
    Object.hasOwn(input.profile, field) && input.profile[field] !== previous[field])) {
    fail("FINANCIAL_INVARIANT", "Changing base units or unit cost on stocked items requires a separate verified accounting workflow.");
  }
  const defaults = product ? { rackNo: "", description: "", categoryId: null, salePrice: 0, lowStockThreshold: 5 } :
    party ? { phone: "", email: "", address: "", notes: "", role: "both" } :
    { phone: "", email: "", address: "", ...(supplier ? { notes: "", supplierType: "vendor" } : { type: "regular" }) };
  const accountType = party ? partyAccountType(input.profile.role ?? defaults.role) :
    { normalBalance: supplier ? "credit" : "debit", type: supplier ? "Liability" : "Asset" };
  const account = !product && create ? {
    id: linkedAccountId(command.tenantId, id), code: `OFF-${number}`,
    name: supplier || party ? input.profile.name : `Customer: ${input.profile.name}`,
    ...accountType, category: rule.entity,
    currency: "PKR", tender: null, balance: 0, version: 0,
  } : null;
  const record = { ...(previous ?? defaults), ...input.profile, id, version: create ? 0 : previous.version + 1,
    ...(!product ? { kind: rule.entity, account: account?.id ?? previous.account } : {}) };
  const source = { id: command.documentId, number, type: command.type, ruleVersion: command.ruleVersion, businessDate: command.businessDate,
    partyName: record.name, supplierReference: "", lines: [], gross: 0, discount: 0, net: 0, paid: 0, outstanding: 0 };
  return { source, master: { record, account }, journal: [], stock: [], products: [], payments: [], account: [], party: [] };
}

module.exports = { masterRules, normalizeMaster, masterEffects, nameKey, partyAccountType };
