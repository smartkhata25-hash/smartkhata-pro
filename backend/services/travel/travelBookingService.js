const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");

const Account = require("../../models/Account");
const Customer = require("../../models/Customer");
const Supplier = require("../../models/Supplier");
const Traveler = require("../../models/Traveler");
const TravelBooking = require("../../models/TravelBooking");
const TravelCurrencySetting = require("../../models/TravelCurrencySetting");
const TravelHotel = require("../../models/TravelHotel");
const TravelService = require("../../models/TravelService");
const TravelAirline = require("../../models/TravelAirline");
const {
  text: voucherText, normalizeVoucherSettings, normalizeVoucherRooms, normalizeVoucherMovements,
} = require("./umrahVoucherFields");

const {
  DEFAULT_TRAVEL_CURRENCY,
  SUPPORTED_TRAVEL_CURRENCY_CODES,
  getDefaultTravelCurrencyRates,
  isSupportedTravelCurrency,
  normalizeCurrencyCode,
} = require("../../config/travelConfig");

const {
  formatTravelInvoiceAttachments,
} = require("./travelInvoiceAttachmentService");

const {
  generateTemporaryBookingNumber,
  generateTravelInvoiceNumber,
} = require("./travelInvoiceNumberService");

const {
  MODULE_SCOPES,
  applyModuleScopeFilter,
  applySupplierModuleScopeFilter,
} = require("../../utils/moduleScope");
const { parseBusinessDateTime } = require("../../utils/businessDate");
const {
  normalizeCustomerCounterpartyInput,
  normalizeVendorCounterpartyInput,
  buildTravelPartyRoleQuery,
} = require("./travelCounterpartyService");
const Party = require("../../models/Party");

const BOOKING_STATUSES = TravelBooking.TRAVEL_BOOKING_STATUSES;
const SERVICE_TYPES = TravelBooking.TRAVEL_BOOKING_SERVICE_TYPES;
const ITEM_TYPES = TravelBooking.TRAVEL_BOOKING_ITEM_TYPES;
const JOURNEY_TYPES = TravelBooking.JOURNEY_TYPES;
const UMRAH_PACKAGE_MODES = TravelBooking.UMRAH_PACKAGE_MODES;
const PAX_TYPES = TravelBooking.PAX_TYPES || ["adult", "child", "infant"];

const HOTEL_ROOM_TYPES = TravelBooking.HOTEL_ROOM_TYPES || [
  "single",
  "double",
  "twin",
  "triple",
  "quad",
  "quint",
  "5_sharing",
  "6_sharing",
  "7_sharing",
  "8_sharing",
  "family",
  "sharing",
  "custom",
];

const UMRAH_COMPONENT_TYPES = TravelBooking.UMRAH_COMPONENT_TYPES || [
  "air_ticket",
  "visit_visa",
  "hotel",
  "transport",
  "appointment",
  "token",
  "insurance",
  "service",
  "other",
];

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const PAYMENT_TYPES = new Set(["cash", "online", "cheque"]);

const POSTING_STATUSES = new Set(["confirmed", "processing", "completed"]);
// Dashboard operational totals represent real bookings, not drafts/quotations.
// Upcoming work excludes completed bookings because no departure remains pending.
const DASHBOARD_BOOKING_STATUSES = Object.freeze([
  "confirmed",
  "processing",
  "completed",
]);
const DASHBOARD_UPCOMING_STATUSES = Object.freeze(["confirmed", "processing"]);

const PAYMENT_ACCOUNT_CATEGORIES = ["cash", "bank", "online", "cheque"];

const ROOM_OCCUPANCY_MAP = Object.freeze({
  single: 1,
  double: 2,
  twin: 2,
  triple: 3,
  quad: 4,
  quint: 5,
  "5_sharing": 5,
  "6_sharing": 6,
  "7_sharing": 7,
  "8_sharing": 8,
});

const getUserId = (req) => req.user?.id || req.userId;

const getActorId = (req) => req.actorId || req.user?.actorId || getUserId(req);

const createHttpError = (statusCode, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const sendError = (res, error, fallbackMessage) => {
  if (error?.statusCode) {
    return res.status(error.statusCode).json({
      message: error.message,
    });
  }

  if (error?.name === "ValidationError" || error?.code === 11000) {
    return res.status(400).json({
      message: error.message,
    });
  }

  console.error(fallbackMessage, error);

  return res.status(500).json({
    message: fallbackMessage,
  });
};

const escapeRegex = (text = "") =>
  String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const cleanString = (value = "") => String(value || "").trim();

const cleanUpperString = (value = "") => cleanString(value).toUpperCase();

const moneyNumber = (value) => {
  if (value === "" || value === undefined || value === null) {
    return 0;
  }

  const numericValue = Number(value);

  if (!Number.isFinite(numericValue) || numericValue < 0) {
    throw createHttpError(400, "Prices cannot be negative");
  }

  return numericValue;
};

const calculateTravelInvoiceTotals = ({
  serviceSellingTotal = 0,
  additionalCharges = 0,
  discountAmount = 0,
  costTotal = 0,
  receivedAmount = 0,
}) => {
  const serviceSale = roundMoney(moneyNumber(serviceSellingTotal));
  const charges = roundMoney(moneyNumber(additionalCharges));
  const discount = roundMoney(moneyNumber(discountAmount));
  const cost = roundMoney(moneyNumber(costTotal));
  const received = roundMoney(moneyNumber(receivedAmount));
  const sellingTotal = roundMoney(serviceSale + charges);

  if (discount > sellingTotal) {
    throw createHttpError(400, "Discount cannot exceed gross sale");
  }

  const netSale = roundMoney(sellingTotal - discount);
  return {
    serviceSellingTotal: serviceSale,
    additionalCharges: charges,
    sellingTotal,
    discountAmount: discount,
    netSale,
    customerDue: roundMoney(Math.max(netSale - received, 0)),
    grossProfit: roundMoney(netSale - cost),
  };
};

const nonNegativeInteger = (value, fallback = 0, label = "Quantity") => {
  if (value === "" || value === undefined || value === null) {
    return fallback;
  }

  const numericValue = Number(value);

  if (!Number.isFinite(numericValue) || numericValue < 0) {
    throw createHttpError(400, `${label} cannot be negative`);
  }

  return Math.floor(numericValue);
};

const optionalNonNegativeInteger = (value, label = "Value") => {
  if (value === "" || value === undefined || value === null) {
    return null;
  }

  const numericValue = Number(value);

  if (!Number.isFinite(numericValue) || !Number.isInteger(numericValue) || numericValue < 0) {
    throw createHttpError(400, `${label} must be a non-negative whole number`);
  }

  return numericValue;
};

const roundMoney = (value = 0) => Number(Number(value || 0).toFixed(2));

const parseJsonField = (value, fallback) => {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch (error) {
    throw createHttpError(400, "Invalid request payload");
  }
};

const nullableDate = (value) => {
  if (value === "" || value === undefined || value === null) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw createHttpError(400, "Invalid date");
  }

  return date;
};

const parseTravelInvoiceDate = (value) => {
  try {
    return parseBusinessDateTime(value || new Date(), "", {
      defaultTime: "00:00",
      label: "travel invoice date",
    });
  } catch {
    throw createHttpError(400, "Invalid invoice date");
  }
};

const ensureObjectIdString = (value, label) => {
  if (!value) {
    return "";
  }

  const id = typeof value === "object" ? value._id || value.id : value;

  if (!mongoose.Types.ObjectId.isValid(String(id))) {
    throw createHttpError(400, `Invalid ${label}`);
  }

  return String(id);
};

const normalizeObjectIdArray = (values = [], label) => {
  const source = Array.isArray(values) ? values : [];
  const ids = [];

  source.forEach((value) => {
    const id = ensureObjectIdString(value, label);

    if (id && !ids.includes(id)) {
      ids.push(id);
    }
  });

  return ids;
};

const normalizeObjectIdSequence = (values = [], label) => {
  const source = Array.isArray(values) ? values : [];

  return source
    .map((value) => ensureObjectIdString(value, label))
    .filter(Boolean);
};

const appendMissingTravelerOccurrences = (travelerIds, rows = []) => {
  const available = new Map();
  travelerIds.forEach((id) => {
    const key = String(id);
    available.set(key, (available.get(key) || 0) + 1);
  });
  const used = new Map();

  rows.forEach((row) => {
    if (!row?.travelerId) return;
    const id = String(row.travelerId);
    const occurrence = used.get(id) || 0;
    used.set(id, occurrence + 1);
    if (occurrence >= (available.get(id) || 0)) {
      travelerIds.push(id);
      available.set(id, (available.get(id) || 0) + 1);
    }
  });
};

const normalizeCurrency = (value = DEFAULT_TRAVEL_CURRENCY) => {
  const currency = normalizeCurrencyCode(value) || DEFAULT_TRAVEL_CURRENCY;

  if (!isSupportedTravelCurrency(currency)) {
    throw createHttpError(400, "Unsupported travel currency");
  }

  return currency;
};

const normalizeStatus = (value = "draft") => {
  const status = cleanString(value || "draft").toLowerCase();

  if (!BOOKING_STATUSES.includes(status)) {
    throw createHttpError(400, "Invalid booking status");
  }

  return status;
};

const normalizeServiceType = (value = "mixed") => {
  const serviceType = cleanString(value || "mixed").toLowerCase();

  if (!SERVICE_TYPES.includes(serviceType)) {
    throw createHttpError(400, "Invalid booking service type");
  }

  return serviceType;
};

const normalizeItemType = (value = "service") => {
  const itemType = cleanString(value || "service").toLowerCase();

  if (!ITEM_TYPES.includes(itemType)) {
    throw createHttpError(400, "Invalid booking item type");
  }

  return itemType;
};

const normalizeJourneyType = (value = "one_way") => {
  const journeyType = cleanString(value || "one_way").toLowerCase();

  if (!JOURNEY_TYPES.includes(journeyType)) {
    throw createHttpError(400, "Invalid ticket journey type");
  }

  return journeyType;
};

const normalizePackageMode = (value = "complete_vendor_package") => {
  const packageMode = cleanString(
    value || "complete_vendor_package",
  ).toLowerCase();

  if (!UMRAH_PACKAGE_MODES.includes(packageMode)) {
    throw createHttpError(400, "Invalid Umrah package mode");
  }

  return packageMode;
};

const normalizePaymentType = (value = "cash") => {
  const clean = cleanString(value || "cash").toLowerCase();

  const paymentType = clean === "bank" ? "online" : clean;

  if (!PAYMENT_TYPES.has(paymentType)) {
    throw createHttpError(400, "Invalid payment type");
  }

  return paymentType;
};

const normalizeReminderSettings = (value, existingSettings = null) => {
  const source = parseJsonField(value, null);

  if (!source || typeof source !== "object" || Array.isArray(source)) {
    if (existingSettings) {
      return existingSettings.toObject ? existingSettings.toObject() : existingSettings;
    }

    return {
      inheritBusinessDefaults: true,
      enabled: true,
      leadMinutes: 24 * 60,
      emailEnabled: false,
      whatsappEnabled: true,
    };
  }

  const leadMinutes = Number(source.leadMinutes);

  return {
    inheritBusinessDefaults: source.inheritBusinessDefaults !== false,
    enabled: source.enabled !== false,
    leadMinutes:
      Number.isFinite(leadMinutes) && leadMinutes >= 0
        ? Math.floor(leadMinutes)
        : 24 * 60,
    emailEnabled: source.emailEnabled === true,
    whatsappEnabled: source.whatsappEnabled !== false,
  };
};

const normalizePaxType = (value = "adult") => {
  const paxType = cleanString(value || "adult").toLowerCase();

  if (!PAX_TYPES.includes(paxType)) {
    throw createHttpError(400, "Invalid passenger type");
  }

  return paxType;
};

const normalizePaxPricing = (rows = []) => {
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows.map((row = {}) => {
    const paxType = normalizePaxType(row.paxType);
    const vendorCounterparty = normalizeVendorCounterpartyInput(row);

    return {
      paxType,
      count: nonNegativeInteger(row.count, 0, "Passenger count"),
      costPrice: moneyNumber(row.costPrice),
      sellingPrice: moneyNumber(row.sellingPrice),
      vendorType: vendorCounterparty.vendorType,
      vendorId: vendorCounterparty.vendorId || null,
      vendorPartyId: vendorCounterparty.vendorPartyId || null,
      estimatedCostBase: 0,
      estimatedSellingBase: 0,
    };
  });
};

const getVendorKey = (source = {}) => {
  const isParty = source.vendorType === "party" || Boolean(source.vendorPartyId);
  const id = isParty ? source.vendorPartyId : source.vendorId;
  return id ? `${isParty ? "party" : "vendor"}:${String(id)}` : "";
};

const normalizePaymentComponentId = (value, seenIds) => {
  const supplied = cleanString(value);
  const componentId = supplied || new mongoose.Types.ObjectId().toString();

  if (componentId.length > 100 || seenIds.has(componentId)) {
    throw createHttpError(400, "Invalid or duplicate payment component identity");
  }
  seenIds.add(componentId);
  return componentId;
};

