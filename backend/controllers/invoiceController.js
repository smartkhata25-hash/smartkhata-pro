const { readBookNumber } = require("../services/billBook");
const mongoose = require("mongoose");
const Customer = require("../models/Customer");
const Party = require("../models/Party");
const Invoice = require("../models/Invoice");
const Account = require("../models/Account");

const Product = require("../models/Product");
const JournalEntry = require("../models/JournalEntry");
const {
  uploadFile,
  deleteFile,
  getFileUrl,
} = require("../services/r2FileService");
const { recalculateAccountBalances } = require("../utils/accountHelper");
const { recordTradingReplicaChange } = require("../services/tradingReplicaJournal");
const { getCustomerBalanceFromJournal } = require("../utils/balanceHelper");
const {
  createPaymentEntry,
  createDiscountEntry,
} = require("../utils/paymentService");
const { nextTradingInvoiceCounter } = require("../services/tradingInvoiceCounter");
const Counter = require("../models/Counter");
const {
  createInventoryEntry,
  deleteTransactionsByReference,
} = require("../utils/stockHelper");
const { logActivity } = require("../utils/activityLogger");
const { fenceCloudFinancialWrite } = require("../services/financialFence");
const { isPeriodLocked } = require("../utils/periodLockHelper");
const { SALE_RULE, saleLine, calculateSaleTotals, sourceLines } = require("../services/tradingPostingRules");
const { roundMoney } = require("../utils/money");
const {
  BUSINESS_TIME_ZONE,
  buildBusinessDateRange,
  buildBusinessPresetDateRange,
  parseBusinessDateTime,
  startOfBusinessDay,
} = require("../utils/businessDate");

function formatAttachments(invoice) {
  if (invoice.attachments?.length > 0) {
    return invoice.attachments.map((a) => ({
      ...a,
      fullUrl: getFileUrl(a.key),
    }));
  }

  if (invoice.attachmentUrl) {
    return [
      {
        key: invoice.attachmentUrl,
        type: invoice.attachmentType || "",
        size: invoice.attachmentSize || 0,
        originalName: invoice.attachmentOriginalName || "",
        fullUrl: getFileUrl(invoice.attachmentUrl),
      },
    ];
  }

  return [];
}

async function uploadInvoiceFiles(files, userId) {
  const uploadedAttachments = [];

  if (!files || files.length === 0) return uploadedAttachments;

  if (files.length > 3) {
    throw new Error("Maximum 3 attachments allowed");
  }

  for (const file of files) {
    const uploadedFile = await uploadFile({
      buffer: file.buffer,
      userId,
      moduleName: "invoices",
      originalName: file.originalname,
      mimeType: file.mimetype,
    });

    uploadedAttachments.push({
      key: uploadedFile.key,
      type: uploadedFile.mimeType,
      size: uploadedFile.size,
      originalName: uploadedFile.originalName,
    });
  }

  return uploadedAttachments;
}

