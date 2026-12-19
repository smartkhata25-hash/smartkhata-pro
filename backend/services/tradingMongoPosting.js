const { Types } = require("mongoose");
const Account = require("../models/Account");
const Customer = require("../models/Customer");
const Supplier = require("../models/Supplier");
const Party = require("../models/Party");
const BusinessAsset = require("../models/BusinessAsset");
const BusinessAssetCategory = require("../models/BusinessAssetCategory");
const BusinessAssetTransaction = require("../models/BusinessAssetTransaction");
const Product = require("../models/Product");
const Invoice = require("../models/Invoice");
const PurchaseInvoice = require("../models/PurchaseInvoice");
const JournalEntry = require("../models/JournalEntry");
const ReceivePayment = require("../models/ReceivePayment");
const PayBill = require("../models/PayBill");
const Expense = require("../models/Expense");
const RefundInvoice = require("../models/RefundInvoice");
const PurchaseReturn = require("../models/PurchaseReturn");
const Inventory = require("../models/InventoryTransaction");
const PeriodLock = require("../models/PeriodLock");
const PrintSetting = require("../models/PrintSetting");
const User = require("../models/User");
const { assertSyntheticFinancialDatabase } = require("./financialFence");
const { recalculateAccountBalances } = require("../utils/accountHelper");
const { getMultipleProductsStock } = require("../utils/stockHelper");
const { parseBusinessDateTime, getBusinessDateKey } = require("../utils/businessDate");
const { applyModuleScopeFilter, applySupplierModuleScopeFilter, MODULE_SCOPES } = require("../utils/moduleScope");
const { syncError, writerBootstrapLimits } = require("./syncProtocol");
const { accountIds, SALE_RULE, PURCHASE_RULE, oid, tradingRule, supportsTrading, normalizeTrading, tradingEffects, stockUnits, balanceValue,
  servesAs } = require("./tradingPostingRules");
const { receiveDiscountCode, normalizeSettlement, settlementEffects } = require("./tradingPayments");
const { normalizeCashOperation, cashEffects } = require("./tradingCashOperations");
const { normalizeReturn, returnEffects } = require("./tradingReturns");
const { roundMoney } = require("../utils/money");
const { masterBaseline, calculateMaster, persistMaster } = require("./tradingMongoMasters");
const { normalizeAccountingOperation, accountingEffects, accountingIds, manualOrigin, openingOrigin, isOpening,
  isStockCount } = require("./tradingAccountingOperations");
const { accountingRules } = require("./tradingCommandCatalogue");
// The offline writer prints with the saved print settings; the public logo address lets Windows keep one local copy.
// Print settings store only the logo key, so the address is derived the same way the online print templates derive it.
function withLogoAddresses(printing) {
  const base = process.env.R2_PUBLIC_URL;
  for (const side of ["sales", "purchase", "saleReturn"]) {
    const header = printing?.[side]?.header;
    if (base && header?.logoKey) header.logoUrl = `${base}/${header.logoKey}`;
  }
  return printing;
}

const limit = writerBootstrapLimits.rows;
const fail = (code, message, status = 409) => { throw syncError(code, message, status); };
const tradingScope = { $nin: ["travel", "weaving", "installments"] };
const tenderTypes = { cash: ["cash"], bank: ["bank", "online", "cheque"], online: ["online"], cheque: ["cheque"] };
const roleTypes = { inventory: "Asset", sales: "Income", cogs: "Expense", saleDiscount: "Expense", purchaseDiscount: "Expense",
  opening: "Equity", fixedAssets: "Asset", assetGain: "Income", assetLoss: "Expense" };
const systemCodes = { ...accountIds, receiveDiscount: receiveDiscountCode, opening: "OPENING_BALANCE", fixedAssets: "BUSINESS_FIXED_ASSETS",
  assetGain: "ASSET_DISPOSAL_GAIN", assetLoss: "ASSET_DISPOSAL_LOSS" };
const seededSales = { code: "SALES", name: "sales", type: "Income" };
const validAssetCategories = { moduleScope: { $in: ["trading", null, ""] }, isActive: true, isDeleted: false };

async function rows(model, filter, fields, session) {
  const result = await model.find(filter).select(fields).limit(limit + 1).session(session).lean();
  if (result.length > limit) fail("BASELINE_LIMIT", "The development writer requires a complete bounded posting baseline.", 413);
  return result;
}

function requireTestTransaction(session) {
  assertSyntheticFinancialDatabase();
  if (!session?.inTransaction()) fail("FENCE_TRANSACTION_REQUIRED", "Trading posting requires an isolated MongoDB transaction.", 503);
}

function requireDevelopmentWriter(who) {
  if (!who.mayPostTrading) fail("FORBIDDEN", "This device is outside the development Trading writer scope.", 403);
}

