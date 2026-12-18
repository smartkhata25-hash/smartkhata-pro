const ReceivePayment = require("../models/ReceivePayment");
const mongoose = require("mongoose");
const JournalEntry = require("../models/JournalEntry");
const Customer = require("../models/Customer");
const Party = require("../models/Party");
const { postOnlinePayment, ownedPaymentAccounts } = require("../services/onlinePaymentPosting");
const { authorityError, rejectUnfencedWhenReserved } = require("../services/financialFence");

const { recalculateAccountBalance } = require("../utils/accountHelper");
const { roundMoney } = require("../utils/money");
const {
  createPaymentEntry,
  createReceivePaymentDiscountEntry,
} = require("../utils/paymentService");

const {
  uploadFile,
  deleteFile,
  getFileUrl,
} = require("../services/r2FileService");

const fs = require("fs");
const path = require("path");
const { logActivity } = require("../utils/activityLogger");
const {
  getBusinessDateKey,
  parseBusinessDateTime,
} = require("../utils/businessDate");

// ATTACHMENT HELPERS

function formatAttachments(payment) {
  if (payment.attachments?.length > 0) {
    return payment.attachments.map((att) => {
      const plainAtt = att.toObject ? att.toObject() : att;

      return {
        ...plainAtt,
        fullUrl: getFileUrl(plainAtt.key),
      };
    });
  }

  if (payment.attachment) {
    const oldAttachment = payment.attachment;

    return [
      {
        key: oldAttachment,
        type: "",
        size: 0,
        originalName: "",
        fullUrl: oldAttachment.startsWith("users/")
          ? getFileUrl(oldAttachment)
          : `/${oldAttachment}`,
      },
    ];
  }

  return [];
}