const normalizeCustomerPayments = (value) => {
  const rows = parseJsonField(value, []);
  if (!Array.isArray(rows)) {
    throw createHttpError(400, "Invalid customer payments");
  }

  const seenIds = new Set();
  return rows.map((row = {}) => {
    const receivedAmount = moneyNumber(row.receivedAmount ?? row.amount);
    const normalized = {
      componentId: normalizePaymentComponentId(row.componentId, seenIds),
      receivedAmount,
      paymentType: "credit",
      accountId: null,
      journalEntryId: null,
    };

    if (receivedAmount > 0) {
      normalized.paymentType = normalizePaymentType(row.paymentType);
      normalized.accountId =
        ensureObjectIdString(row.accountId, "customer payment account") || null;
      if (!normalized.accountId) {
        throw createHttpError(
          400,
          "Customer payment account is required when received amount is greater than zero",
        );
      }
    }
    return normalized;
  });
};

const normalizeVendorPayments = (value) => {
  const rows = parseJsonField(value, []);

  if (!Array.isArray(rows)) {
    throw createHttpError(400, "Invalid vendor payments");
  }

  const seenIds = new Set();

  return rows.map((row = {}) => {
    const counterparty = normalizeVendorCounterpartyInput(row);
    const normalized = {
      componentId: normalizePaymentComponentId(row.componentId, seenIds),
      vendorType: counterparty.vendorType,
      vendorId: counterparty.vendorId || null,
      vendorPartyId: counterparty.vendorPartyId || null,
      paidAmount: moneyNumber(row.paidAmount),
      paymentType: "credit",
      accountId: null,
      journalEntryId: null,
    };
    const key = getVendorKey(normalized);

    if (!key) {
      throw createHttpError(400, "Vendor is required for each vendor payment row");
    }

    if (normalized.paidAmount > 0) {
      normalized.paymentType = normalizePaymentType(row.paymentType);
      normalized.accountId =
        ensureObjectIdString(row.accountId, "vendor payment account") || null;

      if (!normalized.accountId) {
        throw createHttpError(
          400,
          "Vendor payment account is required when paid amount is greater than zero",
        );
      }
    }

    return normalized;
  });
};

const normalizeQuantityPricing = (pricing) => {
  if (pricing === undefined || pricing === null || pricing === "") {
    return null;
  }

  if (typeof pricing !== "object" || Array.isArray(pricing)) {
    throw createHttpError(400, "Invalid quantity pricing");
  }

  return {
    quantity: nonNegativeInteger(pricing.quantity, 0, "Quantity"),
    unitLabel: cleanString(pricing.unitLabel),
    costPrice: moneyNumber(pricing.costPrice),
    sellingPrice: moneyNumber(pricing.sellingPrice),
  };
};

const inferRoomOccupancy = (roomType, customRoomType, suppliedOccupancy) => {
  const explicitOccupancy = nonNegativeInteger(
    suppliedOccupancy,
    0,
    "Room occupancy",
  );

  if (explicitOccupancy > 0) {
    return explicitOccupancy;
  }

  const normalizedRoomType = cleanString(roomType).toLowerCase();

  if (ROOM_OCCUPANCY_MAP[normalizedRoomType]) {
    return ROOM_OCCUPANCY_MAP[normalizedRoomType];
  }

  const searchableText = `${normalizedRoomType} ${cleanString(
    customRoomType,
  ).toLowerCase()}`;

  const sharingMatch = searchableText.match(
    /(?:^|\s)(\d+)\s*(?:sharing|share|pax|person|persons|head|heads)(?:\s|$)/,
  );

  if (sharingMatch) {
    return Number(sharingMatch[1]);
  }

  return 0;
};

const normalizeHotelRoomPricing = (rows = []) => {
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows.map((row = {}) => {
    const roomType = cleanString(row.roomType);

    if (!roomType) {
      throw createHttpError(400, "Hotel room type is required");
    }

    const normalizedRoomType = roomType.toLowerCase();

    const customRoomType =
      normalizedRoomType === "custom"
        ? cleanString(row.customRoomType)
        : cleanString(row.customRoomType);

    if (normalizedRoomType === "custom" && !customRoomType) {
      throw createHttpError(400, "Custom room type is required");
    }

    return {
      roomType,
      customRoomType,
      occupancy: inferRoomOccupancy(roomType, customRoomType, row.occupancy),
      quantity: nonNegativeInteger(row.quantity, 0, "Room quantity"),
      costPrice: moneyNumber(row.costPrice),
      sellingPrice: moneyNumber(row.sellingPrice),
    };
  });
};

const calculatePaxTotals = (rows = []) =>
  rows.reduce(
    (totals, row) => {
      const count = nonNegativeInteger(row.count, 0, "Passenger count");

      totals.costTotal += count * moneyNumber(row.costPrice);

      totals.sellingTotal += count * moneyNumber(row.sellingPrice);

      return totals;
    },
    {
      costTotal: 0,
      sellingTotal: 0,
    },
  );

const calculateQuantityTotals = (pricing) => {
  if (!pricing) {
    return {
      costTotal: 0,
      sellingTotal: 0,
    };
  }

  const quantity = nonNegativeInteger(pricing.quantity, 0, "Quantity");

  return {
    costTotal: quantity * moneyNumber(pricing.costPrice),
    sellingTotal: quantity * moneyNumber(pricing.sellingPrice),
  };
};

const calculateHotelRoomTotals = (hotelDetails = {}) => {
  const rows = Array.isArray(hotelDetails.roomPricing)
    ? hotelDetails.roomPricing
    : [];

  const nights = nonNegativeInteger(hotelDetails.nights, 0, "Hotel nights");

  const chargePerRoom = hotelDetails.chargePerRoom === true;

  return rows.reduce(
    (totals, row) => {
      let multiplier = 0;

      if (chargePerRoom) {
        multiplier = nonNegativeInteger(row.quantity, 0, "Room quantity");
      } else {
        multiplier = inferRoomOccupancy(
          row.roomType,
          row.customRoomType,
          row.occupancy,
        );
      }

      totals.costTotal += multiplier * moneyNumber(row.costPrice) * nights;

      totals.sellingTotal +=
        multiplier * moneyNumber(row.sellingPrice) * nights;

      return totals;
    },
    {
      costTotal: 0,
      sellingTotal: 0,
    },
  );
};

const hasPricingValue = (value) =>
  value !== undefined && value !== null && value !== "";

const calculateUmrahHotelBreakdown = (hotelPricing = {}) => {
  const nights = nonNegativeInteger(hotelPricing.nights, 0, "Hotel nights");
  const weekendNights = nonNegativeInteger(
    hotelPricing.weekendNights,
    0,
    "Weekend nights",
  );

  if (weekendNights > nights) {
    throw createHttpError(400, "Weekend nights cannot exceed hotel nights");
  }

  const normalNights = Math.max(0, nights - weekendNights);
  const normalRate = moneyNumber(hotelPricing.normalRate);
  const weekendRate = hasPricingValue(hotelPricing.weekendRate)
    ? moneyNumber(hotelPricing.weekendRate)
    : normalRate;
  const normalSubtotal = hasPricingValue(hotelPricing.normalSubtotal)
    ? moneyNumber(hotelPricing.normalSubtotal)
    : normalNights * normalRate;
  const weekendSubtotal = hasPricingValue(hotelPricing.weekendSubtotal)
    ? moneyNumber(hotelPricing.weekendSubtotal)
    : weekendNights * weekendRate;
  const sellingSubtotal = hasPricingValue(hotelPricing.sellingSubtotal)
    ? moneyNumber(hotelPricing.sellingSubtotal)
    : normalSubtotal + weekendSubtotal;
  const costSubtotal = hasPricingValue(hotelPricing.costSubtotal)
    ? moneyNumber(hotelPricing.costSubtotal)
    : sellingSubtotal;

  return {
    nights,
    normalNights,
    weekendNights,
    normalRate,
    weekendRate,
    normalSubtotal: roundMoney(normalSubtotal),
    weekendSubtotal: roundMoney(weekendSubtotal),
    costSubtotal: roundMoney(costSubtotal),
    sellingSubtotal: roundMoney(sellingSubtotal),
  };
};

const hasExplicitUmrahHotelBreakdown = (hotelPricing = {}) =>
  [
    "normalNights",
    "weekendNights",
    "normalRate",
    "weekendRate",
    "normalSubtotal",
    "weekendSubtotal",
    "costSubtotal",
    "sellingSubtotal",
  ].some((field) => hasPricingValue(hotelPricing[field]));

const calculateUmrahHotelTotals = (hotelPricing) => {
  if (!hotelPricing) {
    return {
      costTotal: 0,
      sellingTotal: 0,
    };
  }

  if (hotelPricing.usesNightlyBreakdown === true) {
    const breakdown = calculateUmrahHotelBreakdown(hotelPricing);

    return {
      costTotal: breakdown.costSubtotal,
      sellingTotal: breakdown.sellingSubtotal,
    };
  }

  return calculateHotelRoomTotals({
    nights: hotelPricing.nights,
    chargePerRoom: hotelPricing.chargePerRoom,
    roomPricing: hotelPricing.roomPricing,
  });
};

const calculateComponentSourceTotals = (component = {}) => {
  if (
    component.hotelPricing &&
    (component.hotelPricing.usesNightlyBreakdown === true ||
      (Array.isArray(component.hotelPricing.roomPricing) &&
        component.hotelPricing.roomPricing.length > 0))
  ) {
    const totals = calculateUmrahHotelTotals(component.hotelPricing);

    return {
      sellingTotal: roundMoney(totals.sellingTotal),
      costTotal: roundMoney(totals.costTotal),
    };
  }

  if (Array.isArray(component.paxPricing) && component.paxPricing.length > 0) {
    const totals = calculatePaxTotals(component.paxPricing);

    return {
      sellingTotal: roundMoney(totals.sellingTotal),
      costTotal: roundMoney(totals.costTotal),
    };
  }

  if (component.quantityPricing) {
    const totals = calculateQuantityTotals(component.quantityPricing);

    return {
      sellingTotal: roundMoney(totals.sellingTotal),
      costTotal: roundMoney(totals.costTotal),
    };
  }

  return {
    sellingTotal: roundMoney(component.sellingPrice),
    costTotal: roundMoney(component.costPrice),
  };
};

const calculateItemSourceTotals = (item = {}) => {
  if (
    item.itemType === "air_ticket" &&
    item.ticketDetails?.journeyType === "multi_city" &&
    Array.isArray(item.ticketDetails?.sectors) &&
    item.ticketDetails.sectors.length > 0
  ) {
    const totals = item.ticketDetails.sectors.reduce(
      (result, sector) => {
        const sectorTotals = calculatePaxTotals(sector.paxPricing || []);
        result.sellingTotal += sectorTotals.sellingTotal;
        result.costTotal += sectorTotals.costTotal;
        return result;
      },
      { sellingTotal: 0, costTotal: 0 },
    );

    return {
      sellingTotal: roundMoney(totals.sellingTotal),
      costTotal: roundMoney(totals.costTotal),
    };
  }

  if (
    item.itemType === "hotel" &&
    Array.isArray(item.hotelDetails?.roomPricing) &&
    item.hotelDetails.roomPricing.length > 0
  ) {
    const totals = calculateHotelRoomTotals(item.hotelDetails);

    return {
      sellingTotal: roundMoney(totals.sellingTotal),
      costTotal: roundMoney(totals.costTotal),
    };
  }

  if (Array.isArray(item.paxPricing) && item.paxPricing.length > 0) {
    const totals = calculatePaxTotals(item.paxPricing);

    return {
      sellingTotal: roundMoney(totals.sellingTotal),
      costTotal: roundMoney(totals.costTotal),
    };
  }

  if (item.quantityPricing) {
    const totals = calculateQuantityTotals(item.quantityPricing);

    return {
      sellingTotal: roundMoney(totals.sellingTotal),
      costTotal: roundMoney(totals.costTotal),
    };
  }

  return {
    sellingTotal: roundMoney(item.sellingPrice),
    costTotal: roundMoney(item.costPrice),
  };
};

const createReferenceCollector = () => ({
  customerIds: new Set(),
  customerPartyIds: new Set(),
  travelerIds: new Set(),
  serviceIds: new Set(),
  hotelIds: new Set(),
  vendorIds: new Set(),
  vendorPartyIds: new Set(),
  airlineIds: new Set(),
  airportIds: new Set(),
});

const addReference = (collector, key, value) => {
  if (value) {
    collector[key].add(String(value));
  }
};

const flightInfo = (data) => ({
  flightNumber: cleanString(data.flightNumber),
  arrivalDateTime: nullableDate(data.arrivalDateTime),
});

const visaInfo = (data) => ({
  visaNumber: cleanString(data.visaNumber),
  visaExpiry: nullableDate(data.visaExpiry),
});