async function stateFor(tenantId, session, input, rule, options = {}) {
  const { selection } = options;
  const choices = selection ? { _id: { $in: selection.products } } :
    input ? { _id: { $in: input.items.map(({ productId }) => productId) } } : {};
  const products = selection && !selection.products.length ? [] :
    await rows(Product, { ...choices, userId: tenantId, isDeleted: { $ne: true } },
      "name unit uom unitCost salePrice tradingPostingVersion", session);
  const quantities = await getMultipleProductsStock(products.map(({ _id }) => _id), tenantId, { session });
  const valuedProducts = options.stock && products.length ? new Set((await Inventory.distinct("productId", { userId: tenantId,
    productId: { $in: products.map(({ _id }) => _id) }, rate: { $ne: 0 } }).session(session)).map(String)) : null;
  const movingProducts = options.openingStock && products.length ? new Set((await Inventory.distinct("productId", { userId: tenantId,
    productId: { $in: products.map(({ _id }) => _id) } }).session(session)).map(String)) : null;
  const modelFilter = input ? { _id: input.partyId } : {};
  const includeParties = !selection && (!input || Boolean(input.partyId));
  const customers = includeParties && !rule?.purchase ? await rows(Customer, { ...modelFilter, createdBy: tenantId, isActive: { $ne: false }, type: { $ne: "blocked" },
    moduleScope: tradingScope }, "name phone account creditLimit", session) : [];
  const suppliers = includeParties && rule?.purchase !== false ? await rows(Supplier, applySupplierModuleScopeFilter({ ...modelFilter,
    userId: tenantId, isDeleted: { $ne: true } }, MODULE_SCOPES.TRADING), "name phone account", session) : [];
  // Trading Parties (customer, supplier or both): the same active Trading scope as the online Parties page. A posting only
  // loads a party whose role serves the operation's side.
  const side = rule?.purchase === true ? "supplier" : rule?.purchase === false ? "customer" : null;
  const tradingParties = includeParties && (input || options.parties) ? await rows(Party, applyModuleScopeFilter({ ...modelFilter,
    userId: tenantId, isDeleted: false, isActive: true, hiddenReason: null, ...(input && side ? { role: { $in: [side, "both"] } } : {}) },
  MODULE_SCOPES.TRADING), "name phone account role", session) : [];
  const ids = [...customers, ...suppliers, ...tradingParties].map(({ account }) => account).filter(Boolean);
  const filter = selection ? { _id: { $in: selection.accounts } } :
    input ? { $or: [{ _id: { $in: [...ids, ...(input.accountIds ?? []), ...(input.paymentAccountId ? [input.paymentAccountId] : [])] } },
    { code: { $in: Object.values(systemCodes) } }, seededSales, ...((options.journal || rule.kind === "return" && !rule.purchase) ?
      [{ name: "sales return", type: "Income" }] : [])] } : {};
  const accounts = selection && !selection.accounts.length ? [] :
    await rows(Account, { ...filter, userId: tenantId, isActive: { $ne: false }, moduleScope: tradingScope },
    "name code type normalBalance category currency tradingPostingVersion openingBalance isSystem moduleScope", session);
  const accountObjectIds = accounts.map(({ _id }) => _id);
  const summaries = accountObjectIds.length ? await JournalEntry.aggregate([
    { $match: { createdBy: new Types.ObjectId(tenantId), isDeleted: false, "lines.account": { $in: accountObjectIds } } },
    { $unwind: "$lines" },
    { $match: { "lines.account": { $in: accountObjectIds } } },
    { $group: { _id: "$lines.account", debit: { $sum: { $cond: [{ $eq: ["$lines.type", "debit"] }, "$lines.amount", 0] } },
      credit: { $sum: { $cond: [{ $eq: ["$lines.type", "credit"] }, "$lines.amount", 0] } } } },
  ]).session(session) : [];
  const balances = new Map(summaries.map(({ _id, debit, credit }) => [String(_id), debit - credit]));
  const knownOpenings = options.opening && accountObjectIds.length ? new Set((await JournalEntry.distinct("referenceId", { createdBy: tenantId,
    originModule: openingOrigin, sourceType: "opening_balance", referenceId: { $in: accountObjectIds } }).session(session)).map(String)) : new Set();
  const partyAccounts = new Set(ids.map(String));
  if ((options.journal || options.opening) && accountObjectIds.length) {
    for (const [model, owner] of [[Customer, "createdBy"], [Supplier, "userId"], [Party, "userId"]]) {
      const linked = await model.distinct("account", { [owner]: tenantId, account: { $in: accountObjectIds } }).session(session);
      for (const account of linked) partyAccounts.add(String(account));
    }
  }
  const mappedAccounts = Object.fromEntries(accounts.map((row) => [String(row._id), { id: String(row._id), name: row.name,
    version: row.tradingPostingVersion ?? 0, normalBalance: row.normalBalance, type: row.type, category: row.category ?? null, currency: row.currency ?? "PKR",
    balance: balanceValue((balances.get(String(row._id)) || 0) * (row.normalBalance === "debit" ? 1 : -1)),
    tender: row.type === "Asset" ? tenderTypes[row.category] ?? null : null,
    ...((options.journal || options.opening || options.asset) ? { moduleScope: row.moduleScope || "trading",
      manualEligible: !row.isSystem && !partyAccounts.has(String(row._id)) && !/^(?:customer|supplier|party)\s*:/i.test(row.name),
      hasPosting: balances.has(String(row._id)),
      ...(options.opening ? { hasOpening: Boolean(row.openingBalance) || knownOpenings.has(String(row._id)) } : {}) } : {}) }]));
  const system = systemAccounts(accounts);
  const parties = [...customers.map((party) => ({ party, kind: "customer" })), ...suppliers.map((party) => ({ party, kind: "supplier" })),
    ...tradingParties.map((party) => ({ party, kind: "party" }))]
    .filter(({ party }) => mappedAccounts[String(party.account)])
    .map(({ party, kind }) => ({ id: String(party._id), kind, name: party.name, phone: party.phone || "", account: String(party.account),
      creditLimit: Number(party.creditLimit || 0), ...(kind === "party" && { role: party.role }) }));
  const periods = selection ? [] : await rows(PeriodLock, { userId: tenantId }, "year month", session);
  const lockedPeriods = periods.map(({ year, month }) => `${year}-${String(month + 1).padStart(2, "0")}`);
  return { products: Object.fromEntries(products.map((product) => {
    const id = String(product._id);
    return [id, { id, name: product.name, unit: product.uom || product.unit || "", quantity: stockUnits(quantities[id] ?? 0),
      unitCost: product.unitCost ?? null, salePrice: product.salePrice ?? 0, version: product.tradingPostingVersion ?? 0,
      ...(valuedProducts ? { hasValuedStock: valuedProducts.has(id) } : {}),
      ...(movingProducts ? { hasMovement: movingProducts.has(id) } : {}) }];
  })), accounts: mappedAccounts, parties, system, lockedPeriods };
}

function systemAccounts(accounts) {
  const system = {};
  for (const [role, code] of Object.entries(systemCodes)) {
    const types = role === "purchaseDiscount" ? ["Expense", "Income"] : [roleTypes[role] ?? "Expense"];
    const matching = accounts.filter((row) => (row.code === code ||
      (role === "sales" && row.code === seededSales.code && row.name === seededSales.name)) && types.includes(row.type));
    if (matching.length === 1) system[role] = String(matching[0]._id);
  }
  const salesReturn = accounts.filter((row) => row.name === "sales return" && row.type === "Income");
  if (salesReturn.length === 1) system.saleReturn = String(salesReturn[0]._id);
  return system;
}