async function uploadReceivePaymentFiles(files, userId, uploadedAttachments = []) {

  if (!files || files.length === 0) return uploadedAttachments;

  if (files.length > 3) {
    throw new Error("Maximum 3 attachments allowed");
  }

  for (const file of files) {
    const uploadedFile = await uploadFile({
      buffer: file.buffer,
      userId,
      moduleName: "receive-payments",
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

async function deleteAttachmentSafe(att) {
  if (!att?.key) return;

  if (att.key.startsWith("users/")) {
    await deleteFile(att.key);
    return;
  }

  if (att.key.startsWith("uploads/")) {
    try {
      const filePath = path.resolve(att.key);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch (err) {
      console.warn("⚠️ Old local attachment delete failed:", err.message);
    }
  }
}

async function safeRecalculate(id) {
  if (mongoose.Types.ObjectId.isValid(id)) {
    try {
      await recalculateAccountBalance(id);
    } catch (err) {
      console.warn("⚠️ Error recalculating balance:", err.message);
    }
  }
}

async function calculateBalanceSnapshot({
  accountId,
  userId,
  beforeCreatedAt = null,
  excludeReferenceId = null,
  session = null,
}) {
  if (
    !mongoose.Types.ObjectId.isValid(accountId) ||
    !mongoose.Types.ObjectId.isValid(userId)
  ) {
    return 0;
  }

  const objectAccountId = new mongoose.Types.ObjectId(accountId);
  const objectUserId = new mongoose.Types.ObjectId(userId);

  const match = {
    createdBy: objectUserId,
    isDeleted: false,
    sourceType: { $ne: "reversal" },
    "lines.account": objectAccountId,
  };

  if (beforeCreatedAt) {
    match.createdAt = {
      $lt: beforeCreatedAt,
    };
  }

  if (excludeReferenceId) {
    match.referenceId = {
      $ne: excludeReferenceId,
    };
  }

  const result = await JournalEntry.aggregate([
    {
      $match: match,
    },
    {
      $unwind: "$lines",
    },
    {
      $match: {
        "lines.account": objectAccountId,
      },
    },
    {
      $group: {
        _id: null,
        balance: {
          $sum: {
            $cond: [
              { $eq: ["$lines.type", "debit"] },
              "$lines.amount",
              { $multiply: ["$lines.amount", -1] },
            ],
          },
        },
      },
    },
  ]).session(session);

  return Number(result[0]?.balance || 0);
}
// CREATE RECEIVE PAYMENT

exports.createReceivePayment = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    if (userId) await rejectUnfencedWhenReserved(userId);
    const {
      customer,
      partyId,
      date,
      time,
      description,
      paymentType,
      paymentEntries,
      discountAmount,
    } = req.body;

    if (!userId) {
      return res.status(400).json({ error: "User ID is required." });
    }

    const payments =
      typeof paymentEntries === "string"
        ? JSON.parse(paymentEntries || "[]")
        : paymentEntries || [];

    const totalAmount = roundMoney(
      payments.reduce((sum, p) => sum + Number(p.amount || 0), 0),
    );

    const rawDiscount = Array.isArray(discountAmount)
      ? discountAmount[0]
      : discountAmount;

    const parsedDiscount = roundMoney(
      isNaN(Number(rawDiscount)) ? 0 : Number(rawDiscount),
    );

    const finalAmount = roundMoney(totalAmount + parsedDiscount);
    const businessDate = getBusinessDateKey(date, {
      fallback: new Date(),
      label: "receive payment date",
    });
    const businessTime = time || "";
    const journalDate = parseBusinessDateTime(businessDate, businessTime, {
      defaultTime: "00:00",
      label: "receive payment date",
    });

    if (totalAmount <= 0) {
      return res.status(400).json({ error: "Invalid payment amount" });
    }

    const cleanPaymentType = paymentType?.toLowerCase() || "";
    const { record, partyName, replayed } = await postOnlinePayment(req, {
      userId, kind: "receipt", model: ReceivePayment, date: journalDate,
      upload: (attachments) => uploadReceivePaymentFiles(req.files, userId, attachments), remove: deleteAttachmentSafe,
    }, async ({ session, identity, attachments, billNo }) => {
      const selected = await (partyId ? Party.findOne({ _id: partyId, userId, isDeleted: false, isActive: true }) :
        Customer.findOne({ _id: customer, createdBy: userId, isActive: true })).session(session);
      if (!selected?.account) throw authorityError("PAYMENT_PARTY_MISSING", "Customer or linked party account not found.", 404);
      const counterPartyAccountId = selected.account;
      await ownedPaymentAccounts(userId, [counterPartyAccountId, ...payments.map((payment) => payment.account)], session);
      const previousBalance = await calculateBalanceSnapshot({ accountId: counterPartyAccountId, userId, session });
      const customerId = partyId ? null : selected._id;
      const linkedPartyId = partyId ? selected._id : null;
      const [record] = await ReceivePayment.create([{ ...identity, customer: customerId, partyId: linkedPartyId, date: businessDate,
        time: businessTime, amount: totalAmount, discountAmount: parsedDiscount, finalAmount, previousBalance,
        paymentType: cleanPaymentType, billNo, description, attachments, attachment: attachments[0]?.key || "", userId }], { session });
      const common = { userId, referenceId: record._id, billNo, originModule: "receive_payment_form", customerId,
        partyId: linkedPartyId, entryDate: journalDate, entryTime: businessTime, session };
      const journals = [];
      for (const payment of payments) journals.push(await createPaymentEntry({ ...common, sourceType: "receive_payment",
        accountId: payment.account, counterPartyAccountId, amount: Number(payment.amount),
        paymentType: payment.paymentType?.toLowerCase() || cleanPaymentType || "cash", description: description || "Receive Payment" }));
      if (parsedDiscount > 0) journals.push(await createReceivePaymentDiscountEntry({ ...common, customerAccountId: counterPartyAccountId,
        discountAmount: parsedDiscount, description: "Receive Payment Discount" }));
      return { record, journals, partyName: selected.name };
    });
    const newPayment = record.toObject();
    delete newPayment.createRequestHash;

    if (!replayed) await logActivity({
      req,
      action: "create",
      module: "receive_payments",
      entityType: "ReceivePayment",
      entityId: newPayment._id,
      title: `Receive Payment ${newPayment.billNo}`,
      description: `${
        partyName || "Party"
      } سے Payment وصول کی گئی`,
      billNo: newPayment.billNo,
      after: {
        customer: newPayment.customer,
        partyId: newPayment.partyId,
        customerName: partyName || "",
        date: newPayment.date,
        time: newPayment.time,
        amount: newPayment.amount,
        discountAmount: newPayment.discountAmount,
        finalAmount: newPayment.finalAmount,
        paymentType: newPayment.paymentType,
        paymentEntryCount: payments.length,
      },
    });

    res.status(replayed ? 200 : 201).json({
      message: "Receive payment saved successfully",
      data: newPayment,
    });
  } catch (err) {
    if (!err.statusCode) console.error("Receive payment save failed", err.code || err.name);
    res.status(err.statusCode || 500).json({ code: err.code, error: err.statusCode ? err.message : "Internal server error" });
  }
};

// GET ALL RECEIVE PAYMENTS

exports.getAllReceivePayments = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;

    if (!userId) {
      return res.status(400).json({
        error: "User ID is required",
      });
    }

    const {
      page = 1,
      limit = 10,
      search = "",
      customer = "",
      paymentType = "",
      fromDate = "",
      toDate = "",
    } = req.query;

    const currentPage = Math.max(Number(page) || 1, 1);
    const pageLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);
    const skip = (currentPage - 1) * pageLimit;

    const safeSearch = String(search || "")
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const activeCustomerQuery = {
      createdBy: userId,
      isActive: true,
    };

    const activePartyQuery = {
      userId,
      isDeleted: false,
      isActive: true,
    };

    if (safeSearch) {
      activeCustomerQuery.name = {
        $regex: safeSearch,
        $options: "i",
      };

      activePartyQuery.name = {
        $regex: safeSearch,
        $options: "i",
      };
    }

    const [
      allActiveCustomers,
      allActiveParties,
      matchedCustomers,
      matchedParties,
    ] = await Promise.all([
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

      safeSearch
        ? Customer.find(activeCustomerQuery).select("_id").lean()
        : Promise.resolve([]),

      safeSearch
        ? Party.find(activePartyQuery).select("_id").lean()
        : Promise.resolve([]),
    ]);

    const activeCustomerIds = allActiveCustomers.map((item) => item._id);

    const activePartyIds = allActiveParties.map((item) => item._id);

    const matchedCustomerIds = matchedCustomers.map((item) => item._id);

    const matchedPartyIds = matchedParties.map((item) => item._id);

    const filter = {
      userId,
      isDeleted: { $ne: true },
      $and: [
        {
          $or: [
            {
              customer: {
                $in: activeCustomerIds,
              },
            },
            {
              partyId: {
                $in: activePartyIds,
              },
            },
          ],
        },
      ],
    };

    if (customer && mongoose.Types.ObjectId.isValid(customer)) {
      filter.$and.push({
        $or: [
          {
            customer: new mongoose.Types.ObjectId(customer),
          },
          {
            partyId: new mongoose.Types.ObjectId(customer),
          },
        ],
      });
    }

    if (paymentType) {
      filter.paymentType = String(paymentType).toLowerCase();
    }

    if (fromDate || toDate) {
      filter.date = {};

      if (fromDate) {
        filter.date.$gte = getBusinessDateKey(fromDate, {
          label: "from date",
        });
      }

      if (toDate) {
        filter.date.$lte = getBusinessDateKey(toDate, {
          label: "to date",
        });
      }
    }

    /*
      Search Filter
    */
    if (safeSearch) {
      filter.$and.push({
        $or: [
          {
            billNo: {
              $regex: safeSearch,
              $options: "i",
            },
          },
          {
            description: {
              $regex: safeSearch,
              $options: "i",
            },
          },
          {
            paymentType: {
              $regex: safeSearch,
              $options: "i",
            },
          },
          {
            customer: {
              $in: matchedCustomerIds,
            },
          },
          {
            partyId: {
              $in: matchedPartyIds,
            },
          },
        ],
      });
    }

    const [totalPayments, payments] = await Promise.all([
      ReceivePayment.countDocuments(filter),

      ReceivePayment.find(filter)
        .select(
          "customer partyId date time amount discountAmount finalAmount paymentType billNo account description createdAt",
        )
        .populate("customer", "name")
        .populate("partyId", "name")
        .sort({
          createdAt: -1,
        })
        .skip(skip)
        .limit(pageLimit)
        .lean(),
    ]);

    const paymentIds = payments.map((payment) => payment._id);

    const journals =
      paymentIds.length > 0
        ? await JournalEntry.find({
            referenceId: {
              $in: paymentIds,
            },
            sourceType: "receive_payment",
            createdBy: userId,
            isDeleted: false,
          })
            .select("referenceId lines")
            .populate("lines.account", "name")
            .lean()
        : [];

    const journalMap = new Map();

    for (const journal of journals) {
      const referenceKey = String(journal.referenceId);

      if (!journalMap.has(referenceKey)) {
        journalMap.set(referenceKey, []);
      }

      journalMap.get(referenceKey).push(journal);
    }

    const formattedPayments = payments.map((payment) => {
      const paymentJournals = journalMap.get(String(payment._id)) || [];

      let firstDebitLine = null;

      for (const journal of paymentJournals) {
        const debitLine = journal.lines?.find((line) => line.type === "debit");

        if (debitLine) {
          firstDebitLine = debitLine;
          break;
        }
      }

      return {
        ...payment,

        customerName: payment.customer?.name || payment.partyId?.name || "-",

        paymentMode: firstDebitLine?.paymentType || payment.paymentType || "-",

        accountName: firstDebitLine?.account?.name || "-",
      };
    });

    const totalPages = Math.max(Math.ceil(totalPayments / pageLimit), 1);

    return res.json({
      payments: formattedPayments,

      pagination: {
        page: currentPage,
        limit: pageLimit,
        totalPayments,
        totalPages,
        hasPreviousPage: currentPage > 1,
        hasNextPage: currentPage < totalPages,
      },
    });
  } catch (err) {
    console.error("❌ Get Receive Payments Error:", err);

    return res.status(500).json({
      error: err.message || "Internal server error",
    });
  }
};
// GET SINGLE RECEIVE PAYMENT

