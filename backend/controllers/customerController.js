const Customer = require("../models/Customer");
const Party = require("../models/Party");
const JournalEntry = require("../models/JournalEntry");
const Account = require("../models/Account");
const { getCustomerBalanceFromJournal } = require("../utils/balanceHelper");
const { recalculateAccountBalance } = require("../utils/accountHelper");
const Invoice = require("../models/Invoice");
const RefundInvoice = require("../models/RefundInvoice");
const ReceivePayment = require("../models/ReceivePayment");
const Counter = require("../models/Counter");
const mongoose = require("mongoose");
const { logActivity } = require("../utils/activityLogger");
const {
  MODULE_SCOPES,
  applyModuleScopeFilter,
  getRequestedModuleScope,
  normalizeModuleScope,
} = require("../utils/moduleScope");
const {
  getTravelCustomerBalanceMap,
  roundMoney,
} = require("../services/travel/travelAccountingMetricsService");
const {
  convertTravelCustomerToParty: convertTravelCustomerToPartyService,
} = require("../services/travel/travelPartyConversionService");
const {
  enrichCustomerLedgerRows,
  getCustomerLedgerCore,
} = require("../services/customerLedgerCoreService");
const {
  getCurrentBusinessTimeInput,
  parseBusinessDateTime,
} = require("../utils/businessDate");

const escapeRegex = (text = "") => {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const hasOwn = (object, key) =>
  Object.prototype.hasOwnProperty.call(object || {}, key);

const TRAVEL_CUSTOMER_OPENING_ORIGIN = "travel_customer_opening_balance";
const TRAVEL_OPENING_BALANCE_CODE = "TRAVEL_OPENING_BALANCE";

const getCurrentTravelOpeningTimestamp = () => {
  const time = getCurrentBusinessTimeInput();

  return {
    date: parseBusinessDateTime(new Date(), time, {
      defaultTime: "00:00",
      label: "travel opening balance date",
    }),
    time,
  };
};

const generateCustomerAccountCode = async (userId) => {
  const lastAcc = await Account.findOne({
    userId,
    code: { $regex: /^ACC-\d+$/ },
  })
    .sort({ createdAt: -1 })
    .lean();

  let code = "ACC-0001";

  if (lastAcc?.code) {
    const lastNum = Number(lastAcc.code.replace("ACC-", ""));
    if (!isNaN(lastNum)) {
      code = `ACC-${String(lastNum + 1).padStart(4, "0")}`;
    }
  }

  return code;
};

const getOrCreateTravelOpeningBalanceAccount = async (userId) => {
  let openingAccount = await Account.findOne({
    userId,
    code: TRAVEL_OPENING_BALANCE_CODE,
  });

  if (!openingAccount) {
    return Account.create({
      userId,
      name: "travel opening balance equity",
      type: "Equity",
      normalBalance: "credit",
      code: TRAVEL_OPENING_BALANCE_CODE,
      category: "other",
      isSystem: true,
      isActive: true,
      moduleScope: MODULE_SCOPES.TRAVEL,
    });
  }

  if (
    openingAccount.moduleScope !== MODULE_SCOPES.TRAVEL ||
    openingAccount.isSystem !== true
  ) {
    openingAccount.moduleScope = MODULE_SCOPES.TRAVEL;
    openingAccount.isSystem = true;
    openingAccount.isActive = true;
    await openingAccount.save();
  }

  return openingAccount;
};

const resolveTravelCustomerOpeningBalance = (body = {}, fallback = 0) => {
  const hasAmount = hasOwn(body, "openingBalanceAmount");
  const hasDirection = hasOwn(body, "openingBalanceDirection");
  const hasSigned = hasOwn(body, "openingBalance");

  if (!hasAmount && !hasDirection && !hasSigned) {
    return Number(fallback) || 0;
  }

  const rawAmount = hasAmount ? body.openingBalanceAmount : body.openingBalance;
  const amount = Math.abs(Number(rawAmount) || 0);

  if (amount === 0) {
    return 0;
  }

  const direction = String(
    body.openingBalanceDirection || body.openingBalanceType || "",
  )
    .trim()
    .toLowerCase();

  if (["credit", "payable", "advance"].includes(direction)) {
    return -amount;
  }

  if (["receivable", "debit", "due"].includes(direction)) {
    return amount;
  }

  if (hasSigned) {
    return Number(body.openingBalance) || 0;
  }

  return amount;
};

const replaceTravelCustomerOpeningBalanceJournal = async ({
  userId,
  customer,
  accountId,
  openingBalance,
}) => {
  const amount = Number(openingBalance) || 0;
  const oldJournals = await JournalEntry.find({
    customerId: customer._id,
    createdBy: userId,
    sourceType: "travel_adjustment",
    originModule: TRAVEL_CUSTOMER_OPENING_ORIGIN,
    moduleScope: MODULE_SCOPES.TRAVEL,
    isDeleted: false,
  }).lean();

  if (oldJournals.length > 0) {
    await JournalEntry.updateMany(
      {
        customerId: customer._id,
        createdBy: userId,
        sourceType: "travel_adjustment",
        originModule: TRAVEL_CUSTOMER_OPENING_ORIGIN,
        isDeleted: false,
      },
      {
        $set: { isDeleted: true },
      },
    );

    const oldAccountIds = new Set();
    oldJournals.forEach((journal) => {
      (journal.lines || []).forEach((line) => {
        if (line?.account) oldAccountIds.add(String(line.account));
      });
    });

    for (const oldAccountId of oldAccountIds) {
      await recalculateAccountBalance(oldAccountId);
    }
  }

  if (amount === 0) {
    await recalculateAccountBalance(accountId);
    return null;
  }

  const absAmount = Math.abs(amount);
  const openingBalanceAccount = await getOrCreateTravelOpeningBalanceAccount(userId);
  const journal = await JournalEntry.create({
    ...getCurrentTravelOpeningTimestamp(),
    description: "Travel Customer Opening Balance",
    createdBy: userId,
    customerId: customer._id,
    sourceType: "travel_adjustment",
    originModule: TRAVEL_CUSTOMER_OPENING_ORIGIN,
    referenceId: customer._id,
    billNo: `TCO-${String(customer._id).slice(-6).toUpperCase()}`,
    lines:
      amount > 0
        ? [
            {
              account: accountId,
              type: "debit",
              amount: absAmount,
            },
            {
              account: openingBalanceAccount._id,
              type: "credit",
              amount: absAmount,
            },
          ]
        : [
            {
              account: openingBalanceAccount._id,
              type: "debit",
              amount: absAmount,
            },
            {
              account: accountId,
              type: "credit",
              amount: absAmount,
            },
          ],
  });

  await recalculateAccountBalance(accountId);
  await recalculateAccountBalance(openingBalanceAccount._id);

  return journal;
};

const buildTravelCustomerResponse = async (userId, customer) => {
  const record = await Customer.findOne({
    _id: customer._id,
    createdBy: userId,
  })
    .select("name email phone address type moduleScope isActive hiddenReason deletedAt deleteReason openingBalance account createdAt updatedAt")
    .populate("account", "_id name code type category normalBalance isActive moduleScope")
    .lean();

  const balanceMap = await getTravelCustomerBalanceMap(userId, [record]);
  const accountId = String(record?.account?._id || record?.account || "");
  const balance = roundMoney(balanceMap.get(accountId) || 0);

  return {
    ...record,
    balance,
    currentReceivable: Math.max(balance, 0),
    customerCredit: Math.max(-balance, 0),
  };
};

const getCustomerDataVersion = async (req, res) => {
  try {
    const userId =
      req.user?.businessOwnerId || req.user?.id || req.user?._id || req.userId;

    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({
        message: "Invalid user",
      });
    }

    const objectUserId = new mongoose.Types.ObjectId(userId);

    const customerVersionQuery = applyModuleScopeFilter(
      {
        createdBy: objectUserId,
      },
      getRequestedModuleScope(req.query, MODULE_SCOPES.TRADING),
    );

    const [latestCustomer, latestJournal] = await Promise.all([
      Customer.findOne(customerVersionQuery)
        .sort({ updatedAt: -1 })
        .select("updatedAt")
        .lean(),

      JournalEntry.findOne({
        createdBy: objectUserId,
        customerId: { $ne: null },
      })
        .sort({ updatedAt: -1 })
        .select("updatedAt")
        .lean(),
    ]);

    const customerTime = latestCustomer?.updatedAt
      ? new Date(latestCustomer.updatedAt).getTime()
      : 0;

    const journalTime = latestJournal?.updatedAt
      ? new Date(latestJournal.updatedAt).getTime()
      : 0;

    const version = Math.max(customerTime, journalTime);

    return res.json({
      version: String(version),
    });
  } catch (error) {
    console.error("Get Customer Data Version Error:", error);

    return res.status(500).json({
      message: "Failed to check customer data version",
    });
  }
};