async function tradingReplicaSelection(tenantId, selection, session, { parties: withParties = false } = {}) {
  requireTestTransaction(session);
  const state = await stateFor(tenantId, session, null, null, { selection, stock: true, openingStock: true,
    journal: true, opening: true, asset: true });
  const system = selection.accounts.length ? systemAccounts(await rows(Account, { userId: tenantId,
    isActive: { $ne: false }, moduleScope: tradingScope, $or: [{ code: { $in: Object.values(systemCodes) } },
      seededSales, { name: "sales return", type: "Income" }] }, "code name type", session)) : null;
  const originals = [];
  for (const [purchase, ids] of [[false, selection.sales], [true, selection.purchases]]) {
    if (!ids.length) continue;
    const model = purchase ? PurchaseInvoice : Invoice;
    const partyField = purchase ? "supplier" : "customerId";
    const invoices = await rows(model, { _id: { $in: ids }, [purchase ? "userId" : "createdBy"]: tenantId }, `${partyField} partyId`, session);
    const partyIds = invoices.map((row) => row[partyField]).filter(Boolean);
    const tradingParties = withParties ? await rows(Party, applyModuleScopeFilter({ _id: { $in: invoices.map((row) => row.partyId).filter(Boolean) },
      userId: tenantId, isDeleted: false, isActive: true, hiddenReason: null, role: { $in: [purchase ? "supplier" : "customer", "both"] } },
    MODULE_SCOPES.TRADING), "account", session) : [];
    const parties = purchase ? await rows(Supplier, applySupplierModuleScopeFilter({ _id: { $in: partyIds },
      userId: tenantId, isDeleted: { $ne: true } }, MODULE_SCOPES.TRADING), "account", session) :
      await rows(Customer, { _id: { $in: partyIds }, createdBy: tenantId, isActive: { $ne: false }, type: { $ne: "blocked" },
        moduleScope: tradingScope }, "account", session);
    const eligible = await Account.find({ _id: { $in: [...parties, ...tradingParties].map(({ account }) => account).filter(Boolean) },
      userId: tenantId, moduleScope: tradingScope, isActive: { $ne: false } }).select("_id").session(session).lean();
    const accounts = new Set(eligible.map(({ _id }) => String(_id)));
    const usable = (list) => list.filter(({ account }) => accounts.has(String(account))).map(({ _id }) => _id);
    originals.push(...await returnLedger(tenantId, session, purchase,
      { ids, partyIds: usable(parties), tradingPartyIds: usable(tradingParties) }));
  }
  const references = selection.references.length ? await rows(PurchaseInvoice, { userId: tenantId, isOpening: { $ne: true },
    isDeleted: { $ne: true }, $or: selection.references.flatMap(({ partyId, reference }) => [{ supplier: partyId, billNo: reference },
      ...(withParties ? [{ partyId, billNo: reference }] : [])]),
  }, "supplier partyId billNo", session) : [];
  return { products: state.products, accounts: state.accounts, originals, system,
    references: references.map(({ supplier, partyId, billNo }) => ({ partyId: String(supplier || partyId), reference: billNo.trim() })),
    ...await tradingReplicaSettlements(tenantId, session, selection) };
}

async function tradingReplicaSettlements(tenantId, session, selection) {
  requireTestTransaction(session);
  const settlements = async (Model, ids, field) => {
    if (ids && !ids.length) return [];
    const filter = { userId: tenantId, isDeleted: { $ne: true }, ...(ids && { _id: { $in: ids } }) };
    return (await rows(Model, filter, `billNo date amount discountAmount partyId ${field}`, session)).map((row) => ({
      id: String(row._id), number: row.billNo, date: row.date, amount: row.amount,
      discount: row.discountAmount ?? 0, partyId: row[field] || row.partyId ? String(row[field] || row.partyId) : null,
    }));
  };
  return { receipts: await settlements(ReceivePayment, selection?.receipts, "customer"),
    payments: await settlements(PayBill, selection?.payments, "supplier") };
}

