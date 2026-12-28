const PurchaseInvoice = require("../models/PurchaseInvoice");
const PurchaseReturn = require("../models/PurchaseReturn");

const JournalEntry = require("../models/JournalEntry");
const Supplier = require("../models/Supplier");
const Party = require("../models/Party");
const {
  deleteTransactionsByReference,
  getMultipleProductsStock,
} = require("../utils/stockHelper");

const Product = require("../models/Product");
const itemCodes = require("../services/itemCodeService");
const InventoryTransaction = require("../models/InventoryTransaction");
const mongoose = require("mongoose");
const Account = require("../models/Account");
const asyncHandler = require("express-async-handler");
const { logActivity } = require("../utils/activityLogger");
const {
  MODULE_SCOPES,
  applySupplierModuleScopeFilter,
} = require("../utils/moduleScope");

const fs = require("fs");
const { recalculateAccountBalances } = require("../utils/accountHelper");
const { recordTradingReplicaChange } = require("../services/tradingReplicaJournal");
const { createHash } = require("node:crypto");
const { isPeriodLocked } = require("../utils/periodLockHelper");
const { fenceCloudFinancialWrite } = require("../services/financialFence");
const { PURCHASE_RULE, calculatePurchaseTotals, lockPurchaseInventory } = require("../utils/purchaseAccounting");
const { sourceLines } = require("../services/tradingPostingRules");
const {
  describePurchaseFiles,
  stagePurchaseFiles,
  consumePurchaseFileStage,
} = require("../services/purchaseAttachmentStaging");
const {
  uploadFile,
  deleteFile,
  getFileUrl,
} = require("../services/r2FileService");
const {
  createPaymentEntry,
  createDiscountEntry,
} = require("../utils/paymentService");
const {
  buildBusinessDateRange,
  buildBusinessPresetDateRange,
  parseBusinessDateTime,
} = require("../utils/businessDate");
const canPayPurchaseBill = (req) => {
  if (req.user?.accountRole === "owner") {
    return true;
  }

  return Array.isArray(req.user?.permissions)
    ? req.user.permissions.includes("purchases.pay_bill")
    : false;
};

function formatPurchaseAttachments(invoice) {
  if (invoice.attachments?.length > 0) {
    return invoice.attachments.map((att) => {
      const plainAtt = att.toObject ? att.toObject() : att;

      return {
        ...plainAtt,
        fullUrl: getFileUrl(plainAtt.key),
      };
    });
  }

  if (invoice.attachment) {
    return [
      {
        key: invoice.attachment,
        type: invoice.attachmentType || "",
        size: 0,
        originalName: "",
        fullUrl: invoice.attachment.startsWith("users/")
          ? getFileUrl(invoice.attachment)
          : `/${invoice.attachment}`,
      },
    ];
  }

  return [];
}

async function uploadPurchaseFiles(files, userId) {
  const attachments = [];

  if (!files || files.length === 0) return attachments;

  if (files.length > 3) {
    throw new Error("Maximum 3 attachments allowed");
  }

  for (const file of files) {
    const uploaded = await uploadFile({
      buffer: file.buffer,
      userId,
      moduleName: "purchase-invoices",
      originalName: file.originalname,
      mimeType: file.mimetype,
    });

    attachments.push({
      key: uploaded.key,
      type: uploaded.mimeType,
      size: uploaded.size,
      originalName: uploaded.originalName,
    });
  }

  return attachments;
}

async function deletePurchaseAttachment(att) {
  if (!att?.key) return;

  if (att.key.startsWith("users/")) {
    await deleteFile(att.key);
    return;
  }

  if (att.key.startsWith("uploads/")) {
    try {
      if (fs.existsSync(att.key)) {
        fs.unlinkSync(att.key);
      }
    } catch (err) {
      console.warn("Old local purchase attachment delete failed:", err.message);
    }
  }
}

const getVersionSnapshot = async (Model, match) => {
  const rows = await Model.aggregate([
    {
      $match: match,
    },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        latest: {
          $max: {
            $ifNull: ["$updatedAt", "$createdAt"],
          },
        },
      },
    },
  ]);

  const row = rows[0] || {};

  const timestamp = row.latest ? new Date(row.latest).getTime() : 0;

  return `${Number(row.count || 0)}:${timestamp}`;
};

const getTradingSupplierQuery = (userId, extra = {}) =>
  applySupplierModuleScopeFilter(
    {
      userId,
      ...extra,
    },
    MODULE_SCOPES.TRADING,
  );

const purchaseJournalFilter = (userId, invoiceId) => ({
  createdBy: userId,
  $or: [{ referenceId: invoiceId }, { invoiceId }],
  sourceType: { $in: ["purchase_invoice", "opening_purchase_invoice", "purchase_payment", "purchase_discount"] },
  isDeleted: false,
});

const journalAccounts = (journals) => journals.flatMap(({ lines }) => lines.map(({ account }) => account));

const getPurchaseFormVersions = async (userId, itemCodeEnabled) => {
  const [
    suppliersVersion,
    partiesVersion,
    productsVersion,
    inventoryVersion,
    accountsVersion,
  ] = await Promise.all([
    getVersionSnapshot(
      Supplier,
      getTradingSupplierQuery(userId, { isDeleted: false }),
    ),

    getVersionSnapshot(Party, {
      userId,
      isDeleted: false,
      isActive: true,
      role: { $in: ["supplier", "both"] },
    }),

    getVersionSnapshot(Product, {
      userId,
    }),

    getVersionSnapshot(InventoryTransaction, {
      userId,
    }),

    getVersionSnapshot(Account, {
      userId,
      isActive: { $ne: false },
      type: "Asset",
      category: {
        $in: ["cash", "bank", "online", "cheque"],
      },
    }),
  ]);

  return {
    suppliers: suppliersVersion,
    parties: partiesVersion,
    products: `${productsVersion}|${inventoryVersion}|${itemCodeEnabled}`,
    paymentAccounts: accountsVersion,
  };
};