// ✅ 1. Get customers with Active / Hidden support
const getCustomers = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;

    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({
        message: "Invalid or missing user",
      });
    }

    const objectUserId = new mongoose.Types.ObjectId(userId);

    const requestQuery = req.scopedQuery || req.query || {};
    const { search = "", status = "active", light = "" } = requestQuery;

    // ✅ Safe status value
    const safeStatus = ["active", "hidden", "all"].includes(status)
      ? status
      : "active";

    const query = {
      createdBy: objectUserId,
    };

    applyModuleScopeFilter(
      query,
      getRequestedModuleScope(requestQuery, MODULE_SCOPES.TRADING),
    );

    // ✅ Active / Hidden / All filter
    if (safeStatus === "active") {
      query.isActive = true;
    } else if (safeStatus === "hidden") {
      query.isActive = false;
    }

    // ✅ Safe search
    const cleanSearch = String(search || "").trim();

    if (cleanSearch) {
      query.name = {
        $regex: escapeRegex(cleanSearch),
        $options: "i",
      };
    }

    const isLightRequest = light === "true";
    const customerSelect = isLightRequest
      ? "name email phone address type moduleScope isActive createdAt updatedAt"
      : "name email phone address creditLimit type moduleScope isActive hiddenReason openingBalance account createdBy createdAt updatedAt";

    let customersQuery = Customer.find(query).select(customerSelect);

    if (!isLightRequest) {
      customersQuery = customersQuery.populate(
        "account",
        "_id name code type category normalBalance isActive",
      );
    }

    const customers = await customersQuery
      .sort({ createdAt: -1 })
      .lean();

    if (customers.length === 0) {
      return res.json([]);
    }

    if (isLightRequest) {
      return res.json(customers);
    }

    // ✅ Customer account IDs collect
    const accountIds = customers
      .map((customer) => {
        if (!customer.account) return null;

        return customer.account._id || customer.account;
      })
      .filter(Boolean)
      .map((accountId) => new mongoose.Types.ObjectId(accountId));

    let balances = [];

    if (accountIds.length > 0) {
      balances = await JournalEntry.aggregate([
        {
          $match: {
            createdBy: objectUserId,
            isDeleted: false,
            "lines.account": {
              $in: accountIds,
            },
          },
        },
        {
          $unwind: "$lines",
        },
        {
          $match: {
            "lines.account": {
              $in: accountIds,
            },
          },
        },
        {
          $group: {
            _id: "$lines.account",

            debit: {
              $sum: {
                $cond: [
                  {
                    $eq: ["$lines.type", "debit"],
                  },
                  "$lines.amount",
                  0,
                ],
              },
            },

            credit: {
              $sum: {
                $cond: [
                  {
                    $eq: ["$lines.type", "credit"],
                  },
                  "$lines.amount",
                  0,
                ],
              },
            },
          },
        },
        {
          $project: {
            _id: 1,
            balance: {
              $subtract: ["$debit", "$credit"],
            },
          },
        },
      ]);
    }

    const balanceMap = new Map();

    for (const item of balances) {
      balanceMap.set(item._id.toString(), Number(item.balance) || 0);
    }

    const result = customers.map((customer) => {
      const accountId =
        customer.account?._id?.toString() || customer.account?.toString() || "";

      return {
        ...customer,

        hiddenReason:
          customer.isActive === false ? customer.hiddenReason || null : null,

        balance: balanceMap.get(accountId) || 0,
      };
    });

    return res.json(result);
  } catch (error) {
    console.error("❌ Get Customers Error:", error);

    return res.status(500).json({
      message: "Server Error",
      error: error.message,
    });
  }
};