const appointmentInfo = (data = {}) => ({
  dateTime: nullableDate(data.dateTime),
  reference: cleanString(data.reference),
});

const normalizeTicketPassenger = (passenger = {}) => ({
  travelerId: ensureObjectIdString(passenger.travelerId, "traveler ID") || null,

  paxType: normalizePaxType(passenger.paxType || "adult"),

  passengerName: cleanString(passenger.passengerName),

  airline: cleanString(passenger.airline),

  airlineId: ensureObjectIdString(passenger.airlineId, "airline ID") || null,

  origin: cleanUpperString(passenger.origin),

  destination: cleanUpperString(passenger.destination),

  originAirportId:
    ensureObjectIdString(passenger.originAirportId, "origin airport ID") ||
    null,

  destinationAirportId:
    ensureObjectIdString(
      passenger.destinationAirportId,
      "destination airport ID",
    ) || null,

  ...flightInfo(passenger),
  returnFlightNumber: cleanString(passenger.returnFlightNumber),
  returnAirline: cleanString(passenger.returnAirline),
  returnAirlineId: ensureObjectIdString(passenger.returnAirlineId, "passenger return airline ID") || null,
  outboundBaggage: cleanString(passenger.outboundBaggage),
  returnBaggage: cleanString(passenger.returnBaggage),
  outboundPnr: cleanUpperString(passenger.outboundPnr),
  returnPnr: cleanUpperString(passenger.returnPnr),
  returnArrivalDateTime: nullableDate(passenger.returnArrivalDateTime),
  departureDateTime: nullableDate(passenger.departureDateTime),

  returnOrigin: cleanUpperString(passenger.returnOrigin),

  returnDestination: cleanUpperString(passenger.returnDestination),

  returnOriginAirportId:
    ensureObjectIdString(
      passenger.returnOriginAirportId,
      "return origin airport ID",
    ) || null,

  returnDestinationAirportId:
    ensureObjectIdString(
      passenger.returnDestinationAirportId,
      "return destination airport ID",
    ) || null,

  returnDateTime: nullableDate(passenger.returnDateTime),

  pnr: cleanUpperString(passenger.pnr),

  ticketNumber: cleanUpperString(passenger.ticketNumber),

  travelClass: cleanString(passenger.travelClass),

  baggage: cleanString(passenger.baggage),
});

const normalizeMultiCitySector = (sector = {}) => {
  const vendorCounterparty = normalizeVendorCounterpartyInput(sector);

  return {
    voucherSourceId: voucherText(sector.voucherSourceId, 100),
    ...(sector._id
      ? { _id: ensureObjectIdString(sector._id, "multi-city sector ID") }
      : {}),
    airline: cleanString(sector.airline),
    airlineId: ensureObjectIdString(sector.airlineId, "sector airline ID") || null,
    origin: cleanUpperString(sector.origin),
    originAirportId:
      ensureObjectIdString(sector.originAirportId, "sector origin airport ID") || null,
    destination: cleanUpperString(sector.destination),
    destinationAirportId:
      ensureObjectIdString(sector.destinationAirportId, "sector destination airport ID") || null,
    ...flightInfo(sector),
    departureDateTime: nullableDate(sector.departureDateTime),
    baggage: cleanString(sector.baggage),
    pnr: cleanUpperString(sector.pnr),
    vendorType: vendorCounterparty.vendorType,
    vendorId: vendorCounterparty.vendorId || null,
    vendorPartyId: vendorCounterparty.vendorPartyId || null,
    paxPricing: (Array.isArray(sector.paxPricing) ? sector.paxPricing : []).map((row) => ({
      ...normalizePaxPricing([row])[0],
      ...(row?._id
        ? { _id: ensureObjectIdString(row._id, "sector passenger pricing row ID") }
        : {}),
    })),
  };
};

const normalizeTicketDetails = (details = {}) => {
  const journeyType = normalizeJourneyType(details.journeyType);

  const departureDateTime = nullableDate(details.departureDateTime);

  const returnDateTime = nullableDate(details.returnDateTime);

  if (
    journeyType === "round_trip" &&
    details.sameFlightForAll !== false &&
    departureDateTime &&
    returnDateTime &&
    returnDateTime <= departureDateTime
  ) {
    throw createHttpError(
      400,
      "Ticket return date must be after departure date",
    );
  }

  const passengerTickets = Array.isArray(details.passengerTickets)
    ? details.passengerTickets.map(normalizeTicketPassenger)
    : [];
  const sectors = Array.isArray(details.sectors)
    ? details.sectors.map(normalizeMultiCitySector)
    : [];

  passengerTickets.forEach((passenger) => {
    if (
      journeyType === "round_trip" &&
      details.sameFlightForAll === false &&
      passenger.departureDateTime &&
      passenger.returnDateTime &&
      passenger.returnDateTime <= passenger.departureDateTime
    ) {
      throw createHttpError(
        400,
        "Passenger ticket return date must be after departure date",
      );
    }
  });

  return {
    journeyType,

    sameFlightForAll: details.sameFlightForAll !== false,

    airline: cleanString(details.airline),

    airlineId: ensureObjectIdString(details.airlineId, "airline ID") || null,

    origin: cleanUpperString(details.origin),

    destination: cleanUpperString(details.destination),

    originAirportId:
      ensureObjectIdString(details.originAirportId, "origin airport ID") ||
      null,

    destinationAirportId:
      ensureObjectIdString(
        details.destinationAirportId,
        "destination airport ID",
      ) || null,

    ...flightInfo(details),
    returnFlightNumber: cleanString(details.returnFlightNumber),
    returnAirline: cleanString(details.returnAirline),
    returnAirlineId: ensureObjectIdString(details.returnAirlineId, "return airline ID") || null,
    returnArrivalDateTime: nullableDate(details.returnArrivalDateTime),
    departureDateTime,

    returnOrigin: cleanUpperString(details.returnOrigin),

    returnDestination: cleanUpperString(details.returnDestination),

    returnOriginAirportId:
      ensureObjectIdString(
        details.returnOriginAirportId,
        "return origin airport ID",
      ) || null,

    returnDestinationAirportId:
      ensureObjectIdString(
        details.returnDestinationAirportId,
        "return destination airport ID",
      ) || null,

    returnDateTime,

    pnr: cleanUpperString(details.pnr),

    ticketNumber: cleanUpperString(details.ticketNumber),

    travelClass: cleanString(details.travelClass),

    baggage: cleanString(details.baggage),
    outboundBaggage: cleanString(details.outboundBaggage),
    returnBaggage: cleanString(details.returnBaggage),
    outboundPnr: cleanUpperString(details.outboundPnr),
    returnPnr: cleanUpperString(details.returnPnr),

    taxes: moneyNumber(details.taxes),

    passengerTickets,

    sectors,
  };
};

const normalizeVisaTraveler = (traveler = {}) => ({
  travelerId: ensureObjectIdString(traveler.travelerId, "traveler ID") || null,

  paxType: normalizePaxType(traveler.paxType || "adult"),

  passengerName: cleanString(traveler.passengerName),

  ...visaInfo(traveler),
  passportNumber: cleanUpperString(traveler.passportNumber),

  reference: cleanString(traveler.reference),
});

const normalizeVisaDetails = (details = {}) => ({
  travelerId: ensureObjectIdString(details.travelerId, "traveler ID") || null,

  country: cleanString(details.country),

  visaType: cleanString(details.visaType),

  duration: cleanString(details.duration),

  ...visaInfo(details),
  passportNumber: cleanUpperString(details.passportNumber),

  reference: cleanString(details.reference),

  governmentFee: moneyNumber(details.governmentFee),

  serviceFee: moneyNumber(details.serviceFee),

  travelerVisas: Array.isArray(details.travelerVisas)
    ? details.travelerVisas.map(normalizeVisaTraveler)
    : [],
});

const calculateNights = (checkIn, checkOut, fallback) => {
  if (checkIn && checkOut) {
    if (checkOut <= checkIn) {
      throw createHttpError(
        400,
        "Hotel checkout date must be after checkin date",
      );
    }

    return Math.max(
      Math.ceil((checkOut.getTime() - checkIn.getTime()) / ONE_DAY_MS),
      0,
    );
  }

  const fallbackNights = Number(fallback);

  return Number.isFinite(fallbackNights) && fallbackNights > 0
    ? Math.floor(fallbackNights)
    : 0;
};

const normalizeHotelDetails = (details = {}) => {
  const calendarDate = (value) => {
    const date = nullableDate(value);
    return date && new Date(date.toISOString().slice(0, 10));
  };
  const checkIn = calendarDate(details.checkIn);
  const checkOut = calendarDate(details.checkOut);

  return {
    city: cleanString(details.city),

    hotelId: ensureObjectIdString(details.hotelId, "hotel ID") || null,

    checkIn,

    checkOut,

    nights: calculateNights(checkIn, checkOut, details.nights),

    chargePerRoom:
      details.chargePerRoom === true || details.chargePerRoom === "true",

    rooms: nonNegativeInteger(details.rooms, 1, "Room quantity"),

    roomType: cleanString(details.roomType),

    roomPricing: normalizeHotelRoomPricing(details.roomPricing),

    adults: nonNegativeInteger(details.adults, 1, "Adult count"),

    children: nonNegativeInteger(details.children, 0, "Child count"),

    confirmationNumber: cleanString(details.confirmationNumber),
  };
};

const normalizeTransportDetails = (details = {}) => ({
  pickup: cleanString(details.pickup),
  dropoff: cleanString(details.dropoff),
  dateTime: nullableDate(details.dateTime),
  vehicleType: cleanString(details.vehicleType),
});

const normalizeUmrahHotelPricing = (pricing) => {
  if (pricing === undefined || pricing === null || pricing === "") {
    return null;
  }

  if (typeof pricing !== "object" || Array.isArray(pricing)) {
    throw createHttpError(400, "Invalid Umrah hotel pricing");
  }

  const calendarDate = (value) => {
    const date = nullableDate(value);
    return date && new Date(date.toISOString().slice(0, 10));
  };
  const checkIn = calendarDate(pricing.checkIn);
  const checkOut = calendarDate(pricing.checkOut);
  if (checkIn && checkOut && checkOut <= checkIn) {
    throw createHttpError(400, "Hotel checkout must be after checkin");
  }
  const explicitlyGenericPricing =
    pricing.usesNightlyBreakdown === false ||
    pricing.usesNightlyBreakdown === "false";
  const usesNightlyBreakdown =
    !explicitlyGenericPricing &&
    (pricing.usesNightlyBreakdown === true ||
      pricing.usesNightlyBreakdown === "true" ||
      hasExplicitUmrahHotelBreakdown(pricing));

  // A planner can count discontinuous nights within a wider travel window.
  const nights = usesNightlyBreakdown
    ? nonNegativeInteger(pricing.nights, 0, "Hotel nights")
    : calculateNights(checkIn, checkOut, pricing.nights);
  const normalized = {
    city: cleanString(pricing.city).toLowerCase(),
    ...(["makkah", "madinah"].includes(pricing.presetCity) && { presetCity: pricing.presetCity }),
    checkIn,
    checkOut,

    nights,

    chargePerRoom:
      pricing.chargePerRoom === true || pricing.chargePerRoom === "true",

    roomPricing: normalizeHotelRoomPricing(pricing.roomPricing),
  };
  if (!usesNightlyBreakdown) {
    return normalized;
  }

  const weekendNights = nonNegativeInteger(
    pricing.weekendNights,
    0,
    "Weekend nights",
  );

  if (weekendNights > nights) {
    throw createHttpError(400, "Weekend nights cannot exceed hotel nights");
  }

  const normalNights = hasPricingValue(pricing.normalNights)
    ? nonNegativeInteger(pricing.normalNights, 0, "Normal nights")
    : Math.max(0, nights - weekendNights);

  if (normalNights + weekendNights > nights) {
    throw createHttpError(
      400,
      "Normal and weekend nights cannot exceed hotel nights",
    );
  }

  const normalRate = moneyNumber(pricing.normalRate);
  const weekendRate = hasPricingValue(pricing.weekendRate)
    ? moneyNumber(pricing.weekendRate)
    : normalRate;
  const normalSubtotal = hasPricingValue(pricing.normalSubtotal)
    ? moneyNumber(pricing.normalSubtotal)
    : normalNights * normalRate;
  const weekendSubtotal = hasPricingValue(pricing.weekendSubtotal)
    ? moneyNumber(pricing.weekendSubtotal)
    : weekendNights * weekendRate;
  const sellingSubtotal = hasPricingValue(pricing.sellingSubtotal)
    ? moneyNumber(pricing.sellingSubtotal)
    : normalSubtotal + weekendSubtotal;
  const costSubtotal = hasPricingValue(pricing.costSubtotal)
    ? moneyNumber(pricing.costSubtotal)
    : sellingSubtotal;

  return {
    ...normalized,
    normalNights,

    weekendNights,

    normalRate,

    weekendRate,

    normalSubtotal: roundMoney(normalSubtotal),

    weekendSubtotal: roundMoney(weekendSubtotal),

    costSubtotal: roundMoney(costSubtotal),

    sellingSubtotal: roundMoney(sellingSubtotal),

    markWeekend: pricing.markWeekend === true || pricing.markWeekend === "true",

    usesNightlyBreakdown: true,
  };
};