const applyPurchaseStockBatch = async ({
  items,
  invoiceId,
  billNo,
  userId,
  updated = false,
  entryDate = null,
  session = null,
}) => {
  if (!Array.isArray(items) || items.length === 0) {
    return;
  }

  const safeItems = items.map((item) => {
    const quantity = Number(item.quantity || 0);
    const rate = Number(item.price || 0);
    const salePrice = Number(item.salePrice || 0);

    if (
      !mongoose.Types.ObjectId.isValid(item.productId) ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(rate) ||
      rate < 0
    ) {
      throw new Error("Invalid purchase inventory item");
    }

    return {
      productId: item.productId,
      quantity,
      rate,
      salePrice,
    };
  });

  const activeProductCount = await Product.countDocuments({
    _id: { $in: safeItems.map((item) => item.productId) },
    userId,
    isDeleted: { $ne: true },
  }).session(session || null);
  const uniqueProductCount = new Set(safeItems.map((item) => String(item.productId))).size;
  if (activeProductCount !== uniqueProductCount) {
    const error = new Error("One or more purchase items are deleted or unavailable.");
    error.statusCode = 409;
    throw error;
  }

  const productOperations = safeItems.map((item) => ({
    updateOne: {
      filter: {
        _id: item.productId,
        userId,
      },
      update: {
        $set: {
          unitCost: item.rate,
          salePrice: item.salePrice,
        },
      },
    },
  }));

  if (productOperations.length > 0) {
    await Product.bulkWrite(productOperations, {
      ordered: false,
      ...(session ? { session } : {}),
    });
  }

  const inventoryRows = safeItems.map((item) => ({
    productId: item.productId,
    type: "IN",
    quantity: item.quantity,
    rate: item.rate,
    note: `${updated ? "Updated " : ""}Purchase Invoice #${billNo}`,
    invoiceId,
    invoiceModel: "PurchaseInvoice",
    userId,
    ...(entryDate ? { date: entryDate } : {}),
  }));

  await InventoryTransaction.insertMany(inventoryRows, {
    ordered: false,
    ...(session ? { session } : {}),
  });
};

const getPurchaseInvoiceFormOptions = asyncHandler(async (req, res) => {
  const rawUserId = req.user?.id || req.userId;

  if (!mongoose.Types.ObjectId.isValid(rawUserId)) {
    return res.status(401).json({
      success: false,
      message: "Invalid user",
    });
  }

  const userId = new mongoose.Types.ObjectId(rawUserId);

  const { enabled: itemCodeEnabled } = await itemCodes.settings(userId);
  const versions = await getPurchaseFormVersions(userId, itemCodeEnabled);

  const clientVersions = {
    suppliers: String(req.query.suppliersVersion || ""),
    parties: String(req.query.partiesVersion || ""),
    products: String(req.query.productsVersion || ""),
    paymentAccounts: String(req.query.paymentAccountsVersion || ""),
  };

  const changed = {
    suppliers:
      !clientVersions.suppliers ||
      clientVersions.suppliers !== versions.suppliers,

    parties:
      !clientVersions.parties || clientVersions.parties !== versions.parties,

    products:
      !clientVersions.products || clientVersions.products !== versions.products,

    paymentAccounts:
      !clientVersions.paymentAccounts ||
      clientVersions.paymentAccounts !== versions.paymentAccounts,
  };

  if (
    !changed.suppliers &&
    !changed.parties &&
    !changed.products &&
    !changed.paymentAccounts
  ) {
    res.setHeader("Cache-Control", "private, no-store, max-age=0");

    return res.json({
      success: true,
      notModified: true,
      versions,
      changed,
    });
  }

  const data = {};

  const tasks = [];

  if (changed.suppliers) {
    tasks.push(
      Supplier.find(getTradingSupplierQuery(userId, { isDeleted: false }))
        .select("name phone account supplierType moduleScope")
        .sort({ name: 1, _id: 1 })
        .lean()
        .then((rows) => {
          data.suppliers = rows;
        }),
    );
  }

  if (changed.parties) {
    tasks.push(
      Party.find({
        userId,
        isDeleted: false,
        isActive: true,
        role: {
          $in: ["supplier", "both"],
        },
      })
        .select("name phone account role")
        .sort({ name: 1, _id: 1 })
        .lean()
        .then((rows) => {
          data.parties = rows;
        }),
    );
  }

  if (changed.paymentAccounts) {
    tasks.push(
      Account.find({
        userId,
        isActive: { $ne: false },
        type: "Asset",
        category: {
          $in: ["cash", "bank", "online", "cheque"],
        },
      })
        .select("name code category type")
        .sort({ category: 1, name: 1, _id: 1 })
        .lean()
        .then((rows) => {
          data.paymentAccounts = rows;
        }),
    );
  }

  if (changed.products) {
    tasks.push(
      Product.find({
        userId,
        isDeleted: { $ne: true },
      })
        .select(
          "name itemCode description unit uom unitCost salePrice lowStockThreshold categoryId",
        )
        .populate("categoryId", "name")
        .sort({ name: 1, _id: 1 })
        .lean()
        .then(async (products) => {
          const productIds = products.map((product) => product._id);

          const stockMap = await getMultipleProductsStock(productIds, userId);

          data.products = products.map((product) => ({
            ...product,
            itemCode: itemCodeEnabled ? product.itemCode : undefined,
            stock: Number(stockMap[String(product._id)] || 0),
          }));
        }),
    );
  }

  await Promise.all(tasks);

  res.setHeader("Cache-Control", "private, no-store, max-age=0");

  return res.json({
    success: true,
    notModified: false,
    versions,
    changed,
    data,
  });
});

// ✅ Create Purchase Invoice
const purchaseError = (statusCode, code, message) =>
  Object.assign(new Error(message), { statusCode, code });

const canonicalPurchasePayload = (value) => {
  if (Array.isArray(value)) return value.map(canonicalPurchasePayload);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [
    key, canonicalPurchasePayload(value[key]),
  ]));
};

async function findPurchaseReceipt(filter, hash, session = null) {
  if (!filter) return null;
  const query = PurchaseInvoice.findOne(filter).select("createReceipt").read("primary");
  if (session) query.session(session);
  else query.readConcern("majority");
  const invoice = await query.lean();
  if (!invoice) return null;
  if (hash && invoice.createReceipt?.hash !== hash) {
    throw purchaseError(409, "PURCHASE_REQUEST_CONFLICT",
      "This save was already used with different invoice data. Check the original purchase before submitting again.");
  }
  return invoice.createReceipt?.response || null;
}

const getPurchaseCreateReceipt = asyncHandler(async (req, res) => {
  const createRequestKey = String(req.get("Idempotency-Key") || "").trim();
  if (!/^[a-zA-Z0-9._:-]{1,128}$/.test(createRequestKey)) {
    return res.status(400).json({ code: "PURCHASE_REQUEST_KEY", message: "Invalid purchase request key." });
  }
  const receipt = await findPurchaseReceipt({ userId: req.user.id, createRequestKey });
  if (!receipt || (Number(receipt.data.paidAmount) > 0 && !canPayPurchaseBill(req))) {
    return res.status(404).json({ code: "PURCHASE_RECEIPT_UNAVAILABLE", message: "No confirmed purchase receipt is available." });
  }
  return res.json(receipt);
});

let purchaseRequestIndexVerifiedUntil = 0;
async function requirePurchaseRequestIndex() {
  if (Date.now() < purchaseRequestIndexVerifiedUntil) return;
  const indexes = await PurchaseInvoice.listIndexes();
  const index = indexes.find(({ name }) => name === "purchase_create_request_unique");
  if (!index?.unique || index.key?.userId !== 1 || index.key?.createRequestKey !== 1 ||
      Object.keys(index.key).length !== 2 ||
      index.partialFilterExpression?.createRequestKey?.$type !== "string" ||
      Object.keys(index.partialFilterExpression).length !== 1) {
    throw new Error("Purchase create request index unavailable");
  }
  purchaseRequestIndexVerifiedUntil = Date.now() + 60_000;
}

