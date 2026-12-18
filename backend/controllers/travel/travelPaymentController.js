const mongoose = require("mongoose");

const Account = require("../../models/Account");
const Counter = require("../../models/Counter");
const Customer = require("../../models/Customer");
const JournalEntry = require("../../models/JournalEntry");
const PayBill = require("../../models/PayBill");
const Party = require("../../models/Party");
const ReceivePayment = require("../../models/ReceivePayment");
const Supplier = require("../../models/Supplier");
const TravelBooking = require("../../models/TravelBooking");
const { createPaymentEntry } = require("../../utils/paymentService");
const { touchCloudAuthority, withLegacyFinancialFence } = require("../../services/financialFence");
const {
  ADJUSTMENT_TYPES,
  TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES,
  calculateTravelPaymentAdjustment,
  postTravelPaymentAdjustment,
} = require("../../services/travel/travelPaymentAdjustmentService");
const { logActivity } = require("../../utils/activityLogger");
const {
  applyModuleScopeFilter,
  applySupplierModuleScopeFilter,
  MODULE_SCOPES,
} = require("../../utils/moduleScope");
const {
  TRAVEL_INVOICE_ORIGIN,
  TRAVEL_RECEIVE_PAYMENT_ORIGIN,
  TRAVEL_VENDOR_PAYMENT_ORIGIN,
  getTravelCustomerBalanceMap,
  getTravelPartyBalanceMap,
  getTravelVendorBalanceMap,
  roundMoney,
} = require("../../services/travel/travelAccountingMetricsService");
const {
  cleanString,
  createHttpError,
  escapeRegex,
  getActorId,
  getUserId,
  sendError,
} = require("../../services/travel/travelBookingService");
const {
  clearTravelReportCache,
} = require("../../services/travel/travelReportCacheService");
const {
  buildTravelPartyRoleQuery,
  getCustomerJournalIdentity,
  getVendorJournalIdentity,
  normalizeCustomerCounterpartyInput,
  normalizeVendorCounterpartyInput,
  resolveTravelCustomerCounterparty,
  resolveTravelVendorCounterparty,
  serializeCounterparty,
} = require("../../services/travel/travelCounterpartyService");
const {
  getSoftDeleteReason,
  recalculateTravelSoftDeleteAccounts,
  reverseTravelJournals,
} = require("../../services/travel/travelSoftDeleteService");
const {
  buildBusinessDateRange,
  extractBusinessTime,
  getBusinessDateKey,
  getCurrentBusinessTimeInput,
  parseBusinessDateTime,
} = require("../../utils/businessDate");

const PAYMENT_ACCOUNT_CATEGORIES = ["cash", "bank", "online", "cheque"];
const PAYMENT_TYPES = new Set(["cash", "online", "cheque"]);
const HISTORY_PAYMENT_TYPES = new Set([
  "cash",
  "online",
  "cheque",
  "bank",
  "other",
]);

const toObjectId = (value, label) => {
  if (!value || !mongoose.Types.ObjectId.isValid(String(value))) {
    throw createHttpError(400, `Invalid ${label}`);
  }

  return new mongoose.Types.ObjectId(String(value));
};

const optionalObjectId = (value, label) => {
  if (!value) {
    return null;
  }

  return toObjectId(value, label);
};

const nonNegativeMoneyNumber = (value, label = "amount") => {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric) || numeric < 0) {
    throw createHttpError(400, `Invalid ${label}`);
  }
  return roundMoney(numeric);
};

const normalizePaymentType = (value = "cash") => {
  const clean = cleanString(value || "cash").toLowerCase();
  const paymentType = clean === "bank" ? "online" : clean;

  if (!PAYMENT_TYPES.has(paymentType)) {
    throw createHttpError(400, "Invalid payment type");
  }

  return paymentType;
};

const normalizeHistoryPaymentType = (value = "") => {
  const clean = cleanString(value).toLowerCase();

  if (!clean) {
    return "";
  }

  return HISTORY_PAYMENT_TYPES.has(clean) ? clean : "";
};

const normalizePaymentDate = (value, timeValue = "") => {
  try {
    return parseBusinessDateTime(
      value || new Date(),
      timeValue || extractTimeFromDateInput(value),
      {
        defaultTime: "00:00",
        label: "payment date",
      },
    );
  } catch {
    throw createHttpError(400, "Invalid payment date");
  }
};

const buildDateRange = (fromDate, toDate) => {
  const range = buildBusinessDateRange({
    startDate: fromDate,
    endDate: toDate,
  }).date;

  return range || null;
};

const formatDateInput = (date, rawValue = "") => {
  try {
    return getBusinessDateKey(rawValue || date);
  } catch {
    return getBusinessDateKey(date);
  }
};

const formatCurrentTimeInput = () => getCurrentBusinessTimeInput();

const extractTimeFromDateInput = (value) => {
  return extractBusinessTime(value);
};

const normalizeTimeInput = (value, dateValue = null) =>
  cleanString(value) ||
  extractTimeFromDateInput(dateValue) ||
  formatCurrentTimeInput();

const getSessionQuery = (query, session) => (session ? query.session(session) : query);

const buildDescription = (prefix, reference, notes) =>
  [prefix, cleanString(reference), cleanString(notes)]
    .filter(Boolean)
    .join(" - ");

const getPagedQueryOptions = (query = {}) => {
  const page = Math.max(Number(query.page || 1), 1);
  const limit = Math.min(Math.max(Number(query.limit || 50), 1), 100);

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
};