const normalizeUmrahComponentType = (value = "other") => {
  const componentType = cleanString(value || "other").toLowerCase();

  if (!UMRAH_COMPONENT_TYPES.includes(componentType)) {
    throw createHttpError(400, "Invalid Umrah component type");
  }

  return componentType;
};

const normalizePackageOperations = (data) => ({
  ...flightInfo(data),
  airline: cleanString(data.airline),
  departureDateTime: nullableDate(data.departureDateTime),
  origin: cleanString(data.origin),
  destination: cleanString(data.destination),
  pnr: cleanString(data.pnr),
  baggage: cleanString(data.baggage),
  ...(data.journeyType && { journeyType: data.journeyType === "round_trip" ? "round_trip" : "one_way" }),
  airlineId: ensureObjectIdString(data.airlineId, "component airline ID") || null,
  originAirportId: ensureObjectIdString(data.originAirportId, "component origin airport ID") || null,
  destinationAirportId: ensureObjectIdString(data.destinationAirportId, "component destination airport ID") || null,
  returnAirline: cleanString(data.returnAirline),
  returnOrigin: cleanString(data.returnOrigin),
  returnDestination: cleanString(data.returnDestination),
  returnAirlineId: ensureObjectIdString(data.returnAirlineId, "component return airline ID") || null,
  returnOriginAirportId: ensureObjectIdString(data.returnOriginAirportId, "component return origin airport ID") || null,
  returnDestinationAirportId: ensureObjectIdString(data.returnDestinationAirportId, "component return destination airport ID") || null,
  returnFlightNumber: cleanString(data.returnFlightNumber),
  returnDateTime: nullableDate(data.returnDateTime),
  returnArrivalDateTime: nullableDate(data.returnArrivalDateTime),
  returnPnr: cleanString(data.returnPnr),
  returnBaggage: cleanString(data.returnBaggage),
  ...visaInfo(data),
  country: cleanString(data.country),
  visaType: cleanString(data.visaType),
  duration: cleanString(data.duration),
  passportNumber: cleanString(data.passportNumber),
  ...appointmentInfo(data),
  ...normalizeTransportDetails(data),
  confirmationNumber: cleanString(data.confirmationNumber),
});

const normalizeUmrahComponent = (component = {}) => {
  const vendorPaidAmount = moneyNumber(component.vendorPaidAmount);

  const vendorCounterparty = normalizeVendorCounterpartyInput(component);
  const vendorId = vendorCounterparty.vendorId || null;
  const vendorPartyId = vendorCounterparty.vendorPartyId || null;

  const normalized = {
    componentType: normalizeUmrahComponentType(component.componentType),
    voucherSourceId: voucherText(component.voucherSourceId || component.uiKey, 100),
    ...(component._id && { _id: ensureObjectIdString(component._id, "component ID") }),
    ...(component.operations ? { operations: normalizePackageOperations(component.operations) } : {}),

    label: cleanString(component.label),

    vendorId,

    vendorType: vendorCounterparty.vendorType,

    vendorPartyId,

    hotelId: ensureObjectIdString(component.hotelId, "hotel ID") || null,

    serviceId: ensureObjectIdString(component.serviceId, "service ID") || null,

    sellingPrice: moneyNumber(component.sellingPrice),

    sellingCurrency: normalizeCurrency(component.sellingCurrency),

    costPrice: moneyNumber(component.costPrice),

    costCurrency: normalizeCurrency(component.costCurrency),

    paxPricing: normalizePaxPricing(component.paxPricing),

    quantityPricing: normalizeQuantityPricing(component.quantityPricing),

    hotelPricing: normalizeUmrahHotelPricing(component.hotelPricing),

    vendorPaidAmount,

    estimatedSellingBase: 0,

    estimatedCostBase: 0,

    estimatedVendorPaidBase: 0,

    notes: cleanString(component.notes),
  };

  const totals = calculateComponentSourceTotals(normalized);

  if (vendorPaidAmount > 0 && !vendorId && !vendorPartyId) {
    throw createHttpError(
      400,
      "Vendor is required when vendor payment is greater than zero",
    );
  }

  return normalized;
};

const normalizeUmrahHotelStays = (stays) => {
  if (stays == null) return undefined;
  if (!Array.isArray(stays)) throw createHttpError(400, "Invalid Umrah hotel stays");
  const usedIds = new Set();
  return stays.map((stay) => {
    const city = cleanString(stay?.city).toLowerCase();
    if (!["makkah", "madinah"].includes(city)) throw createHttpError(400, "Invalid Umrah hotel stay city");
    const suppliedId = cleanString(stay.stayId);
    const stayId = /^[a-zA-Z0-9_-]{1,80}$/.test(suppliedId) && !usedIds.has(suppliedId)
      ? suppliedId : randomUUID();
    usedIds.add(stayId);
    const calendarDate = (value) => {
      const date = nullableDate(value);
      return date && new Date(date.toISOString().slice(0, 10));
    };
    const checkIn = calendarDate(stay.checkIn);
    const checkOut = calendarDate(stay.checkOut);
    const nights = checkIn && checkOut && checkOut >= checkIn
      ? (checkOut - checkIn) / 86400000
      : optionalNonNegativeInteger(stay.nights, "Hotel stay nights");
    return {
      stayId, city, checkIn, checkOut, nights,
      hotelId: ensureObjectIdString(stay.hotelId, "Umrah hotel stay ID") || null,
      hotelName: cleanString(stay.hotelName),
      confirmationNumber: cleanString(stay.confirmationNumber),
      ...(Array.isArray(stay.voucherRooms) && { voucherRooms: normalizeVoucherRooms(stay.voucherRooms) }),
    };
  });
};

const normalizeUmrahDetails = (details = {}) => {
  const departureDate = nullableDate(details.departureDate);

  const returnDate = nullableDate(details.returnDate);

  if (departureDate && returnDate && returnDate < departureDate) {
    throw createHttpError(
      400,
      "Umrah return date cannot be before departure date",
    );
  }

  const packageMode = normalizePackageMode(details.packageMode);
  const hotelStays = normalizeUmrahHotelStays(details.hotelStays);
  // The array is authoritative, including an intentionally empty itinerary.
  const legacy = hotelStays && packageMode !== "custom_component_package" ? {} : details;
  return {
    packageMode, hotelStays,
    groupCode: voucherText(details.groupCode),
    voucherItineraryKey: voucherText(details.voucherItineraryKey, 80),
    voucherMovementOrderLocked: details.voucherMovementOrderLocked === true,
    groupLeaderId: ensureObjectIdString(details.groupLeaderId, "group leader ID") || null,
    ...(details.voucherSettings && { voucherSettings: normalizeVoucherSettings(details.voucherSettings) }),
    ...(Array.isArray(details.voucherMovements) && { voucherMovements: normalizeVoucherMovements(details.voucherMovements) }),

    packageName: cleanString(details.packageName),
    makkahCheckIn: nullableDate(legacy.makkahCheckIn),
    makkahCheckOut: nullableDate(legacy.makkahCheckOut),
    madinahCheckIn: nullableDate(legacy.madinahCheckIn),
    madinahCheckOut: nullableDate(legacy.madinahCheckOut),
    makkahConfirmation: cleanString(legacy.makkahConfirmation),
    madinahConfirmation: cleanString(legacy.madinahConfirmation),
    // Notes for presentation only. These never enter component or journal calculations.
    allocations: Array.isArray(details.allocations) ? details.allocations.map(row => ({
      label: cleanString(row.label),
      cost: moneyNumber(row.cost),
      sale: moneyNumber(row.sale),
    })).filter(row => row.label || row.cost || row.sale) : undefined,

    departureDate,

    returnDate,

    makkahHotelId:
      ensureObjectIdString(legacy.makkahHotelId, "Makkah hotel ID") || null,

    madinahHotelId:
      ensureObjectIdString(legacy.madinahHotelId, "Madinah hotel ID") || null,

    makkahNights: legacy.makkahCheckIn && legacy.makkahCheckOut
      ? calculateNights(nullableDate(legacy.makkahCheckIn), nullableDate(legacy.makkahCheckOut), legacy.makkahNights)
      : optionalNonNegativeInteger(legacy.makkahNights, "Makkah nights"),

    madinahNights: legacy.madinahCheckIn && legacy.madinahCheckOut
      ? calculateNights(nullableDate(legacy.madinahCheckIn), nullableDate(legacy.madinahCheckOut), legacy.madinahNights)
      : optionalNonNegativeInteger(legacy.madinahNights, "Madinah nights"),

    syncPassengerCountsToComponents:
      details.syncPassengerCountsToComponents !== false &&
      details.syncPassengerCountsToComponents !== "false",

    components: Array.isArray(details.components)
      ? details.components.map(normalizeUmrahComponent)
      : [],

    plannerInfo:
      details.plannerInfo && typeof details.plannerInfo === "object"
        ? details.plannerInfo
        : null,

    pricingSummary:
      details.pricingSummary && typeof details.pricingSummary === "object"
        ? details.pricingSummary
        : null,
  };
};

const normalizeBookingItem = (rawItem = {}, rootServiceType) => {
  const itemType = normalizeItemType(
    rawItem.itemType ||
      (rootServiceType === "mixed" ? "service" : rootServiceType),
  );

  const travelerIds = normalizeObjectIdSequence(
    rawItem.travelerIds,
    "traveler ID",
  );

  const ticketDetails = normalizeTicketDetails(rawItem.ticketDetails || {});

  const visaDetails = normalizeVisaDetails(rawItem.visaDetails || {});
  if (itemType === "umrah_package") {
    const leader = ensureObjectIdString(rawItem.umrahDetails?.groupLeaderId, "group leader ID");
    if (leader && !travelerIds.includes(String(leader))) travelerIds.push(String(leader));
  }

  if (itemType === "air_ticket") {
    appendMissingTravelerOccurrences(travelerIds, ticketDetails.passengerTickets);
  }

  if (itemType === "visit_visa") {
    if (visaDetails.travelerId && !travelerIds.includes(String(visaDetails.travelerId))) {
      travelerIds.push(String(visaDetails.travelerId));
    }
    appendMissingTravelerOccurrences(travelerIds, visaDetails.travelerVisas);
  }

  const paxPricing = normalizePaxPricing(rawItem.paxPricing);
  const rowVendorMode = paxPricing.some(
    (row) => Boolean(row.vendorId || row.vendorPartyId),
  );
  const vendorCounterparty = rowVendorMode
    ? { vendorType: "vendor", vendorId: null, vendorPartyId: null }
    : normalizeVendorCounterpartyInput(rawItem);
  const vendorId = vendorCounterparty.vendorId || null;
  const vendorPartyId = vendorCounterparty.vendorPartyId || null;

  const item = {
    itemType,

    serviceId: ensureObjectIdString(rawItem.serviceId, "service ID") || null,

    travelerIds,

    vendorId,

    vendorType: vendorCounterparty.vendorType,

    vendorPartyId,

    title: cleanString(rawItem.title),

    description: cleanString(rawItem.description),

    sellingPrice: moneyNumber(rawItem.sellingPrice),

    sellingCurrency: normalizeCurrency(rawItem.sellingCurrency),

    costPrice: moneyNumber(rawItem.costPrice),

    costCurrency: normalizeCurrency(rawItem.costCurrency),

    paxPricing,

    quantityPricing: normalizeQuantityPricing(rawItem.quantityPricing),

    vendorPaidAmount: rowVendorMode ? 0 : moneyNumber(rawItem.vendorPaidAmount),

    estimatedSellingBase: 0,

    estimatedCostBase: 0,

    estimatedVendorPaidBase: 0,

    ticketDetails,

    visaDetails,

    hotelDetails: normalizeHotelDetails(rawItem.hotelDetails || {}),

    umrahDetails: normalizeUmrahDetails(rawItem.umrahDetails || {}),

    ...(itemType === "appointment" && { appointmentDetails: {
      ...appointmentInfo(rawItem.appointmentDetails || {}),
      location: cleanString(rawItem.appointmentDetails?.location),
      notes: cleanString(rawItem.appointmentDetails?.notes),
    } }),
    ...(itemType === "token" && { tokenDetails: {
      tokenNumber: cleanString(rawItem.tokenDetails?.tokenNumber),
      tokenDate: nullableDate(rawItem.tokenDetails?.tokenDate),
      notes: cleanString(rawItem.tokenDetails?.notes),
    } }),
    ...(itemType === "insurance" && { insuranceDetails: {
      policyNumber: cleanString(rawItem.insuranceDetails?.policyNumber),
      coverageStartDate: nullableDate(rawItem.insuranceDetails?.coverageStartDate),
      coverageExpiryDate: nullableDate(rawItem.insuranceDetails?.coverageExpiryDate),
      notes: cleanString(rawItem.insuranceDetails?.notes),
    } }),
    transportDetails: {
      ...normalizeTransportDetails(rawItem.transportDetails || {}),
      ...(itemType === "transport" && rawItem.transportDetails?.voucherItineraryKey && {
        voucherItineraryKey: voucherText(rawItem.transportDetails.voucherItineraryKey, 80),
      }),
    },
  };

  const itemTotals = calculateItemSourceTotals(item);

  if (
    item.itemType === "umrah_package" &&
    item.umrahDetails.packageMode === "custom_component_package" &&
    item.umrahDetails.components.length > 0
  ) {
    const componentCostTotal = item.umrahDetails.components.reduce(
      (sum, component) =>
        sum + calculateComponentSourceTotals(component).costTotal,
      0,
    );

  }

  if (
    item.vendorPaidAmount > 0 &&
    !vendorId &&
    !vendorPartyId &&
    !(
      item.itemType === "umrah_package" &&
      item.umrahDetails.packageMode === "custom_component_package"
    )
  ) {
    throw createHttpError(
      400,
      "Vendor is required when vendor payment is greater than zero",
    );
  }

  return item;
};