async function postPurchase({ userId, input, date, attachments, requestKey, session }) {
  const { billNo, invoiceTime, supplierName, supplierPhone, supplierId, partyId, isOpening,
    items, totalAmount, discountPercent, discountAmount, grandTotal, paidAmount, paymentType,
    accountId, description } = input;

  // All purchases for this tenant write the same record before resolving suppliers
  // and reading balances. A concurrent purchase must retry with a fresh snapshot.
  const inventory = await lockPurchaseInventory(userId, session);
  if (!inventory) throw purchaseError(400, "PURCHASE_ACCOUNT", "Inventory account not found");
  if (await isPeriodLocked(userId, date, session)) {
    throw purchaseError(403, "PURCHASE_PERIOD_LOCKED", "This accounting period is locked.");
  }

  const debitAccount = isOpening
    ? await Account.findOne({
      code: "OPENING_BALANCE", userId, moduleScope: { $nin: ["travel", "weaving", "installments"] },
    }).session(session)
    : inventory;
  if (!debitAccount) {
    throw purchaseError(400, "PURCHASE_ACCOUNT", "Opening Balance account not found");
  }

  let supplier = null;
  let party = null;
  if (partyId) {
    party = await Party.findOne({
      _id: partyId, userId, isDeleted: false, isActive: true, role: { $in: ["supplier", "both"] },
      moduleScope: { $ne: "travel" },
    }).session(session);
  } else {
    const escapedName = supplierName.trim().replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
    const match = supplierId
      ? { _id: supplierId }
      : { name: { $regex: new RegExp("^" + escapedName + "$", "i") } };
    supplier = await Supplier.findOne(getTradingSupplierQuery(userId, {
      ...match, isDeleted: false,
    })).session(session);

    if (!supplier && !supplierId) {
      const newAccountId = new mongoose.Types.ObjectId();
      const account = await new Account({
        _id: newAccountId, userId, name: supplierName, code: "PUR-SUP-" + newAccountId,
        type: "Liability", normalBalance: "credit", category: "supplier",
      }).save({ session });
      supplier = await new Supplier({
        name: supplierName, phone: supplierPhone, account: account._id, userId,
      }).save({ session });
    }
  }

  const counterPartyAccountId = (party || supplier)?.account;
  if (!counterPartyAccountId || !await Account.exists({
    _id: counterPartyAccountId, userId,
  }).session(session)) {
    throw purchaseError(400, "PURCHASE_COUNTERPARTY", "Supplier or party account not linked");
  }
  if (paidAmount > 0 && (!accountId || !await Account.exists({
    _id: accountId, userId, type: "Asset", isActive: { $ne: false },
    moduleScope: { $nin: ["travel", "weaving", "installments"] },
    category: { $in: ["cash", "bank", "online", "cheque"] },
  }).session(session))) {
    throw purchaseError(400, "PURCHASE_PAYMENT_ACCOUNT", "Payment account not found");
  }

  const warnings = [];
  const reference = String(billNo || "").trim();
  if (!isOpening && reference && !/^opening$/i.test(reference)) {
    const duplicate = await PurchaseInvoice.exists({
      userId, ...(party ? { partyId: party._id } : { supplier: supplier._id }),
      billNo: reference, isOpening: { $ne: true }, isDeleted: { $ne: true },
    }).collation({ locale: "en", strength: 2 }).session(session);
    if (duplicate) {
      warnings.push({
        code: "PURCHASE_SUPPLIER_REFERENCE_REPEATED",
        message: "Purchase saved. This supplier or party already has a purchase with the same invoice reference.",
      });
    }
  }

  const attachment = attachments[0]?.key || "";
  const attachmentType = attachments[0]?.type || "";
  const status = paidAmount >= grandTotal ? "Paid" : paidAmount > 0 ? "Partial" : "Unpaid";
  const links = { supplierId: supplier?._id || null, partyId: party?._id || null };
  const invoice = await new PurchaseInvoice({
    billNo, invoiceDate: date, invoiceTime, supplier: links.supplierId, partyId: links.partyId,
    supplierName, supplierPhone, totalAmount, discountPercent, discountAmount, grandTotal,
    paidAmount, paymentType, status, accountId, attachments, attachment, attachmentType,
    items, isOpening, userId, createRequestKey: requestKey || undefined,
    accountingRuleVersion: PURCHASE_RULE,
  }).save({ session });

  const journals = [await new JournalEntry({
    date, time: invoiceTime, billNo, description, createdBy: userId,
    sourceType: isOpening ? "opening_purchase_invoice" : "purchase_invoice",
    ...links, invoiceId: invoice._id, invoiceModel: "PurchaseInvoice", referenceId: invoice._id,
    lines: sourceLines({ purchase: true, inventoryAccount: debitAccount._id, partyAccount: counterPartyAccountId, gross: totalAmount }),
    attachmentUrl: attachment, attachmentType,
  }).save({ session })];

  const posting = {
    userId, referenceId: invoice._id, billNo: invoice.billNo,
    entryDate: date, entryTime: invoiceTime, ...links, session,
  };
  if (Number(discountAmount || 0) > 0) {
    journals.push(await createDiscountEntry({
      ...posting, customerAccountId: counterPartyAccountId, discountAmount: Number(discountAmount),
      description: "Purchase Invoice Discount", originModule: "purchase_invoice",
      sourceType: "purchase_discount", discountAccountCode: "PURCHASE_DISCOUNT",
      discountAccountName: "purchase discount",
    }));
  }
  if (paidAmount > 0) {
    journals.push(await createPaymentEntry({
      ...posting, sourceType: "purchase_payment", accountId, counterPartyAccountId,
      // The invoice supports "bank"; the shared journal uses "online" for this tender.
      amount: paidAmount, paymentType: paymentType === "bank" ? "online" : paymentType,
      description: "Payment against Purchase Invoice " + invoice.billNo,
    }));
  }
  if (!isOpening) {
    await applyPurchaseStockBatch({
      items, invoiceId: invoice._id, billNo, userId, entryDate: date, session,
    });
  }
  const accounts = journalAccounts(journals);
  await recalculateAccountBalances(accounts, session);
  await recordTradingReplicaChange(userId, { accounts, products: items.map(({ productId }) => productId),
    purchases: [invoice._id], references: isOpening ? [] : [{ partyId: links.supplierId, reference: billNo }] }, session);

  const data = invoice.toObject();
  delete data.createRequestKey;
  return {
    invoice,
    response: {
      success: true, message: "Purchase invoice saved successfully.", data,
      ...(warnings.length ? { warnings } : {}),
    },
  };
}