// ✅ 2. Add new customer with linked account & opening balance
const addCustomer = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const { name, email, phone, address, type, openingBalance, moduleScope } =
      req.body;

    const cleanName = String(name || "").trim();

    if (!cleanName) {
      return res.status(400).json({
        message: "Customer name is required",
      });
    }

    const safeModuleScope = normalizeModuleScope(
      moduleScope,
      MODULE_SCOPES.TRADING,
    );

    // 🔍 Check duplicate active customer (same name)
    const existingCustomer = await Customer.findOne({
      name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
      createdBy: userId,
      isActive: true,
    });

    if (existingCustomer) {
      return res.status(200).json({
        duplicate: true,
        message: "Customer already exists",
        customerId: existingCustomer._id,
      });
    }

    // 🔢 Generate SAFE unique account code (ACC-0001, ACC-0002, ...)
    const lastAcc = await Account.findOne({
      userId,
      code: { $regex: /^ACC-\d+$/ },
    })
      .sort({ createdAt: -1 })
      .lean();

    let newCode = "ACC-0001";

    if (lastAcc && lastAcc.code) {
      const lastNum = Number(lastAcc.code.replace("ACC-", ""));
      if (!isNaN(lastNum)) {
        newCode = `ACC-${String(lastNum + 1).padStart(4, "0")}`;
      }
    }

    // 🧾 Create linked account
    const account = await Account.create({
      userId,
      name: `Customer: ${cleanName}`,
      type: "Asset",
      normalBalance: "debit",
      code: newCode,
      category: "customer",
      isActive: true,

      openingBalance: 0,
    });

    // 👤 Create customer
    const customer = new Customer({
      name: cleanName,
      email,
      phone,
      address,
      type,
      moduleScope: safeModuleScope,
      openingBalance: Number(openingBalance) || 0,
      account: account._id,
      createdBy: userId,
    });

    await customer.save();

    // ✅ Opening Sale Invoice
    if (openingBalance && Number(openingBalance) > 0) {
      let counter = await Counter.findOne({
        type: "sale_invoice",
        userId,
      });

      if (!counter) {
        counter = await Counter.create({
          type: "sale_invoice",
          userId,
          seq: 1000,
        });
      }

      counter.seq += 1;
      await counter.save();

      const openingInvoice = await Invoice.create({
        billNo: counter.seq.toString(),
        customerName: customer.name,
        customerPhone: customer.phone,
        invoiceDate: new Date(),
        items: [],
        totalAmount: Number(openingBalance),
        paidAmount: 0,
        status: "Unpaid",
        notes: "Opening Balance",
        isOpening: true,
        createdBy: userId,

        accountId: account._id,
        customerId: customer._id,
      });

      const openingBalanceAccount = await Account.findOne({
        userId,
        code: "OPENING_BALANCE",
      });

      const journal = await JournalEntry.create({
        date: new Date(),
        description: "Opening Balance Customer Invoice",
        createdBy: userId,
        customerId: customer._id,
        sourceType: "opening_sale_invoice",
        invoiceId: openingInvoice._id,

        billNo: openingInvoice.billNo,

        lines: [
          {
            account: account._id,
            type: "debit",
            amount: Number(openingBalance),
          },

          {
            account: openingBalanceAccount._id,
            type: "credit",
            amount: Number(openingBalance),
          },
        ],
      });

      openingInvoice.journalEntryId = journal._id;
      await openingInvoice.save();
    }

    // ✅ Opening Refund Invoice
    if (openingBalance && Number(openingBalance) < 0) {
      let counter = await Counter.findOne({
        type: "refund_invoice",
        userId,
      });

      if (!counter) {
        counter = await Counter.create({
          type: "refund_invoice",
          userId,
          seq: 1000,
        });
      }

      counter.seq += 1;
      await counter.save();

      const openingRefund = await RefundInvoice.create({
        billNo: counter.seq.toString(),
        customerName: customer.name,
        customerPhone: customer.phone,
        invoiceDate: new Date(),
        items: [],
        totalAmount: Math.abs(Number(openingBalance)),
        paidAmount: 0,
        status: "Unpaid",
        paymentType: "credit",
        notes: "Opening Balance",
        isOpening: true,
        createdBy: userId,
        accountId: account._id,
        customerId: customer._id,
      });

      const openingBalanceAccount = await Account.findOne({
        userId,
        code: "OPENING_BALANCE",
      });

      await JournalEntry.create({
        date: new Date(),
        description: "Opening Balance Customer Refund",
        createdBy: userId,
        customerId: customer._id,
        sourceType: "opening_refund_invoice",
        invoiceId: openingRefund._id,

        lines: [
          {
            account: openingBalanceAccount._id,
            type: "debit",
            amount: Math.abs(Number(openingBalance)),
          },

          {
            account: account._id,
            type: "credit",
            amount: Math.abs(Number(openingBalance)),
          },
        ],
      });
    }

    await logActivity({
      req,
      action: "create",
      module: "customers",
      entityType: "Customer",
      entityId: customer._id,
      title: `Customer ${customer.name}`,
      description: `${customer.name} Customer بنایا گیا`,
      after: {
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
        type: customer.type,
        moduleScope: customer.moduleScope,
        openingBalance: customer.openingBalance,
      },
    });

    res.status(201).json(customer);
  } catch (error) {
    res.status(500).json({ message: "Server Error" });
  }
};

// ✅ 3. Update customer
const updateCustomer = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const customerId = req.params.id;

    const { name, email, phone, address, type, openingBalance, moduleScope } =
      req.body;
    // 1️⃣ جس customer کو edit کر رہے ہیں، وہ نکالو
    const currentCustomer = await Customer.findOne({
      _id: customerId,
      createdBy: userId,
      isActive: true,
    });

    if (!currentCustomer) {
      return res.status(404).json({ message: "Customer not found" });
    }

    // 2️⃣ اگر نام change ہو رہا ہے
    if (name && name.toLowerCase() !== currentCustomer.name.toLowerCase()) {
      // same نام والا دوسرا customer ڈھونڈو
      const otherCustomer = await Customer.findOne({
        name: new RegExp(`^${name}$`, "i"),
        createdBy: userId,
        isActive: true,
        _id: { $ne: currentCustomer._id },
      });

      if (otherCustomer) {
        // 3️⃣ دونوں کا ledger (journal) ہے یا نہیں؟
        const currentLedgerCount = await JournalEntry.countDocuments({
          customerId: currentCustomer._id,
          isDeleted: false,
        });

        const otherLedgerCount = await JournalEntry.countDocuments({
          customerId: otherCustomer._id,
          isDeleted: false,
        });

        // 4️⃣ اگر دونوں کے ledger موجود ہیں → MERGE پوچھو
        if (currentLedgerCount > 0 && otherLedgerCount > 0) {
          return res.status(200).json({
            mergeRequired: true,
            message: "Customer with same name exists. Merge?",
            sourceCustomerId: currentCustomer._id,
            targetCustomerId: otherCustomer._id,
          });
        }

        // 5️⃣ ورنہ name change allow نہیں
        return res.status(400).json({
          message: "Customer name already exists. Please choose another name.",
        });
      }
    }

    // 6️⃣ Safe update
    currentCustomer.name = name || currentCustomer.name;
    currentCustomer.email = email || currentCustomer.email;
    currentCustomer.phone = phone || currentCustomer.phone;
    currentCustomer.address = address || currentCustomer.address;
    currentCustomer.type = type || currentCustomer.type;

    if (hasOwn(req.body, "moduleScope")) {
      currentCustomer.moduleScope = normalizeModuleScope(
        moduleScope,
        currentCustomer.moduleScope || MODULE_SCOPES.TRADING,
      );
    }

    currentCustomer.openingBalance = Number(openingBalance) || 0;

    const beforeUpdate = {
      name: currentCustomer.name,
      phone: currentCustomer.phone,
      email: currentCustomer.email,
      address: currentCustomer.address,
      type: currentCustomer.type,
      moduleScope: currentCustomer.moduleScope,
      openingBalance: currentCustomer.openingBalance,
    };

    await currentCustomer.save();

    await logActivity({
      req,
      action: "update",
      module: "customers",
      entityType: "Customer",
      entityId: currentCustomer._id,
      title: `Customer ${currentCustomer.name}`,
      description: `${currentCustomer.name} Customer Update کیا گیا`,
      before: beforeUpdate,
      after: {
        name: currentCustomer.name,
        phone: currentCustomer.phone,
        email: currentCustomer.email,
        address: currentCustomer.address,
        type: currentCustomer.type,
        moduleScope: currentCustomer.moduleScope,
        openingBalance: currentCustomer.openingBalance,
      },
    });

    res.json(currentCustomer);
  } catch (error) {
    res.status(500).json({ message: "Server Error" });
  }
};