function createTradingMongoPosting({ beforePersist } = {}) {
  return Object.freeze({
    supports: supportsTrading,
    rule: tradingRule,
    // `parties: false` keeps Trading Parties out of the baseline for Windows clients that predate offline Parties.
    async baseline(who, holder, session, { parties = true } = {}) {
      requireTestTransaction(session);
      requireDevelopmentWriter(who);
      const operations = {};
      for (const entry of holder.operations) {
        const cmd = { module: entry.module, type: entry.operation, ruleVersion: entry.ruleVersion };
        if (!this.supports(cmd) || (!parties && /^party\./.test(cmd.type))) continue;
        const rule = tradingRule(cmd);
        if ((!rule.ownerOnly || who.tenantId === who.actorId) && who.allows("trading", rule.permission)) operations[cmd.type] = { ruleVersion: cmd.ruleVersion,
          payment: ["cash", "settlement"].includes(rule.kind) || who.allows("trading", rule.payment),
          print: rule.kind !== "master" && who.allows("trading", rule.kind ? rule.view : rule.purchase ? "purchases.view" : "sales.print") };
      }
      if (!Object.keys(operations).length) fail("FORBIDDEN", "This actor cannot post Trading invoices.", 403);
      const state = await stateFor(who.tenantId, session, null, null, { stock: operations["stock.adjust"] || operations["stock.opening"],
        openingStock: operations["stock.opening"], parties,
        journal: operations["journal.create"] || operations["journal.reverse"], opening: operations["opening.post"] || operations["opening.account"],
        asset: operations["asset.post"] || operations["asset.sell"] });
      if (operations["asset.post"]) state.assetCategories = (await rows(BusinessAssetCategory, { userId: who.tenantId, ...validAssetCategories }, "name", session))
        .map(({ _id, name }) => ({ id: String(_id), name }));
      if (operations["journal.reverse"]) {
        state.manualJournals = (await rows(JournalEntry, manualFilter(who.tenantId), "date billNo lines", session)).map(manualRecord);
      }
      if (operations["asset.sell"]) state.assets = await disposableAssets(who.tenantId, session);
      const supplierSide = operations["purchase.create"] || operations["pay-bill.create"] || operations["purchase-return.create"];
      const customerSide = operations["sale.create"] || operations["receipt.create"] || operations["sale-return.create"];
      state.parties = state.parties.filter((party) => party.kind === "party" ?
        operations["party.update"] || (servesAs(party, "supplier") && supplierSide) || (servesAs(party, "customer") && customerSide) :
        party.kind === "supplier" ? supplierSide || operations["supplier.update"] : customerSide || operations["customer.update"]);
      state.masters = await masterBaseline(operations, state, who.tenantId, session);
      state.originals = [];
      for (const purchase of [false, true]) {
        if (operations[purchase ? "purchase-return.create" : "sale-return.create"]) {
          state.originals.push(...await returnLedger(who.tenantId, session, purchase, { partyIds: state.parties
            .filter((party) => party.kind !== "party" && servesAs(party, purchase ? "supplier" : "customer")).map(({ id }) => id),
          tradingPartyIds: state.parties.filter((party) => party.kind === "party" && servesAs(party, purchase ? "supplier" : "customer"))
            .map(({ id }) => id) }));
        }
      }
      if (operations["purchase.create"]) {
        const suppliers = state.parties.filter((party) => party.kind === "supplier").map(({ id }) => id);
        const tradingParties = state.parties.filter((party) => party.kind === "party" && servesAs(party, "supplier")).map(({ id }) => id);
        const previous = await rows(PurchaseInvoice, { userId: who.tenantId, $or: [{ supplier: { $in: suppliers } },
          ...(tradingParties.length ? [{ partyId: { $in: tradingParties } }] : [])], billNo: { $type: "string", $ne: "" },
        isOpening: { $ne: true }, isDeleted: { $ne: true } }, "supplier partyId billNo", session);
        state.references = previous.map(({ supplier, partyId, billNo }) => ({
          partyId: String(supplier && suppliers.includes(String(supplier)) ? supplier : partyId), reference: billNo.trim() }));
      }
      const owner = await User.findById(who.tenantId).select("businessName address name").session(session).lean();
      const settings = await PrintSetting.findOne({ userId: who.tenantId }).session(session).lean();
      return { state, operations, visibility: { cost: who.allows("trading", "products.view_cost"),
        customerLedger: who.allows("trading", "customers.view_ledger"), supplierLedger: who.allows("trading", "suppliers.view_ledger"),
        accountLedger: who.allows("trading", "accounts.view_transactions") },
      company: { name: owner.businessName || owner.name, address: owner.address || "" },
        printing: settings ? withLogoAddresses(JSON.parse(JSON.stringify({ sales: settings.sales ?? null, purchase: settings.purchase ?? null, saleReturn: settings.saleReturn ?? null }))) : null };
    },
    async calculate({ command, number, who, session }) {
      requireTestTransaction(session);
      requireDevelopmentWriter(who);
      const rule = tradingRule(command);
      if (rule.kind === "master") return calculateMaster(command, number, rule, session);
      if (Object.hasOwn(accountingRules, command.type)) {
        if (rule.ownerOnly && who.tenantId !== who.actorId) fail("FORBIDDEN", "The business owner must post an opening balance.", 403);
        const input = normalizeAccountingOperation(command.type, command.payload);
        const row = command.type === "journal.reverse" && await JournalEntry.findOne({ ...manualFilter(command.tenantId), _id: input.originalId })
          .session(session).lean();
        const original = row ? manualRecord(row) : null;
        const state = await stateFor(command.tenantId, session, { ...input, accountIds: accountingIds(command.type, input, {}, original) }, rule,
          { stock: isStockCount(command.type), openingStock: command.type === "stock.opening", journal: rule.kind === "manual-journal", opening: rule.kind === "opening-balance",
            asset: rule.kind === "asset-purchase" || rule.kind === "asset-disposal" });
        const assetCategory = input.categoryId && await BusinessAssetCategory.exists({ _id: input.categoryId, userId: command.tenantId,
          ...validAssetCategories }).session(session);
        const asset = input.assetId && (await disposableAssets(command.tenantId, session, input.assetId))[0];
        return accountingEffects(command, number, input, { ...state, original, assetCategory, asset,
          locked: state.lockedPeriods.includes(command.businessDate.slice(0, 7)) });
      }
      const input = rule.kind === "cash" ? normalizeCashOperation(command.type, command.payload) :
        rule.kind === "return" ? normalizeReturn(command.payload) :
          rule.kind === "settlement" ? normalizeSettlement(command.payload) : normalizeTrading(command.payload, rule.purchase);
      if (input.paidAmount && !who.allows("trading", rule.payment)) fail("FORBIDDEN", "Initial payment permission is required.", 403);
      const original = rule.kind === "return" ? (await returnLedger(command.tenantId, session, rule.purchase, { id: input.originalId }))[0] : null;
      if (rule.kind === "return") {
        if (!original) fail("FINANCIAL_STATE_UNAVAILABLE", "The original invoice is unavailable.");
        input.partyId = original.partyId;
        if (original.discountAccount) input.accountIds.push(original.discountAccount);
      }
      const state = await stateFor(command.tenantId, session, input, rule);
      const context = { ...state, original, party: state.parties[0], locked: state.lockedPeriods.includes(command.businessDate.slice(0, 7)) };
      if (context.locked) fail("ACCOUNTING_PERIOD_LOCKED", "This business date is in a locked accounting period.", 422);
      if (rule.kind === "cash") return cashEffects(command, number, context, input);
      if (rule.kind === "return") return returnEffects(command, number, context, input, rule.purchase);
      return rule.kind === "settlement" ? settlementEffects(command, number, context, input, rule.purchase) : tradingEffects(command, number, context);
    },
    async persist({ command, effects, session }) {
      requireTestTransaction(session);
      const { source, products, journal, stock, account } = effects;
      const { tenantId: userId } = command;
      const rule = tradingRule(command);
      const { purchase } = rule;
      if (rule.kind === "master") {
        await persistMaster(command, effects, rule, session, versionGuard);
        await beforePersist?.(command);
        return projection(effects, 0);
      }
      if (Object.hasOwn(accountingRules, command.type)) {
        await persistAccountingOperation(command, effects, session);
        await beforePersist?.(command);
        return projection(effects, products[0]?.version ?? 0);
      }
      if (rule.kind === "return") {
        await persistReturn(command, effects, purchase, session);
        await beforePersist?.(command);
        return projection(effects, Math.max(...products.map(({ version }) => version)));
      }
      if (rule.kind === "cash") {
        await persistCashOperation(command, effects, session);
        await beforePersist?.(command);
        return projection(effects, 0);
      }
      if (rule.kind === "settlement") {
        await persistSettlement(command, effects, purchase, session);
        await beforePersist?.(command);
        return projection(effects, 0);
      }
      const model = purchase ? PurchaseInvoice : Invoice;
      const invoiceModel = purchase ? "PurchaseInvoice" : "Invoice";
      if (!oid(source.id) || await model.exists({ _id: source.id }).session(session)) fail("DOCUMENT_IDENTITY_CONFLICT", "Invoice ID already exists.");
      const duplicateNumber = purchase ? { userId, internalDocumentNumber: source.number } : { createdBy: userId, billNo: source.number };
      if (await model.exists(duplicateNumber).session(session)) fail("DUPLICATE_NUMBER", "The printed invoice number already exists.");
      const date = parseBusinessDateTime(command.businessDate, "00:00");
      const status = source.paid >= source.net ? "Paid" : source.paid ? "Partial" : "Unpaid";
      const shared = { _id: source.id, invoiceDate: date, items: await postedLineDetails(source.lines, userId, session), status, paidAmount: source.paid,
        paymentType: purchase || source.paymentType !== "bank" ? source.paymentType : "online",
        accountId: source.accountId, discountAmount: source.discount, accountingRuleVersion: source.ruleVersion,
        offlineNumberAllocation: command.numberAllocation.allocationId };
      const via = await counterpartyFields(userId, source.partyId, purchase, session);
      const fields = purchase ? { userId, billNo: source.supplierReference, internalDocumentNumber: source.number, supplier: via.party ? null : source.partyId,
        supplierName: source.partyName, supplierPhone: source.partyPhone, totalAmount: source.gross, grandTotal: source.net, discountPercent: source.discountPercent } :
        { createdBy: userId, billNo: source.number, customerId: via.party ? null : source.partyId, customerName: source.partyName, customerPhone: source.partyPhone,
          totalAmount: source.net, subTotal: source.gross, discountPercent: source.discountPercent, notes: source.notes };
      const [invoice] = await model.create([{ ...shared, ...fields, ...(via.party && { partyId: source.partyId }) }], { session });
      await persistStock(userId, invoice._id, invoiceModel, date, source.number, products, stock, session, purchase);
      const posted = await JournalEntry.create(journal.map(({ kind, lines }) => ({ date, billNo: purchase ? source.supplierReference : source.number,
        description: source.notes || (purchase ? "Purchase Invoice" : "Sale Invoice"), sourceType: kind,
        originModule: purchase ? "purchase_invoice" : "sale_invoice", referenceId: invoice._id, invoiceId: invoice._id,
        invoiceModel, createdBy: userId, ...via.journal, lines })), { session, ordered: true });
      if (!purchase) await Invoice.updateOne({ _id: invoice._id, createdBy: userId }, { $set: { journalEntryId: posted[0]._id } }, { session });
      await validateStoredBalances(userId, account, session);
      await beforePersist?.(command);
      const stockVersion = Math.max(...products.map(({ version }) => version));
      return projection(effects, stockVersion);
    },
  });
}