exports.getReceivePaymentById = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;

    const payment = await ReceivePayment.findOne({
      _id: req.params.id,
      userId,
      isDeleted: { $ne: true },
    })
      .select(
        [
          "customer",
          "partyId",
          "date",
          "time",
          "amount",
          "discountAmount",
          "finalAmount",
          "previousBalance",
          "paymentType",
          "billNo",
          "description",
          "attachments",
          "attachment",
          "createdAt",
        ].join(" "),
      )
      .populate({
        path: "customer",
        select: "name phone account",
      })
      .populate({
        path: "partyId",
        select: "name phone account",
      })
      .lean();

    if (!payment) {
      return res.status(404).json({
        error: "Record not found",
      });
    }

    const journal = await JournalEntry.findOne({
      referenceId: payment._id,
      sourceType: "receive_payment",
      createdBy: userId,
      isDeleted: false,
    })
      .select("lines")
      .lean();

    const paymentEntries = Array.isArray(journal?.lines)
      ? journal.lines
          .filter((line) => line.type === "debit")
          .map((line) => ({
            account: line.account,
            amount: Number(line.amount || 0),
            paymentType: line.paymentType || payment.paymentType || "cash",
          }))
      : [];

    const attachments = formatAttachments(payment);

    return res.json({
      ...payment,
      paymentEntries,
      attachments,
      attachmentFullUrl: attachments[0]?.fullUrl || "",
    });
  } catch (err) {
    console.error("❌ Get ReceivePayment Error:", err);

    return res.status(500).json({
      error: err.message || "Receive payment load failed",
    });
  }
};
// UPDATE RECEIVE PAYMENT