// ✅ Delete OR Deactivate customer (Smart rule)
const deleteCustomer = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const customerId = req.params.id;

    const customer = await Customer.findOne({
      _id: customerId,
      createdBy: userId,
      isActive: true,
    });

    if (!customer) {
      return res.status(404).json({ message: "Customer not found" });
    }

    // 🔍 Check: is there ANY transaction?
    const hasLedger = await JournalEntry.exists({
      customerId: customer._id,
      isDeleted: false,
    });

    // 🟥 CASE 1: Ledger exists → Hide only
    if (hasLedger) {
      customer.isActive = false;
      customer.hiddenReason = "deleted";

      await customer.save();

      await logActivity({
        req,
        action: "delete",
        module: "customers",
        entityType: "Customer",
        entityId: customer._id,
        title: `Customer ${customer.name}`,
        description: `${customer.name} Hidden کیا گیا`,
        before: {
          name: customer.name,
          phone: customer.phone,
        },
        after: {
          status: "hidden",
        },
      });

      // ✅ Deactivate linked account also
      await Account.updateOne(
        { _id: customer.account },
        {
          $set: {
            isActive: false,
          },
        },
      );

      return res.json({
        message: "Customer has transactions, moved to hidden",
        status: "inactive",
        hiddenReason: "deleted",
      });
    }

    await Invoice.deleteMany({
      customerId: customer._id,
      isOpening: true,
    });

    // ✅ delete opening refunds
    await RefundInvoice.deleteMany({
      customerId: customer._id,
      isOpening: true,
    });

    // ✅ delete related opening journals
    await JournalEntry.deleteMany({
      customerId: customer._id,
      sourceType: {
        $in: ["opening_sale_invoice", "opening_refund_invoice"],
      },
    });

    // ✅ delete customer
    await Customer.deleteOne({
      _id: customer._id,
    });

    await logActivity({
      req,
      action: "delete",
      module: "customers",
      entityType: "Customer",
      entityId: customer._id,
      title: `Customer ${customer.name}`,
      description: `${customer.name} Permanently Delete کیا گیا`,
      before: {
        name: customer.name,
        phone: customer.phone,
      },
      after: {
        status: "deleted",
      },
    });

    // ✅ delete linked account
    await Account.deleteOne({
      _id: customer.account,
    });

    return res.json({
      message: "Customer deleted permanently (no transactions)",
      status: "deleted",
    });
  } catch (error) {
    console.error("❌ Delete/Deactivate customer error:", error);
    res.status(500).json({ message: "Server Error" });
  }
};

// ✅ Restore deleted Customer from Hidden
const restoreCustomer = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const customerId = req.params.id;

    const customer = await Customer.findOne({
      _id: customerId,
      createdBy: userId,
      isActive: false,
    });

    if (!customer) {
      return res.status(404).json({
        message: "Hidden customer not found",
      });
    }

    // ❌ Converted or merged customer cannot be restored
    if (customer.hiddenReason !== "deleted") {
      return res.status(400).json({
        message: "Only deleted customers can be restored",
      });
    }

    // ✅ Check same-name active customer
    const activeCustomerExists = await Customer.exists({
      _id: { $ne: customer._id },
      name: new RegExp(`^${escapeRegex(customer.name)}$`, "i"),
      createdBy: userId,
      isActive: true,
    });

    if (activeCustomerExists) {
      return res.status(400).json({
        message: "Active customer with same name already exists",
      });
    }

    // ✅ Check same-name active party
    const activePartyExists = await Party.exists({
      name: new RegExp(`^${escapeRegex(customer.name)}$`, "i"),
      userId,
      isDeleted: false,
      isActive: true,
    });

    if (activePartyExists) {
      return res.status(400).json({
        message: "Active party with same name already exists",
      });
    }

    customer.isActive = true;
    customer.hiddenReason = null;

    await customer.save();

    await logActivity({
      req,
      action: "restore",
      module: "customers",
      entityType: "Customer",
      entityId: customer._id,
      title: `Customer ${customer.name}`,
      description: `${customer.name} Restore کیا گیا`,
    });

    await Account.updateOne(
      {
        _id: customer.account,
        userId,
      },
      {
        $set: {
          isActive: true,
        },
      },
    );

    return res.json({
      message: "Customer restored successfully",
      customer,
    });
  } catch (error) {
    console.error("❌ Restore Customer Error:", error);

    return res.status(500).json({
      message: "Customer restore failed",
      error: error.message,
    });
  }
};