const collectItemReferences = (collector, item) => {
  addReference(collector, "serviceIds", item.serviceId);

  addReference(collector, "vendorIds", item.vendorId);
  addReference(collector, "vendorPartyIds", item.vendorPartyId);

  (item.paxPricing || []).forEach((row) => {
    addReference(collector, "vendorIds", row.vendorId);
    addReference(collector, "vendorPartyIds", row.vendorPartyId);
  });

  (item.ticketDetails?.sectors || []).forEach((sector) => {
    addReference(collector, "vendorIds", sector.vendorId);
    addReference(collector, "vendorPartyIds", sector.vendorPartyId);
    addReference(collector, "airlineIds", sector.airlineId);
    addReference(collector, "airportIds", sector.originAirportId);
    addReference(collector, "airportIds", sector.destinationAirportId);
    (sector.paxPricing || []).forEach((row) => {
      addReference(collector, "vendorIds", row.vendorId);
      addReference(collector, "vendorPartyIds", row.vendorPartyId);
    });
  });

  item.travelerIds.forEach((id) => addReference(collector, "travelerIds", id));

  if (item.visaDetails?.travelerId) {
    addReference(collector, "travelerIds", item.visaDetails.travelerId);
  }

  (item.visaDetails?.travelerVisas || []).forEach((traveler) => {
    addReference(collector, "travelerIds", traveler.travelerId);
  });

  addReference(collector, "airlineIds", item.ticketDetails?.airlineId);
  addReference(collector, "airlineIds", item.ticketDetails?.returnAirlineId);

  addReference(collector, "airportIds", item.ticketDetails?.originAirportId);

  addReference(
    collector,
    "airportIds",
    item.ticketDetails?.destinationAirportId,
  );

  addReference(
    collector,
    "airportIds",
    item.ticketDetails?.returnOriginAirportId,
  );

  addReference(
    collector,
    "airportIds",
    item.ticketDetails?.returnDestinationAirportId,
  );

  (item.ticketDetails?.passengerTickets || []).forEach((passenger) => {
    addReference(collector, "travelerIds", passenger.travelerId);

    addReference(collector, "airlineIds", passenger.airlineId);
    addReference(collector, "airlineIds", passenger.returnAirlineId);

    addReference(collector, "airportIds", passenger.originAirportId);

    addReference(collector, "airportIds", passenger.destinationAirportId);

    addReference(collector, "airportIds", passenger.returnOriginAirportId);

    addReference(collector, "airportIds", passenger.returnDestinationAirportId);
  });

  if (item.hotelDetails?.hotelId) {
    addReference(collector, "hotelIds", item.hotelDetails.hotelId);
  }

  if (item.umrahDetails?.makkahHotelId) {
    addReference(collector, "hotelIds", item.umrahDetails.makkahHotelId);
  }

  if (item.umrahDetails?.madinahHotelId) {
    addReference(collector, "hotelIds", item.umrahDetails.madinahHotelId);
  }

  for (const stay of item.umrahDetails?.hotelStays || []) {
    addReference(collector, "hotelIds", stay.hotelId);
  }
  addReference(collector, "travelerIds", item.umrahDetails?.groupLeaderId);
  addReference(collector, "vendorIds", item.umrahDetails?.voucherSettings?.vendorId);

  (item.umrahDetails?.components || []).forEach((component) => {
    addReference(collector, "serviceIds", component.serviceId);

    addReference(collector, "vendorIds", component.vendorId);
    addReference(collector, "vendorPartyIds", component.vendorPartyId);

    addReference(collector, "hotelIds", component.hotelId);
    const operations = component.operations || {};
    for (const id of [operations.airlineId, operations.returnAirlineId]) addReference(collector, "airlineIds", id);
    for (const id of [operations.originAirportId, operations.destinationAirportId,
      operations.returnOriginAirportId, operations.returnDestinationAirportId]) addReference(collector, "airportIds", id);
  });
};

const assertCountMatches = async ({ Model, query, ids, label }) => {
  if (!ids.length) {
    return;
  }

  const found = await Model.countDocuments({
    ...query,
    _id: {
      $in: ids,
    },
  });

  if (found !== ids.length) {
    throw createHttpError(400, `${label} not found for this business`);
  }
};

const assertReferencesBelongToUser = async ({ collector, userId }) => {
  const customerIds = [...collector.customerIds];

  const customerPartyIds = [...collector.customerPartyIds];

  const travelerIds = [...collector.travelerIds];

  const serviceIds = [...collector.serviceIds];

  const hotelIds = [...collector.hotelIds];

  const vendorIds = [...collector.vendorIds];

  const vendorPartyIds = [...collector.vendorPartyIds];

  const airlineIds = [...collector.airlineIds];

  const airportIds = [...collector.airportIds];

  const referenceChecks = [
    assertCountMatches({
      Model: Customer,

      query: applyModuleScopeFilter(
        {
          createdBy: userId,
          isActive: {
            $ne: false,
          },
        },
        MODULE_SCOPES.TRAVEL,
      ),

      ids: customerIds,

      label: "Customer",
    }),

    assertCountMatches({
      Model: Party,

      query: buildTravelPartyRoleQuery(userId, "customer"),

      ids: customerPartyIds,

      label: "Travel customer party",
    }),

    assertCountMatches({
      Model: Traveler,

      query: {
        userId,
        isActive: {
          $ne: false,
        },
        isDeleted: false,
      },

      ids: travelerIds,

      label: "Traveler",
    }),

    assertCountMatches({
      Model: TravelService,

      query: {
        userId,
        isActive: {
          $ne: false,
        },
        isDeleted: false,
      },

      ids: serviceIds,

      label: "Travel service",
    }),

    assertCountMatches({
      Model: TravelHotel,

      query: {
        userId,
        isActive: {
          $ne: false,
        },
        isDeleted: false,
      },

      ids: hotelIds,

      label: "Travel hotel",
    }),

    assertCountMatches({
      Model: Supplier,

      query: applySupplierModuleScopeFilter(
        {
          userId,
          isDeleted: false,
        },
        MODULE_SCOPES.TRAVEL,
      ),

      ids: vendorIds,

      label: "Travel vendor",
    }),

    assertCountMatches({
      Model: Party,

      query: buildTravelPartyRoleQuery(userId, "supplier"),

      ids: vendorPartyIds,

      label: "Travel vendor party",
    }),

    assertCountMatches({
      Model: TravelAirline,

      query: {
        userId,
        isActive: {
          $ne: false,
        },
        isDeleted: false,
      },

      ids: airlineIds,

      label: "Travel airline",
    }),
  ];

  const TravelAirport = mongoose.models.TravelAirport;

  if (TravelAirport && airportIds.length > 0) {
    referenceChecks.push(
      assertCountMatches({
        Model: TravelAirport,

        query: {
          userId,
          isActive: {
            $ne: false,
          },
          isDeleted: false,
        },

        ids: airportIds,

        label: "Travel airport",
      }),
    );
  }

  await Promise.all(referenceChecks);
};

const getCurrencySettings = async (userId) => {
  const settings = await TravelCurrencySetting.findOne({
    userId,
  }).lean();

  const baseCurrency = normalizeCurrency(
    settings?.baseCurrency || DEFAULT_TRAVEL_CURRENCY,
  );

  const rates = settings?.rates?.length
    ? settings.rates
    : getDefaultTravelCurrencyRates();

  const costRates = new Map([[baseCurrency, 1]]);
  const saleRates = new Map([[baseCurrency, 1]]);

  rates.forEach((rate) => {
    const currency = normalizeCurrencyCode(rate?.currency);

    const legacyRate = Number(rate?.rateToBase || 0);
    const costRate = Number(rate?.costRateToBase ?? legacyRate);
    const saleRate = Number(rate?.saleRateToBase ?? legacyRate);

    if (SUPPORTED_TRAVEL_CURRENCY_CODES.includes(currency)) {
      costRates.set(currency, Number.isFinite(costRate) ? Math.max(costRate, 0) : 0);
      saleRates.set(currency, Number.isFinite(saleRate) ? Math.max(saleRate, 0) : 0);
    }
  });

  return {
    baseCurrency,
    costRates,
    saleRates,
  };
};

const normalizeCurrencyRateSnapshot = (rows, baseCurrency, { strict = false } = {}) => {
  const byCurrency = new Map();
  const source = Array.isArray(rows) ? rows : [];

  source.forEach((row) => {
    const currency = normalizeCurrencyCode(row?.currency);
    const costRate = Number(row?.costRateToBase);
    const saleRate = Number(row?.saleRateToBase);
    const validCurrency = SUPPORTED_TRAVEL_CURRENCY_CODES.includes(currency);
    const validRates = Number.isFinite(costRate) && costRate >= 0 && Number.isFinite(saleRate) && saleRate >= 0;

    if (!validCurrency || !validRates || byCurrency.has(currency)) {
      if (strict) {
        throw createHttpError(400, "Invalid or duplicate invoice currency rate snapshot");
      }
      return;
    }

    byCurrency.set(currency, {
      currency,
      costRateToBase: currency === baseCurrency ? 1 : costRate,
      saleRateToBase: currency === baseCurrency ? 1 : saleRate,
    });
  });

  return byCurrency;
};

const addHistoricalRateCandidate = (candidates, currency, side, sourceAmount, baseAmount, baseCurrency) => {
  const code = normalizeCurrency(currency);
  const source = Number(sourceAmount || 0);
  const base = Number(baseAmount || 0);
  if (code === baseCurrency || source <= 0 || base <= 0) return;
  const rate = base / source;
  if (!Number.isFinite(rate) || rate <= 0) return;
  const key = `${code}:${side}`;
  candidates.set(key, [...(candidates.get(key) || []), rate]);
};

const getConsistentHistoricalRate = (values = []) => {
  if (!values.length) return 0;
  const first = values[0];
  return values.every((value) => Math.abs(value - first) <= 0.01)
    ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6))
    : 0;
};

const deriveHistoricalCurrencyRates = (booking, baseCurrency) => {
  const candidates = new Map();
  const source = booking?.toObject ? booking.toObject() : booking || {};

  (source.bookingItems || []).forEach((item) => {
    const useComponents =
      item?.itemType === "umrah_package" &&
      item?.umrahDetails?.packageMode === "custom_component_package" &&
      Array.isArray(item?.umrahDetails?.components) &&
      item.umrahDetails.components.length > 0;

    if (useComponents) {
      item.umrahDetails.components.forEach((component) => {
        const totals = calculateComponentSourceTotals(component);
        addHistoricalRateCandidate(candidates, component.costCurrency, "cost", totals.costTotal, component.estimatedCostBase, baseCurrency);
        addHistoricalRateCandidate(candidates, component.sellingCurrency, "sale", totals.sellingTotal, component.estimatedSellingBase, baseCurrency);
      });
      return;
    }

    const totals = calculateItemSourceTotals(item);
    addHistoricalRateCandidate(candidates, item.costCurrency, "cost", totals.costTotal, item.estimatedCostBase, baseCurrency);
    addHistoricalRateCandidate(candidates, item.sellingCurrency, "sale", totals.sellingTotal, item.estimatedSellingBase, baseCurrency);
  });

  const result = new Map();
  SUPPORTED_TRAVEL_CURRENCY_CODES.forEach((currency) => {
    if (currency === baseCurrency) return;
    const costRateToBase = getConsistentHistoricalRate(candidates.get(`${currency}:cost`));
    const saleRateToBase = getConsistentHistoricalRate(candidates.get(`${currency}:sale`));
    if (costRateToBase > 0 || saleRateToBase > 0) {
      result.set(currency, { currency, costRateToBase, saleRateToBase });
    }
  });

  if (baseCurrency === "PKR") {
    const calculatorRates = (source.bookingItems || [])
      .find((item) => item?.itemType === "umrah_package" && item?.umrahDetails?.pricingSummary?.rates)
      ?.umrahDetails?.pricingSummary?.rates;
    [["SAR", calculatorRates?.SAR_to_PKR], ["USD", calculatorRates?.USD_to_PKR]].forEach(([currency, value]) => {
      const rate = Number(value || 0);
      if (!(rate > 0)) return;
      const current = result.get(currency) || { currency, costRateToBase: 0, saleRateToBase: 0 };
      result.set(currency, {
        ...current,
        costRateToBase: current.costRateToBase || rate,
        saleRateToBase: current.saleRateToBase || rate,
      });
    });
  }

  return result;
};