const buildPaymentAccount = (journal, lineType) => {
  const line = (journal.lines || []).find(
    (entryLine) => entryLine.type === lineType,
  );

  return {
    account: line?.account || null,
    amount: Number(line?.amount || 0),
    paymentType: normalizeHistoryPaymentType(line?.paymentType),
  };
};

const mapRecordById = (records = []) =>
  new Map(records.map((record) => [String(record._id), record]));

const findTravelCustomersForSearch = async (userId, search) => {
  if (!search) {
    return {
      customerIds: [],
      partyIds: [],
    };
  }

  const safeSearch = escapeRegex(search);

  const [customers, parties] = await Promise.all([
    Customer.find(
      applyModuleScopeFilter(
        {
          createdBy: toObjectId(userId, "user"),
          isActive: { $ne: false },
          $or: [
            { name: { $regex: safeSearch, $options: "i" } },
            { phone: { $regex: safeSearch, $options: "i" } },
            { email: { $regex: safeSearch, $options: "i" } },
          ],
        },
        MODULE_SCOPES.TRAVEL,
      ),
    )
      .select("_id")
      .limit(50)
      .lean(),
    Party.find({
      ...buildTravelPartyRoleQuery(toObjectId(userId, "user"), "customer"),
      $or: [
        { name: { $regex: safeSearch, $options: "i" } },
        { phone: { $regex: safeSearch, $options: "i" } },
        { email: { $regex: safeSearch, $options: "i" } },
      ],
    })
      .select("_id")
      .limit(50)
      .lean(),
  ]);

  return {
    customerIds: customers.map((customer) => customer._id),
    partyIds: parties.map((party) => party._id),
  };
};

const findTravelVendorsForSearch = async (userId, search) => {
  if (!search) {
    return {
      vendorIds: [],
      partyIds: [],
    };
  }

  const safeSearch = escapeRegex(search);

  const [vendors, parties] = await Promise.all([
    Supplier.find(
      applySupplierModuleScopeFilter(
        {
          userId: toObjectId(userId, "user"),
          isDeleted: false,
          $or: [
            { name: { $regex: safeSearch, $options: "i" } },
            { phone: { $regex: safeSearch, $options: "i" } },
            { email: { $regex: safeSearch, $options: "i" } },
            { contactPerson: { $regex: safeSearch, $options: "i" } },
          ],
        },
        MODULE_SCOPES.TRAVEL,
      ),
    )
      .select("_id")
      .limit(50)
      .lean(),
    Party.find({
      ...buildTravelPartyRoleQuery(toObjectId(userId, "user"), "supplier"),
      $or: [
        { name: { $regex: safeSearch, $options: "i" } },
        { phone: { $regex: safeSearch, $options: "i" } },
        { email: { $regex: safeSearch, $options: "i" } },
      ],
    })
      .select("_id")
      .limit(50)
      .lean(),
  ]);

  return {
    vendorIds: vendors.map((vendor) => vendor._id),
    partyIds: parties.map((party) => party._id),
  };
};

const findTravelInvoicesForSearch = async (userId, search) => {
  if (!search) {
    return [];
  }

  const safeSearch = escapeRegex(search);

  return TravelBooking.find({
    userId: toObjectId(userId, "user"),
    isActive: true,
    isDeleted: false,
    isVoided: { $ne: true },
    $or: [
      { bookingNumber: { $regex: safeSearch, $options: "i" } },
      { invoiceNumber: { $regex: safeSearch, $options: "i" } },
      { notes: { $regex: safeSearch, $options: "i" } },
      { internalNotes: { $regex: safeSearch, $options: "i" } },
    ],
  })
    .select("_id")
    .limit(50)
    .lean();
};

const generateTravelPaymentNumber = async ({
  userId,
  date = new Date(),
  counterType,
  prefix,
  session,
}) => {
  const year = getBusinessDateKey(date, { fallback: new Date() }).slice(0, 4);

  const counter = await Counter.findOneAndUpdate(
    {
      userId,
      type: `${counterType}_${year}`,
    },
    {
      $inc: { seq: 1 },
      $setOnInsert: {
        userId,
        type: `${counterType}_${year}`,
      },
    },
    {
      new: true,
      upsert: true,
      setDefaultsOnInsert: false,
      session,
    },
  );

  return `${prefix}-${year}-${String(counter.seq).padStart(5, "0")}`;
};