const createPartyOpeningFromCustomer = async ({
  userId,
  party,
  partyAccountId,
  openingBalance,
}) => {
  const amount = Number(openingBalance) || 0;
  if (amount === 0) return null;

  let openingBalanceAccount = await Account.findOne({
    userId,
    code: "OPENING_BALANCE",
  });

  if (!openingBalanceAccount) {
    openingBalanceAccount = await Account.create({
      userId,
      name: "opening balance equity",
      type: "Equity",
      normalBalance: "credit",
      code: "OPENING_BALANCE",
      category: "other",
      isSystem: true,
    });
  }

  if (amount > 0) {
    let counter = await Counter.findOne({
      type: "sale_invoice",
      userId,
    });

    if (!counter) {
      counter = await Counter.create({
        type: "sale_invoice",
        userId,
        seq: 1000,
      });
    }

    counter.seq += 1;
    await counter.save();

    const openingInvoice = await Invoice.create({
      billNo: counter.seq.toString(),
      customerName: party.name,
      customerPhone: party.phone || "",
      invoiceDate: new Date(),
      items: [],
      totalAmount: amount,
      paidAmount: 0,
      status: "Unpaid",
      notes: "Opening Balance From Customer",
      isOpening: true,
      createdBy: userId,
      accountId: partyAccountId,
      partyId: party._id,
    });

    const journal = await JournalEntry.create({
      date: new Date(),
      description: "Opening Balance Party From Customer",
      createdBy: userId,
      partyId: party._id,
      sourceType: "opening_sale_invoice",
      invoiceId: openingInvoice._id,
      referenceId: openingInvoice._id,
      billNo: openingInvoice.billNo,
      lines: [
        {
          account: partyAccountId,
          type: "debit",
          amount,
        },
        {
          account: openingBalanceAccount._id,
          type: "credit",
          amount,
        },
      ],
    });

    openingInvoice.journalEntryId = journal._id;
    await openingInvoice.save();

    return journal;
  }

  if (amount < 0) {
    const absAmount = Math.abs(amount);

    let counter = await Counter.findOne({
      type: "refund_invoice",
      userId,
    });

    if (!counter) {
      counter = await Counter.create({
        type: "refund_invoice",
        userId,
        seq: 1000,
      });
    }

    counter.seq += 1;
    await counter.save();

    const openingRefund = await RefundInvoice.create({
      billNo: counter.seq.toString(),
      customerName: party.name,
      customerPhone: party.phone || "",
      invoiceDate: new Date(),
      items: [],
      totalAmount: absAmount,
      paidAmount: 0,
      paymentType: "credit",
      notes: "Opening Balance From Customer",
      isOpening: true,
      createdBy: userId,
      accountId: partyAccountId,
      partyId: party._id,
    });

    return await JournalEntry.create({
      date: new Date(),
      description: "Opening Balance Party Refund From Customer",
      createdBy: userId,
      partyId: party._id,
      sourceType: "opening_refund_invoice",
      invoiceId: openingRefund._id,
      referenceId: openingRefund._id,
      billNo: openingRefund.billNo,
      lines: [
        {
          account: openingBalanceAccount._id,
          type: "debit",
          amount: absAmount,
        },
        {
          account: partyAccountId,
          type: "credit",
          amount: absAmount,
        },
      ],
    });
  }
};

const convertCustomerToParty = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const customerId = req.params.id;

    const customer = await Customer.findOne({
      _id: customerId,
      createdBy: userId,
      isActive: true,
    });

    if (!customer) {
      return res.status(404).json({ message: "Customer not found" });
    }

    const existingParty = await Party.findOne({
      name: new RegExp(`^${escapeRegex(customer.name)}$`, "i"),
      userId,
      isDeleted: false,
      isActive: true,
    });

    if (existingParty) {
      return res.status(400).json({
        message: "Party with same name already exists",
      });
    }

    const closingBalance = await getCustomerBalanceFromJournal(
      customer._id,
      userId,
    );

    const lastAcc = await Account.findOne({
      userId,
      code: { $regex: /^ACC-\d+$/ },
    }).sort({ createdAt: -1 });

    let code = "ACC-0001";

    if (lastAcc?.code) {
      const lastNum = Number(lastAcc.code.replace("ACC-", ""));
      if (!isNaN(lastNum)) {
        code = `ACC-${String(lastNum + 1).padStart(4, "0")}`;
      }
    }

    const partyAccount = await Account.create({
      userId,
      name: customer.name,
      type: "Asset",
      normalBalance: "debit",
      code,
      category: "party",
      openingBalance: 0,
    });

    const party = await Party.create({
      name: customer.name,
      phone: customer.phone || "",
      email: customer.email || "",
      address: customer.address || "",
      role: "both",
      openingBalance: closingBalance,
      account: partyAccount._id,
      userId,
    });

    await createPartyOpeningFromCustomer({
      userId,
      party,
      partyAccountId: partyAccount._id,
      openingBalance: closingBalance,
    });

    customer.isActive = false;
    customer.hiddenReason = "converted";

    await customer.save();

    await Account.updateOne(
      { _id: customer.account },
      { $set: { isActive: false } },
    );

    await recalculateAccountBalance(partyAccount._id);

    await logActivity({
      req,
      action: "convert",
      module: "customers",
      entityType: "Customer",
      entityId: customer._id,
      title: `Customer ${customer.name}`,
      description: `${customer.name} کو Party میں Convert کیا گیا`,
    });

    return res.status(201).json({
      message: "Customer converted to party successfully",
      party,
      openingBalance: closingBalance,
    });
  } catch (error) {
    console.error("❌ Convert Customer To Party Error:", error);
    res.status(500).json({
      message: "Convert customer to party failed",
      error: error.message,
    });
  }
};

