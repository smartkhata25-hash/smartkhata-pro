const mongoose = require("mongoose");

const Account = require("../../models/Account");
const Customer = require("../../models/Customer");
const Party = require("../../models/Party");
const Supplier = require("../../models/Supplier");
const TravelBooking = require("../../models/TravelBooking");
const TravelRefund = require("../../models/TravelRefund");
const TravelVendorReturn = require("../../models/TravelVendorReturn");
const { recalculateAccountBalances } = require("../../utils/accountHelper");
const {
  getTravelCustomerBalanceMap,
  getTravelVendorBalanceMap,
  roundMoney,
} = require("./travelAccountingMetricsService");

const makeHttpError = (statusCode, message, code) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
};

const escapeRegex = (value = "") =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const cleanString = (value = "") => String(value || "").trim();

const assertTravelOnlyScope = (sourceScope, accountScope) => {
  if (sourceScope !== "travel" || accountScope !== "travel") {
    throw makeHttpError(
      409,
      "This shared record cannot be converted safely because it is also used outside Travel.",
      "SHARED_RECORD_CONVERSION_BLOCKED",
    );
  }
};

const getConvertedPartyBalance = (sourceType, balance) => {
  const normalized = roundMoney(Number(balance || 0));
  return sourceType === "vendor" ? roundMoney(-normalized) : normalized;
};