exports.updateReceivePayment = async (req, res) => {
  try {
    const {
      customer,
      partyId,
      date,
      time,
      description,
      paymentType,
      paymentEntries,
      discountAmount,
    } = req.body;

    const userId = req.user?.id || req.userId;

    const payments =
      typeof paymentEntries === "string"
        ? JSON.parse(paymentEntries || "[]")
        : paymentEntries || [];

    const totalAmount = roundMoney(
      payments.reduce((sum, p) => sum + Number(p.amount || 0), 0),
    );

    const rawDiscount = Array.isArray(discountAmount)
      ? discountAmount[0]
      : discountAmount;

    const parsedDiscount = roundMoney(
      isNaN(Number(rawDiscount)) ? 0 : Number(rawDiscount),
    );

    const finalAmount = roundMoney(totalAmount + parsedDiscount);

    if (totalAmount <= 0) {
      return res.status(400).json({ error: "Invalid payment amount" });
    }

    const payment = await ReceivePayment.findOne({
      _id: req.params.id,
      userId,
      isDeleted: { $ne: true },
    });

    if (!payment) {
      return res.status(404).json({ error: "Record not found" });
    }

    // Converted counterparties keep their historical account/journal trail.
    // Reject before attachments, document, or journals can be changed.
    const historicalCustomer = payment.customer
      ? await Customer.findOne({ _id: payment.customer, createdBy: userId })
      : null;
    const historicalParty = payment.partyId
      ? await Party.findOne({ _id: payment.partyId, userId })
      : null;
    if (
      historicalCustomer?.isActive === false ||
      historicalCustomer?.hiddenReason === "converted" ||
      historicalParty?.isActive === false ||
      historicalParty?.hiddenReason === "converted"
    ) {
      return res.status(409).json({
        code: "CONVERTED_HISTORICAL_RECORD",
        error: "This historical receive payment belongs to a converted entity and is read-only. It can still be viewed, printed, or closed.",
      });
    }

    const beforeUpdate = {
      customer: payment.customer,
      partyId: payment.partyId,
      date: payment.date,
      time: payment.time,
      amount: payment.amount,
      discountAmount: payment.discountAmount,
      finalAmount: payment.finalAmount,
      paymentType: payment.paymentType,
      billNo: payment.billNo,
      description: payment.description,
    };

    const oldJournals = await JournalEntry.find({
      referenceId: payment._id,
      sourceType: {
        $in: ["receive_payment", "receive_payment_discount"],
      },
      createdBy: userId,
      isDeleted: false,
    });

    const oldAccountIds = [
      ...new Set(
        oldJournals.flatMap((entry) =>
          entry.lines.map((line) => line.account.toString()),
        ),
      ),
    ];

    if (
      payment.previousBalance === null ||
      payment.previousBalance === undefined
    ) {
      const oldReceiveJournal = oldJournals.find(
        (entry) => entry.sourceType === "receive_payment",
      );

      const oldCustomerLine = oldReceiveJournal?.lines?.find(
        (line) => line.type === "credit",
      );

      if (oldCustomerLine?.account && oldReceiveJournal?.createdAt) {
        payment.previousBalance = await calculateBalanceSnapshot({
          accountId: oldCustomerLine.account,
          userId,
          beforeCreatedAt: oldReceiveJournal.createdAt,
          excludeReferenceId: payment._id,
        });
      }
    }

    let currentAttachments = formatAttachments(payment).map((att) => ({
      key: att.key,
      type: att.type || "",
      size: att.size || 0,
      originalName: att.originalName || "",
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
      const removedAttachments = currentAttachments.filter(
        (att) => !keepAttachmentKeys.includes(att.key),
      );

      for (const att of removedAttachments) {
        await deleteAttachmentSafe(att);
      }

      currentAttachments = currentAttachments.filter((att) =>
        keepAttachmentKeys.includes(att.key),
      );
    }

    const newAttachments = await uploadReceivePaymentFiles(req.files, userId);

    if (currentAttachments.length + newAttachments.length > 3) {
      for (const att of newAttachments) {
        await deleteAttachmentSafe(att);
      }

      return res.status(400).json({
        error: "Maximum 3 attachments allowed",
      });
    }

    const finalAttachments = [...currentAttachments, ...newAttachments];

    let customerData = null;
    let partyData = null;
    let counterPartyAccountId = null;

    if (partyId) {
      partyData = await Party.findOne({
        _id: partyId,
        userId,
        isDeleted: false,
        isActive: true,
      }).populate("account");

      if (!partyData || !partyData.account) {
        return res.status(404).json({ error: "Party account not found" });
      }

      counterPartyAccountId = partyData.account._id;
    } else {
      customerData = await Customer.findOne({
        _id: customer,
        createdBy: userId,
        isActive: true,
      }).populate("account");

      if (!customerData || !customerData.account) {
        return res.status(404).json({
          error: "Customer or linked account not found",
        });
      }

      counterPartyAccountId = customerData.account._id;
    }

    const existingJournal = await JournalEntry.findOne({
      referenceId: payment._id,
      sourceType: "receive_payment",
      createdBy: userId,
      isDeleted: false,
    })
      .select("billNo")
      .lean();

    const billNo = existingJournal?.billNo || payment.billNo || "RCV-1001";
    const businessDate = getBusinessDateKey(date || payment.date, {
      fallback: payment.date || new Date(),
      label: "receive payment date",
    });
    const businessTime = time !== undefined ? time || "" : payment.time || "";
    const journalDate = parseBusinessDateTime(businessDate, businessTime, {
      defaultTime: "00:00",
      label: "receive payment date",
    });

    payment.customer = customerData?._id || null;
    payment.partyId = partyData?._id || null;
    payment.date = businessDate;
    payment.time = businessTime;
    payment.amount = totalAmount;
    payment.discountAmount = parsedDiscount;
    payment.finalAmount = finalAmount;
    payment.paymentType = paymentType?.toLowerCase() || "";
    payment.billNo = billNo;
    payment.description = description;
    payment.attachments = finalAttachments;
    payment.attachment = finalAttachments[0]?.key || "";

    await payment.save();

    await JournalEntry.updateMany(
      {
        referenceId: payment._id,
        sourceType: {
          $in: [
            "receive_payment",
            "refund_payment",
            "receive_payment_discount",
          ],
        },
        createdBy: userId,
        isDeleted: false,
      },
      {
        $set: {
          isDeleted: true,
        },
      },
    );

    for (const accountId of oldAccountIds) {
      await safeRecalculate(accountId);
    }

    for (const p of payments) {
      await createPaymentEntry({
        userId,
        referenceId: payment._id,
        sourceType: "receive_payment",
        originModule: "receive_payment_form",
        billNo,
        accountId: p.account,
        counterPartyAccountId,
        amount: Number(p.amount),
        paymentType:
          p.paymentType?.toLowerCase() || payment.paymentType || "cash",
        description: description || "Receive Payment",
        customerId: customerData?._id || null,
        partyId: partyData?._id || null,

        // ✅ Edit کے دن کی بجائے Payment کی اصل منتخب تاریخ
        entryDate: journalDate,
        entryTime: businessTime,
      });
    }

    if (parsedDiscount > 0) {
      await createReceivePaymentDiscountEntry({
        userId,
        referenceId: payment._id,
        billNo,
        customerAccountId: counterPartyAccountId,
        discountAmount: parsedDiscount,
        description: "Updated Receive Payment Discount",
        originModule: "receive_payment_form",
        customerId: customerData?._id || null,
        partyId: partyData?._id || null,

        // ✅ اصل Payment کی تاریخ اور وقت
        entryDate: journalDate,
        entryTime: businessTime,
      });
    }

    await logActivity({
      req,
      action: "update",
      module: "receive_payments",
      entityType: "ReceivePayment",
      entityId: payment._id,
      title: `Receive Payment ${payment.billNo}`,
      description: `${
        customerData?.name || partyData?.name || "Party"
      } کی Receive Payment Update کی گئی`,
      billNo: payment.billNo,
      before: beforeUpdate,
      after: {
        customer: payment.customer,
        partyId: payment.partyId,
        customerName: customerData?.name || partyData?.name || "",
        date: payment.date,
        time: payment.time,
        amount: payment.amount,
        discountAmount: payment.discountAmount,
        finalAmount: payment.finalAmount,
        paymentType: payment.paymentType,
        billNo: payment.billNo,
        description: payment.description,
        paymentEntryCount: payments.length,
      },
    });

    res.json({
      message: "Payment updated successfully",
      data: payment,
    });
  } catch (err) {
    console.error("❌ Error updating payment:", err);
    res.status(500).json({ error: err.message });
  }
};

// DELETE RECEIVE PAYMENT

exports.deleteReceivePayment = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;

    const payment = await ReceivePayment.findOne({
      _id: req.params.id,
      userId,
      isDeleted: { $ne: true },
    });

    if (!payment) {
      return res.status(404).json({ error: "Not found" });
    }

    const beforeDelete = {
      customer: payment.customer,
      partyId: payment.partyId,
      date: payment.date,
      time: payment.time,
      amount: payment.amount,
      discountAmount: payment.discountAmount,
      finalAmount: payment.finalAmount,
      paymentType: payment.paymentType,
      billNo: payment.billNo,
      description: payment.description,
    };

    const journals = await JournalEntry.find({
      referenceId: payment._id,
      sourceType: {
        $in: ["receive_payment", "receive_payment_discount"],
      },
      createdBy: userId,
      isDeleted: false,
    });

    const attachmentsToDelete = formatAttachments(payment);

    for (const att of attachmentsToDelete) {
      await deleteAttachmentSafe(att);
    }

    await JournalEntry.updateMany(
      {
        referenceId: payment._id,
        sourceType: {
          $in: ["receive_payment", "receive_payment_discount"],
        },
        createdBy: userId,
        isDeleted: false,
      },
      {
        $set: {
          isDeleted: true,
        },
      },
    );

    const affectedAccountIds = [
      ...new Set(
        journals.flatMap((entry) =>
          (entry.lines || [])
            .map((line) => line.account?.toString())
            .filter(Boolean),
        ),
      ),
    ];

    await Promise.all(
      affectedAccountIds.map((accountId) => safeRecalculate(accountId)),
    );

    payment.isDeleted = true;
    await payment.save();

    await logActivity({
      req,
      action: "delete",
      module: "receive_payments",
      entityType: "ReceivePayment",
      entityId: payment._id,
      title: `Receive Payment ${payment.billNo}`,
      description: `Receive Payment ${payment.billNo} Delete کی گئی`,
      billNo: payment.billNo,
      before: beforeDelete,
      after: {
        isDeleted: true,
      },
    });

    res.json({ message: "Payment deleted successfully" });
  } catch (err) {
    console.error("❌ Delete Payment Error:", err);
    res.status(500).json({ error: err.message });
  }
};

const { withLegacyFinancialFence } = require("../services/financialFence");
for (const operation of ["updateReceivePayment", "deleteReceivePayment"]) {
  exports[operation] = withLegacyFinancialFence(exports[operation]);
}