// ✅ CONFIRM MERGE CUSTOMERS (PRO LEVEL – FUTURE SAFE)
const confirmMergeCustomers = async (req, res) => {
  const session = await mongoose.startSession();

  try {
    const userId = req.user?.id || req.userId;
    const { sourceCustomerId, targetCustomerId } = req.body;

    if (
      !mongoose.Types.ObjectId.isValid(String(sourceCustomerId)) ||
      !mongoose.Types.ObjectId.isValid(String(targetCustomerId))
    ) {
      return res.status(400).json({ message: "Invalid merge request" });
    }

    if (sourceCustomerId === targetCustomerId) {
      return res.status(400).json({ message: "Cannot merge same record" });
    }

    let mergeResult = null;

    await session.withTransaction(async () => {
      const sourceCustomer = await Customer.findOne(
        applyModuleScopeFilter(
          {
            _id: sourceCustomerId,
            createdBy: userId,
            isActive: true,
          },
          MODULE_SCOPES.TRADING,
        ),
      ).session(session);

      const targetCustomer = await Customer.findOne(
        applyModuleScopeFilter(
          {
            _id: targetCustomerId,
            createdBy: userId,
            isActive: true,
          },
          MODULE_SCOPES.TRADING,
        ),
      ).session(session);

      if (!sourceCustomer || !targetCustomer) {
        const error = new Error("Customer not found");
        error.statusCode = 404;
        throw error;
      }

      const sourceAccountId = sourceCustomer.account;
      const targetAccountId = targetCustomer.account;

      if (!sourceAccountId || !targetAccountId) {
        const error = new Error("Customer account missing");
        error.statusCode = 400;
        throw error;
      }

      if (sourceAccountId.toString() === targetAccountId.toString()) {
        const error = new Error("Cannot merge customers with the same account");
        error.statusCode = 400;
        throw error;
      }

    // 🔥 1️⃣ Update Journal customerId
      await JournalEntry.updateMany(
        {
          customerId: sourceCustomer._id,
          createdBy: userId,
          isDeleted: false,
        },
        { $set: { customerId: targetCustomer._id } },
        { session },
      );

    // 🔥 2️⃣ Update Journal lines account
      await JournalEntry.updateMany(
        {
          createdBy: userId,
          isDeleted: false,
          "lines.account": sourceAccountId,
        },
        {
          $set: {
            "lines.$[line].account": targetAccountId,
          },
        },
        {
          arrayFilters: [{ "line.account": sourceAccountId }],
          session,
        },
      );

      await Promise.all([
        Invoice.updateMany(
          {
            customerId: sourceCustomer._id,
            createdBy: userId,
          },
          { $set: { customerId: targetCustomer._id } },
          { session },
        ),
        RefundInvoice.updateMany(
          {
            customerId: sourceCustomer._id,
            createdBy: userId,
          },
          { $set: { customerId: targetCustomer._id } },
          { session },
        ),
        ReceivePayment.updateMany(
          {
            customer: sourceCustomer._id,
            userId,
          },
          { $set: { customer: targetCustomer._id } },
          { session },
        ),
      ]);

    // 🔥 3️⃣ Deactivate source customer
    sourceCustomer.isActive = false;
    sourceCustomer.hiddenReason = "merged";

      await sourceCustomer.save({ session });

    // 🔥 4️⃣ Deactivate source account
      await Account.updateOne(
        { _id: sourceAccountId, userId },
        { $set: { isActive: false } },
        { session },
      );

      mergeResult = {
        sourceCustomer,
        targetCustomer,
        sourceAccountId,
        targetAccountId,
      };
    });

    await Promise.all([
      recalculateAccountBalance(mergeResult.targetAccountId),
      recalculateAccountBalance(mergeResult.sourceAccountId),
    ]);

    await logActivity({
      req,
      action: "merge",
      module: "customers",
      entityType: "Customer",
      entityId: mergeResult.targetCustomer._id,
      title: `Customer Merge`,
      description: `${mergeResult.sourceCustomer.name} merged into ${mergeResult.targetCustomer.name}`,
    });
    return res.json({
      message: "Customers merged successfully",
      mergedInto: mergeResult.targetCustomer._id,
    });
  } catch (error) {
    console.error("Confirm merge error:", error);
    return res.status(error.statusCode || 500).json({
      message: error.message || "Merge failed",
    });
  } finally {
    session.endSession();
  }
};

// 📘 CUSTOMER DETAILED LEDGER (Invoice + Payment + Refund)

const getCustomerDetailedLedger = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const { id: customerId } = req.params;
    const { startDate, endDate, moduleScope = "" } = req.query;

    const core = await getCustomerLedgerCore({
      customerId,
      userId,
      startDate,
      endDate,
      moduleScope,
    });
    const ledger = await enrichCustomerLedgerRows({
      ledger: core.ledger,
      userId,
    });

    return res.json({
      customerName: core.customerName,
      openingBalance: Number(core.openingBalance || 0),
      totalDebit: Number(core.totalDebit || 0),
      totalCredit: Number(core.totalCredit || 0),
      closingBalance: Number(core.closingBalance || 0),
      ledger,
    });
  } catch (error) {
    console.error("Customer Detailed Ledger Error:", error);

    return res.status(error.statusCode || 500).json({
      message: error.message || "Server error",
      error: error.message,
    });
  }
};

const getTravelCustomers = async (req, res) => {
  if (req.query?.includeBalance === "true") {
    try {
      const userId = req.user?.id || req.userId;

      if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(401).json({ message: "Invalid user" });
      }

      const objectUserId = new mongoose.Types.ObjectId(userId);
      const { search = "", status = "active", limit = 500 } = req.query || {};
      const query = {
        createdBy: objectUserId,
      };

      applyModuleScopeFilter(query, MODULE_SCOPES.TRAVEL);

      if (status === "active") {
        query.isActive = true;
      } else if (status === "hidden") {
        query.isActive = false;
      }

      const cleanSearch = String(search || "").trim();

      if (cleanSearch) {
        query.name = {
          $regex: escapeRegex(cleanSearch),
          $options: "i",
        };
      }

      const limitNumber = Math.min(Math.max(Number(limit) || 500, 1), 1000);
      const customers = await Customer.find(query)
        .select("name email phone address type moduleScope isActive hiddenReason deletedAt deleteReason openingBalance account createdAt updatedAt")
        .populate("account", "_id name code type category normalBalance isActive")
        .sort({ name: 1, createdAt: -1 })
        .limit(limitNumber)
        .lean();

      const balanceMap = await getTravelCustomerBalanceMap(userId, customers);

      return res.json(
        customers.map((customer) => {
          const accountId = String(customer.account?._id || customer.account || "");
          const balance = roundMoney(balanceMap.get(accountId) || 0);

          return {
            ...customer,
            balance,
            currentReceivable: Math.max(balance, 0),
            customerCredit: Math.max(-balance, 0),
          };
        }),
      );
    } catch (error) {
      console.error("Travel customer fetch failed:", error);

      return res.status(500).json({
        message: "Travel customer fetch failed",
        error: error.message,
      });
    }
  }

  const scopedReq = Object.create(req);

  scopedReq.scopedQuery = {
    ...(req.query || {}),
    moduleScope: MODULE_SCOPES.TRAVEL,
    light: "true",
    status: req.query?.status || "active",
  };

  return getCustomers(scopedReq, res);
};