const replaceVendorReferences = (value, sourceId, partyId) => {
  if (Array.isArray(value)) {
    return value.map((item) => replaceVendorReferences(item, sourceId, partyId));
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  if (value instanceof Date || Buffer.isBuffer(value) || value._bsontype) {
    return value;
  }

  const next = {};
  Object.entries(value).forEach(([key, item]) => {
    next[key] = replaceVendorReferences(item, sourceId, partyId);
  });

  if (next.vendorId && String(next.vendorId) === String(sourceId)) {
    next.vendorId = null;
    next.vendorPartyId = partyId;
    next.vendorType = "party";
  }

  return next;
};

const findDuplicateParty = (userId, name, session) =>
  Party.findOne({
    userId,
    moduleScope: { $in: ["travel", "both"] },
    isDeleted: false,
    isActive: { $ne: false },
    name: new RegExp(`^${escapeRegex(name)}$`, "i"),
  })
    .session(session)
    .select("_id name")
    .lean();

const getOwnedTravelAccount = async (userId, accountId, session) => {
  const account = await Account.findOne({ _id: accountId, userId }).session(session);
  if (!account) {
    throw makeHttpError(409, "The linked Travel account was not found.", "ACCOUNT_NOT_FOUND");
  }
  return account;
};

const createConvertedParty = async ({ source, userId, session, openingBalance, notes = "" }) => {
  const [party] = await Party.create(
    [
      {
        name: cleanString(source.name),
        phone: cleanString(source.phone),
        email: cleanString(source.email).toLowerCase(),
        address: cleanString(source.address),
        notes: cleanString(notes),
        role: "both",
        moduleScope: "travel",
        openingBalance: roundMoney(openingBalance),
        account: source.account,
        userId,
        isActive: true,
        isDeleted: false,
        hiddenReason: null,
      },
    ],
    { session },
  );
  return party;
};

const relinkCustomerDocuments = async ({ userId, customerId, partyId, session }) => {
  const replacement = {
    customerId: null,
    customerType: "party",
    customerPartyId: partyId,
  };

  const [bookings, refunds] = await Promise.all([
    TravelBooking.updateMany({ userId, customerId }, { $set: replacement }, { session }),
    TravelRefund.updateMany({ userId, customerId }, { $set: replacement }, { session }),
  ]);

  return {
    bookings: Number(bookings.modifiedCount || bookings.nModified || 0),
    refunds: Number(refunds.modifiedCount || refunds.nModified || 0),
  };
};

const relinkVendorDocuments = async ({ userId, vendorId, partyId, session }) => {
  const bookingQuery = {
    userId,
    $or: [
      { "bookingItems.vendorId": vendorId },
      { "bookingItems.paxPricing.vendorId": vendorId },
      { "bookingItems.ticketDetails.sectors.vendorId": vendorId },
      { "bookingItems.ticketDetails.sectors.paxPricing.vendorId": vendorId },
      { "bookingItems.umrahDetails.components.vendorId": vendorId },
      { "bookingItems.umrahDetails.components.paxPricing.vendorId": vendorId },
      { "vendorPayments.vendorId": vendorId },
    ],
  };

  const bookings = await TravelBooking.find(bookingQuery)
    .session(session)
    .select("_id bookingItems vendorPayments")
    .lean();

  for (const booking of bookings) {
    await TravelBooking.updateOne(
      { _id: booking._id, userId },
      {
        $set: {
          bookingItems: replaceVendorReferences(booking.bookingItems, vendorId, partyId),
          ...(booking.vendorPayments
            ? {
                vendorPayments: replaceVendorReferences(
                  booking.vendorPayments,
                  vendorId,
                  partyId,
                ),
              }
            : {}),
        },
      },
      { session },
    );
  }

  const refunds = await TravelRefund.find({ userId, "refundItems.vendorId": vendorId })
    .session(session)
    .select("_id refundItems")
    .lean();

  for (const refund of refunds) {
    await TravelRefund.updateOne(
      { _id: refund._id, userId },
      {
        $set: {
          refundItems: replaceVendorReferences(refund.refundItems, vendorId, partyId),
        },
      },
      { session },
    );
  }

  const returns = await TravelVendorReturn.updateMany(
    { userId, vendorId },
    {
      $set: {
        vendorId: null,
        vendorType: "party",
        vendorPartyId: partyId,
      },
    },
    { session },
  );

  return {
    bookings: bookings.length,
    refunds: refunds.length,
    vendorReturns: Number(returns.modifiedCount || returns.nModified || 0),
  };
};

const reclassifyAccountAsParty = async ({ account, name, openingBalance, session }) => {
  account.name = cleanString(name);
  account.type = "Asset";
  account.normalBalance = "debit";
  account.category = "party";
  account.openingBalance = roundMoney(openingBalance);
  account.isActive = true;
  account.moduleScope = "travel";
  await account.save({ session });
  await recalculateAccountBalances([account._id], session);
};

const convertTravelCustomerToParty = async ({ userId, actorId, customerId }) => {
  if (!mongoose.Types.ObjectId.isValid(customerId)) {
    throw makeHttpError(400, "Invalid Travel customer.", "INVALID_CUSTOMER");
  }

  const session = await mongoose.startSession();
  let result;

  try {
    await session.withTransaction(async () => {
      const customer = await Customer.findOne({ _id: customerId, createdBy: userId }).session(session);
      if (!customer) {
        throw makeHttpError(404, "Travel customer not found.", "CUSTOMER_NOT_FOUND");
      }
      if (customer.hiddenReason === "converted") {
        throw makeHttpError(409, "This customer has already been converted.", "ALREADY_CONVERTED");
      }
      if (customer.isActive === false) {
        throw makeHttpError(409, "Only an active Travel customer can be converted.", "INACTIVE_SOURCE");
      }

      const account = await getOwnedTravelAccount(userId, customer.account, session);
      assertTravelOnlyScope(customer.moduleScope, account.moduleScope);

      if (await findDuplicateParty(userId, customer.name, session)) {
        throw makeHttpError(409, "A Party with the same name already exists.", "PARTY_NAME_EXISTS");
      }

      const balanceMap = await getTravelCustomerBalanceMap(userId, [customer], { session });
      const balance = getConvertedPartyBalance(
        "customer",
        balanceMap.get(String(customer.account)) || 0,
      );
      const openingBalance = roundMoney(Number(customer.openingBalance || 0));
      const party = await createConvertedParty({
        source: customer,
        userId,
        session,
        openingBalance,
      });

      const locked = await Customer.findOneAndUpdate(
        { _id: customer._id, createdBy: userId, isActive: { $ne: false }, hiddenReason: { $ne: "converted" } },
        {
          $set: {
            isActive: false,
            hiddenReason: "converted",
            deletedAt: new Date(),
            deletedBy: actorId,
            deleteReason: "Converted to Travel Party",
            convertedPartyId: party._id,
            convertedAt: new Date(),
            convertedBy: actorId,
          },
        },
        { new: true, session },
      );
      if (!locked) {
        throw makeHttpError(409, "This customer was already changed or converted.", "ALREADY_CONVERTED");
      }

      const relinked = await relinkCustomerDocuments({
        userId,
        customerId: customer._id,
        partyId: party._id,
        session,
      });
      await reclassifyAccountAsParty({ account, name: customer.name, openingBalance, session });

      result = { party: party.toObject(), source: locked.toObject(), balance, relinked };
    });
  } finally {
    await session.endSession();
  }

  return result;
};

const convertTravelVendorToParty = async ({ userId, actorId, vendorId }) => {
  if (!mongoose.Types.ObjectId.isValid(vendorId)) {
    throw makeHttpError(400, "Invalid Travel vendor.", "INVALID_VENDOR");
  }

  const session = await mongoose.startSession();
  let result;

  try {
    await session.withTransaction(async () => {
      const vendor = await Supplier.findOne({ _id: vendorId, userId }).session(session);
      if (!vendor || vendor.isTravelVendor !== true) {
        throw makeHttpError(404, "Travel vendor not found.", "VENDOR_NOT_FOUND");
      }
      if (vendor.hiddenReason === "converted") {
        throw makeHttpError(409, "This vendor has already been converted.", "ALREADY_CONVERTED");
      }
      if (vendor.isDeleted === true) {
        throw makeHttpError(409, "Only an active Travel vendor can be converted.", "INACTIVE_SOURCE");
      }

      const account = await getOwnedTravelAccount(userId, vendor.account, session);
      assertTravelOnlyScope(vendor.moduleScope, account.moduleScope);

      if (await findDuplicateParty(userId, vendor.name, session)) {
        throw makeHttpError(409, "A Party with the same name already exists.", "PARTY_NAME_EXISTS");
      }

      const balanceMap = await getTravelVendorBalanceMap(userId, [vendor], { session });
      const balance = getConvertedPartyBalance(
        "vendor",
        balanceMap.get(String(vendor.account)) || 0,
      );
      const openingBalance = getConvertedPartyBalance(
        "vendor",
        Number(vendor.openingBalance || 0),
      );
      const party = await createConvertedParty({
        source: vendor,
        userId,
        session,
        openingBalance,
        notes: [
          cleanString(vendor.notes),
          cleanString(vendor.contactPerson)
            ? `Contact person: ${cleanString(vendor.contactPerson)}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      });

      const locked = await Supplier.findOneAndUpdate(
        { _id: vendor._id, userId, isDeleted: false, hiddenReason: { $ne: "converted" } },
        {
          $set: {
            isDeleted: true,
            supplierType: "blocked",
            hiddenReason: "converted",
            deletedAt: new Date(),
            deletedBy: actorId,
            deleteReason: "Converted to Travel Party",
            convertedPartyId: party._id,
            convertedAt: new Date(),
            convertedBy: actorId,
          },
        },
        { new: true, session },
      );
      if (!locked) {
        throw makeHttpError(409, "This vendor was already changed or converted.", "ALREADY_CONVERTED");
      }

      const relinked = await relinkVendorDocuments({
        userId,
        vendorId: vendor._id,
        partyId: party._id,
        session,
      });
      await reclassifyAccountAsParty({ account, name: vendor.name, openingBalance, session });

      result = { party: party.toObject(), source: locked.toObject(), balance, relinked };
    });
  } finally {
    await session.endSession();
  }

  return result;
};

module.exports = {
  assertTravelOnlyScope,
  convertTravelCustomerToParty,
  convertTravelVendorToParty,
  getConvertedPartyBalance,
  replaceVendorReferences,
};
