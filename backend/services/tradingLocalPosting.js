const { createHash } = require("node:crypto");
const { offlineVerifier } = require("./offlineReadTokens");
const { key, syncError, validateChunk, writerBootstrapLimits } = require("./syncProtocol");
const { oid, normalizeTrading, tradingRule, tradingEffects } = require("./tradingPostingRules");
const { normalizeSettlement, settlementAccounts, settlementEffects } = require("./tradingPayments");
const { normalizeCashOperation, cashEffects } = require("./tradingCashOperations");
const { normalizeReturn, returnEffects, recordReturned } = require("./tradingReturns");
const { normalizeMaster, masterEffects, nameKey } = require("./tradingMasterRecords");
const { normalizeAccountingOperation, accountingEffects, accountingIds, eligibleManualAccount, isOpening,
  eligibleOpeningAccount } = require("./tradingAccountingOperations");
const { accountingRules } = require("./tradingCommandCatalogue");

const metaKey = "trading-head";
const bootstrapKey = "trading-bootstrap";
const bootstrapPageKey = (index) => `trading-bootstrap-page-${index}`;
const productKey = (id) => `trading-product-${id}`;
const accountKey = (id) => `trading-account-${id}`;
const partyKey = (id) => `trading-party-${id}`;
const invoiceKey = (id) => `trading-invoice-${id}`;
const originalKey = (id) => `trading-original-${id}`;
const masterKey = (entity, id) => `trading-profile-${entity}-${id}`;
const masterNameKey = (entity, name) => `trading-name-${key(entity, nameKey(entity, name))}`;
const categoryKey = (id) => `trading-category-${id}`;
const assetCategoryKey = (id) => `trading-asset-category-${id}`;
const assetKey = (id) => `trading-asset-${id}`;
const journalKey = (id) => `trading-journal-${id}`;
const referenceKey = (id, reference) => `trading-reference-${key(id, reference.toLocaleLowerCase("en"))}`;
const reject = (code, message) => { throw syncError(code, message); };

function baselineMeta(tx) {
  const value = tx.get(metaKey);
  if (!value || value.schema !== 1) reject("FINANCIAL_STATE_UNAVAILABLE", "A compatible signed financial writer baseline is required.");
  return value;
}