const addTravelCustomer = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const {
      name,
      email = "",
      phone = "",
      address = "",
      type = "regular",
    } = req.body || {};

    const cleanName = String(name || "").trim();

    if (!cleanName) {
      return res.status(400).json({ message: "Customer name is required" });
    }

    const requestedScope = normalizeModuleScope(
      req.body?.moduleScope,
      MODULE_SCOPES.TRAVEL,
    );
    const safeModuleScope =
      requestedScope === MODULE_SCOPES.TRADING
        ? MODULE_SCOPES.TRAVEL
        : requestedScope;
    const openingBalance = resolveTravelCustomerOpeningBalance(req.body, 0);

    const existingCustomer = await Customer.findOne({
      name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
      createdBy: userId,
      isActive: true,
    });

    if (existingCustomer) {
      return res.status(200).json({
        duplicate: true,
        message: "Customer already exists",
        customerId: existingCustomer._id,
      });
    }

    const account = await Account.create({
      userId,
      name: `Customer: ${cleanName}`,
      type: "Asset",
      normalBalance: "debit",
      code: await generateCustomerAccountCode(userId),
      category: "customer",
      isActive: true,
      openingBalance,
      moduleScope: MODULE_SCOPES.TRAVEL,
    });

    const customer = await Customer.create({
      name: cleanName,
      email,
      phone,
      address,
      type,
      moduleScope: safeModuleScope,
      openingBalance,
      account: account._id,
      createdBy: userId,
    });

    await replaceTravelCustomerOpeningBalanceJournal({
      userId,
      customer,
      accountId: account._id,
      openingBalance,
    });

    const responseCustomer = await buildTravelCustomerResponse(userId, customer);

    await logActivity({
      req,
      action: "create",
      module: "travel.customers",
      entityType: "Customer",
      entityId: customer._id,
      title: `Travel customer ${customer.name}`,
      description: `Travel customer ${customer.name} created`,
      after: {
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
        type: customer.type,
        moduleScope: customer.moduleScope,
        openingBalance: customer.openingBalance,
        account: customer.account,
      },
    });

    return res.status(201).json(responseCustomer);
  } catch (error) {
    console.error("Travel customer create failed:", error);

    return res.status(500).json({
      message: "Travel customer create failed",
      error: error.message,
    });
  }
};

const updateTravelCustomer = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const customerId = req.params.id;

    if (!mongoose.Types.ObjectId.isValid(String(customerId))) {
      return res.status(400).json({ message: "Invalid customer ID" });
    }

    const customer = await Customer.findOne(
      applyModuleScopeFilter(
        {
          _id: customerId,
          createdBy: userId,
          isActive: true,
        },
        MODULE_SCOPES.TRAVEL,
      ),
    ).select("_id name email phone address type moduleScope openingBalance account isActive");

    if (!customer) {
      return res.status(404).json({ message: "Travel customer not found" });
    }

    if (
      req.body?.openingBalanceResetTravelOnly === true &&
      customer.moduleScope === MODULE_SCOPES.BOTH
    ) {
      return res.status(409).json({
        message: "Shared customer opening balance cannot be removed from Travel without affecting Trading. Edit the shared account instead.",
      });
    }

    const before = customer.toObject();
    const cleanName = hasOwn(req.body, "name")
      ? String(req.body.name || "").trim()
      : customer.name;

    if (!cleanName) {
      return res.status(400).json({ message: "Customer name is required" });
    }

    if (cleanName.toLowerCase() !== String(customer.name || "").toLowerCase()) {
      const duplicate = await Customer.findOne({
        name: new RegExp(`^${escapeRegex(cleanName)}$`, "i"),
        createdBy: userId,
        isActive: true,
        _id: { $ne: customer._id },
      }).select("_id");

      if (duplicate) {
        return res.status(400).json({
          message: "Customer name already exists. Please choose another name.",
        });
      }
    }

    const requestedScope = normalizeModuleScope(
      req.body?.moduleScope,
      customer.moduleScope || MODULE_SCOPES.TRAVEL,
    );

    const safeModuleScope =
      requestedScope === MODULE_SCOPES.TRADING
        ? MODULE_SCOPES.TRAVEL
        : requestedScope;
    const oldOpeningBalance = Number(customer.openingBalance) || 0;
    const openingBalance = resolveTravelCustomerOpeningBalance(
      req.body,
      oldOpeningBalance,
    );

    customer.name = cleanName;
    if (hasOwn(req.body, "email")) customer.email = req.body.email || "";
    if (hasOwn(req.body, "phone")) customer.phone = req.body.phone || "";
    if (hasOwn(req.body, "address")) customer.address = req.body.address || "";
    if (hasOwn(req.body, "type")) customer.type = req.body.type || customer.type;
    customer.moduleScope = safeModuleScope;
    customer.openingBalance = openingBalance;

    await customer.save();

    await Account.updateOne(
      {
        _id: customer.account,
        userId,
      },
      {
        $set: {
          name: `Customer: ${customer.name}`,
          type: "Asset",
          normalBalance: "debit",
          category: "customer",
          openingBalance,
          moduleScope: MODULE_SCOPES.TRAVEL,
          isActive: customer.isActive,
        },
      },
    );

    if (oldOpeningBalance !== openingBalance) {
      await replaceTravelCustomerOpeningBalanceJournal({
        userId,
        customer,
        accountId: customer.account,
        openingBalance,
      });
    } else {
      await recalculateAccountBalance(customer.account);
    }

    const responseCustomer = await buildTravelCustomerResponse(userId, customer);

    await logActivity({
      req,
      action: "update",
      module: "travel.customers",
      entityType: "Customer",
      entityId: customer._id,
      title: `Travel customer ${customer.name}`,
      description: `Travel customer ${customer.name} updated`,
      before,
      after: {
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
        type: customer.type,
        moduleScope: customer.moduleScope,
        openingBalance: customer.openingBalance,
        account: customer.account,
      },
    });

    return res.json(responseCustomer);
  } catch (error) {
    console.error("Travel customer update failed:", error);

    return res.status(500).json({
      message: "Travel customer update failed",
      error: error.message,
    });
  }
};