exports.createInvoice = async (req, res) => {
  const session = await mongoose.startSession();

  let uploadedAttachments = [];
  let savedInvoice = null;
  let creditLimitExceeded = false;

  try {
    const rawUserId = req.user?.id || req.userId;

    if (!rawUserId || !mongoose.Types.ObjectId.isValid(rawUserId)) {
      return res.status(401).json({
        message: "Invalid or missing user.",
      });
    }

    const userId = new mongoose.Types.ObjectId(rawUserId);
    const external = readBookNumber(req);
    if (!external) return res.status(400).json({ code: "invalidBookNo" });

    const {
      customerName,
      customerPhone,
      customerId,
      by,
      invoiceDate,
      invoiceTime,
      dueDate,
      totalAmount,
      subTotal,
      discountAmount,
      paidAmount,
      notes,
      paymentType,
      accountId,
      isOpening,
      partyId,
    } = req.body;

    const openingInvoice = isOpening === true || isOpening === "true";

    const numericTotalAmount = Number(totalAmount || 0);
    const numericSubTotal = Number(subTotal || totalAmount || 0);
    const numericDiscountAmount = Number(discountAmount || 0);
    const numericPaidAmount = Number(paidAmount || 0);

    if (!Number.isFinite(numericTotalAmount) || numericTotalAmount < 0) {
      return res.status(400).json({
        message: "Invalid invoice total amount.",
      });
    }

    if (!Number.isFinite(numericSubTotal) || numericSubTotal < 0) {
      return res.status(400).json({
        message: "Invalid invoice subtotal.",
      });
    }

    if (!Number.isFinite(numericDiscountAmount) || numericDiscountAmount < 0) {
      return res.status(400).json({
        message: "Invalid discount amount.",
      });
    }

    if (!Number.isFinite(numericPaidAmount) || numericPaidAmount < 0) {
      return res.status(400).json({
        message: "Invalid paid amount.",
      });
    }

    if (!customerName?.trim()) {
      return res.status(400).json({
        message: "Customer name is required.",
      });
    }

    let parsedInvoiceDate;

    try {
      parsedInvoiceDate = parseBusinessDateTime(invoiceDate, invoiceTime, {
        defaultTime: "00:00",
        label: "invoice date",
      });
    } catch (error) {
      return res.status(400).json({
        message: "Invalid invoice date.",
      });
    }

    let items = [];

    try {
      items =
        typeof req.body.items === "string"
          ? JSON.parse(req.body.items)
          : req.body.items;
    } catch (err) {
      return res.status(400).json({
        message: "Invalid invoice items.",
      });
    }

    if (!Array.isArray(items)) {
      items = [];
    }

    if (!openingInvoice && items.length === 0) {
      return res.status(400).json({
        message: "Invoice items are required.",
      });
    }

    if (numericPaidAmount > 0) {
      if (!accountId || !mongoose.Types.ObjectId.isValid(accountId)) {
        return res.status(400).json({
          message: "Valid payment account is required for paid invoices.",
        });
      }

      const paymentAccount = await Account.findOne({
        _id: accountId,
        userId,
      }).lean();

      if (!paymentAccount) {
        return res.status(400).json({
          message: "Payment account not found.",
        });
      }
    }

    let customer = null;
    let party = null;
    let counterPartyAccountId = null;

    if (partyId) {
      if (!mongoose.Types.ObjectId.isValid(partyId)) {
        return res.status(400).json({
          message: "Invalid party.",
        });
      }

      party = await Party.findOne({
        _id: partyId,
        userId,
        isDeleted: false,
        isActive: true,
      });

      if (!party || !party.account) {
        return res.status(404).json({
          message: "Party or party account not found.",
        });
      }

      counterPartyAccountId = party.account;
    } else {
      if (customerId && mongoose.Types.ObjectId.isValid(customerId)) {
        customer = await Customer.findOne({
          _id: customerId,
          createdBy: userId,
        });
      }

      if (!customer) {
        customer = await Customer.findOne({
          name: customerName.trim(),
          createdBy: userId,
        });
      }

      if (!customer || !customer.account) {
        return res.status(404).json({
          message: "Customer or customer account not found.",
        });
      }

      counterPartyAccountId = customer.account;
    }

    if (!openingInvoice && customer?.creditLimit > 0) {
      const currentBalance = await getCustomerBalanceFromJournal(
        customer._id,
        userId,
      );

      if (
        Number(currentBalance || 0) + numericTotalAmount >
        Number(customer.creditLimit)
      ) {
        creditLimitExceeded = true;
      }
    }

    const snapshotItems = [];

    if (!openingInvoice) {
      const productIds = [];

      for (const item of items) {
        if (
          !item?.productId ||
          !mongoose.Types.ObjectId.isValid(item.productId)
        ) {
          return res.status(400).json({
            message: "Invalid product in invoice.",
          });
        }

        const quantity = Number(item.quantity || 0);
        const salePrice = Number(item.price || 0);

        if (
          !Number.isFinite(quantity) ||
          quantity <= 0 ||
          !Number.isFinite(salePrice) ||
          salePrice <= 0
        ) {
          return res.status(400).json({
            message: "Invalid product quantity or price.",
          });
        }

        productIds.push(new mongoose.Types.ObjectId(item.productId));
      }

      const products = await Product.find({
        _id: { $in: productIds },
        isDeleted: { $ne: true },
      }).lean();

      const productMap = new Map(
        products.map((product) => [String(product._id), product]),
      );

      for (const item of items) {
        const product = productMap.get(String(item.productId));

        if (!product) {
          return res.status(404).json({
            message: "Invoice product not found.",
          });
        }

        const productOwner =
          product.userId || product.createdBy || product.ownerId || null;

        if (productOwner && productOwner.toString() !== userId.toString()) {
          return res.status(403).json({
            message: "Invalid product ownership.",
          });
        }

        snapshotItems.push(saleLine(item, product));
      }
    }

    uploadedAttachments = await uploadInvoiceFiles(req.files, userId);

    await session.withTransaction(async () => {
      await fenceCloudFinancialWrite(userId, "trading.sale.create", session);
      if (await isPeriodLocked(userId, parsedInvoiceDate, session)) {
        throw Object.assign(new Error("This accounting period is locked."), { statusCode: 403, code: "PERIOD_LOCKED" });
      }
      if (!await Account.exists({ _id: counterPartyAccountId, userId }).session(session) ||
          (numericPaidAmount > 0 && !await Account.exists({ _id: accountId, userId }).session(session))) {
        throw Object.assign(new Error("A posting account is unavailable."), { statusCode: 409, code: "SALE_ACCOUNT_UNAVAILABLE" });
      }
      const productIds = snapshotItems.map(({ productId }) => productId);
      let postingItems = snapshotItems;
      if (productIds.length) {
        const filter = { _id: { $in: productIds }, isDeleted: { $ne: true } };
        await Product.updateMany({ ...filter, userId }, { $inc: { saleCreateRevision: 1 } }, { session, strict: false });
        const currentProducts = await Product.find(filter).session(session).lean();
        const current = new Map(currentProducts.map((row) => [String(row._id), row]));
        postingItems = snapshotItems.map((item) => {
          const product = current.get(item.productId);
          const owner = product && (product.userId || product.createdBy || product.ownerId);
          if (!product || (owner && String(owner) !== String(userId))) {
            throw Object.assign(new Error("A product changed or is unavailable."), { statusCode: 409, code: "SALE_PRODUCT_UNAVAILABLE" });
          }
          return saleLine(item, product);
        });
      }
      const totals = openingInvoice ? { net: numericTotalAmount, gross: numericSubTotal, discount: numericDiscountAmount, paid: numericPaidAmount, cogs: 0 } :
        calculateSaleTotals(postingItems, { discountAmount: numericDiscountAmount, paidAmount: numericPaidAmount }, { allowAdvance: true });
      if (!openingInvoice && (totals.net !== roundMoney(numericTotalAmount) || totals.gross !== roundMoney(numericSubTotal))) {
        throw Object.assign(new Error("Sale totals do not match the items and discount."), { statusCode: 400, code: "SALE_TOTALS" });
      }
      const billNo = (await nextTradingInvoiceCounter(userId, "sale_invoice", session)).toString();

      let status = "Unpaid";

      if (totals.paid >= totals.net) {
        status = "Paid";
      } else if (totals.paid > 0) {
        status = "Partial";
      }

      let incomeAccount = null;
      let finalInventoryAccount = null;
      let finalCogsAccount = null;
      let openingBalanceAccount = null;

      if (openingInvoice) {
        openingBalanceAccount = await Account.findOne({
          code: "OPENING_BALANCE",
          userId,
        }).session(session);

        if (!openingBalanceAccount) {
          throw new Error(
            "Opening Balance account not found. Please repair base accounts.",
          );
        }
      } else {
        incomeAccount = await Account.findOne({
          name: "sales",
          type: "Income",
          userId,
        }).session(session);

        if (!incomeAccount) {
          const createdIncomeAccounts = await Account.create(
            [
              {
                userId,
                name: "sales",
                type: "Income",
                normalBalance: "credit",
                code: "INC-SALES",
                balance: 0,
                openingBalance: 0,
                category: "other",
              },
            ],
            { session },
          );

          incomeAccount = createdIncomeAccounts[0];
        }

        finalInventoryAccount = await Account.findOne({
          code: "INVENTORY",
          userId,
        }).session(session);

        if (!finalInventoryAccount) {
          const createdInventoryAccounts = await Account.create(
            [
              {
                userId,
                name: "inventory",
                type: "Asset",
                normalBalance: "debit",
                category: "other",
                code: "INVENTORY",
                isSystem: true,
              },
            ],
            { session },
          );

          finalInventoryAccount = createdInventoryAccounts[0];
        }

        finalCogsAccount = await Account.findOne({
          code: "COGS",
          userId,
        }).session(session);

        if (!finalCogsAccount) {
          const createdCogsAccounts = await Account.create(
            [
              {
                userId,
                name: "cogs",
                type: "Expense",
                normalBalance: "debit",
                category: "other",
                code: "COGS",
                isSystem: true,
              },
            ],
            { session },
          );

          finalCogsAccount = createdCogsAccounts[0];
        }
      }

      const invoice = new Invoice({
        billNo,
        ...(!openingInvoice ? external : {}),
        customerName: customerName.trim(),
        accountingRuleVersion: openingInvoice ? undefined : SALE_RULE,
        customerPhone,
        by,
        invoiceDate: parsedInvoiceDate,
        invoiceTime,
        dueDate,

        items: postingItems,

        totalAmount: totals.net,
        subTotal: totals.gross,
        discountAmount: totals.discount,
        paidAmount: totals.paid,

        status,
        notes,
        paymentType: numericPaidAmount > 0 ? paymentType : "credit",

        accountId: numericPaidAmount > 0 ? accountId : null,

        isOpening: openingInvoice,

        createdBy: userId,

        customerId: customer?._id || null,
        partyId: party?._id || null,

        attachments: uploadedAttachments,

        attachmentUrl: uploadedAttachments[0]?.key || "",
        attachmentType: uploadedAttachments[0]?.type || "",
        attachmentSize: uploadedAttachments[0]?.size || 0,
        attachmentOriginalName: uploadedAttachments[0]?.originalName || "",
      });

      savedInvoice = await invoice.save({ session });

      /*
       * STOCK
       */
      if (!openingInvoice) {
        for (const item of postingItems) {
          await createInventoryEntry({
            productId: item.productId,
            type: "OUT",
            quantity: item.quantity,
            note: `Sale Invoice #${billNo}`,
            invoiceId: savedInvoice._id,
            invoiceModel: "Invoice",
            userId,
            rate: Number(item.costPrice || 0),
            date: parsedInvoiceDate,

            session,
          });
        }
      }

      const invoiceDateTime = parsedInvoiceDate;

      const journalLines = openingInvoice
        ? [
            {
              account: new mongoose.Types.ObjectId(counterPartyAccountId),
              type: "debit",
              amount: numericTotalAmount,
            },
            {
              account: new mongoose.Types.ObjectId(openingBalanceAccount._id),
              type: "credit",
              amount: numericTotalAmount,
            },
          ]
        : sourceLines({ purchase: false, partyAccount: counterPartyAccountId, inventoryAccount: finalInventoryAccount._id,
          salesAccount: incomeAccount._id, cogsAccount: finalCogsAccount._id, gross: totals.gross, cogs: totals.cogs });

      const journal = new JournalEntry({
        date: invoiceDateTime,
        time: invoiceTime || "",

        description:
          numericDiscountAmount > 0
            ? `${notes || "Sale Invoice"} (Disc: ${numericDiscountAmount})`
            : notes || "Sale Invoice",

        sourceType: openingInvoice ? "opening_sale_invoice" : "sale_invoice",

        originModule: "sale_invoice",

        referenceId: savedInvoice._id,
        invoiceId: savedInvoice._id,
        billNo,

        createdBy: userId,

        customerId: customer?._id || null,
        partyId: party?._id || null,

        attachmentUrl: savedInvoice.attachmentUrl || "",
        attachmentType: savedInvoice.attachmentType || "",

        lines: journalLines,
      });

      await journal.save({ session });

      savedInvoice.journalEntryId = journal._id;
      await savedInvoice.save({ session });
      const posted = [journal];

      if (!openingInvoice && totals.discount > 0) {
        posted.push(await createDiscountEntry({
          userId,
          referenceId: savedInvoice._id,
          billNo: savedInvoice.billNo,
          customerAccountId: counterPartyAccountId,
          discountAmount: totals.discount,
          description: "Sale Invoice Discount",
          originModule: "sale_invoice",
          customerId: customer?._id || null,
          partyId: party?._id || null,
          entryDate: invoiceDateTime,
          entryTime: invoiceTime || "",

          session,
        }));
      }

      if (!openingInvoice && totals.paid > 0) {
        posted.push(await createPaymentEntry({
          userId,
          referenceId: savedInvoice._id,
          sourceType: "receive_payment",
          originModule: "sale_invoice",
          billNo: savedInvoice.billNo,
          accountId,
          counterPartyAccountId,
          amount: totals.paid,
          paymentType,
          description: "Sale Invoice Payment",
          customerId: customer?._id || null,
          partyId: party?._id || null,
          entryDate: invoiceDateTime,
          entryTime: invoiceTime || "",

          session,
        }));
      }
      const accounts = posted.flatMap((entry) => entry.lines.map((line) => line.account));
      await recalculateAccountBalances(accounts, session);
      await recordTradingReplicaChange(userId, { products: savedInvoice.items.map(({ productId }) => productId),
        accounts, sales: [savedInvoice._id], saleCounter: true }, session);
    });

    try {
      await logActivity({
        req,
        action: "create",
        module: "sales",
        entityType: "Invoice",
        entityId: savedInvoice._id,
        title: `Sale Invoice ${savedInvoice.billNo}`,
        description: `${savedInvoice.customerName} کی Sale Invoice بنائی گئی`,
        billNo: savedInvoice.billNo,

        after: {
          customerName: savedInvoice.customerName,
          customerPhone: savedInvoice.customerPhone,
          invoiceDate: savedInvoice.invoiceDate,
          totalAmount: savedInvoice.totalAmount,
          paidAmount: savedInvoice.paidAmount,
          status: savedInvoice.status,
          itemCount: savedInvoice.items?.length || 0,
          isOpening: savedInvoice.isOpening,
        },
      });
    } catch (logError) {
      console.error("Activity log failed:", logError.message);
    }

    return res.status(201).json({
      invoice: savedInvoice,
      creditLimitExceeded,
    });
  } catch (error) {
    if (uploadedAttachments.length > 0) {
      for (const attachment of uploadedAttachments) {
        try {
          if (attachment.key) {
            await deleteFile(attachment.key);
          }
        } catch (cleanupError) {
          console.error("Attachment cleanup failed:", cleanupError.message);
        }
      }
    }

    if (["AUTHORITY_CONFLICT", "PERIOD_LOCKED", "SALE_ACCOUNT_UNAVAILABLE", "SALE_PRODUCT_UNAVAILABLE", "SALE_TOTALS", "FINANCIAL_INVARIANT"].includes(error.code)) {
      return res.status(error.statusCode).json({ code: error.code, message: error.message });
    }
    if (error?.code === 11000) {
      return res.status(400).json({
        message: "Bill number already exists.",
      });
    }

    console.error("Invoice save error:", error);

    return res.status(500).json({
      message: "Invoice creation failed",
      error: error.message,
    });
  } finally {
    await session.endSession();
  }
};