exports.getTravelReceivePayments = async (req, res) => {
  try {
    const userId = getUserId(req);
    const objectUserId = toObjectId(userId, "user");
    const { page, limit, skip } = getPagedQueryOptions(req.query);
    const search = cleanString(req.query.search);
    const customerFilter = normalizeCustomerCounterpartyInput(req.query);
    const customerId = optionalObjectId(customerFilter.customerId, "customer");
    const customerPartyId = optionalObjectId(
      customerFilter.customerPartyId,
      "party",
    );
    const accountId = optionalObjectId(
      req.query.accountId || req.query.account,
      "payment account",
    );
    const dateRange = buildDateRange(req.query.fromDate, req.query.toDate);
    const paymentType = normalizeHistoryPaymentType(req.query.paymentType);
    const query = {
      createdBy: objectUserId,
      isDeleted: false,
      isReversed: { $ne: true },
      sourceType: "receive_payment",
      originModule: {
        $in: [TRAVEL_INVOICE_ORIGIN, TRAVEL_RECEIVE_PAYMENT_ORIGIN],
      },
    };

    if (customerPartyId) {
      query.partyId = customerPartyId;
    } else if (customerId) {
      query.customerId = customerId;
    }

    if (accountId) {
      query["lines.account"] = accountId;
    }

    if (dateRange) {
      query.date = dateRange;
    }

    if (paymentType) {
      query["lines.paymentType"] =
        paymentType === "bank" ? "online" : paymentType;
    }

    if (search) {
      const safeSearch = escapeRegex(search);
      const [matchingCustomers, matchingInvoices] = await Promise.all([
        findTravelCustomersForSearch(userId, search),
        findTravelInvoicesForSearch(userId, search),
      ]);

      query.$and = [
        ...(query.$and || []),
        {
          $or: [
            { billNo: { $regex: safeSearch, $options: "i" } },
            { description: { $regex: safeSearch, $options: "i" } },
            {
              customerId: {
                $in: matchingCustomers.customerIds,
              },
            },
            {
              partyId: {
                $in: matchingCustomers.partyIds,
              },
            },
            {
              referenceId: {
                $in: matchingInvoices.map((invoice) => invoice._id),
              },
            },
          ],
        },
      ];
    }

    const [journals, total] = await Promise.all([
      JournalEntry.find(query)
        .select(
          "date time description billNo originModule referenceId paymentComponentId customerId partyId lines createdAt",
        )
        .populate("customerId", "name phone email moduleScope")
        .populate("partyId", "name phone email role moduleScope")
        .populate("lines.account", "name code category type")
        .sort({ date: -1, time: -1, createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      JournalEntry.countDocuments(query),
    ]);

    const standalonePaymentIds = journals
      .filter(
        (journal) => journal.originModule === TRAVEL_RECEIVE_PAYMENT_ORIGIN,
      )
      .map((journal) => journal.referenceId)
      .filter(Boolean);
    const invoiceIds = journals
      .filter((journal) => journal.originModule === TRAVEL_INVOICE_ORIGIN)
      .map((journal) => journal.referenceId)
      .filter(Boolean);

    const [payments, invoices] = await Promise.all([
      standalonePaymentIds.length
        ? ReceivePayment.find({
            _id: { $in: standalonePaymentIds },
            userId: objectUserId,
            isDeleted: false,
            isReversed: { $ne: true },
          })
            .select(
              "customer partyId date time amount finalAmount actualCashAmount balanceAdjustmentAmount adjustmentType adjustmentAmount discountAmount paymentType billNo account description notes reference originModule",
            )
            .populate("customer", "name phone email moduleScope")
            .populate("partyId", "name phone email role moduleScope")
            .populate("account", "name code category type")
            .lean()
        : [],
      invoiceIds.length
        ? TravelBooking.find({
            _id: { $in: invoiceIds },
            userId: objectUserId,
            isActive: true,
            isDeleted: false,
            isVoided: { $ne: true },
          })
            .select(
              "bookingNumber invoiceNumber customerType customerId customerPartyId accountId paymentType customerPayments notes",
            )
            .populate("customerId", "name phone email moduleScope")
            .populate("customerPartyId", "name phone email role moduleScope")
            .populate("accountId", "name code category type")
            .populate("customerPayments.accountId", "name code category type")
            .lean()
        : [],
    ]);

    const paymentMap = mapRecordById(payments);
    const invoiceMap = mapRecordById(invoices);

    res.set("Cache-Control", "private, no-cache");

    return res.json({
      data: journals.map((journal) => {
        const payment = paymentMap.get(String(journal.referenceId || ""));
        const invoice = invoiceMap.get(String(journal.referenceId || ""));
        const paymentLine = buildPaymentAccount(journal, "debit");
        const paymentComponent = invoice && journal.paymentComponentId
          ? invoice.customerPayments?.find(
              (component) =>
                String(component?.componentId || "") === String(journal.paymentComponentId) &&
                String(component?.journalEntryId || "") === String(journal._id),
            ) || null
          : null;
        const customer =
          payment?.partyId ||
          payment?.customer ||
          journal.partyId ||
          journal.customerId ||
          invoice?.customerPartyId ||
          invoice?.customerId ||
          null;
        const paymentAccount =
          payment?.account || paymentComponent?.accountId || invoice?.accountId || paymentLine.account;

        return {
          _id: journal._id,
          journalEntryId: journal._id,
          paymentComponentId: journal.paymentComponentId || null,
          sourceRecordId:
            payment?._id || invoice?._id || journal.referenceId || null,
          originModule: journal.originModule,
          date: payment?.date || journal.date,
          time: payment?.time || journal.time || "",
          receiptNumber: payment?.billNo || journal.billNo || "",
          referenceNo: payment?.billNo || journal.billNo || "",
          customer,
          invoiceId: invoice?._id || null,
          invoiceNo: invoice?.invoiceNumber || invoice?.bookingNumber || "",
          paymentMethod:
            normalizeHistoryPaymentType(payment?.paymentType) ||
            normalizeHistoryPaymentType(paymentComponent?.paymentType) ||
            paymentLine.paymentType ||
            "",
          paymentAccount,
          amount: roundMoney(
            paymentLine.amount || payment?.actualCashAmount || payment?.finalAmount || payment?.amount || 0,
          ),
          principalAmount: roundMoney(payment?.amount ?? paymentLine.amount ?? 0),
          actualCashAmount: roundMoney(
            payment?.actualCashAmount || paymentLine.amount || payment?.finalAmount || payment?.amount || 0,
          ),
          adjustmentType: payment?.adjustmentType || "none",
          adjustmentAmount: roundMoney(payment?.adjustmentAmount || 0),
          balanceAdjustmentAmount: roundMoney(
            payment?.balanceAdjustmentAmount ?? payment?.amount ?? paymentLine.amount ?? 0,
          ),
          notes: payment?.notes || payment?.description || journal.description || "",
        };
      }),
      total,
      page,
      limit,
    });
  } catch (error) {
    return sendError(res, error, "Travel receive payments fetch failed");
  }
};

exports.getTravelVendorPayments = async (req, res) => {
  try {
    const userId = getUserId(req);
    const objectUserId = toObjectId(userId, "user");
    const { page, limit, skip } = getPagedQueryOptions(req.query);
    const search = cleanString(req.query.search);
    const vendorFilter = normalizeVendorCounterpartyInput(req.query);
    const vendorId = optionalObjectId(vendorFilter.vendorId, "vendor");
    const vendorPartyId = optionalObjectId(vendorFilter.vendorPartyId, "party");
    const accountId = optionalObjectId(
      req.query.accountId || req.query.account,
      "payment account",
    );
    const dateRange = buildDateRange(req.query.fromDate, req.query.toDate);
    const paymentType = normalizeHistoryPaymentType(req.query.paymentType);
    const query = {
      createdBy: objectUserId,
      isDeleted: false,
      isReversed: { $ne: true },
      sourceType: "pay_bill",
      originModule: {
        $in: [TRAVEL_INVOICE_ORIGIN, TRAVEL_VENDOR_PAYMENT_ORIGIN],
      },
    };

    if (vendorPartyId) {
      query.partyId = vendorPartyId;
    } else if (vendorId) {
      query.supplierId = vendorId;
    }

    if (accountId) {
      query["lines.account"] = accountId;
    }

    if (dateRange) {
      query.date = dateRange;
    }

    if (paymentType) {
      query["lines.paymentType"] =
        paymentType === "bank" ? "online" : paymentType;
    }

    if (search) {
      const safeSearch = escapeRegex(search);
      const matchingVendors = await findTravelVendorsForSearch(userId, search);

      query.$and = [
        ...(query.$and || []),
        {
          $or: [
            { billNo: { $regex: safeSearch, $options: "i" } },
            { description: { $regex: safeSearch, $options: "i" } },
            {
              supplierId: { $in: matchingVendors.vendorIds },
            },
            {
              partyId: { $in: matchingVendors.partyIds },
            },
          ],
        },
      ];
    }

    const [journals, total] = await Promise.all([
      JournalEntry.find(query)
        .select(
          "date time description billNo originModule referenceId paymentComponentId supplierId partyId lines createdAt",
        )
        .populate("supplierId", "name phone email travelVendorType moduleScope")
        .populate("partyId", "name phone email role moduleScope")
        .populate("lines.account", "name code category type")
        .sort({ date: -1, time: -1, createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      JournalEntry.countDocuments(query),
    ]);

    const standalonePaymentIds = journals
      .filter(
        (journal) => journal.originModule === TRAVEL_VENDOR_PAYMENT_ORIGIN,
      )
      .map((journal) => journal.referenceId)
      .filter(Boolean);

    const invoiceIds = journals
      .filter((journal) => journal.originModule === TRAVEL_INVOICE_ORIGIN)
      .map((journal) => journal.referenceId)
      .filter(Boolean);

    const [bills, invoices] = await Promise.all([
      standalonePaymentIds.length
        ? PayBill.find({
            _id: { $in: standalonePaymentIds },
            userId: objectUserId,
            isDeleted: false,
            isReversed: { $ne: true },
            originModule: TRAVEL_VENDOR_PAYMENT_ORIGIN,
          })
            .select(
              "supplier partyId date time amount finalAmount actualCashAmount balanceAdjustmentAmount adjustmentType adjustmentAmount discountAmount paymentType billNo account description notes reference originModule",
            )
            .populate(
              "supplier",
              "name phone email travelVendorType moduleScope",
            )
            .populate("partyId", "name phone email role moduleScope")
            .populate("account", "name code category type")
            .lean()
        : [],

      invoiceIds.length
        ? TravelBooking.find({
            _id: { $in: invoiceIds },
            userId: objectUserId,
            isActive: true,
            isDeleted: false,
            isVoided: { $ne: true },
          })
            .select(
              "bookingNumber invoiceNumber vendorPaymentAccountId vendorPaymentType vendorPayments",
            )
            .populate("vendorPaymentAccountId", "name code category type")
            .populate("vendorPayments.accountId", "name code category type")
            .lean()
        : [],
    ]);

    const billMap = mapRecordById(bills);
    const invoiceMap = mapRecordById(invoices);

    res.set("Cache-Control", "private, no-cache");

    return res.json({
      data: journals.map((journal) => {
        const bill = billMap.get(String(journal.referenceId || ""));
        const invoice = invoiceMap.get(String(journal.referenceId || ""));
        const paymentLine = buildPaymentAccount(journal, "credit");
        const paymentComponent = invoice && journal.paymentComponentId
          ? invoice.vendorPayments?.find(
              (component) =>
                String(component?.componentId || "") === String(journal.paymentComponentId) &&
                String(component?.journalEntryId || "") === String(journal._id),
            ) || null
          : null;
        const vendor = bill?.partyId || bill?.supplier || journal.partyId || journal.supplierId || null;

        return {
          _id: journal._id,
          journalEntryId: journal._id,
          paymentComponentId: journal.paymentComponentId || null,
          sourceRecordId: bill?._id || journal.referenceId || null,
          originModule: journal.originModule,
          date: bill?.date || journal.date,
          time: bill?.time || journal.time || "",
          paymentNumber: bill?.billNo || journal.billNo || "",
          referenceNo: bill?.billNo || journal.billNo || "",
          vendor,
          invoiceId: invoice?._id || null,
          invoiceNo: invoice?.invoiceNumber || invoice?.bookingNumber || "",
          paymentMethod:
            normalizeHistoryPaymentType(bill?.paymentType) ||
            normalizeHistoryPaymentType(paymentComponent?.paymentType) ||
            paymentLine.paymentType ||
            "",
          paymentAccount:
            bill?.account ||
            paymentComponent?.accountId ||
            invoice?.vendorPaymentAccountId ||
            paymentLine.account,
          amount: roundMoney(
            paymentLine.amount || bill?.actualCashAmount || bill?.finalAmount || bill?.amount || 0,
          ),
          principalAmount: roundMoney(bill?.amount ?? paymentLine.amount ?? 0),
          actualCashAmount: roundMoney(
            bill?.actualCashAmount || paymentLine.amount || bill?.finalAmount || bill?.amount || 0,
          ),
          adjustmentType: bill?.adjustmentType || "none",
          adjustmentAmount: roundMoney(bill?.adjustmentAmount || 0),
          balanceAdjustmentAmount: roundMoney(
            bill?.balanceAdjustmentAmount ?? bill?.amount ?? paymentLine.amount ?? 0,
          ),
          notes: bill?.notes || bill?.description || journal.description || "",
        };
      }),
      total,
      page,
      limit,
    });
  } catch (error) {
    return sendError(res, error, "Travel vendor payments fetch failed");
  }
};

const getPaymentAccount = async (userId, accountId) => {
  const account = await Account.findOne(
    applyModuleScopeFilter(
      {
        _id: toObjectId(accountId, "payment account"),
        userId: toObjectId(userId, "user"),
        isActive: { $ne: false },
        type: "Asset",
        category: { $in: PAYMENT_ACCOUNT_CATEGORIES },
      },
      MODULE_SCOPES.TRAVEL,
    ),
  )
    .select("_id name code category type")
    .lean();

  if (!account) {
    throw createHttpError(400, "Payment account not found");
  }

  return account;
};

const travelReceivePaymentQuery = (req) => ({
  _id: toObjectId(req.params.id, "payment"),
  userId: toObjectId(getUserId(req), "user"),
  originModule: TRAVEL_RECEIVE_PAYMENT_ORIGIN,
  isDeleted: false,
  isReversed: { $ne: true },
});

exports.getTravelReceivePayment = async (req, res) => {
  try {
    const payment = await ReceivePayment.findOne(travelReceivePaymentQuery(req))
      .populate("customer", "name phone email moduleScope isActive hiddenReason")
      .populate("partyId", "name phone email role moduleScope isActive isDeleted hiddenReason")
      .populate("account", "name code category moduleScope isActive")
      .lean();
    if (!payment) throw createHttpError(404, "Travel receive payment not found");
    return res.json(payment);
  } catch (error) {
    return sendError(res, error, "Travel receive payment fetch failed");
  }
};

const travelVendorPaymentQuery = (req) => ({
  _id: toObjectId(req.params.id, "payment"),
  userId: toObjectId(getUserId(req), "user"),
  originModule: TRAVEL_VENDOR_PAYMENT_ORIGIN,
  isDeleted: false,
  isReversed: { $ne: true },
});

exports.getTravelVendorPayment = async (req, res) => {
  try {
    const payment = await PayBill.findOne(travelVendorPaymentQuery(req))
      .populate("supplier", "name phone email moduleScope isDeleted hiddenReason")
      .populate("partyId", "name phone email role moduleScope isActive isDeleted hiddenReason")
      .populate("account", "name code category moduleScope isActive")
      .lean();
    if (!payment) throw createHttpError(404, "Travel vendor payment not found");
    return res.json(payment);
  } catch (error) {
    return sendError(res, error, "Travel vendor payment fetch failed");
  }
};

exports.createTravelReceivePayment = async (req, res) => {
  let session = null;
  try {
    const userId = getUserId(req);
    const actorId = getActorId(req);
    const amount = nonNegativeMoneyNumber(req.body.amount, "payment amount");
    const adjustment = calculateTravelPaymentAdjustment({
      direction: "receive",
      amount,
      adjustmentType: req.body.adjustmentType,
      adjustmentAmount: req.body.adjustmentAmount,
    });
    const paymentType = normalizePaymentType(req.body.paymentType);
    const time = normalizeTimeInput(req.body.time, req.body.date);
    const paymentDate = normalizePaymentDate(req.body.date, time);
    const notes = cleanString(req.body.notes || req.body.description);
    const reference = cleanString(req.body.reference || req.body.referenceNo);

    if (
      adjustment.adjustmentType !== ADJUSTMENT_TYPES.NONE &&
      notes.length < 3
    ) {
      throw createHttpError(400, "Notes are required for a payment adjustment");
    }

    const [customer, paymentAccount] = await Promise.all([
      resolveTravelCustomerCounterparty({
        userId: toObjectId(userId, "user"),
        source: req.body,
      }),
      getPaymentAccount(userId, req.body.accountId || req.body.account),
    ]);

    if (!customer || !customer.accountId) {
      throw createHttpError(404, "Travel customer account not found");
    }

    const existingPayment = req.params.id
      ? await ReceivePayment.findOne(travelReceivePaymentQuery(req))
      : null;
    if (req.params.id && !existingPayment) {
      throw createHttpError(404, "Travel receive payment not found");
    }
    const paymentData = {
      customer: customer.customerId,
      partyId: customer.partyId,
      date: formatDateInput(paymentDate, req.body.date),
      time,
      amount,
      adjustmentType: adjustment.adjustmentType,
      adjustmentAmount: adjustment.adjustmentAmount,
      actualCashAmount: adjustment.actualCashAmount,
      balanceAdjustmentAmount: adjustment.balanceAdjustmentAmount,
      discountAmount:
        adjustment.adjustmentType === ADJUSTMENT_TYPES.DISCOUNT
          ? adjustment.adjustmentAmount
          : 0,
      finalAmount: adjustment.actualCashAmount,
      previousBalance: null,
      paymentType,
      account: paymentAccount._id,
      notes,
      reference: reference || existingPayment?.reference || "",
      originModule: TRAVEL_RECEIVE_PAYMENT_ORIGIN,
      userId,
    };

    let payment;
    let journal;
    let adjustmentJournal = null;
    let accountIds = [];
    const savePayment = async () => {
      await touchCloudAuthority(userId, session);
      const billNo = existingPayment?.billNo || await generateTravelPaymentNumber({
        userId, date: paymentDate, counterType: "travel_receive_payment", prefix: "TRP", session,
      });
      const description = existingPayment && req.body.description !== undefined
        ? cleanString(req.body.description)
        : buildDescription(`Travel Receive Payment ${billNo}`, reference, notes);
      const data = { ...paymentData, billNo, description };
      if (existingPayment) {
        payment = await ReceivePayment.findOne(travelReceivePaymentQuery(req)).session(session);
        if (!payment) throw createHttpError(404, "Travel receive payment not found");
        const reversal = await reverseTravelJournals({
          userId: toObjectId(userId, "user"),
          referenceId: payment._id,
          originModule: TRAVEL_RECEIVE_PAYMENT_ORIGIN,
          sourceTypes: TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES.receive,
          session,
          reason: "Travel receive payment edited",
        });
        if (!reversal.journals.length) {
          throw createHttpError(409, "Travel receive payment journal was not found for reversal");
        }
        accountIds = reversal.accountIds;
        payment.set(data);
      } else {
        [payment] = await ReceivePayment.create([data], { session });
      }

      journal = await createPaymentEntry({
        userId,
        referenceId: payment._id,
        sourceType: "receive_payment",
        originModule: TRAVEL_RECEIVE_PAYMENT_ORIGIN,
        moduleScope: MODULE_SCOPES.TRAVEL,
        billNo,
        accountId: paymentAccount._id,
        counterPartyAccountId: customer.accountId,
        amount: adjustment.actualCashAmount,
        paymentType,
        description,
        ...getCustomerJournalIdentity(customer),
        entryDate: paymentDate,
        entryTime: time,
        session,
      });

      adjustmentJournal = await postTravelPaymentAdjustment({
        userId,
        referenceId: payment._id,
        billNo,
        direction: "receive",
        counterPartyAccountId: customer.accountId,
        adjustmentType: adjustment.adjustmentType,
        adjustmentAmount: adjustment.adjustmentAmount,
        originModule: TRAVEL_RECEIVE_PAYMENT_ORIGIN,
        description: `${description} - ${
          adjustment.adjustmentType === ADJUSTMENT_TYPES.DISCOUNT
            ? "Discount"
            : "Additional Charges"
        }`,
        ...getCustomerJournalIdentity(customer),
        entryDate: paymentDate,
        entryTime: time,
        session,
      });

      payment.journalEntryId = journal._id;
      await payment.save(session ? { session } : undefined);
    };

    session = await mongoose.startSession();
    await session.withTransaction(savePayment, { writeConcern: { w: "majority" } });
    await recalculateTravelSoftDeleteAccounts([
      ...accountIds,
      paymentAccount._id,
      customer.accountId,
      ...(adjustmentJournal?.lines || []).map((line) => line.account),
    ]);

    const balanceMap =
      customer.entityType === "party"
        ? await getTravelPartyBalanceMap(userId, [customer.record])
        : await getTravelCustomerBalanceMap(userId, [customer.record]);
    const accountId = String(customer.accountId);
    const balance = roundMoney(balanceMap.get(accountId) || 0);

    try {
      await logActivity({
        req,
        action: existingPayment ? "update" : "create",
        module: "travel.payments",
        entityType: "ReceivePayment",
        entityId: payment._id,
        title: `Travel Receive Payment ${payment.billNo}`,
        billNo: payment.billNo,
        description: payment.description,
        before: existingPayment?.toObject(),
        after: payment,
        createdBy: actorId,
      });
    } catch (logError) {
      console.error(
        "Travel receive payment activity log failed:",
        logError.message,
      );
    }

    clearTravelReportCache(userId);

    return res.status(existingPayment ? 200 : 201).json({
      payment,
      journalEntryId: journal._id,
      customer: serializeCounterparty(customer),
      balance,
      currentReceivable: Math.max(balance, 0),
      customerCredit: Math.max(-balance, 0),
    });
  } catch (error) {
    return sendError(res, error, "Travel receive payment failed");
  } finally {
    if (session) await session.endSession();
  }
};

exports.createTravelVendorPayment = async (req, res) => {
  let session = null;
  try {
    const userId = getUserId(req);
    const actorId = getActorId(req);
    const amount = nonNegativeMoneyNumber(req.body.amount, "payment amount");
    const adjustment = calculateTravelPaymentAdjustment({
      direction: "vendor",
      amount,
      adjustmentType: req.body.adjustmentType,
      adjustmentAmount: req.body.adjustmentAmount,
    });
    const paymentType = normalizePaymentType(req.body.paymentType);
    const time = normalizeTimeInput(req.body.time, req.body.date);
    const paymentDate = normalizePaymentDate(req.body.date, time);
    const notes = cleanString(req.body.notes || req.body.description);
    const reference = cleanString(req.body.reference || req.body.referenceNo);

    if (
      adjustment.adjustmentType !== ADJUSTMENT_TYPES.NONE &&
      notes.length < 3
    ) {
      throw createHttpError(400, "Notes are required for a payment adjustment");
    }

    const [vendor, paymentAccount] = await Promise.all([
      resolveTravelVendorCounterparty({
        userId: toObjectId(userId, "user"),
        source: req.body,
      }),
      getPaymentAccount(userId, req.body.accountId || req.body.account),
    ]);

    if (!vendor || !vendor.accountId) {
      throw createHttpError(404, "Travel vendor account not found");
    }

    const existingPayment = req.params.id
      ? await PayBill.findOne(travelVendorPaymentQuery(req))
      : null;
    if (req.params.id && !existingPayment) {
      throw createHttpError(404, "Travel vendor payment not found");
    }
    const paymentData = {
      supplier: vendor.supplierId,
      partyId: vendor.partyId,
      date: formatDateInput(paymentDate, req.body.date),
      time,
      amount,
      adjustmentType: adjustment.adjustmentType,
      adjustmentAmount: adjustment.adjustmentAmount,
      actualCashAmount: adjustment.actualCashAmount,
      balanceAdjustmentAmount: adjustment.balanceAdjustmentAmount,
      discountAmount:
        adjustment.adjustmentType === ADJUSTMENT_TYPES.DISCOUNT
          ? adjustment.adjustmentAmount
          : 0,
      finalAmount: adjustment.actualCashAmount,
      paymentType,
      account: paymentAccount._id,
      notes,
      reference: reference || existingPayment?.reference || "",
      originModule: TRAVEL_VENDOR_PAYMENT_ORIGIN,
      userId,
    };

    let bill;
    let journal;
    let adjustmentJournal;
    let accountIds = [];
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      await touchCloudAuthority(userId, session);
      const billNo = existingPayment?.billNo || await generateTravelPaymentNumber({
        userId, date: paymentDate, counterType: "travel_vendor_payment", prefix: "TVP", session,
      });
      const description = existingPayment && req.body.description !== undefined
        ? cleanString(req.body.description)
        : buildDescription(`Travel Vendor Payment ${billNo}`, reference, notes);
      const data = { ...paymentData, billNo, description };
      if (existingPayment) {
        bill = await PayBill.findOne(travelVendorPaymentQuery(req)).session(session);
        if (!bill) throw createHttpError(404, "Travel vendor payment not found");
        const reversal = await reverseTravelJournals({
          userId: toObjectId(userId, "user"),
          referenceId: bill._id,
          originModule: TRAVEL_VENDOR_PAYMENT_ORIGIN,
          sourceTypes: TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES.vendor,
          session,
          reason: "Travel vendor payment edited",
        });
        if (!reversal.journals.length) {
          throw createHttpError(409, "Travel vendor payment journal was not found for reversal");
        }
        accountIds = reversal.accountIds;
        bill.set(data);
      } else {
        [bill] = await PayBill.create([data], { session });
      }

      journal = await createPaymentEntry({
        userId,
        referenceId: bill._id,
        sourceType: "pay_bill",
        originModule: TRAVEL_VENDOR_PAYMENT_ORIGIN,
        moduleScope: MODULE_SCOPES.TRAVEL,
        billNo,
        accountId: paymentAccount._id,
        counterPartyAccountId: vendor.accountId,
        amount: adjustment.actualCashAmount,
        paymentType,
        description,
        ...getVendorJournalIdentity(vendor),
        entryDate: paymentDate,
        entryTime: time,
        session,
      });

      adjustmentJournal = await postTravelPaymentAdjustment({
        userId,
        referenceId: bill._id,
        billNo,
        direction: "vendor",
        counterPartyAccountId: vendor.accountId,
        adjustmentType: adjustment.adjustmentType,
        adjustmentAmount: adjustment.adjustmentAmount,
        originModule: TRAVEL_VENDOR_PAYMENT_ORIGIN,
        description: `${description} - ${
          adjustment.adjustmentType === ADJUSTMENT_TYPES.DISCOUNT
            ? "Discount"
            : "Additional Charges"
        }`,
        ...getVendorJournalIdentity(vendor),
        entryDate: paymentDate,
        entryTime: time,
        session,
      });

      bill.journalEntryId = journal._id;
      await bill.save({ session });
    }, { writeConcern: { w: "majority" } });

    await recalculateTravelSoftDeleteAccounts([
      ...accountIds,
      paymentAccount._id,
      vendor.accountId,
      ...(adjustmentJournal?.lines || []).map((line) => line.account),
    ]);

    const balanceMap =
      vendor.entityType === "party"
        ? await getTravelPartyBalanceMap(userId, [vendor.record])
        : await getTravelVendorBalanceMap(userId, [vendor.record]);
    const accountId = String(vendor.accountId);
    const balance = roundMoney(balanceMap.get(accountId) || 0);
    const payableBalance =
      vendor.entityType === "party" ? roundMoney(-balance) : balance;

    try {
      await logActivity({
        req,
        action: existingPayment ? "update" : "create",
        module: "travel.vendorPayments",
        entityType: "PayBill",
        entityId: bill._id,
        title: `Travel Vendor Payment ${bill.billNo}`,
        billNo: bill.billNo,
        description: bill.description,
        before: existingPayment?.toObject(),
        after: bill,
        createdBy: actorId,
      });
    } catch (logError) {
      console.error(
        "Travel vendor payment activity log failed:",
        logError.message,
      );
    }

    clearTravelReportCache(userId);

    return res.status(existingPayment ? 200 : 201).json({
      payment: bill,
      journalEntryId: journal._id,
      vendor: serializeCounterparty(vendor),
      balance,
      currentPayable: Math.max(payableBalance, 0),
      vendorCredit: Math.max(-payableBalance, 0),
    });
  } catch (error) {
    return sendError(res, error, "Travel vendor payment failed");
  } finally {
    if (session) await session.endSession();
  }
};

const reverseStandaloneTravelPayment = async ({
  req,
  res,
  Model,
  recordLabel,
  recordField,
  originModule,
  sourceTypes,
  activityModule,
  notFoundMessage,
  failureMessage,
}) => {
  const session = await mongoose.startSession();
  let record = null;
  let before = null;
  let accountIds = [];

  try {
    const userId = getUserId(req);
    const actorId = getActorId(req);
    const objectUserId = toObjectId(userId, "user");
    const recordId = toObjectId(req.params.id, recordLabel);
    const reason = getSoftDeleteReason(req, `${recordLabel} corrected`);

    await session.withTransaction(async () => {
      record = await getSessionQuery(
        Model.findOne({
          _id: recordId,
          userId: objectUserId,
          isDeleted: false,
          originModule,
        }),
        session,
      );

      if (!record) {
        throw Object.assign(new Error(notFoundMessage), { statusCode: 404 });
      }

      before = record.toObject();

      const reversalResult = await reverseTravelJournals({
        userId: objectUserId,
        referenceId: record._id,
        originModule,
        sourceTypes,
        session,
        reason,
      });

      if (reversalResult.journals.length === 0) {
        throw Object.assign(
          new Error(`${recordLabel} journal was not found for reversal`),
          { statusCode: 409 },
        );
      }

      accountIds = reversalResult.accountIds;
      record.isDeleted = true;
      record.deletedAt = new Date();
      record.deletedBy = actorId;
      record.deleteReason = reason;
      record.isReversed = true;
      record.reversedAt = new Date();
      record.reversedBy = actorId;
      record.reversalJournalEntryIds = reversalResult.reversalIds;

      await record.save({ session });
    });

    await recalculateTravelSoftDeleteAccounts(accountIds);
    clearTravelReportCache(userId);

    try {
      await logActivity({
        req,
        action: "reverse",
        module: activityModule,
        entityType: Model.modelName,
        entityId: record._id,
        title: `${recordLabel} ${record.billNo || record._id}`,
        billNo: record.billNo || "",
        description: `${recordLabel} ${record.billNo || record._id} reversed and archived`,
        before,
        after: {
          isDeleted: record.isDeleted,
          isReversed: record.isReversed,
          reversalJournalEntryIds: record.reversalJournalEntryIds,
          deleteReason: record.deleteReason,
        },
      });
    } catch (logError) {
      console.error(
        `${recordLabel} reverse activity log failed:`,
        logError.message,
      );
    }

    return res.json({
      message: `${recordLabel} reversed and archived successfully`,
      [recordField]: record,
      reversed: true,
    });
  } catch (error) {
    return sendError(res, error, failureMessage);
  } finally {
    await session.endSession();
  }
};

exports.reverseTravelReceivePayment = (req, res) =>
  reverseStandaloneTravelPayment({
    req,
    res,
    Model: ReceivePayment,
    recordLabel: "Travel receive payment",
    recordField: "payment",
    originModule: TRAVEL_RECEIVE_PAYMENT_ORIGIN,
    sourceTypes: TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES.receive,
    activityModule: "travel.payments",
    notFoundMessage: "Travel receive payment not found",
    failureMessage: "Travel receive payment delete failed",
  });

exports.reverseTravelVendorPayment = (req, res) =>
  reverseStandaloneTravelPayment({
    req,
    res,
    Model: PayBill,
    recordLabel: "Travel vendor payment",
    recordField: "payment",
    originModule: TRAVEL_VENDOR_PAYMENT_ORIGIN,
    sourceTypes: TRAVEL_PAYMENT_REVERSAL_SOURCE_TYPES.vendor,
    activityModule: "travel.vendorPayments",
    notFoundMessage: "Travel vendor payment not found",
    failureMessage: "Travel vendor payment delete failed",
  });

for (const operation of [
  "createTravelReceivePayment", "createTravelVendorPayment", "reverseTravelReceivePayment", "reverseTravelVendorPayment",
]) {
  exports[operation] = withLegacyFinancialFence(exports[operation]);
}