const resolveBookingCurrencySettings = ({ body, existingBooking, savedSettings }) => {
  const { baseCurrency } = savedSettings;
  const hasPayloadSnapshot = Object.prototype.hasOwnProperty.call(body || {}, "currencyRateSnapshot");
  const payloadRows = parseJsonField(body?.currencyRateSnapshot, []);
  const payloadSnapshot = normalizeCurrencyRateSnapshot(payloadRows, baseCurrency, { strict: hasPayloadSnapshot });
  const savedSnapshot = normalizeCurrencyRateSnapshot(existingBooking?.currencyRateSnapshot, baseCurrency);
  const historical = deriveHistoricalCurrencyRates(existingBooking, baseCurrency);

  const currencyRateSnapshot = SUPPORTED_TRAVEL_CURRENCY_CODES
    .filter((currency) => currency !== baseCurrency)
    .map((currency) => {
      const payload = payloadSnapshot.get(currency);
      const saved = savedSnapshot.get(currency);
      const derived = historical.get(currency);
      return {
        currency,
        costRateToBase:
          payload?.costRateToBase ?? saved?.costRateToBase ?? derived?.costRateToBase ?? Number(savedSettings.costRates.get(currency) || 0),
        saleRateToBase:
          payload?.saleRateToBase ?? saved?.saleRateToBase ?? derived?.saleRateToBase ?? Number(savedSettings.saleRates.get(currency) || 0),
      };
    });

  const costRates = new Map([[baseCurrency, 1]]);
  const saleRates = new Map([[baseCurrency, 1]]);
  currencyRateSnapshot.forEach((row) => {
    costRates.set(row.currency, row.costRateToBase);
    saleRates.set(row.currency, row.saleRateToBase);
  });

  return { baseCurrency, costRates, saleRates, currencyRateSnapshot };
};

const estimateBaseAmount = (amount, currency, settings, side) => {
  const numericAmount = Number(amount || 0);

  if (numericAmount === 0) {
    return 0;
  }

  const cleanCurrency = normalizeCurrency(currency);

  if (cleanCurrency === settings.baseCurrency) {
    return numericAmount;
  }

  const rateMap = side === "cost" ? settings.costRates : settings.saleRates;
  const rate = Number(rateMap.get(cleanCurrency) || 0);

  return rate > 0 ? numericAmount * rate : 0;
};

const addBreakdownAmount = (breakdown, currency, sellingPrice, costPrice) => {
  const cleanCurrency = normalizeCurrency(currency);

  const current = breakdown.get(cleanCurrency) || {
    currency: cleanCurrency,
    sellingTotal: 0,
    costTotal: 0,
  };

  current.sellingTotal += Number(sellingPrice || 0);

  current.costTotal += Number(costPrice || 0);

  breakdown.set(cleanCurrency, current);
};

const applyEstimatedTotals = (items, currencySettings) => {
  const breakdown = new Map();

  let sellingTotal = 0;
  let costTotal = 0;
  let vendorPaidTotal = 0;

  const nextItems = items.map((item) => {
    const nextItem = {
      ...item,
    };

    const useComponents =
      nextItem.itemType === "umrah_package" &&
      nextItem.umrahDetails?.packageMode === "custom_component_package" &&
      nextItem.umrahDetails?.components?.length > 0;

    if (useComponents) {
      nextItem.vendorPaidAmount = 0;
      nextItem.estimatedVendorPaidBase = 0;

      nextItem.umrahDetails = {
        ...nextItem.umrahDetails,

        components: nextItem.umrahDetails.components.map((component) => {
          const componentTotals = calculateComponentSourceTotals(component);

          const estimatedSellingBase = estimateBaseAmount(
            componentTotals.sellingTotal,
            component.sellingCurrency,
            currencySettings,
            "sale",
          );

          const estimatedCostBase = estimateBaseAmount(
            componentTotals.costTotal,
            component.costCurrency,
            currencySettings,
            "cost",
          );

          const estimatedVendorPaidBase = estimateBaseAmount(
            component.vendorPaidAmount,
            component.costCurrency,
            currencySettings,
            "cost",
          );

          addBreakdownAmount(
            breakdown,
            component.sellingCurrency,
            componentTotals.sellingTotal,
            0,
          );

          addBreakdownAmount(
            breakdown,
            component.costCurrency,
            0,
            componentTotals.costTotal,
          );

          return {
            ...component,
            estimatedSellingBase: roundMoney(estimatedSellingBase),
            estimatedCostBase: roundMoney(estimatedCostBase),
            estimatedVendorPaidBase: roundMoney(estimatedVendorPaidBase),
          };
        }),
      };

      nextItem.estimatedSellingBase = roundMoney(
        nextItem.umrahDetails.components.reduce(
          (sum, component) => sum + Number(component.estimatedSellingBase || 0),
          0,
        ),
      );

      nextItem.estimatedCostBase = roundMoney(
        nextItem.umrahDetails.components.reduce(
          (sum, component) => sum + Number(component.estimatedCostBase || 0),
          0,
        ),
      );

      nextItem.estimatedVendorPaidBase = roundMoney(
        nextItem.umrahDetails.components.reduce(
          (sum, component) => sum + Number(component.estimatedVendorPaidBase || 0),
          0,
        ),
      );

      sellingTotal += nextItem.estimatedSellingBase;
      costTotal += nextItem.estimatedCostBase;
      vendorPaidTotal += nextItem.estimatedVendorPaidBase;

      return nextItem;
    }

    const itemSourceTotals = calculateItemSourceTotals(nextItem);

    const estimatedSellingBase = estimateBaseAmount(
      itemSourceTotals.sellingTotal,
      nextItem.sellingCurrency,
      currencySettings,
      "sale",
    );

    const estimatedCostBase = estimateBaseAmount(
      itemSourceTotals.costTotal,
      nextItem.costCurrency,
      currencySettings,
      "cost",
    );

    const estimatedVendorPaidBase = estimateBaseAmount(
      nextItem.vendorPaidAmount,
      nextItem.costCurrency,
      currencySettings,
      "cost",
    );

    nextItem.estimatedSellingBase = roundMoney(estimatedSellingBase);

    nextItem.estimatedCostBase = roundMoney(estimatedCostBase);

    const multiCitySectors =
      nextItem.itemType === "air_ticket" &&
      nextItem.ticketDetails?.journeyType === "multi_city" &&
      Array.isArray(nextItem.ticketDetails?.sectors) &&
      nextItem.ticketDetails.sectors.length > 0
        ? nextItem.ticketDetails.sectors
        : null;

    if (multiCitySectors) {
      nextItem.ticketDetails.sectors = multiCitySectors.map((sector) => ({
        ...sector,
        paxPricing: (sector.paxPricing || []).map((row) => ({
          ...row,
          estimatedCostBase: roundMoney(
            estimateBaseAmount(
              Number(row.count || 0) * Number(row.costPrice || 0),
              nextItem.costCurrency,
              currencySettings,
              "cost",
            ),
          ),
          estimatedSellingBase: roundMoney(
            estimateBaseAmount(
              Number(row.count || 0) * Number(row.sellingPrice || 0),
              nextItem.sellingCurrency,
              currencySettings,
              "sale",
            ),
          ),
        })),
      }));

      const sectorRows = nextItem.ticketDetails.sectors.flatMap(
        (sector) => sector.paxPricing || [],
      );
      const costDelta = roundMoney(
        nextItem.estimatedCostBase -
          sectorRows.reduce((sum, row) => sum + Number(row.estimatedCostBase || 0), 0),
      );
      const sellingDelta = roundMoney(
        nextItem.estimatedSellingBase -
          sectorRows.reduce((sum, row) => sum + Number(row.estimatedSellingBase || 0), 0),
      );
      const costAdjustment = [...sectorRows]
        .reverse()
        .find((row) => Number(row.estimatedCostBase || 0) > 0);
      const sellingAdjustment = [...sectorRows]
        .reverse()
        .find((row) => Number(row.estimatedSellingBase || 0) > 0);

      if (costAdjustment) {
        costAdjustment.estimatedCostBase = roundMoney(
          costAdjustment.estimatedCostBase + costDelta,
        );
      }
      if (sellingAdjustment) {
        sellingAdjustment.estimatedSellingBase = roundMoney(
          sellingAdjustment.estimatedSellingBase + sellingDelta,
        );
      }
    } else if (Array.isArray(nextItem.paxPricing) && nextItem.paxPricing.length > 0) {
      nextItem.paxPricing = nextItem.paxPricing.map((row) => ({
        ...row,
        estimatedCostBase: roundMoney(
          estimateBaseAmount(
            Number(row.count || 0) * Number(row.costPrice || 0),
            nextItem.costCurrency,
            currencySettings,
            "cost",
          ),
        ),
        estimatedSellingBase: roundMoney(
          estimateBaseAmount(
            Number(row.count || 0) * Number(row.sellingPrice || 0),
            nextItem.sellingCurrency,
            currencySettings,
            "sale",
          ),
        ),
      }));

      const costDelta = roundMoney(
        nextItem.estimatedCostBase -
          nextItem.paxPricing.reduce(
            (sum, row) => sum + Number(row.estimatedCostBase || 0),
            0,
          ),
      );
      const sellingDelta = roundMoney(
        nextItem.estimatedSellingBase -
          nextItem.paxPricing.reduce(
            (sum, row) => sum + Number(row.estimatedSellingBase || 0),
            0,
          ),
      );
      const costAdjustmentIndex = [...nextItem.paxPricing]
        .map((row, index) => ({ row, index }))
        .reverse()
        .find(({ row }) => Number(row.estimatedCostBase || 0) > 0)?.index;
      const sellingAdjustmentIndex = [...nextItem.paxPricing]
        .map((row, index) => ({ row, index }))
        .reverse()
        .find(({ row }) => Number(row.estimatedSellingBase || 0) > 0)?.index;

      if (costAdjustmentIndex !== undefined) {
        nextItem.paxPricing[costAdjustmentIndex].estimatedCostBase = roundMoney(
          nextItem.paxPricing[costAdjustmentIndex].estimatedCostBase + costDelta,
        );
      }
      if (sellingAdjustmentIndex !== undefined) {
        nextItem.paxPricing[sellingAdjustmentIndex].estimatedSellingBase = roundMoney(
          nextItem.paxPricing[sellingAdjustmentIndex].estimatedSellingBase + sellingDelta,
        );
      }
    }

    nextItem.estimatedVendorPaidBase = roundMoney(estimatedVendorPaidBase);

    addBreakdownAmount(
      breakdown,
      nextItem.sellingCurrency,
      itemSourceTotals.sellingTotal,
      0,
    );

    addBreakdownAmount(
      breakdown,
      nextItem.costCurrency,
      0,
      itemSourceTotals.costTotal,
    );

    sellingTotal += nextItem.estimatedSellingBase;
    costTotal += nextItem.estimatedCostBase;
    vendorPaidTotal += nextItem.estimatedVendorPaidBase;

    return nextItem;
  });

  const roundedSellingTotal = roundMoney(sellingTotal);

  const roundedCostTotal = roundMoney(costTotal);

  const roundedVendorPaidTotal = roundMoney(vendorPaidTotal);

  return {
    bookingItems: nextItems,

    currencyBreakdown: [...breakdown.values()]
      .map((row) => ({
        ...row,
        sellingTotal: roundMoney(row.sellingTotal),
        costTotal: roundMoney(row.costTotal),
      }))
      .filter((row) => row.sellingTotal !== 0 || row.costTotal !== 0),

    sellingTotal: roundedSellingTotal,

    costTotal: roundedCostTotal,

    vendorPaidTotal: roundedVendorPaidTotal,

    estimatedProfit: roundMoney(roundedSellingTotal - roundedCostTotal),
  };
};