// Documents for a Trading Party store partyId (and no customer/supplier reference), exactly like the online Party flows.
async function counterpartyFields(userId, partyId, purchase, session) {
  const party = Boolean(await Party.exists({ _id: partyId, userId }).session(session));
  return { party, journal: party ? { partyId } : purchase ? { supplierId: partyId } : { customerId: partyId } };
}

async function postedLineDetails(lines, userId, session) {
  const products = await Product.find({ userId, _id: { $in: lines.map(({ productId }) => productId) } })
    .select("name unit description").session(session).lean();
  const details = new Map(products.map(({ _id, name, unit, description }) => [String(_id), { name, unit: unit ?? "", description: description ?? "" }]));
  return lines.map((line) => ({ ...line, postedProduct: details.get(line.productId) }));
}

function projection({ source, journal, payments }, stockVersion) {
  return { source, value: { id: source.id, number: source.number, supplierReference: source.supplierReference, date: source.businessDate,
    gross: source.gross, discount: source.discount, net: source.net, paid: source.paid, outstanding: source.outstanding }, tombstone: false,
  summary: { stockVersion, journalLines: journal.reduce((count, entry) => count + entry.lines.length, 0), paymentCount: payments.length }, stockVersion };
}

const manualFilter = (tenantId) => ({ createdBy: tenantId, moduleScope: "trading", originModule: manualOrigin,
  sourceType: "manual", isDeleted: false, isReversed: { $ne: true } });