function createTradingLocalPosting({ store, identity, publicKey, clock = Date.now }) {
  if (process.platform !== "win32") reject("OFFLINE_DISABLED", "The development writer is restricted to Windows.");
  const verifier = offlineVerifier(publicKey);
  const context = Object.freeze({ ...identity });
  function masterRecord(tx, rule, id) {
    const record = tx.get(masterKey(rule.entity, id));
    if (!record || rule.entity !== "product") return record;
    const product = tx.get(productKey(id));
    return { ...record, version: product.version, unitCost: product.unitCost, salePrice: product.salePrice };
  }

  function applyMaster(command, number, tx, meta, rule) {
    const input = normalizeMaster(rule, command.payload);
    const id = input.recordId ?? command.documentId;
    const previous = masterRecord(tx, rule, id);
    const index = masterNameKey(rule.entity, input.profile.name ?? previous?.name ?? "");
    const product = rule.entity === "product" ? tx.get(productKey(id)) : null;
    if (rule.action === "create" && (product || rule.entity !== "product" && tx.get(partyKey(id)))) {
      reject("DOCUMENT_IDENTITY_CONFLICT", "The master record identity is already assigned.");
    }
    const effects = masterEffects(command, number, rule, input, { previous, names: tx.get(index) ?? [],
      category: input.profile.categoryId && tx.get(categoryKey(input.profile.categoryId)), quantity: product?.quantity,
      missingHistory: (meta.missingProductHistory ?? []).includes(id) });
    const { record, account } = effects.master;
    const oldIndex = previous && masterNameKey(rule.entity, previous.name);
    if (oldIndex && oldIndex !== index) tx.put(oldIndex, (tx.get(oldIndex) ?? []).filter((other) => other !== id));
    tx.put(index, [...new Set([...(tx.get(index) ?? []), id])]);
    tx.put(masterKey(rule.entity, id), record);
    if (rule.entity === "product") {
      tx.put(productKey(id), { ...product, id, name: record.name, unit: record.unit, unitCost: record.unitCost,
        salePrice: record.salePrice, version: record.version, quantity: product?.quantity ?? 0, hasValuedStock: product?.hasValuedStock ?? false,
        ...(meta.operations["stock.opening"] ? { hasMovement: product?.hasMovement ?? false } : {}) });
      if (!previous) meta.productIds = [...meta.productIds, id];
    } else {
      const { kind, name, phone, account: accountId } = record;
      const current = tx.get(partyKey(id));
      tx.put(partyKey(id), { ...current, id, kind, name, phone, account: accountId, creditLimit: current?.creditLimit ?? 0,
        ...(kind === "party" && { role: record.role }) });
      if (account) {
        tx.put(accountKey(account.id), account);
        meta.accountIds = [...meta.accountIds, account.id];
        meta.partyIds = [...meta.partyIds, id];
      }
    }
    tx.put(invoiceKey(command.documentId), { source: effects.source, warnings: [], localSequence: command.localSequence });
    tx.put(metaKey, { ...meta, invoiceIds: [...meta.invoiceIds, command.documentId] });
    return effects;
  }

  function writable(tx, type, ruleVersion) {
    const meta = baselineMeta(tx);
    if (meta.epoch !== context.epoch || meta.holderId !== context.holderId || meta.actorId !== context.actorId ||
        meta.generation !== context.installationGeneration || meta.expiresAt <= clock()) reject("STALE_AUTHORITY", "The financial writer baseline expired or changed.");
    if (meta.operations[type]?.ruleVersion !== ruleVersion) reject("FORBIDDEN", "The signed baseline does not authorize this operation.");
    return meta;
  }

  function installBaseline(tx, bundle) {
    validateChunk(bundle, verifier, "financial-writer-baseline", context);
    const { data } = bundle;
    if (data.epoch !== context.epoch || data.holderId !== context.holderId || data.expiresAt <= clock() ||
        data.asOf > clock() + 120000 || clock() - data.asOf > 300000) reject("STALE_AUTHORITY", "The development financial baseline is stale.");

    if (tx.get(metaKey) || tx.get("head")?.sequence) reject("WRITER_BASELINE_UNAVAILABLE", "Existing financial records require recovery.");
    const { products, accounts, parties, system, lockedPeriods, references = [], originals = [], masters = {} } = data.state;
    for (const product of Object.values(products)) tx.put(productKey(product.id), product);
    for (const account of Object.values(accounts)) tx.put(accountKey(account.id), account);
    for (const party of parties) tx.put(partyKey(party.id), party);
    for (const { partyId, reference } of references) tx.put(referenceKey(partyId, reference), true);
    for (const original of originals) tx.put(originalKey(original.id), original);
    for (const [entity, { records, names }] of Object.entries(masters.entities ?? {})) {
      for (const record of records) tx.put(masterKey(entity, record.id), record);
      for (const [name, ids] of names) tx.put(masterNameKey(entity, name), ids);
    }
    for (const category of masters.categories ?? []) tx.put(categoryKey(category.id), category);
    for (const category of data.state.assetCategories ?? []) tx.put(assetCategoryKey(category.id), category);
    for (const asset of data.state.assets ?? []) tx.put(assetKey(asset.id), asset);
    for (const entry of data.state.manualJournals ?? []) tx.put(journalKey(entry.id), entry);
    tx.put(metaKey, { schema: 1, epoch: data.epoch, holderId: data.holderId, actorId: context.actorId, generation: context.installationGeneration,
      expiresAt: data.expiresAt, asOf: data.asOf, productIds: Object.keys(products), accountIds: Object.keys(accounts),
      partyIds: parties.map(({ id }) => id), invoiceIds: [], originalIds: originals.map(({ id }) => id), system, lockedPeriods, operations: data.operations,
      categoryIds: (masters.categories ?? []).map(({ id }) => id), assetCategoryIds: (data.state.assetCategories ?? []).map(({ id }) => id),
      assetIds: (data.state.assets ?? []).map(({ id }) => id),
      manualJournalIds: (data.state.manualJournals ?? []).map(({ id }) => id), missingProductHistory: masters.missingHistory ?? [],
      visibility: data.visibility ?? null, company: data.company, printing: data.printing });
  }

  function clearStaged(tx, staged) {
    if (!staged) return;
    for (let i = 0; i < staged.next; i++) tx.put(bootstrapPageKey(i), null);
    tx.put(bootstrapKey, null);
  }

  return Object.freeze({
    bootstrap(bundle) {
      return store.transact((tx) => {
        installBaseline(tx, bundle);
        clearStaged(tx, tx.get(bootstrapKey));
      });
    },
    bootstrapProgress() {
      return store.read((tx) => tx.get(bootstrapKey) ?? null);
    },
    discardBootstrap() {
      return store.transact((tx) => clearStaged(tx, tx.get(bootstrapKey)));
    },
    applyBootstrapPage(bundle) {
      validateChunk(bundle, verifier, "financial-writer-baseline-page", context);
      const { manifest, page, bytes } = bundle.data;
      const { pageBytes, pages } = writerBootstrapLimits;
      if (!manifest || !/^[a-zA-Z0-9_-]{32}$/.test(manifest.id) || manifest.epoch !== context.epoch || manifest.holderId !== context.holderId ||
          !Number.isSafeInteger(manifest.exp) || manifest.exp <= clock() || !Number.isSafeInteger(manifest.length) || manifest.length < 1 ||
          !/^[a-f0-9]{64}$/.test(manifest.digest) || manifest.total !== Math.ceil(manifest.length / pageBytes) || manifest.total > pages ||
          !Number.isInteger(page) || page < 0 || page >= manifest.total || typeof bytes !== "string") {
        reject("SYNC_INTEGRITY", "The accounting bootstrap manifest is invalid.");
      }
      const part = Buffer.from(bytes, "base64");
      if (part.length !== Math.min(pageBytes, manifest.length - page * pageBytes) || part.toString("base64") !== bytes) {
        reject("SYNC_INTEGRITY", "The accounting bootstrap page has an invalid size or encoding.");
      }
      return store.transact((tx) => {
        if (tx.get(metaKey) || tx.get("head")?.sequence) reject("WRITER_BASELINE_UNAVAILABLE", "Existing financial records require recovery.");
        const staged = tx.get(bootstrapKey);
        if (page !== (staged?.next ?? 0) || (staged && key(staged.manifest) !== key(manifest))) {
          reject("SYNC_INTEGRITY", "The accounting bootstrap page is out of sequence or belongs to another snapshot.");
        }
        if (page < manifest.total - 1) {
          tx.put(bootstrapPageKey(page), bytes);
          tx.put(bootstrapKey, { manifest, next: page + 1 });
          return false;
        }
        const contents = [];
        for (let index = 0; index < page; index++) {
          const prior = tx.get(bootstrapPageKey(index));
          if (typeof prior !== "string") reject("SYNC_INTEGRITY", "An accounting bootstrap page is missing.");
          contents.push(Buffer.from(prior, "base64"));
        }
        contents.push(part);
        const wire = Buffer.concat(contents);
        if (wire.length !== manifest.length || createHash("sha256").update(wire).digest("hex") !== manifest.digest) {
          reject("SYNC_INTEGRITY", "The completed accounting bootstrap does not match its manifest.");
        }
        installBaseline(tx, JSON.parse(wire.toString("utf8")));
        clearStaged(tx, staged);
        return true;
      });
    },
    prepare(draft, tx, previous) {
      const meta = writable(tx, draft.type, draft.ruleVersion);
      const rule = tradingRule(draft);
      if (draft.expectedVersions !== undefined || draft.dependencies !== undefined) reject("INVALID_ENVELOPE", "The authoritative local writer binds versions and dependencies.");
      if (previous?.state === "quarantined") reject("FAILED_DEPENDENCY", "Resolve the preceding financial conflict before issuing another command.");
      const dependencies = previous ? [previous.commandId] : [];
      if (rule.kind === "master") {
        const { recordId } = normalizeMaster(rule, draft.payload);
        const record = recordId && masterRecord(tx, rule, recordId);
        if (recordId && !record) reject("FINANCIAL_STATE_UNAVAILABLE", "The Trading master record is unavailable.");
        return { ...draft, expectedVersions: record ? [{ recordId, version: record.version }] : [], dependencies };
      }
      const accounting = Object.hasOwn(accountingRules, draft.type);
      const input = accounting ? normalizeAccountingOperation(draft.type, draft.payload) :
        rule.kind === "cash" ? normalizeCashOperation(draft.type, draft.payload) :
        rule.kind === "return" ? normalizeReturn(draft.payload) :
          rule.kind === "settlement" ? normalizeSettlement(draft.payload) : normalizeTrading(draft.payload, rule.purchase);
      if (input.paidAmount && !meta.operations[draft.type].payment) reject("FORBIDDEN", "Initial payment permission is required.");
      const usesAccountVersions = ["cash", "settlement", "manual-journal", "opening-balance", "asset-purchase", "asset-disposal"].includes(rule.kind);
      const ids = accounting && usesAccountVersions ? accountingIds(draft.type, input, meta.system, input.originalId && tx.get(journalKey(input.originalId))) :
        rule.kind === "cash" ? input.accountIds : rule.kind === "settlement" ? settlementAccounts(input, tx.get(partyKey(input.partyId)), meta.system, rule.purchase) :
        [...new Set([...(rule.kind === "return" ? [input.originalId] : []), ...input.items.map(({ productId }) => productId)])];
      const expectedVersions = ids.map((id) => {
        const row = tx.get(rule.kind === "return" && id === input.originalId ? originalKey(id) :
          id === input.assetId ? assetKey(id) : usesAccountVersions ? accountKey(id) : productKey(id));
        if (!row) reject("FINANCIAL_STATE_UNAVAILABLE", "An authoritative product or account is unavailable.");
        return { recordId: id, version: row.version ?? 0 };
      });
      return { ...draft, expectedVersions, dependencies };
    },
    apply(command, number, tx) {
      const meta = writable(tx, command.type, command.ruleVersion);
      const rule = tradingRule(command);
      if (rule.kind === "master") return applyMaster(command, number, tx, meta, rule);
      if (meta.lockedPeriods.includes(command.businessDate.slice(0, 7))) reject("ACCOUNTING_PERIOD_LOCKED", "This business date is in a locked accounting period.");
      const accounting = Object.hasOwn(accountingRules, command.type);
      const input = accounting ? normalizeAccountingOperation(command.type, command.payload) :
        rule.kind === "cash" ? normalizeCashOperation(command.type, command.payload) :
        rule.kind === "return" ? normalizeReturn(command.payload) :
          rule.kind === "settlement" ? normalizeSettlement(command.payload) : normalizeTrading(command.payload, rule.purchase);
      const original = rule.kind === "return" ? tx.get(originalKey(input.originalId)) :
        command.type === "journal.reverse" ? tx.get(journalKey(input.originalId)) : null;
      const party = tx.get(partyKey(original?.partyId ?? input.partyId));
      const ids = [...Object.values(meta.system), ...(party ? [party.account] : []), ...(original?.discountAccount ? [original.discountAccount] : []),
        ...(accounting ? accountingIds(command.type, input, meta.system, original) : input.accountIds ?? []),
        ...(input.paymentAccountId ? [input.paymentAccountId] : [])];
      const products = Object.fromEntries(input.items.map(({ productId }) => [productId, tx.get(productKey(productId))]));
      const accounts = Object.fromEntries(ids.map((id) => {
        const row = tx.get(accountKey(id));
        return [id, row ? { version: 0, ...row } : null];
      }));
      const state = { party, products, accounts, original, system: meta.system, locked: meta.lockedPeriods.includes(command.businessDate.slice(0, 7)),
        assetCategory: input.categoryId && tx.get(assetCategoryKey(input.categoryId)), asset: input.assetId && tx.get(assetKey(input.assetId)) };
      const effects = accounting ? accountingEffects(command, number, input, state) :
        rule.kind === "cash" ? cashEffects(command, number, state, input) :
        rule.kind === "return" ? returnEffects(command, number, state, input, rule.purchase) :
          rule.kind === "settlement" ? settlementEffects(command, number, state, input, rule.purchase) : tradingEffects(command, number, state);
      const warnings = [];
      if (command.type === "purchase.create" && effects.source.supplierReference) {
        const id = referenceKey(party.id, effects.source.supplierReference);
        if (tx.get(id)) warnings.push("PURCHASE_SUPPLIER_REFERENCE_REPEATED");
        tx.put(id, true);
      }
      const valued = new Set(effects.stock.filter(({ rate }) => rate !== 0).map(({ productId }) => productId));
      for (const item of effects.products) tx.put(productKey(item.id), { ...products[item.id], ...item,
        hasValuedStock: products[item.id].hasValuedStock || valued.has(item.id),
        ...(meta.operations["stock.opening"] ? { hasMovement: true } : {}) });
      for (const item of effects.account) tx.put(accountKey(item.id), { ...accounts[item.id], balance: item.balance,
        hasPosting: true, ...(isOpening(command.type) ? { hasOpening: true } : {}),
        ...(item.version === undefined ? {} : { version: item.version }) });
      const productDetails = Object.fromEntries(effects.source.lines.map(({ productId }) => [productId,
        { name: products[productId].name, unit: products[productId].unit }]));
      tx.put(invoiceKey(effects.source.id), { source: effects.source, warnings, productDetails, localSequence: command.localSequence });
      let originalIds = meta.originalIds ?? [];
      if (original && rule.kind === "return") tx.put(originalKey(original.id), recordReturned(original, effects.source));
      else if (!rule.kind && meta.operations[rule.purchase ? "purchase-return.create" : "sale-return.create"]) {
        const { id, type, partyId, number, supplierReference, businessDate, gross, net, discount, ruleVersion, lines } = effects.source;
        const discountAccount = rule.purchase && discount ? effects.journal.find(({ kind }) => kind === "purchase_discount")?.lines[1].account : null;
        tx.put(originalKey(id), { id, type, partyId, number, supplierReference, businessDate, gross, net, discount, discountAccount, ruleVersion,
          lines, returned: {}, credited: 0, version: 0 });
        originalIds = [...originalIds, id];
      }
      if (command.type === "journal.create") {
        tx.put(journalKey(command.documentId), { id: command.documentId, businessDate: command.businessDate, number, lines: effects.journal[0].lines, reversed: false });
        meta.manualJournalIds = [...(meta.manualJournalIds ?? []), command.documentId];
      }
      if (command.type === "journal.reverse") tx.put(journalKey(original.id), { ...original, reversed: true });
      if (meta.operations["asset.sell"] && command.type === "asset.post") {
        const { id, businessDate, asset, net } = effects.source;
        tx.put(assetKey(id), { id, businessDate, number, name: asset.name, quantity: asset.quantity, purchaseCost: asset.purchaseCost,
          originalValue: net, disposedValue: 0, version: 0 });
        meta.assetIds = [...(meta.assetIds ?? []), id];
      }
      if (effects.asset) tx.put(assetKey(effects.asset.id), effects.asset);
      tx.put(metaKey, { ...meta, invoiceIds: [...meta.invoiceIds, effects.source.id], originalIds });
      return effects;
    },
    catalogue({ query = "", limit = 50 } = {}) {
      if (typeof query !== "string" || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Invalid catalogue request.");
      return store.read((tx) => {
        const meta = baselineMeta(tx);
        const products = [];
        for (const id of meta.productIds) {
          const item = tx.get(productKey(id));
          if (!item?.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) continue;
          products.push(item);
          if (products.length === limit) break;
        }
        const accounts = meta.accountIds.map((id) => tx.get(accountKey(id)));
        const parties = meta.partyIds.map((id) => {
          const party = tx.get(partyKey(id));
          return { ...party, balance: tx.get(accountKey(party.account))?.balance ?? null };
        });
        const masterOptions = Object.fromEntries(["customer", "supplier", "party", "product"].filter((entity) => meta.operations[`${entity}.update`])
          .map((entity) => [entity, (entity === "product" ? products : parties.filter(({ kind }) => kind === entity))
            .filter(({ id }) => tx.get(masterKey(entity, id))).map(({ id, name }) => ({ id, name }))]));
        return { products, parties, masterOptions,
          paymentAccounts: (meta.operations["asset.post"] || meta.operations["asset.sell"] || Object.values(meta.operations).some(({ payment }) => payment)) ?
            accounts.filter(({ tender }) => tender) : [],
          journalAccounts: meta.operations["journal.create"] ? accounts.filter((account) => eligibleManualAccount(account, meta.system)) : [],
          openingAccounts: meta.operations["opening.post"] ? accounts.filter((account) => eligibleOpeningAccount("opening.post", account, meta.system)) : [],
          generalOpeningAccounts: meta.operations["opening.account"] ? accounts.filter((account) => eligibleOpeningAccount("opening.account", account, meta.system)) : [],
          disposableAssets: meta.operations["asset.sell"] ? (meta.assetIds ?? []).map((id) => tx.get(assetKey(id))).filter(({ quantity }) => quantity > 0)
            .map(({ id, name, quantity }) => ({ id, name: `${name} · ${quantity}` })) : [],
          reversibleJournals: meta.operations["journal.reverse"] ? (meta.manualJournalIds ?? []).map((id) => tx.get(journalKey(id)))
            .filter(({ reversed, businessDate }) => !reversed && !meta.lockedPeriods.includes(businessDate.slice(0, 7))).slice(-100).reverse()
            .map(({ id, number, businessDate }) => ({ id, name: `${number} · ${businessDate}`, businessDate })) : [],
          expenseCategories: meta.operations["expense.post"] ? accounts.filter(({ type }) => type === "Expense") : [],
          originals: (meta.originalIds ?? []).slice(-100).reverse().map((id) => tx.get(originalKey(id))).map(({ id, type, number, partyId, lines, returned }) => {
            const quantities = new Map();
            for (const { productId, quantity } of lines) quantities.set(productId, (quantities.get(productId) || 0) + Math.round(quantity * 1000000));
            return { id, type, number, partyId, remaining: [...quantities].map(([productId, quantity]) => ({ productId,
              quantity: (quantity - (returned[productId] ?? 0)) / 1000000, name: tx.get(productKey(productId))?.name ?? productId })).filter((line) => line.quantity > 0) };
          }).filter(({ remaining }) => remaining.length),
          categories: (meta.categoryIds ?? []).map((id) => tx.get(categoryKey(id))),
          assetCategories: (meta.assetCategoryIds ?? []).map((id) => tx.get(assetCategoryKey(id))),
          operations: meta.operations, baselineAsOf: meta.asOf, expiresAt: meta.expiresAt };
      });
    },
    product(id) { return oid(id) ? store.read((tx) => tx.get(productKey(id))) : undefined; },
    account(id) { return oid(id) ? store.read((tx) => tx.get(accountKey(id))) : undefined; },
    displayPermissions() {
      const owner = context.actorId === context.tenantId;
      const granted = store.read((tx) => baselineMeta(tx).visibility) ?? {};
      return { owner, cost: granted.cost ?? owner, customerLedger: granted.customerLedger ?? owner,
        supplierLedger: granted.supplierLedger ?? owner, accountLedger: granted.accountLedger ?? owner };
    },
    invoice(id) {
      if (!oid(id)) return undefined;
      return store.read((tx) => {
        const invoice = tx.get(invoiceKey(id));
        if (!invoice) return undefined;
        return { ...invoice, state: tx.get(`q-${invoice.localSequence}`).state };
      });
    },
    findInvoices(query = "") {
      if (typeof query !== "string" || query.length > 128) throw new TypeError("Invalid invoice search.");
      return store.read((tx) => {
        const needle = query.toLocaleLowerCase();
        return baselineMeta(tx).invoiceIds.slice().reverse().map((id) => tx.get(invoiceKey(id))).filter(({ source }) =>
          [source.number, source.partyName, source.supplierReference].some((field) => field.toLocaleLowerCase().includes(needle))).slice(0, 100);
      });
    },
    printData(id) {
      const invoice = this.invoice(id);
      if (!invoice) reject("FINANCIAL_STATE_UNAVAILABLE", "Only a committed invoice can be printed.");
      return store.read((tx) => {
        const meta = baselineMeta(tx);
        if (!meta.operations[invoice.source.type]?.print) reject("FORBIDDEN", "Invoice printing permission is required.");
        const payments = tx.get(`q-${invoice.localSequence}`)?.effects.payments ?? [];
        return { ...invoice, company: meta.company, printing: meta.printing,
          tenders: payments.map(({ accountId, amount, tender }) => ({ amount, tender, account: tx.get(accountKey(accountId))?.name ?? "" })),
          products: invoice.productDetails ?? Object.fromEntries(invoice.source.lines.map(({ productId }) => [productId, tx.get(productKey(productId))])) };
      });
    },
  });
}

module.exports = { createTradingLocalPosting };