const addPurchaseInvoice = asyncHandler(async (req, res) => {
  const userId = req.user?.id || req.userId;
  const requestKey = String(req.get("Idempotency-Key") || "").trim();
  if (requestKey && !/^[a-zA-Z0-9._:-]{1,128}$/.test(requestKey)) {
    return res.status(400).json({ code: "PURCHASE_REQUEST_KEY", message: "Invalid purchase request key." });
  }

  const body = req.body || {};
  const paidAmount = Number(body.paidAmount || 0);
  if (paidAmount > 0 && !canPayPurchaseBill(req)) {
    return res.status(403).json({ message: "You do not have permission to pay purchase bills" });
  }

  const isOpening = body.isOpening === true || body.isOpening === "true";
  let input;
  let date;
  try {
    const items = isOpening ? [] : (typeof body.items === "string" ? JSON.parse(body.items) : body.items);
    if (!Array.isArray(items)) throw new Error("Purchase items must be a list.");
    if (!isOpening && !items.some((item) => item?.productId && item.quantity > 0 && item.price > 0)) {
      throw new Error("At least one purchase item is required.");
    }
    if (typeof body.supplierName !== "string" || !body.supplierName.trim()) {
      throw new Error("Supplier name is required.");
    }
    if (!Number.isFinite(paidAmount) || paidAmount < 0 ||
        body.grandTotal == null || !Number.isFinite(Number(body.grandTotal))) {
      throw new Error("Invalid purchase or payment amount.");
    }
    date = parseBusinessDateTime(body.invoiceDate || new Date(), body.invoiceTime, {
      defaultTime: "00:00", label: "purchase invoice date",
    });
    input = {
      billNo: body.billNo, invoiceDate: body.invoiceDate || "", invoiceTime: body.invoiceTime || "",
      supplierName: body.supplierName, supplierPhone: body.supplierPhone,
      partyId: body.partyId || null, supplierId: body.partyId ? null : body.supplierId || null,
      totalAmount: body.totalAmount, discountPercent: body.discountPercent,
      discountAmount: body.discountAmount, grandTotal: Number(body.grandTotal), paidAmount,
      paymentType: body.paymentType, accountId: paidAmount > 0 ? body.accountId : null,
      description: body.description || "", isOpening, items,
    };
  } catch (error) {
    return res.status(400).json({ code: "PURCHASE_INPUT", message: error.message });
  }

  const files = req.files || [];
  if (files.length > 3) {
    return res.status(400).json({ code: "PURCHASE_ATTACHMENTS", message: "Maximum 3 attachments allowed" });
  }
  const descriptors = describePurchaseFiles(files);
  const hash = createHash("sha256")
    .update(JSON.stringify(canonicalPurchasePayload({ input, files: descriptors }))).digest("hex");
  const filter = requestKey ? { userId, createRequestKey: requestKey } : null;
  input.items = input.items.filter((item) => item?.productId && item.quantity > 0 && item.price > 0);

  let result;
  let session;
  let readyToCommit = false;
  try {
    const receipt = await findPurchaseReceipt(filter, hash);
    if (receipt) return res.status(201).json(receipt);
    const verifiedInput = { ...input, ...calculatePurchaseTotals(input) };
    if (requestKey) await requirePurchaseRequestIndex();

    const { stageId, attachments } = await stagePurchaseFiles(files, descriptors, userId);
    session = await mongoose.startSession();
    result = await session.withTransaction(async () => {
      readyToCommit = false;
      const receipt = await findPurchaseReceipt(filter, hash, session);
      if (receipt) return { response: receipt };
      await fenceCloudFinancialWrite(userId, "trading.purchase.create", session);
      const posted = await postPurchase({ userId, input: verifiedInput, date, attachments, requestKey, session });
      if (requestKey) {
        posted.invoice.createReceipt = { hash, response: posted.response };
        await posted.invoice.save({ session });
      }
      await consumePurchaseFileStage(stageId, userId, session);
      readyToCommit = true;
      return posted;
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  } catch (error) {
    let failure = error;
    if (filter) {
      try {
        const receipt = await findPurchaseReceipt(filter, hash);
        if (receipt) return res.status(201).json(receipt);
      } catch (lookupError) {
        failure = lookupError;
      }
    }
    if (failure.statusCode) {
      return res.status(failure.statusCode).json({
        code: failure.code || "PURCHASE_VALIDATION", message: failure.message,
      });
    }
    if (!readyToCommit && ["ValidationError", "CastError"].includes(failure.name)) {
      return res.status(400).json({ code: "PURCHASE_INPUT", message: failure.message });
    }
    console.error("Purchase create unavailable:", failure.name, failure.code);
    return res.status(503).json({
      code: "PURCHASE_CREATE_UNRESOLVED",
      retryable: Boolean(requestKey),
      message: requestKey
        ? "Purchase save could not be confirmed. Retry the same save without changing the invoice."
        : "Purchase save could not be confirmed. Check the purchase list before submitting again.",
    });
  } finally {
    if (session) await session.endSession().catch((error) => {
      console.error("Purchase session cleanup failed:", error.name);
    });
  }

  if (result.invoice) {
    const data = result.response.data;
    try {
      await logActivity({
        req, action: "create", module: "purchases", entityType: "PurchaseInvoice",
        entityId: data._id, title: "Purchase Invoice " + data.billNo,
        description: "Purchase Invoice created for " + data.supplierName, billNo: data.billNo,
        after: {
          supplierName: data.supplierName,
          supplierPhone: data.supplierPhone,
          invoiceDate: data.invoiceDate,
          invoiceTime: data.invoiceTime,
          totalAmount: data.totalAmount,
          discountPercent: data.discountPercent,
          discountAmount: data.discountAmount,
          grandTotal: data.grandTotal,
          paidAmount: data.paidAmount,
          paymentType: data.paymentType,
          status: data.status,
          accountId: data.accountId,
          itemCount: data.items.length,
          isOpening: data.isOpening,
        },
      });
    } catch (error) {
      console.error("Purchase activity log failed after commit:", error.name);
    }
  }
  return res.status(201).json(result.response);
});

// ✅ Get invoice
const getPurchaseInvoiceById = asyncHandler(async (req, res) => {
  const userId = req.user?.id || req.userId;

  const invoice = await PurchaseInvoice.findOne({
    _id: req.params.id,
    userId,
    isDeleted: false,
  })
    .populate({
      path: "items.productId",
      select: "name description salePrice unitCost",
    })
    .lean();

  if (!invoice) {
    res.status(404);
    throw new Error("Invoice not found");
  }

  const formattedAttachments = formatPurchaseAttachments(invoice);

  return res.status(200).json({
    ...invoice,
    attachments: formattedAttachments,
    attachmentFullUrl: formattedAttachments[0]?.fullUrl || "",
  });
});

// ✅ UPDATE PURCHASE INVOICE (SAFE PRO VERSION)
const updatePurchaseInvoice = asyncHandler(async (req, res) => {
  const userId = req.user?.id || req.userId;
  const session = await mongoose.startSession();
  try {

  let invoice = await PurchaseInvoice.findOne({
    _id: req.params.id,
    userId,
    isDeleted: false,
  });

  if (!invoice) {
    res.status(404);
    throw new Error("Invoice not found");
  }

  // A converted source identity is historical accounting.  Its original
  // account remains the ledger key, so replacing its journals/stock would
  // alter the balance transferred at conversion.  Fail before files, stock,
  // journals, or the document itself can be changed.
  const historicalSupplier = invoice.supplier
    ? await Supplier.findOne({ _id: invoice.supplier, userId })
    : null;
  const historicalParty = invoice.partyId
    ? await Party.findOne({ _id: invoice.partyId, userId })
    : null;

  const sourceWasConverted =
    historicalSupplier?.hiddenReason === "converted" ||
    historicalSupplier?.isDeleted === true ||
    historicalParty?.hiddenReason === "converted" ||
    historicalParty?.isActive === false;

  if (sourceWasConverted) {
    return res.status(409).json({
      code: "CONVERTED_HISTORICAL_RECORD",
      message:
        "This historical purchase invoice belongs to a converted entity and is read-only. It can still be viewed, printed, or exported.",
    });
  }

  const beforeUpdate = {
    billNo: invoice.billNo,
    invoiceDate: invoice.invoiceDate,
    invoiceTime: invoice.invoiceTime,
    supplier: invoice.supplier,
    partyId: invoice.partyId,
    supplierName: invoice.supplierName,
    supplierPhone: invoice.supplierPhone,
    totalAmount: invoice.totalAmount,
    discountPercent: invoice.discountPercent,
    discountAmount: invoice.discountAmount,
    grandTotal: invoice.grandTotal,
    paidAmount: invoice.paidAmount,
    paymentType: invoice.paymentType,
    status: invoice.status,
    accountId: invoice.accountId,
    itemCount: invoice.items?.length || 0,
    isOpening: invoice.isOpening,
  };

  const oldPaidAmount = Number(invoice.paidAmount || 0);
  const corrected = invoice.accountingRuleVersion === PURCHASE_RULE;
  const originalUpdatedAt = invoice.updatedAt;

  const {
    billNo,
    invoiceDate,
    invoiceTime,
    supplierName,
    supplierPhone,
    totalAmount,
    discountPercent,
    discountAmount,
    grandTotal,
    paidAmount,
    paymentType,
    accountId,
    items,
    partyId,
    isOpening,
  } = req.body;

  const newPaidAmount = Number(paidAmount || 0);

  if (newPaidAmount !== oldPaidAmount && !canPayPurchaseBill(req)) {
    return res.status(403).json({
      message: "You do not have permission to change purchase payment",
    });
  }

  const resolvedInvoiceTime =
    invoiceTime !== undefined ? invoiceTime || "" : invoice.invoiceTime || "";
  const parsedInvoiceDate = parseBusinessDateTime(
    invoiceDate || invoice.invoiceDate || new Date(),
    resolvedInvoiceTime,
    {
      defaultTime: "00:00",
      label: "purchase invoice date",
    },
  );

  let parsedItems = typeof items === "string" ? JSON.parse(items) : items;

  parsedItems =
    isOpening === true || isOpening === "true"
      ? []
      : parsedItems.filter((i) => i.productId && i.quantity > 0 && i.price > 0);

  const verified = corrected ? calculatePurchaseTotals({
    items: parsedItems, isOpening: isOpening === true || isOpening === "true",
    totalAmount, grandTotal, discountPercent, discountAmount, paidAmount,
  }) : null;
  if (verified) parsedItems = verified.items;

  // Resolve the requested active counterparty before any destructive work.
  // This is intentionally before attachment, journal, and stock operations.
  let supplier = null;
  let party = null;
  let counterPartyAccountId = null;

  if (partyId) {
    party = await Party.findOne({
      _id: partyId,
      userId,
      isDeleted: false,
      isActive: true,
    });

    if (!party || !party.account) {
      throw new Error("Party account not found");
    }

    counterPartyAccountId = party.account;
  } else {
    supplier = await Supplier.findOne({
      name: { $regex: new RegExp(`^${supplierName.trim()}$`, "i") },
      userId,
      isDeleted: false,
    });

    if (!supplier || !supplier.account) {
      throw new Error("Supplier or supplier account not found");
    }

    counterPartyAccountId = supplier.account;
  }

  const openingPurchase = isOpening === true || isOpening === "true";
  if (paidAmount > 0 && !mongoose.Types.ObjectId.isValid(String(accountId))) {
    throw new Error("Payment account not found");
  }

  const [inventoryAccountPreflight, openingBalanceAccountPreflight, paymentAccount] =
    await Promise.all([
      openingPurchase ? Promise.resolve(null) : Account.findOne({ code: "INVENTORY", userId }),
      openingPurchase ? Account.findOne({ code: "OPENING_BALANCE", userId }) : Promise.resolve(null),
      paidAmount > 0 && accountId ? Account.findOne({ _id: accountId, userId }) : Promise.resolve(null),
    ]);

  if ((!openingPurchase && !inventoryAccountPreflight) || (openingPurchase && !openingBalanceAccountPreflight)) {
    throw new Error(openingPurchase ? "Opening Balance account not found" : "Inventory account not found");
  }

  if (paidAmount > 0 && !paymentAccount) {
    throw new Error("Payment account not found");
  }

  // ATTACHMENT HANDLING

  let attachments = formatPurchaseAttachments(invoice).map((att) => ({
    key: att.key,
    type: att.type || "",
    size: att.size || 0,
    originalName: att.originalName || "",
  }));

  let keepAttachmentKeys = [];

  try {
    keepAttachmentKeys = JSON.parse(req.body.keepAttachmentKeys || "[]");
  } catch (err) {
    keepAttachmentKeys = [];
  }

  const removedAttachments = attachments.filter(
    (att) => !keepAttachmentKeys.includes(att.key),
  );

  attachments = attachments.filter((att) =>
    keepAttachmentKeys.includes(att.key),
  );

  const incomingFiles = req.files || [];
  const staged = corrected
    ? await stagePurchaseFiles(incomingFiles, describePurchaseFiles(incomingFiles), userId)
    : { attachments: await uploadPurchaseFiles(incomingFiles, userId), stageId: null };
  const newAttachments = staged.attachments;

  if (attachments.length + newAttachments.length > 3) {
    for (const att of corrected ? [] : newAttachments) {
      await deletePurchaseAttachment(att);
    }

    return res.status(400).json({
      message: "Maximum 3 attachments allowed",
    });
  }

  attachments = [...attachments, ...newAttachments];

  const attachmentPath = attachments[0]?.key || "";
  const attachmentType = attachments[0]?.type || "";

  // Database replacement is atomic. External attachments are deleted only
  // after this transaction commits successfully.
  await session.withTransaction(async () => {
    await fenceCloudFinancialWrite(userId, "trading.purchase.edit", session);
    const inventoryAccount = await lockPurchaseInventory(userId, session);
    invoice = await PurchaseInvoice.findOne({
      _id: req.params.id, userId, isDeleted: false, updatedAt: originalUpdatedAt,
    }).session(session);
    if (!invoice) throw purchaseError(409, "PURCHASE_CHANGED", "Purchase changed. Reload before editing.");
    if (corrected && await PurchaseReturn.exists({
      originalInvoiceId: invoice._id, createdBy: userId, isDeleted: false,
    }).session(session)) throw purchaseError(409, "PURCHASE_HAS_RETURNS", "Resolve linked returns before editing.");
    if (corrected && (await isPeriodLocked(userId, invoice.invoiceDate, session) ||
        await isPeriodLocked(userId, parsedInvoiceDate, session))) {
      throw purchaseError(403, "PURCHASE_PERIOD_LOCKED", "This accounting period is locked.");
    }
    const oldFilter = purchaseJournalFilter(userId, invoice._id);
    const oldJournals = await JournalEntry.find(oldFilter).select("lines.account").session(session).lean();

    // REMOVE OLD STOCK
    await deleteTransactionsByReference({
      referenceId: invoice._id,
      invoiceModel: "PurchaseInvoice",
      userId,
      session,
    });

    //SOFT DELETE OLD JOURNALS

    await JournalEntry.updateMany(oldFilter, { $set: { isDeleted: true } }, { session });

    // STATUS CALCULATION

    let status = "Unpaid";

    if (Number(verified?.paidAmount ?? paidAmount) >= Number(verified?.grandTotal ?? grandTotal)) {
      status = "Paid";
    } else if (paidAmount > 0) {
      status = "Partial";
    }

    // UPDATE INVOICE

    Object.assign(invoice, {
      billNo,
      invoiceDate: parsedInvoiceDate,
      invoiceTime: resolvedInvoiceTime,
      supplier: supplier?._id || null,
      partyId: party?._id || null,
      supplierName,
      supplierPhone,
      totalAmount,
      discountPercent,
      discountAmount,
      grandTotal,
      paidAmount,
      paymentType,
      status,
      accountId: paidAmount > 0 ? accountId : null,
      attachments,
      attachment: attachmentPath,
      attachmentType,
      items: parsedItems,
      ...verified,
      isOpening: isOpening === true || isOpening === "true",
    });

    await invoice.save({ session });

    //INVENTORY ACCOUNT

    if (!inventoryAccount) {
      throw new Error("Inventory account not found");
    }

    // CREATE JOURNAL ENTRY

    const openingBalanceAccount = await Account.findOne({
      code: "OPENING_BALANCE",
      userId,
    }).session(session);

    const lines =
      isOpening === true || isOpening === "true"
        ? [
            {
              account: openingBalanceAccount._id,
              type: "debit",
              amount: corrected ? invoice.totalAmount : grandTotal,
            },
            {
              account: counterPartyAccountId,
              type: "credit",
              amount: corrected ? invoice.totalAmount : grandTotal,
            },
          ]
        : [
            {
              account: inventoryAccount._id,
              type: "debit",
              amount: corrected ? invoice.totalAmount : grandTotal,
            },
            {
              account: counterPartyAccountId,
              type: "credit",
              amount: corrected ? invoice.totalAmount : grandTotal,
            },
          ];

    const journals = await JournalEntry.create([{
      date: parsedInvoiceDate,
      time: resolvedInvoiceTime || "",
      billNo,
      description: req.body.description || "",
      createdBy: userId,
      sourceType:
        isOpening === true || isOpening === "true"
          ? "opening_purchase_invoice"
          : "purchase_invoice",
      supplierId: supplier?._id || null,
      partyId: party?._id || null,
      invoiceId: invoice._id,
      invoiceModel: "PurchaseInvoice",
      referenceId: invoice._id,
      lines,
      attachmentUrl: attachmentPath,
      attachmentType,
    }], { session });

    //CREATE DISCOUNT ENTRY

    if (invoice.discountAmount > 0) {
      journals.push(await createDiscountEntry({
        userId,
        referenceId: invoice._id,
        billNo: invoice.billNo,

        customerAccountId: counterPartyAccountId,

        discountAmount: invoice.discountAmount,

        description: "Updated Purchase Invoice Discount",

        originModule: "purchase_invoice",

        sourceType: "purchase_discount",

        discountAccountCode: "PURCHASE_DISCOUNT",

        discountAccountName: "purchase discount",

        entryDate: parsedInvoiceDate,

        entryTime: resolvedInvoiceTime || "",

        supplierId: supplier?._id || null,
        partyId: party?._id || null,
        session,
      }));
    }

    // CREATE PAYMENT ENTRY

    if (invoice.paidAmount > 0 && accountId) {
      journals.push(await createPaymentEntry({
        userId,
        referenceId: invoice._id,
        sourceType: "purchase_payment",
        billNo: invoice.billNo,
        accountId,
        counterPartyAccountId,
        amount: invoice.paidAmount,
        paymentType: corrected && paymentType === "bank" ? "online" : paymentType,
        description: `Payment against Purchase Invoice ${invoice.billNo}`,
        entryDate: parsedInvoiceDate,

        entryTime: resolvedInvoiceTime || "",

        supplierId: supplier?._id || null,
        partyId: party?._id || null,
        session,
      }));
    }

    if (!(isOpening === true || isOpening === "true")) {
      await applyPurchaseStockBatch({
        items: parsedItems,
        invoiceId: invoice._id,
        billNo,
        userId,
        updated: true,
        entryDate: parsedInvoiceDate,
        session,
      });
    }

    const accounts = journalAccounts([...oldJournals, ...journals]);
    await recalculateAccountBalances(accounts, session);
    await recordTradingReplicaChange(userId, { accounts, purchases: [invoice._id],
      products: [...invoice.items, ...parsedItems].map(({ productId }) => productId),
      references: invoice.isOpening ? [] : [{ partyId: invoice.supplier, reference: invoice.billNo },
        { partyId: supplier?._id, reference: billNo }] }, session);
    await consumePurchaseFileStage(staged.stageId, userId, session);
  });

  await Promise.allSettled(removedAttachments.map(deletePurchaseAttachment));

  await logActivity({
    req,
    action: "update",
    module: "purchases",
    entityType: "PurchaseInvoice",
    entityId: invoice._id,
    title: `Purchase Invoice ${invoice.billNo}`,
    description: `${invoice.supplierName} کی Purchase Invoice Update کی گئی`,
    billNo: invoice.billNo,
    before: beforeUpdate,
    after: {
      billNo: invoice.billNo,
      invoiceDate: invoice.invoiceDate,
      invoiceTime: invoice.invoiceTime,
      supplier: invoice.supplier,
      partyId: invoice.partyId,
      supplierName: invoice.supplierName,
      supplierPhone: invoice.supplierPhone,
      totalAmount: invoice.totalAmount,
      discountPercent: invoice.discountPercent,
      discountAmount: invoice.discountAmount,
      grandTotal: invoice.grandTotal,
      paidAmount: invoice.paidAmount,
      paymentType: invoice.paymentType,
      status: invoice.status,
      accountId: invoice.accountId,
      itemCount: invoice.items?.length || 0,
      isOpening: invoice.isOpening,
    },
  });

  res.status(200).json({
    success: true,
    message: "Purchase invoice updated successfully.",
    data: invoice,
  });
  } finally {
    await session.endSession();
  }
});

// ✅ Delete invoice
const deletePurchaseInvoice = asyncHandler(async (req, res) => {
  const userId = req.user?.id || req.userId;

  const invoice = await PurchaseInvoice.findOne({
    _id: req.params.id,
    userId,
    isDeleted: false,
  });

  if (!invoice) {
    res.status(404);
    throw new Error("Invoice not found");
  }

  const beforeDelete = {
    billNo: invoice.billNo,
    invoiceDate: invoice.invoiceDate,
    invoiceTime: invoice.invoiceTime,
    supplier: invoice.supplier,
    partyId: invoice.partyId,
    supplierName: invoice.supplierName,
    supplierPhone: invoice.supplierPhone,
    totalAmount: invoice.totalAmount,
    discountPercent: invoice.discountPercent,
    discountAmount: invoice.discountAmount,
    grandTotal: invoice.grandTotal,
    paidAmount: invoice.paidAmount,
    paymentType: invoice.paymentType,
    status: invoice.status,
    accountId: invoice.accountId,
    itemCount: invoice.items?.length || 0,
    isOpening: invoice.isOpening,
  };

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await fenceCloudFinancialWrite(userId, "trading.purchase.delete", session);
      await lockPurchaseInventory(userId, session);
      const current = await PurchaseInvoice.findOne({
        _id: invoice._id, userId, isDeleted: false, updatedAt: invoice.updatedAt,
      }).session(session);
      if (!current) throw purchaseError(409, "PURCHASE_CHANGED", "Purchase changed. Reload before deleting.");
      if (current.accountingRuleVersion === PURCHASE_RULE) {
        if (await PurchaseReturn.exists({
          originalInvoiceId: current._id, createdBy: userId, isDeleted: false,
        }).session(session)) throw purchaseError(409, "PURCHASE_HAS_RETURNS", "Resolve linked returns before deleting.");
        if (await isPeriodLocked(userId, current.invoiceDate, session)) {
          throw purchaseError(403, "PURCHASE_PERIOD_LOCKED", "This accounting period is locked.");
        }
      }
      const filter = purchaseJournalFilter(userId, current._id);
      const journals = await JournalEntry.find(filter).select("lines.account").session(session).lean();
      await deleteTransactionsByReference({
        referenceId: current._id, invoiceModel: "PurchaseInvoice", userId, session,
      });
      await JournalEntry.updateMany(filter, { $set: { isDeleted: true } }, { session });
      current.isDeleted = true;
      await current.save({ session });
      const accounts = journalAccounts(journals);
      await recalculateAccountBalances(accounts, session);
      await recordTradingReplicaChange(userId, { accounts, purchases: [current._id],
        products: current.items.map(({ productId }) => productId),
        references: current.isOpening ? [] : [{ partyId: current.supplier, reference: current.billNo }] }, session);
    });
  } finally {
    await session.endSession();
  }

  await Promise.allSettled(formatPurchaseAttachments(invoice).map(deletePurchaseAttachment));

  await logActivity({
    req,
    action: "delete",
    module: "purchases",
    entityType: "PurchaseInvoice",
    entityId: invoice._id,
    title: `Purchase Invoice ${invoice.billNo}`,
    description: `${invoice.supplierName} کی Purchase Invoice Delete کی گئی`,
    billNo: invoice.billNo,
    before: beforeDelete,
    after: {
      isDeleted: true,
    },
  });

  res.status(200).json({
    success: true,
    message: "Purchase invoice and related records deleted.",
  });
});