async function disposableAssets(userId, session, id) {
  const assets = await rows(BusinessAsset, { userId, moduleScope: "trading", status: "active", isDeleted: false, entryType: "new_purchase",
    ...(id ? { _id: id } : {}) }, "name quantity originalQuantity purchaseCost purchaseDate purchaseJournalEntryId purchaseTransactionId tradingPostingVersion", session);
  if (!assets.length) return [];
  const transactions = await rows(BusinessAssetTransaction, { userId, moduleScope: "trading", assetId: { $in: assets.map(({ _id }) => _id) },
    status: "active" }, "assetId transactionType quantity unitAmount carryingValue journalEntryId", session);
  const journals = await rows(JournalEntry, { createdBy: userId, _id: { $in: transactions.map(({ journalEntryId }) => journalEntryId).filter(Boolean) },
    isDeleted: false, isReversed: { $ne: true }, offlinePostingRule: { $in: [accountingRules["asset.post"].version, accountingRules["asset.sell"].version] } },
  "billNo offlinePostingRule", session);
  const evidence = new Map(journals.map((row) => [String(row._id), row]));
  return assets.flatMap((asset) => {
    const events = transactions.filter(({ assetId }) => String(assetId) === String(asset._id));
    const acquisition = events.find(({ _id, transactionType }) => transactionType === "purchase" && String(_id) === String(asset.purchaseTransactionId));
    const purchase = acquisition && evidence.get(String(acquisition.journalEntryId));
    if (purchase?.offlinePostingRule !== accountingRules["asset.post"].version || !purchase.billNo ||
        String(acquisition.journalEntryId) !== String(asset.purchaseJournalEntryId) || acquisition.unitAmount !== asset.purchaseCost ||
        acquisition.quantity !== asset.originalQuantity) return [];
    const disposals = events.filter(({ transactionType }) => transactionType === "sale");
    if (events.length !== 1 + disposals.length || disposals.some(({ journalEntryId }) =>
      evidence.get(String(journalEntryId))?.offlinePostingRule !== accountingRules["asset.sell"].version) ||
      roundMoney(acquisition.quantity - disposals.reduce((sum, row) => sum + row.quantity, 0)) !== asset.quantity) return [];
    return [{ id: String(asset._id), businessDate: getBusinessDateKey(asset.purchaseDate), number: purchase.billNo, name: asset.name,
      quantity: asset.quantity, purchaseCost: asset.purchaseCost, originalValue: acquisition.carryingValue,
      disposedValue: roundMoney(disposals.reduce((sum, row) => sum + row.carryingValue, 0)), version: asset.tradingPostingVersion ?? 0 }];
  });
}

function manualRecord(row) {
  return { id: String(row._id), businessDate: getBusinessDateKey(row.date), number: row.billNo, reversed: false,
    lines: row.lines.map(({ account, type, amount }) => ({ account: String(account), type, amount })) };
}

async function persistAccountingOperation(command, { source, stock, products, journal, account, asset: assetPosition }, session) {
  const userId = command.tenantId;
  const date = parseBusinessDateTime(command.businessDate, "00:00");
  if (isStockCount(command.type)) {
    const movement = stock[0];
    const { id, version } = products[0];
    if (await Inventory.exists({ _id: source.id }).session(session)) fail("DOCUMENT_IDENTITY_CONFLICT", "The adjustment already exists.");
    const updated = await Product.updateOne({ _id: id, userId, isDeleted: { $ne: true }, ...versionGuard(version - 1) },
      { $set: { tradingPostingVersion: version } }, { session });
    if (!updated.matchedCount) fail("VERSION_CONFLICT", "The stock changed before the adjustment committed.");
    await Inventory.create([{ _id: source.id, userId, productId: movement.productId, type: movement.direction, date,
      quantity: movement.quantity, rate: movement.rate, note: command.type === "stock.opening" ? "Opening Stock" : source.notes,
      offlineNumber: source.number }], { session });
    return;
  }
  if (await JournalEntry.exists({ _id: source.id }).session(session)) fail("DOCUMENT_IDENTITY_CONFLICT", "The journal already exists.");
  if (await JournalEntry.exists({ createdBy: userId, billNo: source.number }).session(session)) fail("DUPLICATE_NUMBER", "The journal number is already issued.");
  await updateAccountVersions(userId, account, session);
  if (command.type === "asset.sell") {
    const { id, number, paymentType, notes, net, quantity, unitAmount, carryingValue, gainLoss } = source;
    const guard = await BusinessAsset.updateOne({ _id: assetPosition.id, userId, moduleScope: "trading", status: "active", isDeleted: false,
      ...versionGuard(assetPosition.version - 1) }, { $set: { quantity: assetPosition.quantity, tradingPostingVersion: assetPosition.version,
      status: assetPosition.quantity ? "active" : "sold", isActive: Boolean(assetPosition.quantity), updatedBy: command.actorId } }, { session });
    if (!guard.matchedCount) fail("VERSION_CONFLICT", "The asset quantity changed before disposal.");
    await BusinessAssetTransaction.create([{ _id: id, userId, moduleScope: "trading", assetId: assetPosition.id, transactionType: "sale",
      quantity, remainingQuantity: assetPosition.quantity, unitAmount, totalAmount: net, carryingValue, gainLoss,
      paymentMethod: paymentType, paymentAccountId: journal[0].lines[0].account, journalEntryId: id, transactionDate: date,
      notes, createdBy: command.actorId, idempotencyKey: command.idempotencyKey }], { session });
    await JournalEntry.create([{ _id: id, createdBy: userId, moduleScope: "trading", date, billNo: number, note: notes, description: "Business asset sale",
      sourceType: journal[0].kind, originModule: "business_asset_sale", lines: journal[0].lines, referenceId: id, invoiceId: assetPosition.id,
      invoiceModel: "BusinessAsset", offlinePostingRule: command.ruleVersion }], { session });
    await validateStoredBalances(userId, account, session);
    return;
  }
  if (command.type === "asset.post") {
    const { id, asset, number, paymentType, notes, net } = source;
    if (await BusinessAsset.exists({ _id: id }).session(session) || await BusinessAssetTransaction.exists({ _id: id }).session(session)) {
      fail("DOCUMENT_IDENTITY_CONFLICT", "The asset identity is already assigned.");
    }
    await BusinessAsset.create([{ ...asset, _id: id, userId, moduleScope: "trading", entryType: "new_purchase", notes,
      originalQuantity: asset.quantity, purchaseDate: date, createdBy: command.actorId, updatedBy: command.actorId,
      purchaseTransactionId: id, purchaseJournalEntryId: id }], { session });
    await BusinessAssetTransaction.create([{ _id: id, userId, moduleScope: "trading", assetId: id, transactionType: "purchase",
      quantity: asset.quantity, remainingQuantity: asset.quantity, unitAmount: asset.purchaseCost, totalAmount: net, carryingValue: net,
      paymentMethod: paymentType, paymentAccountId: journal[0].lines[1].account, journalEntryId: id, transactionDate: date,
      notes, createdBy: command.actorId, idempotencyKey: command.idempotencyKey }], { session });
    await JournalEntry.create([{ _id: id, createdBy: userId, moduleScope: "trading", date, billNo: number, note: notes,
      description: "Business asset purchase", sourceType: journal[0].kind, originModule: "business_asset_purchase", lines: journal[0].lines,
      referenceId: id, invoiceId: id, invoiceModel: "BusinessAsset", offlinePostingRule: command.ruleVersion }], { session });
    await validateStoredBalances(userId, account, session);
    return;
  }
  const opening = isOpening(command.type);
  const reversal = command.type === "journal.reverse";
  if (reversal) {
    const updated = await JournalEntry.updateOne({ _id: source.originalId, ...manualFilter(userId) }, { $set: { isReversed: true } }, { session });
    if (!updated.matchedCount) fail("REVERSAL_POLICY_REQUIRED", "The original is no longer eligible for reversal.");
  }
  if (opening) await Account.updateOne({ _id: source.accountId, userId }, { $set: { openingBalance: source.net } }, { session });
  await JournalEntry.create([{ _id: source.id, createdBy: userId, moduleScope: "trading", date, billNo: source.number, note: source.notes,
    description: opening ? `Opening Balance - ${source.partyName}` : source.notes, sourceType: journal[0].kind,
    originModule: opening ? openingOrigin : manualOrigin, lines: journal[0].lines, offlinePostingRule: command.ruleVersion,
    ...(opening ? { referenceId: source.accountId } : {}),
    ...(reversal ? { referenceId: source.originalId, reversalOf: source.originalId, isReversal: true } : {}) }], { session });
  await validateStoredBalances(userId, account, session);
}