const assertRequiredCurrencyRates = (items, settings, status) => {
  if (!POSTING_STATUSES.has(status) && status !== "quotation") return;

  const assertRate = (amount, currency, side) => {
    const numericAmount = Number(amount || 0);
    const code = normalizeCurrency(currency);
    if (numericAmount <= 0 || code === settings.baseCurrency) return;
    const rates = side === "cost" ? settings.costRates : settings.saleRates;
    if (!(Number(rates.get(code) || 0) > 0)) {
      const label = side === "cost" ? "Cost" : "Sale";
      throw createHttpError(400, `${label} conversion rate for ${code} is not configured`);
    }
  };

  items.forEach((item) => {
    const useComponents =
      item.itemType === "umrah_package" &&
      item.umrahDetails?.packageMode === "custom_component_package" &&
      Array.isArray(item.umrahDetails?.components) &&
      item.umrahDetails.components.length > 0;
    if (useComponents) {
      item.umrahDetails.components.forEach((component) => {
        const totals = calculateComponentSourceTotals(component);
        assertRate(totals.costTotal, component.costCurrency, "cost");
        assertRate(totals.sellingTotal, component.sellingCurrency, "sale");
      });
      return;
    }

    const totals = calculateItemSourceTotals(item);
    assertRate(totals.costTotal, item.costCurrency, "cost");
    assertRate(totals.sellingTotal, item.sellingCurrency, "sale");
  });
};

const collectEffectiveVendorCosts = (items = [], { requireAssigned = false } = {}) => {
  const groups = new Map();

  const add = (source, amount, description) => {
    const cost = roundMoney(amount);
    if (!(cost > 0)) {
      return;
    }

    const key = getVendorKey(source);
    if (!key) {
      if (requireAssigned) {
        throw createHttpError(
          400,
          `Vendor is required for cost row: ${description || "Travel service"}`,
        );
      }
      return;
    }

    groups.set(key, roundMoney((groups.get(key) || 0) + cost));
  };

  items.forEach((item, itemIndex) => {
    const itemLabel = item.title || item.itemType || `Item ${itemIndex + 1}`;
    const useComponents =
      item.itemType === "umrah_package" &&
      item.umrahDetails?.packageMode === "custom_component_package" &&
      Array.isArray(item.umrahDetails?.components) &&
      item.umrahDetails.components.length > 0;

    if (useComponents) {
      item.umrahDetails.components.forEach((component, componentIndex) =>
        add(
          component,
          component.estimatedCostBase,
          component.label || `${itemLabel} component ${componentIndex + 1}`,
        ),
      );
      return;
    }

    const multiCitySectors =
      item.itemType === "air_ticket" &&
      item.ticketDetails?.journeyType === "multi_city" &&
      Array.isArray(item.ticketDetails?.sectors) &&
      item.ticketDetails.sectors.length > 0
        ? item.ticketDetails.sectors
        : null;

    if (multiCitySectors) {
      multiCitySectors.forEach((sector, sectorIndex) => {
        (sector.paxPricing || []).forEach((row, rowIndex) =>
          add(
            getVendorKey(row) ? row : sector,
            row.estimatedCostBase,
            `${itemLabel} sector ${sectorIndex + 1} ${row.paxType || "passenger"} row ${rowIndex + 1}`,
          ),
        );
      });
      return;
    }

    const rowVendorMode =
      Array.isArray(item.paxPricing) &&
      item.paxPricing.some((row) => Boolean(row.vendorId || row.vendorPartyId));

    if (rowVendorMode) {
      item.paxPricing.forEach((row, rowIndex) =>
        add(
          row,
          row.estimatedCostBase,
          `${itemLabel} ${row.paxType || "passenger"} row ${rowIndex + 1}`,
        ),
      );
      return;
    }

    add(item, item.estimatedCostBase, itemLabel);
  });

  return groups;
};

const validateVendorPaymentsAgainstCosts = ({
  bookingItems,
  vendorPayments,
  requireAssigned = false,
}) => {
  const costs = collectEffectiveVendorCosts(bookingItems, { requireAssigned });

  (vendorPayments || []).forEach((payment) => {
    const key = getVendorKey(payment);
    const allocatedCost = roundMoney(costs.get(key) || 0);

    if (!(allocatedCost > 0)) {
      throw createHttpError(400, "Vendor payment has no allocated vendor cost");
    }

  });

  return costs;
};

const getItemDateRange = (item) => {
  if (item.itemType === "air_ticket") {
    const sectorDates = (item.ticketDetails?.sectors || [])
      .map((sector) => sector.departureDateTime)
      .filter(Boolean)
      .map((date) => new Date(date))
      .sort((left, right) => left.getTime() - right.getTime());

    if (sectorDates.length > 0) {
      return {
        start: sectorDates[0],
        end: sectorDates[sectorDates.length - 1],
      };
    }

    const passengerDates = (item.ticketDetails?.passengerTickets || [])
      .flatMap((passenger) => [
        passenger.departureDateTime,
        passenger.returnDateTime,
      ])
      .filter(Boolean);

    if (passengerDates.length > 0) {
      const sorted = passengerDates
        .map((date) => new Date(date))
        .sort((a, b) => a.getTime() - b.getTime());

      return {
        start: item.ticketDetails?.departureDateTime || sorted[0],
        end: item.ticketDetails?.returnDateTime || sorted[sorted.length - 1],
      };
    }

    return {
      start: item.ticketDetails?.departureDateTime || null,

      end:
        item.ticketDetails?.returnDateTime ||
        item.ticketDetails?.departureDateTime ||
        null,
    };
  }

  if (item.itemType === "hotel") {
    return {
      start: item.hotelDetails?.checkIn || null,
      end: item.hotelDetails?.checkOut || null,
    };
  }

  if (item.itemType === "umrah_package") {
    return {
      start: item.umrahDetails?.departureDate || null,
      end: item.umrahDetails?.returnDate || null,
    };
  }

  if (item.itemType === "transport") {
    return {
      start: item.transportDetails?.dateTime || null,
      end: item.transportDetails?.dateTime || null,
    };
  }

  return {
    start: null,
    end: null,
  };
};

const deriveTravelDates = (items, providedStartDate, providedEndDate) => {
  const ranges = items
    .map(getItemDateRange)
    .flatMap((range) => [range.start, range.end])
    .filter(Boolean)
    .map((date) => new Date(date));

  const startDate = nullableDate(providedStartDate);

  const endDate = nullableDate(providedEndDate);

  if (startDate && endDate && endDate < startDate) {
    throw createHttpError(400, "Travel end date cannot be before start date");
  }

  if (startDate || endDate || ranges.length === 0) {
    return {
      travelStartDate: startDate,
      travelEndDate: endDate,
    };
  }

  const sorted = ranges.sort((a, b) => a.getTime() - b.getTime());

  return {
    travelStartDate: sorted[0],
    travelEndDate: sorted[sorted.length - 1],
  };
};

const getPaymentAccount = async ({ userId, accountId, label }) => {
  const account = await Account.findOne(
    applyModuleScopeFilter(
      {
        _id: ensureObjectIdString(accountId, label),

        userId,

        isActive: {
          $ne: false,
        },

        type: "Asset",

        category: {
          $in: PAYMENT_ACCOUNT_CATEGORIES,
        },
      },
      MODULE_SCOPES.TRAVEL,
    ),
  )
    .select("_id name code category type")
    .lean();

  if (!account) {
    throw createHttpError(400, `${label} not found`);
  }

  return account;
};

const buildBookingPayload = async (body = {}, req, existingBooking = null) => {
  const userId = getUserId(req);

  const serviceType = normalizeServiceType(
    body.serviceType || existingBooking?.serviceType || "mixed",
  );

  const status = normalizeStatus(
    body.status || existingBooking?.status || "draft",
  );

  const customerCounterparty = normalizeCustomerCounterpartyInput(
    body,
    existingBooking || {},
  );
  const customerId = customerCounterparty.customerId;
  const customerPartyId = customerCounterparty.customerPartyId;

  const invoiceDate = parseTravelInvoiceDate(
    body.invoiceDate || existingBooking?.invoiceDate || new Date(),
  );

  const discountAmount = moneyNumber(body.discountAmount);

  const additionalCharges = moneyNumber(body.additionalCharges);
  const additionalChargesNotes = cleanString(body.additionalChargesNotes);

  if (additionalCharges > 0 && additionalChargesNotes.length < 3) {
    throw createHttpError(
      400,
      "Additional charges notes are required when additional charges are entered",
    );
  }

  const customerPaymentsSupplied = Object.prototype.hasOwnProperty.call(
    body,
    "customerPayments",
  );
  const existingCustomerPayments = Array.isArray(existingBooking?.customerPayments)
    ? existingBooking.customerPayments
    : null;
  const usesCustomerPayments =
    customerPaymentsSupplied || existingCustomerPayments !== null;
  const customerPayments = usesCustomerPayments
    ? normalizeCustomerPayments(
        customerPaymentsSupplied ? body.customerPayments : existingCustomerPayments,
      )
    : null;
  const receivedAmount = usesCustomerPayments
    ? roundMoney(
        customerPayments.reduce(
          (sum, payment) => sum + Number(payment.receivedAmount || 0),
          0,
        ),
      )
    : moneyNumber(body.receivedAmount || body.paidAmount);
  const primaryCustomerPayment = usesCustomerPayments
    ? customerPayments.find((payment) => Number(payment.receivedAmount || 0) > 0)
    : null;

  const paymentType = receivedAmount > 0
    ? usesCustomerPayments
      ? primaryCustomerPayment?.paymentType || "cash"
      : normalizePaymentType(body.paymentType || existingBooking?.paymentType || "cash")
    : "credit";

  const accountId = receivedAmount > 0
    ? usesCustomerPayments
      ? primaryCustomerPayment?.accountId || null
      : ensureObjectIdString(
          body.accountId || existingBooking?.accountId,
          "payment account",
        )
    : null;

  if (!customerId && !customerPartyId) {
    throw createHttpError(400, "Customer is required");
  }

  const parsedItems = parseJsonField(body.bookingItems, []);

  const rawItems = Array.isArray(parsedItems) ? parsedItems : [];

  if (rawItems.length === 0) {
    throw createHttpError(400, "At least one booking item is required");
  }

  const bookingItems = rawItems.map((item) =>
    normalizeBookingItem(item, serviceType),
  );

  if (POSTING_STATUSES.has(status)) {
    bookingItems.forEach((item, itemIndex) => {
      if (item.itemType !== "air_ticket" || item.ticketDetails?.journeyType !== "multi_city") {
        return;
      }

      const sectors = item.ticketDetails.sectors || [];
      const existingItem = existingBooking?.bookingItems?.[itemIndex];
      const isLegacyMultiCity =
        existingItem?.ticketDetails?.journeyType === "multi_city" &&
        (!Array.isArray(existingItem.ticketDetails?.sectors) ||
          existingItem.ticketDetails.sectors.length === 0);

      if (sectors.length < 2 && !isLegacyMultiCity) {
        throw createHttpError(400, `Multi-City item ${itemIndex + 1} requires at least two sectors`);
      }

      sectors.forEach((sector, sectorIndex) => {
        if (!sector.airlineId && !sector.airline) {
          throw createHttpError(400, `Airline is required in sector ${sectorIndex + 1}`);
        }
        if ((!sector.originAirportId && !sector.origin) || (!sector.destinationAirportId && !sector.destination)) {
          throw createHttpError(400, `Origin and destination are required in sector ${sectorIndex + 1}`);
        }
        if (
          (sector.originAirportId && sector.destinationAirportId && String(sector.originAirportId) === String(sector.destinationAirportId)) ||
          (!sector.originAirportId && !sector.destinationAirportId && sector.origin === sector.destination)
        ) {
          throw createHttpError(400, `Origin and destination must differ in sector ${sectorIndex + 1}`);
        }
        if (!sector.departureDateTime) {
          throw createHttpError(400, `Departure date and time are required in sector ${sectorIndex + 1}`);
        }

        const totalPassengers = (sector.paxPricing || []).reduce(
          (sum, row) => sum + Number(row.count || 0),
          0,
        );
        if (!(totalPassengers > 0)) {
          throw createHttpError(400, `At least one passenger is required in sector ${sectorIndex + 1}`);
        }
        (sector.paxPricing || []).forEach((row, rowIndex) => {
          if (Number(row.count || 0) > 0 && !(Number(row.sellingPrice || 0) > 0)) {
            throw createHttpError(400, `Selling price is required in sector ${sectorIndex + 1}, row ${rowIndex + 1}`);
          }
        });
      });
    });
  }

  const vendorPaymentsSupplied = Object.prototype.hasOwnProperty.call(
    body,
    "vendorPayments",
  );
  const existingVendorPayments = Array.isArray(existingBooking?.vendorPayments)
    ? existingBooking.vendorPayments
    : null;
  const usesVendorPayments = vendorPaymentsSupplied || existingVendorPayments !== null;
  const vendorPayments = usesVendorPayments
    ? normalizeVendorPayments(
        vendorPaymentsSupplied ? body.vendorPayments : existingVendorPayments,
      )
    : null;

  if (usesVendorPayments) {
    bookingItems.forEach((item) => {
      item.vendorPaidAmount = 0;
      item.estimatedVendorPaidBase = 0;
      (item.umrahDetails?.components || []).forEach((component) => {
        component.vendorPaidAmount = 0;
        component.estimatedVendorPaidBase = 0;
      });
    });
  }

  const rootTravelers = normalizeObjectIdArray(
    parseJsonField(body.travelers, []),
    "traveler ID",
  );

  bookingItems.forEach((item) => {
    item.travelerIds.forEach((id) => {
      if (!rootTravelers.includes(String(id))) {
        rootTravelers.push(String(id));
      }
    });
  });

  const collector = createReferenceCollector();

  addReference(collector, "customerIds", customerId);
  addReference(collector, "customerPartyIds", customerPartyId);

  rootTravelers.forEach((id) => addReference(collector, "travelerIds", id));

  bookingItems.forEach((item) => collectItemReferences(collector, item));

  (vendorPayments || []).forEach((payment) => {
    addReference(collector, "vendorIds", payment.vendorId);
    addReference(collector, "vendorPartyIds", payment.vendorPartyId);
  });

  await assertReferencesBelongToUser({
    collector,
    userId,
  });

  const savedCurrencySettings = await getCurrencySettings(userId);

  const currencySettings = resolveBookingCurrencySettings({
    body,
    existingBooking,
    savedSettings: savedCurrencySettings,
  });

  assertRequiredCurrencyRates(bookingItems, currencySettings, status);

  const totals = applyEstimatedTotals(bookingItems, currencySettings);

  validateVendorPaymentsAgainstCosts({
    bookingItems: totals.bookingItems,
    vendorPayments,
    requireAssigned: POSTING_STATUSES.has(status),
  });

  const invoiceTotals = calculateTravelInvoiceTotals({
    serviceSellingTotal: totals.sellingTotal,
    additionalCharges,
    discountAmount,
    costTotal: totals.costTotal,
    receivedAmount,
  });
  const { serviceSellingTotal, sellingTotal, netSale, grossProfit } = invoiceTotals;


  const vendorPaidTotal = usesVendorPayments
    ? roundMoney(
        vendorPayments.reduce(
          (sum, payment) => sum + Number(payment.paidAmount || 0),
          0,
        ),
      )
    : roundMoney(totals.vendorPaidTotal);

  const vendorPaymentType =
    !usesVendorPayments && vendorPaidTotal > 0
      ? normalizePaymentType(
          body.vendorPaymentType ||
            existingBooking?.vendorPaymentType ||
            "cash",
        )
      : "credit";

  const vendorPaymentAccountId =
    !usesVendorPayments && vendorPaidTotal > 0
      ? ensureObjectIdString(
          body.vendorPaymentAccountId ||
            existingBooking?.vendorPaymentAccountId,
          "vendor payment account",
        )
      : null;

  const paymentAccountPromises = [];

  if (!usesCustomerPayments && receivedAmount > 0) {
    if (!accountId) {
      throw createHttpError(
        400,
        "Payment account is required when received amount is greater than zero",
      );
    }

    paymentAccountPromises.push(
      getPaymentAccount({
        userId,
        accountId,
        label: "Payment account",
      }),
    );
  }

  if (usesCustomerPayments) {
    customerPayments
      .filter((payment) => Number(payment.receivedAmount || 0) > 0)
      .forEach((payment) => {
        paymentAccountPromises.push(
          getPaymentAccount({
            userId,
            accountId: payment.accountId,
            label: "Customer payment account",
          }),
        );
      });
  }

  if (!usesVendorPayments && vendorPaidTotal > 0) {
    if (!vendorPaymentAccountId) {
      throw createHttpError(
        400,
        "Vendor payment account is required when vendor paid amount is greater than zero",
      );
    }

    paymentAccountPromises.push(
      getPaymentAccount({
        userId,
        accountId: vendorPaymentAccountId,
        label: "Vendor payment account",
      }),
    );
  }

  if (usesVendorPayments) {
    vendorPayments
      .filter((payment) => Number(payment.paidAmount || 0) > 0)
      .forEach((payment) => {
        paymentAccountPromises.push(
          getPaymentAccount({
            userId,
            accountId: payment.accountId,
            label: "Vendor payment account",
          }),
        );
      });
  }

  if (paymentAccountPromises.length) {
    await Promise.all(paymentAccountPromises);
  }

  const travelDates = deriveTravelDates(
    totals.bookingItems,
    body.travelStartDate,
    body.travelEndDate,
  );

  const now = new Date();

  return {
    serviceType,

    status,

    customerType: customerCounterparty.customerType,

    customerId,

    customerPartyId,

    travelers: rootTravelers,

    bookingItems: totals.bookingItems,

    quotationDate:
      nullableDate(body.quotationDate) ||
      existingBooking?.quotationDate ||
      (status === "quotation" ? now : null),

    confirmedAt:
      nullableDate(body.confirmedAt) ||
      existingBooking?.confirmedAt ||
      (["confirmed", "processing", "completed"].includes(status) ? now : null),

    ...travelDates,

    notes: cleanString(body.notes),

    internalNotes: cleanString(body.internalNotes),

    reminderSettings: normalizeReminderSettings(
      body.reminderSettings,
      existingBooking?.reminderSettings,
    ),

    invoiceDate,

    baseCurrency: currencySettings.baseCurrency,

    currencyRateSnapshot: currencySettings.currencyRateSnapshot,

    currencyBreakdown: totals.currencyBreakdown,

    serviceSellingTotal,

    additionalCharges,

    additionalChargesNotes,

    sellingTotal,

    costTotal: roundMoney(totals.costTotal),

    discountAmount: roundMoney(discountAmount),

    netSale,

    receivedAmount: roundMoney(receivedAmount),

    ...(usesCustomerPayments ? { customerPayments } : {}),

    customerDue: invoiceTotals.customerDue,

    vendorPaidTotal,

    vendorPayable: roundMoney(Math.max(totals.costTotal - vendorPaidTotal, 0)),

    grossProfit,

    estimatedProfit: grossProfit,

    paymentType,

    accountId,

    vendorPaymentType,

    vendorPaymentAccountId,

    ...(usesVendorPayments ? { vendorPayments } : {}),

    assignedStaffId:
      ensureObjectIdString(body.assignedStaffId, "assigned staff ID") || null,

    isActive: body.isActive !== false,
  };
};