// ✅ Get Purchase Invoices - Pagination + Filters + Total Purchases
const getAllPurchaseInvoices = asyncHandler(async (req, res) => {
  const userId = req.user?.id || req.userId;

  // Pagination
  const page = Math.max(parseInt(req.query.page || "1", 10), 1);

  const requestedLimit = parseInt(req.query.limit || "50", 10);

  const limit = Math.min(Math.max(requestedLimit, 1), 100);

  const skip = (page - 1) * limit;

  // Filters
  const search = (req.query.search || "").trim();
  const status = (req.query.status || "").trim();

  const dateFilter = (req.query.dateFilter || "").trim();
  const fromDate = (req.query.fromDate || "").trim();
  const toDate = (req.query.toDate || "").trim();

  const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Active suppliers + parties
  const [activeSuppliers, activeParties] = await Promise.all([
    Supplier.find({
      userId,
      isDeleted: false,
    })
      .select("_id")
      .lean(),

    Party.find({
      userId,
      isDeleted: false,
      isActive: true,
    })
      .select("_id")
      .lean(),
  ]);

  const activeSupplierIds = activeSuppliers.map((supplier) => supplier._id);

  const activePartyIds = activeParties.map((party) => party._id);

  // Main filter
  const filter = {
    userId,
    isDeleted: false,

    $and: [
      {
        $or: [
          { supplier: { $in: activeSupplierIds } },
          { partyId: { $in: activePartyIds } },
        ],
      },
    ],
  };

  // Status filter
  if (status) {
    filter.status = status;
  }

  // Search filter
  if (safeSearch) {
    filter.$and.push({
      $or: [
        {
          billNo: {
            $regex: safeSearch,
            $options: "i",
          },
        },
        { internalDocumentNumber: { $regex: safeSearch, $options: "i" } },
        {
          supplierName: {
            $regex: safeSearch,
            $options: "i",
          },
        },
        {
          supplierPhone: {
            $regex: safeSearch,
            $options: "i",
          },
        },
      ],
    });
  }

  const businessInvoiceDateFilter = buildBusinessPresetDateRange({
    dateFilter,
    fromDate,
    toDate,
    field: "invoiceDate",
  }).invoiceDate;

  if (businessInvoiceDateFilter) {
    filter.invoiceDate = businessInvoiceDateFilter;
  }

  // =========================
  // LIST + COUNT + TOTAL
  // =========================

  const [invoices, totalInvoices, purchaseSummary] = await Promise.all([
    PurchaseInvoice.find(filter)
      .select(
        [
          "billNo",
          "internalDocumentNumber",
          "invoiceDate",
          "supplier",
          "partyId",
          "supplierName",
          "supplierPhone",
          "totalAmount",
          "grandTotal",
          "paidAmount",
          "status",
          "paymentType",
          "isOpening",
          "createdAt",
        ].join(" "),
      )
      .sort({
        invoiceDate: -1,
        createdAt: -1,
        _id: -1,
      })
      .skip(skip)
      .limit(limit)
      .lean(),

    PurchaseInvoice.countDocuments(filter),

    PurchaseInvoice.aggregate([
      {
        $match: {
          ...filter,

          // ✅ Opening Purchase کو Total Purchases میں شامل نہ کریں
          isOpening: { $ne: true },
        },
      },

      {
        $group: {
          _id: null,

          totalPurchases: {
            $sum: {
              $ifNull: [
                "$grandTotal",
                {
                  $ifNull: ["$totalAmount", 0],
                },
              ],
            },
          },
        },
      },
    ]),
  ]);

  const totalPurchases =
    purchaseSummary.length > 0
      ? Number(purchaseSummary[0].totalPurchases || 0)
      : 0;

  const totalPages = Math.max(Math.ceil(totalInvoices / limit), 1);

  return res.status(200).json({
    invoices,

    summary: {
      totalPurchases,
    },

    pagination: {
      page,
      limit,
      totalInvoices,
      totalPages,
      hasPreviousPage: page > 1,
      hasNextPage: page < totalPages,
    },
  });
});
// ✅ SEARCH Purchase Invoices
const searchPurchaseInvoices = asyncHandler(async (req, res) => {
  const userId = req.user?.id || req.userId;
  const queryText = String(req.query.query || "").trim();

  if (!queryText) {
    return res.status(400).json({
      message: "Search query required",
    });
  }

  const requestedLimit = Number.parseInt(req.query.limit || "25", 10);

  const limit = Math.min(
    Math.max(Number.isFinite(requestedLimit) ? requestedLimit : 25, 1),
    50,
  );

  const escapeRegex = (value) =>
    String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const conditions = [];

  const matcher =
    /(billNo|internalDocumentNumber|supplierName|supplierPhone|startDate|endDate):(.+?)(?=\s+(?:billNo|internalDocumentNumber|supplierName|supplierPhone|startDate|endDate):|$)/g;

  let match;

  while ((match = matcher.exec(queryText)) !== null) {
    const key = match[1];
    const value = String(match[2] || "").trim();

    if (!value) continue;

    if (key === "billNo" || key === "internalDocumentNumber") {
      conditions.push({
        [key]: {
          $regex: escapeRegex(value),
          $options: "i",
        },
      });
    }

    if (key === "supplierName") {
      conditions.push({
        supplierName: {
          $regex: escapeRegex(value),
          $options: "i",
        },
      });
    }

    if (key === "supplierPhone") {
      conditions.push({
        supplierPhone: {
          $regex: escapeRegex(value),
          $options: "i",
        },
      });
    }

    if (key === "startDate") {
      conditions.push(buildBusinessDateRange({ startDate: value, field: "invoiceDate" }));
    }

    if (key === "endDate") {
      conditions.push(buildBusinessDateRange({ endDate: value, field: "invoiceDate" }));
    }
  }

  if (conditions.length === 0) {
    return res.status(400).json({
      message: "Invalid search query",
    });
  }

  const [activeSupplierIds, activePartyIds] = await Promise.all([
    Supplier.distinct("_id", {
      userId,
      isDeleted: false,
    }),

    Party.distinct("_id", {
      userId,
      isDeleted: false,
      isActive: true,
    }),
  ]);

  const invoices = await PurchaseInvoice.find({
    userId,
    isDeleted: false,

    $or: [
      {
        supplier: {
          $in: activeSupplierIds,
        },
      },
      {
        partyId: {
          $in: activePartyIds,
        },
      },
    ],

    $and: conditions,
  })
    .select(
      [
        "billNo",
        "internalDocumentNumber",
        "invoiceDate",
        "invoiceTime",
        "supplier",
        "partyId",
        "supplierName",
        "supplierPhone",
        "items",
        "totalAmount",
        "discountPercent",
        "discountAmount",
        "grandTotal",
        "paidAmount",
        "paymentType",
        "accountId",
        "attachments",
        "attachment",
        "attachmentType",
        "isOpening",
        "accountingRuleVersion",
        "createdAt",
      ].join(" "),
    )
    .populate({
      path: "items.productId",
      select: "name description salePrice unitCost",
    })
    .sort({
      invoiceDate: -1,
      createdAt: -1,
      _id: -1,
    })
    .limit(limit)
    .lean();

  const formatted = invoices.map((invoice) => {
    const attachments = formatPurchaseAttachments(invoice);

    return {
      ...invoice,
      attachments,
      attachmentFullUrl: attachments[0]?.fullUrl || "",
    };
  });

  return res.status(200).json(formatted);
});