// ✅ Get Invoices - Pagination + Filters + Total Sales
exports.getInvoices = async (req, res) => {
  try {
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

    // Active Customers + Parties
    const [activeCustomers, activeParties] = await Promise.all([
      Customer.find({
        createdBy: userId,
        isActive: true,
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

    const activeCustomerIds = activeCustomers.map((customer) => customer._id);

    const activePartyIds = activeParties.map((party) => party._id);

    // Main filter
    const filter = {
      createdBy: userId,
      isDeleted: { $ne: true },

      $and: [
        {
          $or: [
            { customerId: { $in: activeCustomerIds } },
            { partyId: { $in: activePartyIds } },
          ],
        },
      ],
    };

    // Status Filter
    if (status) {
      filter.status = status;
    }

    // Search Filter
    if (safeSearch) {
      filter.$and.push({
        $or: [
          ...(req.user?.billBookEnabled ? [{ billBookNo: { $regex: safeSearch, $options: "i" } }] : []),
          {
            billNo: {
              $regex: safeSearch,
              $options: "i",
            },
          },
          {
            customerName: {
              $regex: safeSearch,
              $options: "i",
            },
          },
          {
            customerPhone: {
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

    const [invoices, totalInvoices, salesSummary] = await Promise.all([
      Invoice.find(filter)
        .select(
          [
            "billNo",
            ...(req.user?.billBookEnabled ? ["billBookNo"] : []),
            "invoiceDate",
            "customerName",
            "customerPhone",
            "customerId",
            "partyId",
            "totalAmount",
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

      Invoice.countDocuments(filter),

      Invoice.aggregate([
        {
          $match: {
            ...filter,
            isOpening: { $ne: true },
          },
        },
        {
          $group: {
            _id: null,
            totalSales: {
              $sum: {
                $ifNull: ["$totalAmount", 0],
              },
            },
          },
        },
      ]),
    ]);

    const totalSales =
      salesSummary.length > 0 ? Number(salesSummary[0].totalSales || 0) : 0;

    const totalPages = Math.max(Math.ceil(totalInvoices / limit), 1);

    return res.json({
      invoices,

      summary: {
        totalSales,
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
  } catch (error) {
    console.error("Failed to fetch invoices:", error);

    return res.status(500).json({
      message: "Failed to fetch invoices",
      error: error.message,
    });
  }
};

// ✅ Get Single Invoice
exports.getInvoiceById = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;

    const invoice = await Invoice.findOne({
      _id: req.params.id,
      createdBy: userId,
      isDeleted: { $ne: true },
    })
      .select(req.user?.billBookEnabled ? "" : "-billBookNo")
      .populate({
        path: "items.productId",
        select: "name description uom unit unitCost salePrice",
      })
      .lean();

    if (!invoice) {
      return res.status(404).json({
        message: "Invoice not found",
      });
    }

    const attachments = formatAttachments(invoice);

    return res.json({
      ...invoice,
      attachments,
      attachmentFullUrl: attachments[0]?.fullUrl || "",
    });
  } catch (error) {
    console.error("Get Invoice By ID Error:", error);

    return res.status(500).json({
      message: "Error fetching invoice",
      error: error.message,
    });
  }
};

exports.deleteInvoice = async (req, res) => {
  const session = await mongoose.startSession();

  let deletedInvoice = null;
  let attachmentsToDelete = [];
  const accountsToRecalculate = new Set();

  try {
    const rawUserId = req.user?.id || req.userId;

    if (!rawUserId || !mongoose.Types.ObjectId.isValid(rawUserId)) {
      return res.status(401).json({
        message: "Invalid or missing user.",
      });
    }

    const userId = new mongoose.Types.ObjectId(rawUserId);

    const invoice = await Invoice.findOne({
      _id: req.params.id,
      createdBy: userId,
      isDeleted: { $ne: true },
    });

    if (!invoice) {
      return res.status(404).json({
        message: "Invoice not found",
      });
    }

    const beforeDelete = {
      customerName: invoice.customerName,
      customerPhone: invoice.customerPhone,
      invoiceDate: invoice.invoiceDate,
      totalAmount: invoice.totalAmount,
      paidAmount: invoice.paidAmount,
      status: invoice.status,
      itemCount: invoice.items?.length || 0,
      isOpening: invoice.isOpening,
    };

    attachmentsToDelete = formatAttachments(invoice);

    await session.withTransaction(async () => {
      await fenceCloudFinancialWrite(userId, "trading.sale.delete", session);
      accountsToRecalculate.clear();
      const currentInvoice = await Invoice.findOne({
        _id: req.params.id,
        createdBy: userId,
        isDeleted: { $ne: true },
      }).session(session);

      if (!currentInvoice) {
        throw new Error("Invoice not found.");
      }

      const journalEntries = await JournalEntry.find({
        createdBy: userId,
        $or: [
          { referenceId: currentInvoice._id },
          { invoiceId: currentInvoice._id },
        ],
        isDeleted: { $ne: true },
      }).session(session);

      for (const entry of journalEntries) {
        for (const line of entry.lines || []) {
          if (line.account) {
            accountsToRecalculate.add(line.account.toString());
          }
        }
      }

      if (currentInvoice.accountId) {
        accountsToRecalculate.add(currentInvoice.accountId.toString());
      }

      if (!currentInvoice.isOpening) {
        await deleteTransactionsByReference({
          referenceId: currentInvoice._id,
          invoiceModel: "Invoice",
          userId,
          session,
        });
      }

      await JournalEntry.updateMany(
        {
          createdBy: userId,
          $or: [
            { referenceId: currentInvoice._id },
            { invoiceId: currentInvoice._id },
          ],
          isDeleted: { $ne: true },
        },
        {
          $set: {
            isDeleted: true,
          },
        },
        { session },
      );

      currentInvoice.isDeleted = true;

      await currentInvoice.save({ session });
      await recalculateAccountBalances([...accountsToRecalculate], session);
      await recordTradingReplicaChange(userId, { products: currentInvoice.items.map(({ productId }) => productId),
        accounts: [...accountsToRecalculate], sales: [currentInvoice._id] }, session);

      deletedInvoice = currentInvoice;
    });

    /*
     * DB delete کامیاب ہونے کے بعد attachments delete کریں۔
     */
    for (const att of attachmentsToDelete) {
      try {
        if (att.key) {
          await deleteFile(att.key);
        }
      } catch (fileError) {
        console.error("Attachment delete failed:", fileError.message);
      }
    }


    try {
      await logActivity({
        req,
        action: "delete",
        module: "sales",
        entityType: "Invoice",
        entityId: deletedInvoice._id,
        title: `Sale Invoice ${deletedInvoice.billNo}`,
        description: `${deletedInvoice.customerName} کی Sale Invoice Delete کی گئی`,
        billNo: deletedInvoice.billNo,

        before: beforeDelete,

        after: {
          isDeleted: true,
        },
      });
    } catch (logError) {
      console.error("Activity log failed:", logError.message);
    }

    return res.json({
      message: "Invoice and related journal deleted successfully",
    });
  } catch (error) {
    if (error.code === "AUTHORITY_CONFLICT") return res.status(409).json({ code: error.code, message: error.message });
    console.error("Invoice Delete Error:", error);

    return res.status(500).json({
      message: "Invoice deletion failed",
      error: error.message,
    });
  } finally {
    await session.endSession();
  }
};

exports.updateInvoice = async (req, res) => {
  const session = await mongoose.startSession();

  let newUploadedAttachments = [];
  let removedAttachments = [];
  let updatedInvoice = null;
  const accountsToRecalculate = new Set();

  try {
    const rawUserId = req.user?.id || req.userId;

    if (!rawUserId || !mongoose.Types.ObjectId.isValid(rawUserId)) {
      return res.status(401).json({
        message: "Invalid or missing user.",
      });
    }

    const userId = new mongoose.Types.ObjectId(rawUserId);
    const external = readBookNumber(req);
    if (!external) return res.status(400).json({ code: "invalidBookNo" });

    const existingInvoice = await Invoice.findOne({
      _id: req.params.id,
      createdBy: userId,
      isDeleted: { $ne: true },
    });

    if (!existingInvoice) {
      return res.status(404).json({
        message: "Invoice not found",
      });
    }

    // Converted counterparties retain their original account and historical
    // journal trail. Do not let an edit replace that trail.
    const historicalCustomer = existingInvoice.customerId
      ? await Customer.findOne({ _id: existingInvoice.customerId, createdBy: userId })
      : null;
    const historicalParty = existingInvoice.partyId
      ? await Party.findOne({ _id: existingInvoice.partyId, userId })
      : null;
    if (
      historicalCustomer?.isActive === false ||
      historicalCustomer?.hiddenReason === "converted" ||
      historicalParty?.isActive === false ||
      historicalParty?.hiddenReason === "converted"
    ) {
      return res.status(409).json({
        code: "CONVERTED_HISTORICAL_RECORD",
        message: "This historical sale invoice belongs to a converted entity and is read-only. It can still be viewed, printed, or exported.",
      });
    }

    const beforeUpdate = {
      customerName: existingInvoice.customerName,
      customerPhone: existingInvoice.customerPhone,
      invoiceDate: existingInvoice.invoiceDate,
      invoiceTime: existingInvoice.invoiceTime,
      dueDate: existingInvoice.dueDate,
      totalAmount: existingInvoice.totalAmount,
      subTotal: existingInvoice.subTotal,
      discountAmount: existingInvoice.discountAmount,
      paidAmount: existingInvoice.paidAmount,
      status: existingInvoice.status,
      paymentType: existingInvoice.paymentType,
      accountId: existingInvoice.accountId,
      notes: existingInvoice.notes,
      itemCount: existingInvoice.items?.length || 0,
      isOpening: existingInvoice.isOpening,
    };

    const {
      customerName,
      customerPhone,
      customerId,
      by,
      invoiceDate,
      invoiceTime,
      dueDate,
      totalAmount,
      subTotal,
      discountAmount,
      paidAmount,
      notes,
      paymentType,
      accountId,
      isOpening,
      partyId,
    } = req.body;

    const openingInvoice = isOpening === true || isOpening === "true";

    const numericTotalAmount = Number(totalAmount || 0);
    const numericSubTotal = Number(subTotal || totalAmount || 0);
    const numericDiscountAmount = Number(discountAmount || 0);
    const numericPaidAmount = Number(paidAmount || 0);

    if (!customerName?.trim()) {
      return res.status(400).json({
        message: "Customer name is required.",
      });
    }

    if (
      !Number.isFinite(numericTotalAmount) ||
      numericTotalAmount < 0 ||
      !Number.isFinite(numericSubTotal) ||
      numericSubTotal < 0 ||
      !Number.isFinite(numericDiscountAmount) ||
      numericDiscountAmount < 0 ||
      !Number.isFinite(numericPaidAmount) ||
      numericPaidAmount < 0
    ) {
      return res.status(400).json({
        message: "Invalid invoice amounts.",
      });
    }

    const resolvedInvoiceTime =
      invoiceTime !== undefined
        ? invoiceTime || ""
        : existingInvoice.invoiceTime || "";
    let parsedInvoiceDate;

    try {
      parsedInvoiceDate = parseBusinessDateTime(
        invoiceDate || existingInvoice.invoiceDate,
        resolvedInvoiceTime,
        {
          defaultTime: "00:00",
          label: "invoice date",
        },
      );
    } catch (error) {
      return res.status(400).json({
        message: "Invalid invoice date.",
      });
    }

    let items = [];

    try {
      items =
        typeof req.body.items === "string"
          ? JSON.parse(req.body.items)
          : req.body.items;
    } catch (err) {
      return res.status(400).json({
        message: "Invalid invoice items.",
      });
    }

    if (!Array.isArray(items)) {
      items = [];
    }

    if (!openingInvoice && items.length === 0) {
      return res.status(400).json({
        message: "Invoice items are required.",
      });
    }

    if (numericPaidAmount > 0) {
      if (!accountId || !mongoose.Types.ObjectId.isValid(accountId)) {
        return res.status(400).json({
          message: "Valid payment account is required.",
        });
      }

      const paymentAccount = await Account.findOne({
        _id: accountId,
        userId,
      }).lean();

      if (!paymentAccount) {
        return res.status(400).json({
          message: "Payment account not found.",
        });
      }
    }

    let customer = null;
    let party = null;
    let counterPartyAccountId = null;

    if (partyId) {
      if (!mongoose.Types.ObjectId.isValid(partyId)) {
        return res.status(400).json({
          message: "Invalid party.",
        });
      }

      party = await Party.findOne({
        _id: partyId,
        userId,
        isDeleted: false,
        isActive: true,
      });

      if (!party || !party.account) {
        return res.status(404).json({
          message: "Party or party account not found.",
        });
      }

      counterPartyAccountId = party.account;
    } else {
      if (customerId && mongoose.Types.ObjectId.isValid(customerId)) {
        customer = await Customer.findOne({
          _id: customerId,
          createdBy: userId,
        });
      }

      if (!customer) {
        customer = await Customer.findOne({
          name: customerName.trim(),
          createdBy: userId,
        });
      }

      if (!customer || !customer.account) {
        return res.status(404).json({
          message: "Customer or customer account not found.",
        });
      }

      counterPartyAccountId = customer.account;
    }

    const snapshotItems = [];

    if (!openingInvoice) {
      const productIds = [];

      for (const item of items) {
        if (
          !item?.productId ||
          !mongoose.Types.ObjectId.isValid(item.productId)
        ) {
          return res.status(400).json({
            message: "Invalid product in invoice.",
          });
        }

        const quantity = Number(item.quantity || 0);
        const salePrice = Number(item.price || 0);

        if (
          !Number.isFinite(quantity) ||
          quantity <= 0 ||
          !Number.isFinite(salePrice) ||
          salePrice <= 0
        ) {
          return res.status(400).json({
            message: "Invalid product quantity or price.",
          });
        }

        productIds.push(new mongoose.Types.ObjectId(item.productId));
      }

      const products = await Product.find({
        _id: { $in: productIds },
        isDeleted: { $ne: true },
      }).lean();

      const productMap = new Map(
        products.map((product) => [String(product._id), product]),
      );

      for (const item of items) {
        const product = productMap.get(String(item.productId));

        if (!product) {
          return res.status(404).json({
            message: "Invoice product not found.",
          });
        }

        const productOwner =
          product.userId || product.createdBy || product.ownerId || null;

        if (productOwner && productOwner.toString() !== userId.toString()) {
          return res.status(403).json({
            message: "Invalid product ownership.",
          });
        }

        const quantity = Number(item.quantity || 0);
        const salePrice = Number(item.price || 0);
        const costPrice = Number(product.unitCost || 0);

        const itemTotal = quantity * salePrice;
        const profit = (salePrice - costPrice) * quantity;

        const margin =
          salePrice > 0
            ? Number((((salePrice - costPrice) / salePrice) * 100).toFixed(2))
            : 0;

        snapshotItems.push({
          ...item,
          productId: product._id,
          quantity,
          price: salePrice,
          total: itemTotal,
          costPrice,
          profit,
          margin,
        });
      }
    }

    let currentAttachments = formatAttachments(existingInvoice).map((a) => ({
      key: a.key,
      type: a.type,
      size: a.size,
      originalName: a.originalName,
    }));

    let keepAttachmentKeys = null;

    if (req.body.keepAttachmentKeys) {
      try {
        keepAttachmentKeys = JSON.parse(req.body.keepAttachmentKeys);
      } catch (err) {
        keepAttachmentKeys = null;
      }
    }

    if (Array.isArray(keepAttachmentKeys)) {
      removedAttachments = currentAttachments.filter(
        (att) => !keepAttachmentKeys.includes(att.key),
      );

      currentAttachments = currentAttachments.filter((att) =>
        keepAttachmentKeys.includes(att.key),
      );
    }

    newUploadedAttachments = await uploadInvoiceFiles(req.files, userId);

    if (currentAttachments.length + newUploadedAttachments.length > 3) {
      for (const att of newUploadedAttachments) {
        if (att.key) {
          await deleteFile(att.key);
        }
      }

      newUploadedAttachments = [];

      return res.status(400).json({
        message: "Maximum 3 attachments allowed",
      });
    }

    const finalAttachments = [...currentAttachments, ...newUploadedAttachments];

    await session.withTransaction(async () => {
      await fenceCloudFinancialWrite(userId, "trading.sale.edit", session);
      accountsToRecalculate.clear();
      const invoice = await Invoice.findOne({
        _id: req.params.id,
        createdBy: userId,
        isDeleted: { $ne: true },
      }).session(session);

      if (!invoice) {
        throw new Error("Invoice not found.");
      }

      const oldReplicaProducts = invoice.items.map(({ productId }) => productId);
      const oldEntries = await JournalEntry.find({
        createdBy: userId,
        $or: [{ referenceId: invoice._id }, { invoiceId: invoice._id }],
        isDeleted: { $ne: true },
      }).session(session);

      for (const entry of oldEntries) {
        for (const line of entry.lines || []) {
          if (line.account) {
            accountsToRecalculate.add(line.account.toString());
          }
        }
      }

      if (invoice.accountId) {
        accountsToRecalculate.add(invoice.accountId.toString());
      }

      if (!invoice.isOpening) {
        await deleteTransactionsByReference({
          referenceId: invoice._id,
          invoiceModel: "Invoice",
          userId,
          session,
        });
      }

      await JournalEntry.updateMany(
        {
          createdBy: userId,
          $or: [{ referenceId: invoice._id }, { invoiceId: invoice._id }],
          isDeleted: { $ne: true },
        },
        {
          $set: {
            isDeleted: true,
          },
        },
        { session },
      );

      let incomeAccount = null;
      let inventoryAccount = null;
      let cogsAccount = null;
      let openingBalanceAccount = null;

      if (openingInvoice) {
        openingBalanceAccount = await Account.findOne({
          code: "OPENING_BALANCE",
          userId,
        }).session(session);

        if (!openingBalanceAccount) {
          throw new Error("Opening Balance account not found.");
        }
      } else {
        incomeAccount = await Account.findOne({
          name: "sales",
          type: "Income",
          userId,
        }).session(session);

        if (!incomeAccount) {
          const created = await Account.create(
            [
              {
                userId,
                name: "sales",
                type: "Income",
                normalBalance: "credit",
                code: "INC-SALES",
                balance: 0,
                openingBalance: 0,
                category: "other",
              },
            ],
            { session },
          );

          incomeAccount = created[0];
        }

        inventoryAccount = await Account.findOne({
          code: "INVENTORY",
          userId,
        }).session(session);

        if (!inventoryAccount) {
          const created = await Account.create(
            [
              {
                userId,
                name: "inventory",
                type: "Asset",
                normalBalance: "debit",
                category: "other",
                code: "INVENTORY",
                isSystem: true,
              },
            ],
            { session },
          );

          inventoryAccount = created[0];
        }

        cogsAccount = await Account.findOne({
          code: "COGS",
          userId,
        }).session(session);

        if (!cogsAccount) {
          const created = await Account.create(
            [
              {
                userId,
                name: "cogs",
                type: "Expense",
                normalBalance: "debit",
                category: "other",
                code: "COGS",
                isSystem: true,
              },
            ],
            { session },
          );

          cogsAccount = created[0];
        }
      }

      invoice.customerName = customerName.trim();
      invoice.customerPhone = customerPhone || "";
      invoice.by = by || "";

      invoice.invoiceDate = parsedInvoiceDate;
      invoice.invoiceTime = resolvedInvoiceTime || "";
      invoice.dueDate = dueDate || null;

      if (!openingInvoice && "billBookNo" in external) invoice.billBookNo = external.billBookNo;
      invoice.items = snapshotItems;

      invoice.totalAmount = numericTotalAmount;
      invoice.subTotal = numericSubTotal;
      invoice.discountAmount = numericDiscountAmount;
      invoice.paidAmount = numericPaidAmount;

      invoice.notes = notes || "";

      invoice.paymentType = numericPaidAmount > 0 ? paymentType : "credit";

      invoice.accountId = numericPaidAmount > 0 ? accountId : null;

      invoice.isOpening = openingInvoice;

      invoice.customerId = customer?._id || null;
      invoice.partyId = party?._id || null;

      invoice.status =
        numericPaidAmount >= numericTotalAmount
          ? "Paid"
          : numericPaidAmount > 0
            ? "Partial"
            : "Unpaid";

      invoice.attachments = finalAttachments;

      invoice.attachmentUrl = finalAttachments[0]?.key || "";

      invoice.attachmentType = finalAttachments[0]?.type || "";

      invoice.attachmentSize = finalAttachments[0]?.size || 0;

      invoice.attachmentOriginalName = finalAttachments[0]?.originalName || "";

      await invoice.save({ session });

      if (!openingInvoice) {
        for (const item of snapshotItems) {
          await createInventoryEntry({
            productId: item.productId,
            type: "OUT",
            quantity: item.quantity,
            note: `Updated Sale Invoice #${invoice.billNo}`,
            invoiceId: invoice._id,
            invoiceModel: "Invoice",
            userId,
            rate: Number(item.costPrice || 0),
            date: parsedInvoiceDate,
            session,
          });
        }
      }

      const journalDateTime = parsedInvoiceDate;

      const totalCogs = openingInvoice
        ? 0
        : snapshotItems.reduce(
            (sum, item) =>
              sum + Number(item.costPrice || 0) * Number(item.quantity || 0),
            0,
          );

      const lines = openingInvoice
        ? [
            {
              account: new mongoose.Types.ObjectId(counterPartyAccountId),
              type: "debit",
              amount: numericTotalAmount,
            },
            {
              account: new mongoose.Types.ObjectId(openingBalanceAccount._id),
              type: "credit",
              amount: numericTotalAmount,
            },
          ]
        : [
            {
              account: new mongoose.Types.ObjectId(counterPartyAccountId),
              type: "debit",
              amount: numericSubTotal,
            },
            {
              account: new mongoose.Types.ObjectId(incomeAccount._id),
              type: "credit",
              amount: numericSubTotal,
            },
            {
              account: new mongoose.Types.ObjectId(cogsAccount._id),
              type: "debit",
              amount: totalCogs,
            },
            {
              account: new mongoose.Types.ObjectId(inventoryAccount._id),
              type: "credit",
              amount: totalCogs,
            },
          ];

      const journal = new JournalEntry({
        date: journalDateTime,
        time: resolvedInvoiceTime || "",

        description:
          numericDiscountAmount > 0
            ? `Updated Sale Invoice (Disc: ${numericDiscountAmount})`
            : "Updated Sale Invoice",

        sourceType: openingInvoice ? "opening_sale_invoice" : "sale_invoice",

        originModule: "sale_invoice",

        referenceId: invoice._id,
        invoiceId: invoice._id,
        billNo: invoice.billNo,

        createdBy: userId,

        customerId: customer?._id || null,
        partyId: party?._id || null,

        attachmentUrl: invoice.attachmentUrl || "",
        attachmentType: invoice.attachmentType || "",

        lines,
      });

      await journal.save({ session });

      invoice.journalEntryId = journal._id;
      await invoice.save({ session });

      for (const line of lines) {
        if (line.account) {
          accountsToRecalculate.add(line.account.toString());
        }
      }

      if (!openingInvoice && numericDiscountAmount > 0) {
        const discount = await createDiscountEntry({
          userId,
          referenceId: invoice._id,
          billNo: invoice.billNo,
          customerAccountId: counterPartyAccountId,
          discountAmount: numericDiscountAmount,
          description: "Updated Sale Invoice Discount",
          originModule: "sale_invoice",
          customerId: customer?._id || null,
          partyId: party?._id || null,
          entryDate: journalDateTime,
          entryTime: resolvedInvoiceTime || "",
          session,
        });
        for (const entry of discount.lines) accountsToRecalculate.add(String(entry.account));
      }

      if (!openingInvoice && numericPaidAmount > 0) {
        await createPaymentEntry({
          userId,
          referenceId: invoice._id,
          sourceType: "receive_payment",
          originModule: "sale_invoice",
          billNo: invoice.billNo,
          accountId,
          counterPartyAccountId,
          amount: numericPaidAmount,
          paymentType,
          description: "Sale Invoice Payment",
          customerId: customer?._id || null,
          partyId: party?._id || null,
          entryDate: journalDateTime,
          entryTime: resolvedInvoiceTime || "",
          session,
        });

        accountsToRecalculate.add(accountId.toString());
        accountsToRecalculate.add(counterPartyAccountId.toString());
      }

      await recalculateAccountBalances([...accountsToRecalculate], session);
      await recordTradingReplicaChange(userId, { products: [...oldReplicaProducts, ...invoice.items.map(({ productId }) => productId)],
        accounts: [...accountsToRecalculate], sales: [invoice._id] }, session);
      updatedInvoice = invoice;
    });

    for (const att of removedAttachments) {
      try {
        if (att.key) {
          await deleteFile(att.key);
        }
      } catch (fileError) {
        console.error("Old attachment cleanup failed:", fileError.message);
      }
    }


    try {
      await logActivity({
        req,
        action: "update",
        module: "sales",
        entityType: "Invoice",
        entityId: updatedInvoice._id,
        title: `Sale Invoice ${updatedInvoice.billNo}`,
        description: `${updatedInvoice.customerName} کی Sale Invoice Update کی گئی`,
        billNo: updatedInvoice.billNo,

        before: beforeUpdate,

        after: {
          customerName: updatedInvoice.customerName,
          customerPhone: updatedInvoice.customerPhone,
          invoiceDate: updatedInvoice.invoiceDate,
          invoiceTime: updatedInvoice.invoiceTime,
          dueDate: updatedInvoice.dueDate,
          totalAmount: updatedInvoice.totalAmount,
          subTotal: updatedInvoice.subTotal,
          discountAmount: updatedInvoice.discountAmount,
          paidAmount: updatedInvoice.paidAmount,
          status: updatedInvoice.status,
          paymentType: updatedInvoice.paymentType,
          accountId: updatedInvoice.accountId,
          notes: updatedInvoice.notes,
          itemCount: updatedInvoice.items?.length || 0,
          isOpening: updatedInvoice.isOpening,
        },
      });
    } catch (logError) {
      console.error("Activity log failed:", logError.message);
    }

    return res.json(updatedInvoice);
  } catch (error) {
    for (const att of newUploadedAttachments) {
      try {
        if (att.key) {
          await deleteFile(att.key);
        }
      } catch (cleanupError) {
        console.error("New attachment cleanup failed:", cleanupError.message);
      }
    }

    if (error.code === "AUTHORITY_CONFLICT") return res.status(409).json({ code: error.code, message: error.message });
    console.error("Invoice update error:", error);

    return res.status(500).json({
      message: "Invoice update failed",
      error: error.message,
    });
  } finally {
    await session.endSession();
  }
};

// ✅ Record Additional Payment
exports.recordPayment = async (req, res) => {
  const session = await mongoose.startSession();

  let updatedInvoice = null;

  try {
    const rawUserId = req.user?.id || req.userId;

    if (!rawUserId || !mongoose.Types.ObjectId.isValid(rawUserId)) {
      return res.status(401).json({
        message: "Invalid or missing user.",
      });
    }

    const userId = new mongoose.Types.ObjectId(rawUserId);

    const { amount, accountId, paymentType } = req.body;

    const payAmount = Number(amount || 0);

    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      return res.status(400).json({
        message: "Invalid payment amount",
      });
    }

    if (!accountId || !mongoose.Types.ObjectId.isValid(accountId)) {
      return res.status(400).json({
        message: "Valid payment account required",
      });
    }

    const paymentAccount = await Account.findOne({
      _id: accountId,
      userId,
    }).lean();

    if (!paymentAccount) {
      return res.status(404).json({
        message: "Payment account not found",
      });
    }

    await session.withTransaction(async () => {
      await fenceCloudFinancialWrite(userId, "trading.sale.payment", session);
      const invoice = await Invoice.findOne({
        _id: req.params.id,
        createdBy: userId,
        isDeleted: { $ne: true },
      }).session(session);

      if (!invoice) {
        throw new Error("Invoice not found.");
      }

      let customer = null;
      let party = null;
      let counterPartyAccountId = null;

      if (invoice.partyId) {
        party = await Party.findOne({
          _id: invoice.partyId,
          userId,
          isDeleted: false,
          isActive: true,
        }).session(session);

        if (!party || !party.account) {
          throw new Error("Party account not found.");
        }

        counterPartyAccountId = party.account;
      } else {
        customer = await Customer.findOne({
          _id: invoice.customerId,
          createdBy: userId,
        }).session(session);

        if (!customer || !customer.account) {
          throw new Error("Customer account not found.");
        }

        counterPartyAccountId = customer.account;
      }

      invoice.paidAmount = Number(invoice.paidAmount || 0) + payAmount;

      invoice.status =
        invoice.paidAmount >= Number(invoice.totalAmount || 0)
          ? "Paid"
          : invoice.paidAmount > 0
            ? "Partial"
            : "Unpaid";

      await invoice.save({ session });

      await createPaymentEntry({
        userId,
        referenceId: invoice._id,
        sourceType: "receive_payment",
        originModule: "sale_invoice",
        billNo: invoice.billNo,
        accountId,
        counterPartyAccountId,
        amount: payAmount,
        paymentType,
        description: `Additional payment for Invoice ${invoice.billNo}`,
        customerId: customer?._id || null,
        partyId: party?._id || null,
        session,
      });

      await recalculateAccountBalances([accountId, counterPartyAccountId], session);
      await recordTradingReplicaChange(userId, { accounts: [accountId, counterPartyAccountId], sales: [invoice._id] }, session);

      updatedInvoice = invoice;
    });


    try {
      await logActivity({
        req,
        action: "update",
        module: "sales",
        entityType: "Invoice",
        entityId: updatedInvoice._id,
        title: `Invoice Payment ${updatedInvoice.billNo}`,
        description: `Sale Invoice ${updatedInvoice.billNo} میں مزید Payment شامل کی گئی`,
        billNo: updatedInvoice.billNo,

        after: {
          paymentAdded: payAmount,
          paymentType,
          accountId,
          totalPaidAmount: updatedInvoice.paidAmount,
          totalAmount: updatedInvoice.totalAmount,
          status: updatedInvoice.status,
        },
      });
    } catch (logError) {
      console.error("Activity log failed:", logError.message);
    }

    return res.json(updatedInvoice);
  } catch (error) {
    if (error.code === "AUTHORITY_CONFLICT") return res.status(409).json({ code: error.code, message: error.message });
    console.error("Payment update failed:", error);

    return res.status(500).json({
      message: "Payment update failed",
      error: error.message,
    });
  } finally {
    await session.endSession();
  }
};

// ✅ Get Invoice By Bill No
exports.getInvoiceByBillNo = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const invoice = await Invoice.findOne({
      billNo: req.params.billNo,
      createdBy: userId,
      isDeleted: { $ne: true },
    });

    if (!invoice) {
      return res.status(404).json({ message: "Invoice not found" });
    }

    res.json(invoice);
  } catch (error) {
    console.error("Error fetching invoice by bill no:", error);
    res.status(500).json({ message: "Failed to fetch invoice", error });
  }
};
// ✅ 🔍 Search Invoices by multiple fields
exports.searchInvoices = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const queryText = String(req.query.q || "").trim();

    const requestedLimit = Number.parseInt(req.query.limit || "50", 10);
    const limit = Math.min(
      Math.max(Number.isFinite(requestedLimit) ? requestedLimit : 50, 1),
      100,
    );

    const escapeRegex = (value) =>
      String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const filters = {
      createdBy: userId,
      isDeleted: { $ne: true },
    };

    const queryParts = req.user?.billBookEnabled ? queryText.split(/ (?=\w+:)/) : queryText.split(" ");
    queryParts.forEach((pair) => {
      const separatorIndex = pair.indexOf(":");

      if (separatorIndex <= 0) {
        return;
      }

      const key = pair.slice(0, separatorIndex);
      const value = pair.slice(separatorIndex + 1).trim();

      if (!value) {
        return;
      }

      if (key === "billNo") {
        if (req.user?.billBookEnabled) filters.$or = [{ billNo: value }, { billBookNo: value.trim() }];
        else filters.billNo = value;
      }

      if (key === "customerName") {
        filters.customerName = {
          $regex: escapeRegex(value),
          $options: "i",
        };
      }

      if (key === "customerPhone") {
        filters.customerPhone = {
          $regex: escapeRegex(value),
          $options: "i",
        };
      }

      if (key === "startDate") {
        filters.invoiceDate = {
          ...filters.invoiceDate,
          ...buildBusinessDateRange({ startDate: value, field: "invoiceDate" })
            .invoiceDate,
        };
      }

      if (key === "endDate") {
        filters.invoiceDate = {
          ...filters.invoiceDate,
          ...buildBusinessDateRange({ endDate: value, field: "invoiceDate" })
            .invoiceDate,
        };
      }
    });

    const invoices = await Invoice.find(filters)
      .select(
        [
          "billNo",
          ...(req.user?.billBookEnabled ? ["billBookNo"] : []),
          "customerName",
          "customerPhone",
          "invoiceDate",
          "totalAmount",
          "paidAmount",
          "status",
          "customerId",
          "partyId",
          "createdAt",
        ].join(" "),
      )
      .sort({
        invoiceDate: -1,
        createdAt: -1,
        _id: -1,
      })
      .limit(limit)
      .lean();

    return res.json(invoices);
  } catch (error) {
    console.error("Invoice search error:", error);

    return res.status(500).json({
      message: "Invoice search failed",
      error: error.message,
    });
  }
};
// ✅ Navigate Invoice (Next / Previous by billNo)
exports.navigateInvoice = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const { billNo, direction } = req.query;

    if (!billNo || !direction) {
      return res.status(400).json({
        message: "billNo and direction required",
      });
    }

    if (!["next", "previous"].includes(direction)) {
      return res.status(400).json({
        message: "Invalid navigation direction",
      });
    }

    const numericBillNo = Number(billNo);

    if (!Number.isFinite(numericBillNo)) {
      return res.status(400).json({
        message: "Invalid bill number",
      });
    }

    const comparison =
      direction === "next" ? { $gt: numericBillNo } : { $lt: numericBillNo };

    const sortDirection = direction === "next" ? 1 : -1;

    const invoices = await Invoice.aggregate([
      {
        $match: {
          createdBy: new mongoose.Types.ObjectId(userId),
          isDeleted: { $ne: true },
        },
      },
      {
        $addFields: {
          numericBillNo: {
            $convert: {
              input: "$billNo",
              to: "long",
              onError: null,
              onNull: null,
            },
          },
        },
      },
      {
        $match: {
          numericBillNo: comparison,
        },
      },
      {
        $sort: {
          numericBillNo: sortDirection,
        },
      },
      {
        $limit: 1,
      },
    ]);

    const invoice = invoices[0];

    if (!invoice) {
      return res.status(404).json({
        message: "No more invoices",
      });
    }

    return res.json(invoice);
  } catch (error) {
    console.error("Navigation error:", error);

    return res.status(500).json({
      message: "Navigation failed",
      error: error.message,
    });
  }
};

// ✅ Get Last Bill Number (From Counter - Correct Way)
exports.getLastInvoiceNo = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;

    const counter = await Counter.findOne({
      type: "sale_invoice",
      userId: userId,
    });

    if (!counter) {
      return res.json({ lastBillNo: 1000 });
    }

    res.json({ lastBillNo: counter.seq });
  } catch (error) {
    console.error("❌ Error fetching last bill number:", error);
    res.status(500).json({ message: "Failed to fetch last bill number" });
  }
};