// Original invoices that may be returned. `partyIds` limits customer/supplier invoices; `tradingPartyIds` adds the invoices of
// those Trading Parties (stored under partyId). Without either list (one invoice by id), both kinds qualify.
async function returnLedger(userId, session, purchase, { id, ids: selectedIds, partyIds, tradingPartyIds } = {}) {
  const originalModel = purchase ? PurchaseInvoice : Invoice;
  const returnModel = purchase ? PurchaseReturn : RefundInvoice;
  const owner = purchase ? "userId" : "createdBy";
  const party = purchase ? "supplier" : "customerId";
  const counterparties = partyIds ? [{ partyId: null, [party]: { $in: partyIds } },
    ...(tradingPartyIds?.length ? [{ partyId: { $in: tradingPartyIds } }] : [])] :
    [{ partyId: null, [party]: { $ne: null } }, { partyId: { $ne: null } }];
  const originals = await rows(originalModel, { [owner]: userId, isDeleted: { $ne: true }, isOpening: { $ne: true },
    accountingRuleVersion: purchase ? PURCHASE_RULE : SALE_RULE, $or: counterparties,
    ...(id ? { _id: id } : selectedIds ? { _id: { $in: selectedIds } } : {}) },
    `billNo internalDocumentNumber invoiceDate ${party} partyId items totalAmount subTotal grandTotal discountAmount accountingRuleVersion`, session);
  if (!originals.length) return [];
  const ids = originals.map(({ _id }) => _id);
  const history = await rows(returnModel, { createdBy: userId, originalInvoiceId: { $in: ids }, isDeleted: { $ne: true } },
    "originalInvoiceId totalAmount items", session);
  const discountJournals = purchase ? await rows(JournalEntry, { createdBy: userId, referenceId: { $in: ids },
    sourceType: "purchase_discount", isDeleted: false }, "referenceId lines", session) : [];
  return originals.map((row) => {
    const key = String(row._id);
    const prior = history.filter(({ originalInvoiceId }) => String(originalInvoiceId) === key);
    const returned = {};
    for (const previous of prior) for (const item of previous.items) {
      const product = String(item.productId);
      returned[product] = (returned[product] ?? 0) + stockUnits(item.quantity);
    }
    const discount = Number(row.discountAmount || 0);
    const matchedDiscount = discountJournals.filter(({ referenceId }) => String(referenceId) === key);
    const discountLine = matchedDiscount.length === 1 && matchedDiscount[0].lines.find((line) => line.type === "credit" && line.amount === discount);
    return { id: key, type: purchase ? "purchase.create" : "sale.create", partyId: String(row.partyId || row[party]), number: purchase ? row.internalDocumentNumber || row.billNo || "" : row.billNo,
      supplierReference: purchase ? row.billNo || "" : "", businessDate: getBusinessDateKey(row.invoiceDate), gross: purchase ? row.totalAmount : row.subTotal,
      net: purchase ? row.grandTotal : row.totalAmount, discount, discountAccount: discountLine ? String(discountLine.account) : null,
      ruleVersion: row.accountingRuleVersion, returned, credited: roundMoney(prior.reduce((sum, item) => sum + item.totalAmount, 0)), version: prior.length,
      lines: row.items.map(({ productId, quantity, price, costPrice }) => ({ productId: String(productId), quantity, price: price ?? null, costPrice: purchase ? null : costPrice ?? null })) };
  });
}

async function persistStock(userId, invoiceId, invoiceModel, date, number, products, stock, session, updateCost = false) {
  for (const product of products) {
    const update = { tradingPostingVersion: product.version };
    if (updateCost) Object.assign(update, { unitCost: product.unitCost, salePrice: product.salePrice });
    const result = await Product.updateOne({ _id: product.id, userId, isDeleted: { $ne: true }, ...versionGuard(product.version - 1) },
      { $set: update }, { session });
    if (!result.matchedCount) fail("VERSION_CONFLICT", "The guarded stock update failed.");
  }
  await Inventory.insertMany(stock.map((movement) => ({ productId: movement.productId, type: movement.direction, quantity: movement.quantity,
    rate: movement.rate, invoiceId, invoiceModel, userId, date, note: number })), { session });
}