const generateBookingNumber = async (
  userId,
  date = new Date(),
  session = null,
) => generateTravelInvoiceNumber(userId, date, session);

const populateBooking = (query) =>
  query
    .populate("customerId", "name phone email moduleScope")
    .populate("customerPartyId", "name phone email role moduleScope")
    .populate("travelers", "fullName passportNumber mobile")
    .populate("bookingItems.travelerIds", "fullName passportNumber mobile")
    .populate(
      "bookingItems.ticketDetails.passengerTickets.travelerId",
      "fullName passportNumber mobile",
    )
    .populate(
      "bookingItems.visaDetails.travelerId",
      "fullName passportNumber mobile",
    )
    .populate(
      "bookingItems.visaDetails.travelerVisas.travelerId",
      "fullName passportNumber mobile",
    )
    .populate("bookingItems.serviceId", "name code defaultSellingCurrency")
    .populate(
      "bookingItems.vendorId",
      "name phone travelVendorType moduleScope",
    )
    .populate(
      "bookingItems.vendorPartyId",
      "name phone email role moduleScope",
    )
    .populate(
      "bookingItems.paxPricing.vendorId",
      "name phone travelVendorType moduleScope",
    )
    .populate(
      "bookingItems.paxPricing.vendorPartyId",
      "name phone email role moduleScope",
    )
    .populate("bookingItems.ticketDetails.sectors.airlineId", "name iataCode icaoCode country")
    .populate("bookingItems.ticketDetails.sectors.originAirportId", "name code iataCode city country")
    .populate("bookingItems.ticketDetails.sectors.destinationAirportId", "name code iataCode city country")
    .populate("bookingItems.ticketDetails.sectors.vendorId", "name phone travelVendorType moduleScope")
    .populate("bookingItems.ticketDetails.sectors.vendorPartyId", "name phone email role moduleScope")
    .populate("bookingItems.ticketDetails.sectors.paxPricing.vendorId", "name phone travelVendorType moduleScope")
    .populate("bookingItems.ticketDetails.sectors.paxPricing.vendorPartyId", "name phone email role moduleScope")
    .populate("bookingItems.hotelDetails.hotelId", "name city country")
    .populate("bookingItems.umrahDetails.makkahHotelId", "name city country")
    .populate("bookingItems.umrahDetails.madinahHotelId", "name city country")
    .populate("bookingItems.umrahDetails.hotelStays.hotelId", "name city country")
    .populate("bookingItems.umrahDetails.groupLeaderId", "fullName")
    .populate(
      "bookingItems.umrahDetails.components.vendorId",
      "name phone travelVendorType moduleScope",
    )
    .populate(
      "bookingItems.umrahDetails.components.vendorPartyId",
      "name phone email role moduleScope",
    )
    .populate(
      "bookingItems.umrahDetails.components.hotelId",
      "name city country",
    )
    .populate("bookingItems.umrahDetails.components.serviceId", "name code")
    .populate("bookingItems.umrahDetails.components.operations.airlineId", "name iataCode icaoCode")
    .populate("bookingItems.umrahDetails.components.operations.returnAirlineId", "name iataCode icaoCode")
    .populate(
      "bookingItems.ticketDetails.airlineId",
      "name iataCode icaoCode country",
    )
    .populate("bookingItems.ticketDetails.returnAirlineId", "name iataCode icaoCode country")
    .populate(
      "bookingItems.ticketDetails.passengerTickets.airlineId",
      "name iataCode icaoCode country",
    )
    .populate("bookingItems.ticketDetails.passengerTickets.returnAirlineId", "name iataCode icaoCode country")
    .populate("accountId", "name code category type")
    .populate("customerPayments.accountId", "name code category type")
    .populate("vendorPaymentAccountId", "name code category type")
    .populate("vendorPayments.vendorId", "name phone travelVendorType moduleScope")
    .populate("vendorPayments.vendorPartyId", "name phone email role moduleScope")
    .populate("vendorPayments.accountId", "name code category type");

const serializeBooking = (booking) => {
  if (!booking) {
    return booking;
  }

  const plain = booking.toObject
    ? booking.toObject()
    : {
        ...booking,
      };

  const invoiceNumber = plain.invoiceNumber || plain.bookingNumber || "";

  const grossSale = Number(plain.sellingTotal || 0);

  const additionalCharges = Number(plain.additionalCharges || 0);

  const storedServiceSellingTotal = Number(plain.serviceSellingTotal || 0);
  const serviceSellingTotal =
    storedServiceSellingTotal > 0
      ? storedServiceSellingTotal
      : Math.max(grossSale - additionalCharges, 0);

  const discountAmount = Number(plain.discountAmount || 0);

  const netSale = Number(
    plain.netSale ?? Math.max(grossSale - discountAmount, 0),
  );

  const receivedAmount = Number(plain.receivedAmount || 0);

  const costTotal = Number(plain.costTotal || 0);

  const vendorPaidTotal = Number(plain.vendorPaidTotal || 0);
  const customer =
    plain.customerType === "party" && plain.customerPartyId
      ? plain.customerPartyId
      : plain.customerId;

  return {
    ...plain,

    invoiceId: plain._id,

    invoiceNumber,

    customer,

    attachments: formatTravelInvoiceAttachments(plain),

    grossSale,

    serviceSellingTotal,

    additionalCharges,

    netSale,

    customerDue: Number(
      plain.customerDue ?? Math.max(netSale - receivedAmount, 0),
    ),

    vendorPaidTotal,

    vendorPayable: Number(
      plain.vendorPayable ?? Math.max(costTotal - vendorPaidTotal, 0),
    ),

    grossProfit: Number(plain.grossProfit ?? netSale - costTotal),

    estimatedProfit: Number(plain.estimatedProfit ?? netSale - costTotal),
  };
};

module.exports = {
  BOOKING_STATUSES,
  SERVICE_TYPES,
  ITEM_TYPES,
  JOURNEY_TYPES,
  UMRAH_PACKAGE_MODES,
  PAX_TYPES,
  HOTEL_ROOM_TYPES,
  ONE_DAY_MS,
  DASHBOARD_BOOKING_STATUSES,
  DASHBOARD_UPCOMING_STATUSES,
  buildBookingPayload,
  calculateTravelInvoiceTotals,
  collectEffectiveVendorCosts,
  cleanString,
  createHttpError,
  escapeRegex,
  generateBookingNumber,
  generateTemporaryBookingNumber,
  getActorId,
  getItemDateRange,
  getUserId,
  nullableDate,
  normalizeUmrahDetails,
  optionalNonNegativeInteger,
  normalizeStatus,
  normalizeObjectIdSequence,
  normalizeBookingItem,
  normalizeTicketDetails,
  normalizeVisaDetails,
  normalizePaxPricing,
  normalizeVendorPayments,
  populateBooking,
  sendError,
  serializeBooking,
  _test: {
    applyEstimatedTotals,
    assertRequiredCurrencyRates,
    deriveHistoricalCurrencyRates,
    estimateBaseAmount,
    normalizeCurrencyRateSnapshot,
    resolveBookingCurrencySettings,
  },
};