const deleteTravelCustomer = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const actorId = req.actorId || userId;
    const customerId = req.params.id;

    if (!mongoose.Types.ObjectId.isValid(String(customerId))) {
      return res.status(400).json({ message: "Invalid customer ID" });
    }

    const customer = await Customer.findOne(
      applyModuleScopeFilter(
        {
          _id: customerId,
          createdBy: userId,
          isActive: true,
        },
        MODULE_SCOPES.TRAVEL,
      ),
    );

    if (!customer) {
      return res.status(404).json({ message: "Travel customer not found" });
    }

    const before = customer.toObject();
    const reason = String(req.body?.deleteReason || req.query?.reason || "").trim();

    if (customer.moduleScope === MODULE_SCOPES.BOTH) {
      if (Number(customer.openingBalance || 0) !== 0) {
        await replaceTravelCustomerOpeningBalanceJournal({
          userId,
          customer,
          accountId: customer.account,
          openingBalance: 0,
        });
      }

      customer.moduleScope = MODULE_SCOPES.TRADING;
      customer.openingBalance = 0;
      await Account.updateOne(
        {
          _id: customer.account,
          userId,
        },
        {
          $set: {
            moduleScope: MODULE_SCOPES.TRADING,
            openingBalance: 0,
          },
        },
      );
    } else {
      customer.isActive = false;
      customer.hiddenReason = "deleted";
      customer.deletedAt = new Date();
      customer.deletedBy = actorId;
      customer.deleteReason = reason;
    }

    await customer.save();

    await logActivity({
      req,
      action: "delete",
      module: "travel.customers",
      entityType: "Customer",
      entityId: customer._id,
      title: `Travel customer ${customer.name}`,
      description:
        before.moduleScope === MODULE_SCOPES.BOTH
          ? `${customer.name} removed from Travel`
          : `${customer.name} archived from Travel`,
      before,
      after: {
        isActive: customer.isActive,
        moduleScope: customer.moduleScope,
        hiddenReason: customer.hiddenReason,
        deleteReason: customer.deleteReason,
      },
    });

    return res.json({
      message:
        before.moduleScope === MODULE_SCOPES.BOTH
          ? "Customer removed from Travel successfully"
          : "Travel customer archived successfully",
      customer,
    });
  } catch (error) {
    console.error("Travel customer delete failed:", error);

    return res.status(500).json({
      message: "Travel customer delete failed",
      error: error.message,
    });
  }
};

const restoreTravelCustomer = async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const customerId = req.params.id;

    if (!mongoose.Types.ObjectId.isValid(String(customerId))) {
      return res.status(400).json({ message: "Invalid customer ID" });
    }

    const customer = await Customer.findOne(
      applyModuleScopeFilter(
        {
          _id: customerId,
          createdBy: userId,
          isActive: false,
        },
        MODULE_SCOPES.TRAVEL,
      ),
    );

    if (!customer) {
      return res.status(404).json({ message: "Hidden travel customer not found" });
    }

    if (customer.hiddenReason !== "deleted") {
      return res.status(400).json({
        message: "Only deleted travel customers can be restored",
      });
    }

    const sameName = new RegExp(`^${escapeRegex(customer.name)}$`, "i");
    const activeCustomerExists = await Customer.exists({
      _id: { $ne: customer._id },
      name: sameName,
      createdBy: userId,
      isActive: true,
    });

    if (activeCustomerExists) {
      return res.status(400).json({
        message: "Active customer with same name already exists",
      });
    }

    const activePartyExists = await Party.exists(
      applyModuleScopeFilter(
        {
          name: sameName,
          userId,
          isDeleted: false,
          isActive: true,
        },
        MODULE_SCOPES.TRAVEL,
      ),
    );

    if (activePartyExists) {
      return res.status(400).json({
        message: "Active party with same name already exists",
      });
    }

    const before = customer.toObject();
    const restoredModuleScope =
      customer.moduleScope === MODULE_SCOPES.BOTH
        ? MODULE_SCOPES.BOTH
        : MODULE_SCOPES.TRAVEL;

    customer.isActive = true;
    customer.hiddenReason = null;
    customer.deletedAt = null;
    customer.deletedBy = null;
    customer.deleteReason = "";
    customer.moduleScope = restoredModuleScope;

    await customer.save();

    await Account.updateOne(
      {
        _id: customer.account,
        userId,
      },
      {
        $set: {
          name: `Customer: ${customer.name}`,
          type: "Asset",
          normalBalance: "debit",
          category: "customer",
          openingBalance: Number(customer.openingBalance || 0),
          moduleScope: restoredModuleScope,
          isActive: true,
        },
      },
    );

    await recalculateAccountBalance(customer.account);

    const responseCustomer = await buildTravelCustomerResponse(userId, customer);

    await logActivity({
      req,
      action: "restore",
      module: "travel.customers",
      entityType: "Customer",
      entityId: customer._id,
      title: `Travel customer ${customer.name}`,
      description: `Travel customer ${customer.name} restored`,
      before,
      after: {
        isActive: customer.isActive,
        moduleScope: customer.moduleScope,
        hiddenReason: customer.hiddenReason,
        account: customer.account,
      },
    });

    return res.json({
      message: "Travel customer restored successfully",
      customer: responseCustomer,
    });
  } catch (error) {
    console.error("Travel customer restore failed:", error);

    return res.status(500).json({
      message: "Travel customer restore failed",
      error: error.message,
    });
  }
};

const convertTravelCustomerToParty = async (req, res) => {
  try {
    const userId =
      req.user?.businessOwnerId || req.user?.id || req.user?._id || req.userId;
    const actorId = req.actorId || req.user?.actorId || req.user?.id || userId;
    const result = await convertTravelCustomerToPartyService({
      userId,
      actorId,
      customerId: req.params.id,
    });

    await logActivity({
      req,
      action: "convert",
      module: "travel.customers",
      moduleScope: MODULE_SCOPES.TRAVEL,
      entityType: "Customer",
      entityId: result.source._id,
      title: `Converted Travel customer ${result.source.name} to Party`,
      before: {
        customerId: result.source._id,
        name: result.source.name,
        account: result.source.account,
      },
      after: {
        partyId: result.party._id,
        role: result.party.role,
        account: result.party.account,
        balance: result.balance,
      },
      metadata: { relinked: result.relinked },
    });

    return res.status(201).json({
      message: "Travel customer converted to Party successfully.",
      party: result.party,
      balance: result.balance,
    });
  } catch (error) {
    console.error("Travel customer conversion failed:", error.message);
    return res.status(error.statusCode || 500).json({
      message: error.message || "Travel customer conversion failed.",
      code: error.code || "TRAVEL_CUSTOMER_CONVERSION_FAILED",
    });
  }
};

module.exports = {
  getCustomers,
  getTravelCustomers,
  getCustomerDataVersion,
  addCustomer,
  addTravelCustomer,
  updateTravelCustomer,
  deleteTravelCustomer,
  restoreTravelCustomer,
  convertTravelCustomerToParty,
  updateCustomer,
  deleteCustomer,
  restoreCustomer,
  confirmMergeCustomers,
  convertCustomerToParty,

  getCustomerDetailedLedger,
};

const { withLegacyFinancialFence } = require("../services/financialFence");
for (const operation of ["addCustomer", "addTravelCustomer", "updateTravelCustomer", "deleteTravelCustomer", "restoreTravelCustomer",
  "convertTravelCustomerToParty", "updateCustomer", "deleteCustomer", "restoreCustomer", "confirmMergeCustomers", "convertCustomerToParty"]) {
  module.exports[operation] = withLegacyFinancialFence(module.exports[operation]);
}