const getItemPurchaseHistory = asyncHandler(async (req, res) => {
  const mongoose = require("mongoose");

  const userId = req.user?.id || req.userId;
  const { productId } = req.params;

  // ✅ Optional filters
  const supplierId = String(req.query.supplierId || "").trim();
  const partyId = String(req.query.partyId || "").trim();

  if (!productId) {
    return res.status(400).json({
      message: "Product ID required",
    });
  }

  // ✅ Invalid Product ID سے server error روکیں
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    return res.status(400).json({
      message: "Invalid Product ID",
    });
  }

  // ✅ Invalid User ID سے server error روکیں
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({
      message: "Invalid User ID",
    });
  }

  // ✅ اگر Supplier ID بھیجی گئی ہو تو اسے validate کریں
  if (supplierId && !mongoose.Types.ObjectId.isValid(supplierId)) {
    return res.status(400).json({
      message: "Invalid Supplier ID",
    });
  }

  // ✅ اگر Party ID بھیجی گئی ہو تو اسے validate کریں
  if (partyId && !mongoose.Types.ObjectId.isValid(partyId)) {
    return res.status(400).json({
      message: "Invalid Party ID",
    });
  }

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const productObjectId = new mongoose.Types.ObjectId(productId);

  const invoiceMatch = {
    userId: userObjectId,
    isDeleted: false,
    isOpening: { $ne: true },
    "items.productId": productObjectId,
  };

  if (supplierId) {
    invoiceMatch.supplier = new mongoose.Types.ObjectId(supplierId);
  }

  if (partyId) {
    invoiceMatch.partyId = new mongoose.Types.ObjectId(partyId);
  }

  const records = await PurchaseInvoice.aggregate([
    {
      $match: invoiceMatch,
    },

    {
      $unwind: "$items",
    },

    {
      $match: {
        "items.productId": productObjectId,
      },
    },

    {
      $project: {
        _id: 1,
        supplierName: 1,
        supplier: 1,
        partyId: 1,
        billNo: 1,
        invoiceDate: 1,
        invoiceTime: 1,
        price: "$items.price",
        quantity: "$items.quantity",
        total: "$items.total",
      },
    },

    {
      $sort: {
        invoiceDate: -1,
        _id: -1,
      },
    },

    {
      $limit: 5,
    },
  ]);

  return res.status(200).json(records);
});
module.exports = {
  addPurchaseInvoice,
  getPurchaseCreateReceipt,
  getAllPurchaseInvoices,
  getPurchaseInvoiceById,
  updatePurchaseInvoice,
  deletePurchaseInvoice,
  searchPurchaseInvoices,
  getItemPurchaseHistory,
  getPurchaseInvoiceFormOptions,
};