async function persistReturn(command, { source, journal, stock, products, account }, purchase, session) {
  const userId = command.tenantId;
  const model = purchase ? PurchaseReturn : RefundInvoice;
  const invoiceModel = purchase ? "PurchaseReturn" : "RefundInvoice";
  if (await model.exists({ _id: source.id }).session(session)) fail("DOCUMENT_IDENTITY_CONFLICT", "The return already exists.");
  if (await model.exists({ createdBy: userId, billNo: source.number }).session(session)) fail("DUPLICATE_NUMBER", "The return number is already issued.");
  const date = parseBusinessDateTime(command.businessDate, "00:00");
  const via = await counterpartyFields(userId, source.partyId, purchase, session);
  const linked = via.party ? null : source.partyId;
  const origin = purchase ? { returnDate: date, supplierId: linked, supplierName: source.partyName, supplierPhone: source.partyPhone,
    originalSupplierReference: source.supplierReference, accountingRuleVersion: PURCHASE_RULE } :
    { invoiceDate: date, customerId: linked, customerName: source.partyName, customerPhone: source.partyPhone };
  if (via.party) origin.partyId = source.partyId;
  await updateAccountVersions(userId, account, session);
  const [saved] = await model.create([{ ...origin, _id: source.id, createdBy: userId, billNo: source.number, originalInvoiceId: source.originalId,
    originalInvoiceNumber: source.originalNumber, items: await postedLineDetails(source.lines, userId, session), totalAmount: source.net, paidAmount: source.paid,
    paymentType: purchase && source.paymentType === "credit" ? "" : source.paymentType, accountId: source.accountId, notes: source.notes }], { session });
  await persistStock(userId, saved._id, invoiceModel, date, source.number, products, stock, session);
  await JournalEntry.create(journal.map(({ kind, lines }) => ({ createdBy: userId, date, billNo: source.number, sourceType: kind,
    description: source.notes || (purchase ? "Purchase Return" : "Sale Return"), referenceId: saved._id,
    invoiceId: saved._id, invoiceModel, ...via.journal, lines })), { session, ordered: true });
  await validateStoredBalances(userId, account, session);
}

async function validateStoredBalances(userId, account, session) {
  const ids = account.map(({ id }) => id);
  await recalculateAccountBalances(ids, session);
  const balances = await Account.find({ _id: { $in: ids }, userId }).select("balance").session(session).lean();
  const recorded = new Map(balances.map((row) => [String(row._id), balanceValue(row.balance)]));
  if (account.some(({ id, balance }) => recorded.get(id) !== balance)) fail("EFFECTS_MISMATCH", "Stored account balances disagree with the canonical journals.");
}

function versionGuard(version) {
  return version === 0 ? { $or: [{ tradingPostingVersion: 0 }, { tradingPostingVersion: { $exists: false } }] } : { tradingPostingVersion: version };
}

async function updateAccountVersions(userId, accounts, session) {
  for (const { id, version } of accounts) {
    const updated = await Account.updateOne({ _id: id, userId, ...versionGuard(version - 1) }, { $set: { tradingPostingVersion: version } }, { session });
    if (!updated.matchedCount) fail("VERSION_CONFLICT", "A guarded account update failed.");
  }
}

async function persistSettlement(command, { source, journal, payments, account }, purchase, session) {
  const userId = command.tenantId;
  const model = purchase ? PayBill : ReceivePayment;
  if (await model.exists({ _id: source.id }).session(session)) fail("DOCUMENT_IDENTITY_CONFLICT", "The settlement already exists.");
  if (await model.exists({ userId, billNo: source.number }).session(session)) fail("DUPLICATE_NUMBER", "The settlement number is already issued.");
  await updateAccountVersions(userId, account, session);
  const date = parseBusinessDateTime(command.businessDate, "00:00");
  const originModule = purchase ? "" : "receive_payment_form";
  const via = await counterpartyFields(userId, source.partyId, purchase, session);
  const linked = via.party ? null : source.partyId;
  const [saved] = await model.create([{ _id: source.id, userId, date: source.businessDate, billNo: source.number,
    description: source.notes, originModule, amount: source.paid, discountAmount: source.discount, finalAmount: source.net,
    paymentType: payments[0].tender, account: payments.length === 1 ? payments[0].accountId : null,
    ...(purchase ? { supplier: linked } : { customer: linked, previousBalance: source.previousBalance }),
    ...(via.party && { partyId: source.partyId }) }], { session });
  const posted = await JournalEntry.create(journal.map(({ kind, lines }) => ({ userId, createdBy: userId, date, billNo: source.number,
    description: source.notes || (purchase ? "Pay Bill" : "Receive Payment"), sourceType: kind, originModule,
    referenceId: saved._id, ...via.journal, lines })), { session, ordered: true });
  await model.updateOne({ _id: saved._id, userId }, { $set: { journalEntryId: posted[0]._id } }, { session });
  await validateStoredBalances(userId, account, session);
}

async function persistCashOperation(command, { source, journal, payments, account }, session) {
  const userId = command.tenantId;
  const transfer = command.type === "transfer.create";
  const model = transfer ? JournalEntry : Expense;
  const tenantField = transfer ? "createdBy" : "userId";
  if (await model.exists({ _id: source.id }).session(session)) fail("DOCUMENT_IDENTITY_CONFLICT", "The document already exists.");
  if (await model.exists({ [tenantField]: userId, billNo: source.number }).session(session)) fail("DUPLICATE_NUMBER", "The document number is already issued.");
  const amount = source.net;
  const idempotencyKey = command.idempotencyKey;
  const date = parseBusinessDateTime(command.businessDate, "00:00");
  await updateAccountVersions(userId, account, session);
  const [entry] = await JournalEntry.create([{ ...(transfer ? { _id: source.id } : {}), createdBy: userId, moduleScope: "trading",
    date, billNo: source.number, referenceId: source.id, idempotencyKey, description: source.partyName, note: source.notes,
    sourceType: journal[0].kind, originModule: transfer ? "trading_account_transfer" : "expense_form", lines: journal[0].lines }], { session });
  if (!transfer) {
    const tender = payments[0].displayTender;
    const paymentType = tender.charAt(0).toUpperCase() + tender.slice(1);
    await Expense.create([{ _id: source.id, userId, billNo: source.number, title: source.partyName, category: source.categoryId,
      account: payments.length === 1 ? payments[0].accountId : null, date: source.businessDate, time: "00:00", amount, paymentType, idempotencyKey,
      description: source.notes, journalEntryId: entry._id, createdBy: command.actorId, updatedBy: command.actorId }], { session });
  }
  await validateStoredBalances(userId, account, session);
}

module.exports = { createTradingMongoPosting, tradingReplicaSelection, tradingReplicaSettlements };
