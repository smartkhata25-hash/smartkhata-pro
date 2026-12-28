import { t } from '../../../i18n/i18n';
import { DEFAULT_TRAVEL_CURRENCY, getTravelCurrencyOptions } from '../../../config/travelConfig';
import { formatTravelCurrencyAmount } from '../../../utils/travelDisplay';

import {
  formatBusinessDateForDisplay,
  formatTimestampForDisplay,
  getLocalDateInputValue,
  getLocalTimeInputValue,
} from '../../../utils/localDateTime';
import { getUmrahNightsInputValue, readUmrahHotelStays, stayCalendarDate } from '../umrah/umrahStayNights';
import {
  createEmptyCustomerPayment,
  createTravelPaymentComponentId,
  normalizeTravelPaymentTypeForEdit,
} from './form/bookingPaymentUtils';
import { alignTravelerDetailRows } from './form/travelerOccurrenceUtils';
import { resolveBookingCurrencyRateSnapshot } from './form/bookingFormUtils';

export const BOOKING_STATUSES = Object.freeze([
  'draft',
  'quotation',
  'confirmed',
  'processing',
  'completed',
  'cancelled',
]);

export const BOOKING_SERVICE_TYPES = Object.freeze([
  'air_ticket',
  'visit_visa',
  'hotel',
  'umrah_package',
  'transport',
  'appointment',
  'token',
  'insurance',
  'mixed',
]);

export const BOOKING_ITEM_TYPES = Object.freeze([
  'air_ticket',
  'visit_visa',
  'hotel',
  'umrah_package',
  'transport',
  'appointment',
  'token',
  'insurance',
  'service',
  'other',
]);

export const JOURNEY_TYPES = Object.freeze(['one_way', 'round_trip', 'multi_city']);

export const UMRAH_PACKAGE_MODES = Object.freeze([
  'complete_vendor_package',
  'custom_component_package',
]);

export const PAX_TYPES = Object.freeze(['adult', 'child', 'infant']);

export const HOTEL_ROOM_TYPES = Object.freeze([
  'single',
  'double',
  'twin',
  'triple',
  'quad',
  'quint',
  '5_sharing',
  '6_sharing',
  '7_sharing',
  '8_sharing',
  'family',
  'sharing',
  'custom',
]);

export const UMRAH_COMPONENT_TYPES = Object.freeze([
  'air_ticket',
  'visit_visa',
  'hotel',
  'transport',
  'appointment',
  'token',
  'insurance',
  'service',
  'other',
]);

export const bookingStatusOptions = BOOKING_STATUSES.map((value) => ({
  value,
  labelKey: `travel.booking.status.${value}`,
}));

export const bookingServiceTypeOptions = BOOKING_SERVICE_TYPES.map((value) => ({
  value,
  labelKey: `travel.booking.serviceTypes.${value}`,
}));

export const bookingItemTypeOptions = BOOKING_ITEM_TYPES.map((value) => ({
  value,
  labelKey: `travel.booking.itemTypes.${value}`,
}));

export const journeyTypeOptions = JOURNEY_TYPES.map((value) => ({
  value,
  labelKey: `travel.booking.journeyTypes.${value}`,
}));

export const umrahPackageModeOptions = UMRAH_PACKAGE_MODES.map((value) => ({
  value,
  labelKey: `travel.booking.packageModes.${value}`,
}));

export const paxTypeOptions = [
  {
    value: 'adult',
    label: 'Adult',
  },
  {
    value: 'child',
    label: 'Child',
  },
  {
    value: 'infant',
    label: 'Infant',
  },
];

export const hotelRoomTypeOptions = [
  {
    value: 'single',
    label: 'Single',
    occupancy: 1,
  },
  {
    value: 'double',
    label: 'Double',
    occupancy: 2,
  },
  {
    value: 'twin',
    label: 'Twin',
    occupancy: 2,
  },
  {
    value: 'triple',
    label: 'Triple',
    occupancy: 3,
  },
  {
    value: 'quad',
    label: 'Quad',
    occupancy: 4,
  },
  {
    value: 'quint',
    label: 'Quint / 5 Sharing',
    occupancy: 5,
  },
  {
    value: '5_sharing',
    label: '5 Sharing',
    occupancy: 5,
  },
  {
    value: '6_sharing',
    label: '6 Sharing',
    occupancy: 6,
  },
  {
    value: '7_sharing',
    label: '7 Sharing',
    occupancy: 7,
  },
  {
    value: '8_sharing',
    label: '8 Sharing',
    occupancy: 8,
  },
  {
    value: 'family',
    label: 'Family',
    occupancy: 0,
  },
  {
    value: 'sharing',
    label: 'Sharing',
    occupancy: 0,
  },
  {
    value: 'custom',
    label: 'Custom',
    occupancy: 0,
  },
];

export const travelBookingCurrencyOptions = getTravelCurrencyOptions();

export const TRAVEL_REMINDER_LEAD_PRESETS = Object.freeze([
  { value: '12h', labelKey: 'travel.reminders.timing.12h', minutes: 12 * 60 },
  { value: '24h', labelKey: 'travel.reminders.timing.24h', minutes: 24 * 60 },
  { value: '48h', labelKey: 'travel.reminders.timing.48h', minutes: 48 * 60 },
  { value: 'custom', labelKey: 'travel.reminders.timing.custom', minutes: 24 * 60 },
]);

export const DEFAULT_TRAVEL_BOOKING_REMINDER_SETTINGS = Object.freeze({
  inheritBusinessDefaults: true,
  enabled: true,
  leadPreset: '24h',
  leadMinutes: 24 * 60,
  emailEnabled: false,
  whatsappEnabled: true,
});

export const getReminderLeadPreset = (leadMinutes = 24 * 60) => {
  const minutes = Number(leadMinutes || 24 * 60);
  const preset = TRAVEL_REMINDER_LEAD_PRESETS.find(
    (option) => option.value !== 'custom' && option.minutes === minutes
  );

  return preset?.value || 'custom';
};

export const normalizeReminderSettingsForForm = (settings = {}) => {
  const leadMinutes = Number(settings.leadMinutes ?? settings.defaultLeadMinutes ?? 24 * 60);

  return {
    ...DEFAULT_TRAVEL_BOOKING_REMINDER_SETTINGS,
    inheritBusinessDefaults: settings.inheritBusinessDefaults !== false,
    enabled: settings.enabled ?? settings.automaticRemindersEnabled ?? true,
    leadMinutes: Number.isFinite(leadMinutes) && leadMinutes >= 0 ? Math.floor(leadMinutes) : 24 * 60,
    leadPreset: settings.leadPreset || getReminderLeadPreset(leadMinutes),
    emailEnabled: settings.emailEnabled === true,
    whatsappEnabled: settings.whatsappEnabled !== false,
  };
};

export const getRoomTypeOccupancy = (roomType) => {
  const option = hotelRoomTypeOptions.find((item) => item.value === roomType);

  return Number(option?.occupancy || 0);
};

let paxRowSequence = 0;

const createPaxRowKey = () => {
  paxRowSequence += 1;
  return `pax-${Date.now().toString(36)}-${paxRowSequence.toString(36)}`;
};

export const createEmptyPaxPricingRow = (paxType = 'adult') => ({
  uiKey: createPaxRowKey(),
  paxType,
  count: paxType === 'adult' ? 1 : 0,
  costPrice: '',
  sellingPrice: '',
  vendorType: 'vendor',
  vendorId: '',
  vendorPartyId: '',
  estimatedCostBase: 0,
  estimatedSellingBase: 0,
});

export const createDefaultPaxPricing = () => [createEmptyPaxPricingRow('adult')];

let multiCitySectorSequence = 0;

const createSectorKey = () => {
  multiCitySectorSequence += 1;
  return `sector-${Date.now().toString(36)}-${multiCitySectorSequence.toString(36)}`;
};

export const createEmptyMultiCitySector = (origin = '') => ({
  uiKey: createSectorKey(),
  airline: '',
  airlineId: '',
  origin,
  originAirportId: '',
  destination: '',
  destinationAirportId: '',
  departureDateTime: '',
  vendorType: 'vendor',
  vendorId: '',
  vendorPartyId: '',
  paxPricing: [createEmptyPaxPricingRow('adult')],
});

export const appendMultiCitySector = (sectors = []) => {
  const nextSectors = sectors.map((sector) => ({ ...sector }));
  const previous = nextSectors[nextSectors.length - 1];
  const nextSector = createEmptyMultiCitySector(previous?.destination || '');
  nextSector.originAirportId = previous?.destinationAirportId || '';
  return [...nextSectors, nextSector];
};

export const removeMultiCitySectorAt = (sectors = [], sectorIndex) =>
  sectors.filter((_, index) => index !== sectorIndex).map((sector) => ({ ...sector }));

export const insertMultiCityPricingRow = (
  sectors = [],
  sectorIndex,
  paxType,
  rowIndex = null
) =>
  sectors.map((sector, index) => {
    if (index !== sectorIndex) return { ...sector };
    const paxPricing = (sector.paxPricing || []).map((row) => ({ ...row }));
    const insertAt = Number.isInteger(rowIndex) ? rowIndex + 1 : paxPricing.length;
    paxPricing.splice(insertAt, 0, { ...createEmptyPaxPricingRow(paxType), count: 1 });
    return { ...sector, legacyFallback: false, paxPricing };
  });

export const removeMultiCityPricingRowAt = (sectors = [], sectorIndex, rowIndex) =>
  sectors.map((sector, index) =>
    index === sectorIndex
      ? {
          ...sector,
          legacyFallback: false,
          paxPricing: (sector.paxPricing || []).filter(
            (_, priceIndex) => priceIndex !== rowIndex
          ),
        }
      : { ...sector }
  );

export const createEmptyQuantityPricing = (itemType = 'service') => {
  const unitLabels = {
    transport: 'Vehicle',
    appointment: 'Person',
    token: 'Quantity',
    insurance: 'Person',
    service: 'Quantity',
    other: 'Quantity',
  };

  return {
    quantity: 1,
    unitLabel: unitLabels[itemType] || 'Quantity',
    costPrice: '',
    sellingPrice: '',
  };
};

export const createEmptyHotelRoomPricingRow = (roomType = 'double') => ({
  roomType,
  customRoomType: '',
  occupancy: getRoomTypeOccupancy(roomType),
  quantity: 1,
  costPrice: '',
  sellingPrice: '',
});

export const createEmptyTicketPassenger = (paxType = 'adult') => ({
  travelerId: '',
  paxType,
  passengerName: '',
  airline: '',
  airlineId: '',
  origin: '',
  originAirportId: '',
  destination: '',
  destinationAirportId: '',
  departureDateTime: '',
  returnOrigin: '',
  returnOriginAirportId: '',
  returnDestination: '',
  returnDestinationAirportId: '',
  returnDateTime: '',
  pnr: '',
  ticketNumber: '',
  travelClass: '',
  baggage: '',
});

export const createEmptyVisaTraveler = (paxType = 'adult') => ({
  travelerId: '',
  paxType,
  passengerName: '',
  passportNumber: '',
  reference: '',
});

export const defaultTicketDetails = {
  journeyType: 'one_way',
  sameFlightForAll: true,
  airline: '',
  airlineId: '',
  origin: '',
  originAirportId: '',
  destination: '',
  destinationAirportId: '',
  departureDateTime: '',
  returnAirline: '',
  returnAirlineId: '',
  returnOrigin: '',
  returnOriginAirportId: '',
  returnDestination: '',
  returnDestinationAirportId: '',
  returnDateTime: '',
  pnr: '',
  ticketNumber: '',
  travelClass: '',
  baggage: '',
  outboundBaggage: '',
  returnBaggage: '',
  outboundPnr: '',
  returnPnr: '',
  taxes: '',
  passengerTickets: [],
  sectors: [],
};

export const newUmrahVisaDefaults = { country: 'Saudi Arabia', visaType: 'Umrah Visa' };

export const defaultVisaDetails = {
  travelerId: '',
  country: '',
  visaType: '',
  duration: '',
  passportNumber: '',
  reference: '',
  governmentFee: '',
  serviceFee: '',
  travelerVisas: [],
};

export const defaultHotelDetails = {
  city: '',
  hotelId: '',
  checkIn: '',
  checkOut: '',
  nights: '',
  chargePerRoom: false,
  rooms: 1,
  roomType: '',
  roomPricing: [],
  adults: 1,
  children: 0,
  confirmationNumber: '',
};

export const createEmptyUmrahHotelPricing = () => ({
  city: '',
  checkIn: '',
  checkOut: '',
  nights: '',
  normalNights: '',
  weekendNights: '',
  normalRate: '',
  weekendRate: '',
  normalSubtotal: '',
  weekendSubtotal: '',
  costSubtotal: '',
  sellingSubtotal: '',
  markWeekend: false,
  usesNightlyBreakdown: false,
  chargePerRoom: false,
  roomPricing: [createEmptyHotelRoomPricingRow('double')],
});

export const defaultUmrahDetails = {
  packageMode: 'complete_vendor_package',
  packageName: '',
  departureDate: '',
  returnDate: '',
  makkahHotelId: '',
  madinahHotelId: '',
  makkahNights: '',
  madinahNights: '',
  syncPassengerCountsToComponents: true,
  components: [],
  plannerInfo: null,
  pricingSummary: null,
};

export const defaultTransportDetails = {
  pickup: '',
  dropoff: '',
  dateTime: '',
  vehicleType: '',
};

export const getRecordId = (value) => {
  if (!value) {
    return '';
  }

  if (typeof value === 'object') {
    return value._id || value.id || '';
  }

  return value;
};

const savedVendorName = (value = {}) => value.vendorPartyId?.name || value.vendorId?.name || value.vendorDisplayName || value.vendorName || '';

const usesPaxPricing = (itemType) =>
  ['air_ticket', 'visit_visa', 'umrah_package'].includes(itemType);

const usesQuantityPricing = (itemType) =>
  ['transport', 'appointment', 'token', 'insurance', 'service', 'other'].includes(itemType);

export const createEmptyUmrahComponent = (componentType = 'other') => {
  const usePax = ['air_ticket', 'visit_visa'].includes(componentType);

  const useHotel = componentType === 'hotel';

  const useQuantity = !usePax && !useHotel;

  return {
    componentType,
    uiKey: createSectorKey(),
    ...(componentType === 'visit_visa' && { operations: { ...newUmrahVisaDefaults } }),

    label: '',

    vendorId: '',

    vendorType: 'vendor',

    vendorPartyId: '',

    hotelId: '',

    serviceId: '',

    costPrice: '',

    costCurrency: DEFAULT_TRAVEL_CURRENCY,

    sellingPrice: '',

    sellingCurrency: DEFAULT_TRAVEL_CURRENCY,

    paxPricing: usePax ? createDefaultPaxPricing() : [],

    quantityPricing: useQuantity ? createEmptyQuantityPricing(componentType) : null,

    hotelPricing: useHotel ? createEmptyUmrahHotelPricing() : null,

    vendorPaidAmount: '',

    estimatedVendorPaidBase: 0,

    notes: '',
  };
};

export const createEmptyBookingItem = (itemType = 'air_ticket') => {
  const usePax = usesPaxPricing(itemType);

  const useQuantity = usesQuantityPricing(itemType);

  const useHotel = itemType === 'hotel';

  return {
    itemType,
    ...(useHotel && { uiKey: createSectorKey() }),

    serviceId: '',

    travelerIds: [],

    vendorId: '',

    vendorType: 'vendor',

    vendorPartyId: '',

    title: '',

    description: '',

    costPrice: '',

    costCurrency: DEFAULT_TRAVEL_CURRENCY,

    sellingPrice: '',

    sellingCurrency: DEFAULT_TRAVEL_CURRENCY,

    paxPricing: usePax ? createDefaultPaxPricing() : [],

    quantityPricing: useQuantity ? createEmptyQuantityPricing(itemType) : null,

    vendorPaidAmount: '',

    estimatedVendorPaidBase: 0,

    ticketDetails: {
      ...defaultTicketDetails,
      passengerTickets: [],
    },

    visaDetails: {
      ...defaultVisaDetails,
      ...(itemType === 'umrah_package' ? newUmrahVisaDefaults : {}),
      travelerVisas: [],
    },

    hotelDetails: {
      ...defaultHotelDetails,

      roomPricing: useHotel ? [createEmptyHotelRoomPricingRow('double')] : [],
    },

    umrahDetails: {
      ...defaultUmrahDetails,
      packageName: itemType === 'umrah_package' ? t('travel.ops.packageDefault') : '',
      ...(itemType === 'umrah_package' && { hotelStays: readUmrahHotelStays({}, true) }),
      components: [],
    },

    transportDetails: {
      ...defaultTransportDetails,
    },
  };
};

export const createInitialBookingForm = (serviceType = 'air_ticket') => {
  const initialItemType = serviceType === 'mixed' ? 'air_ticket' : serviceType;

  return {
    serviceType,

    status: 'draft',

    invoiceDate: getLocalDateInputValue(),

    accountingPosted: false,

    accountingStatus: 'unposted',

    customerId: '',

    customerType: 'customer',

    customerPartyId: '',

    travelers: [],

    bookingItems: [createEmptyBookingItem(initialItemType)],

    currencyRateSnapshot: [],

    travelStartDate: '',

    travelEndDate: '',

    discountAmount: '',

    additionalCharges: '',

    additionalChargesNotes: '',

    receivedAmount: '',

    customerPayments: [createEmptyCustomerPayment()],

    paymentType: 'cash',

    accountId: '',

    vendorPaidTotal: 0,

    vendorPaymentType: 'cash',

    vendorPaymentAccountId: '',

    vendorPayments: [],

    attachments: [],

    keepAttachmentKeys: [],

    notes: '',

    internalNotes: '',

    reminderSettings: {
      ...DEFAULT_TRAVEL_BOOKING_REMINDER_SETTINGS,
    },
  };
};

export const normalizeDateForInput = (value, includeTime = false) => {
  if (!value) {
    return '';
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  if (!includeTime) {
    return getLocalDateInputValue(date);
  }

  const datePart = getLocalDateInputValue(date);
  const timePart = getLocalTimeInputValue(date);

  return datePart && timePart ? `${datePart}T${timePart}` : '';
};

const preparePaxPricingForForm = (rows = []) => {
  if (!Array.isArray(rows) || rows.length === 0) {
    return [];
  }

  return rows.map((row) => ({
    _id: getRecordId(row) || undefined,

    uiKey: getRecordId(row) || row?.uiKey || createPaxRowKey(),

    paxType: row?.paxType || 'adult',

    count: row?.count ?? 0,

    costPrice: row?.costPrice ?? '',

    sellingPrice: row?.sellingPrice ?? '',

    vendorType: row?.vendorType === 'party' || row?.vendorPartyId ? 'party' : 'vendor',

    vendorId: getRecordId(row?.vendorId),
    vendorDisplayName: savedVendorName(row || {}),

    vendorPartyId: getRecordId(row?.vendorPartyId),

    estimatedCostBase: Number(row?.estimatedCostBase || 0),

    estimatedSellingBase: Number(row?.estimatedSellingBase || 0),
  }));
};

const prepareQuantityPricingForForm = (pricing) => {
  if (!pricing || typeof pricing !== 'object') {
    return null;
  }

  return {
    quantity: pricing.quantity ?? 0,

    unitLabel: pricing.unitLabel || 'Quantity',

    costPrice: pricing.costPrice ?? '',

    sellingPrice: pricing.sellingPrice ?? '',
  };
};

const prepareHotelRoomPricingForForm = (rows = []) => {
  if (!Array.isArray(rows) || rows.length === 0) {
    return [];
  }

  return rows.map((row) => ({
    roomType: row?.roomType || 'double',

    customRoomType: row?.customRoomType || '',

    occupancy: row?.occupancy ?? getRoomTypeOccupancy(row?.roomType || 'double'),

    quantity: row?.quantity ?? 1,

    costPrice: row?.costPrice ?? '',

    sellingPrice: row?.sellingPrice ?? '',
  }));
};

const flightInputs = (data = {}) => ({
  flightNumber: data.flightNumber || '',
  arrivalDateTime: normalizeDateForInput(data.arrivalDateTime, true),
});
const visaInputs = (data = {}) => ({
  visaNumber: data.visaNumber || '',
  visaExpiry: normalizeDateForInput(data.visaExpiry),
});
const prepareTicketPassengerForForm = (passenger = {}) => ({
  ...createEmptyTicketPassenger(passenger.paxType || 'adult'),

  ...passenger,

  travelerId: getRecordId(passenger.travelerId),

  airlineId: getRecordId(passenger.airlineId),
  returnAirlineId: getRecordId(passenger.returnAirlineId),

  originAirportId: getRecordId(passenger.originAirportId),

  destinationAirportId: getRecordId(passenger.destinationAirportId),

  returnOriginAirportId: getRecordId(passenger.returnOriginAirportId),

  returnDestinationAirportId: getRecordId(passenger.returnDestinationAirportId),

  paxType: passenger.paxType || 'adult',

  passengerName: passenger.passengerName || '',

  ...flightInputs(passenger),
  returnArrivalDateTime: normalizeDateForInput(passenger.returnArrivalDateTime, true),
  departureDateTime: normalizeDateForInput(passenger.departureDateTime, true),

  returnDateTime: normalizeDateForInput(passenger.returnDateTime, true),
});

const prepareMultiCitySectorForForm = (sector = {}) => ({
  ...createEmptyMultiCitySector(),
  ...sector,
  uiKey: getRecordId(sector) || sector.uiKey || createSectorKey(),
  airlineId: getRecordId(sector.airlineId),
  originAirportId: getRecordId(sector.originAirportId),
  destinationAirportId: getRecordId(sector.destinationAirportId),
  vendorType: sector.vendorType === 'party' || sector.vendorPartyId ? 'party' : 'vendor',
  vendorId: getRecordId(sector.vendorId),
  vendorDisplayName: savedVendorName(sector),
  vendorPartyId: getRecordId(sector.vendorPartyId),
  ...flightInputs(sector),
  departureDateTime: normalizeDateForInput(sector.departureDateTime, true),
  paxPricing: Array.isArray(sector.paxPricing) && sector.paxPricing.length
    ? preparePaxPricingForForm(sector.paxPricing)
    : [createEmptyPaxPricingRow('adult')],
});

const prepareVisaTravelerForForm = (traveler = {}) => ({
  ...visaInputs(traveler),
  ...createEmptyVisaTraveler(traveler.paxType || 'adult'),

  ...traveler,

  travelerId: getRecordId(traveler.travelerId),

  paxType: traveler.paxType || 'adult',

  passengerName: traveler.passengerName || '',

  passportNumber: traveler.passportNumber || '',

  reference: traveler.reference || '',
});

const prepareUmrahHotelPricingForForm = (pricing) => {
  if (!pricing || typeof pricing !== 'object') {
    return null;
  }

  return {
    city: pricing.city || '',
    ...(pricing.presetCity && { presetCity: pricing.presetCity }),

    checkIn: stayCalendarDate(pricing.checkIn),

    checkOut: stayCalendarDate(pricing.checkOut),

    nights: pricing.nights ?? '',

    normalNights: pricing.normalNights ?? '',

    weekendNights: pricing.weekendNights ?? '',

    normalRate: pricing.normalRate ?? '',

    weekendRate: pricing.weekendRate ?? '',

    normalSubtotal: pricing.normalSubtotal ?? '',

    weekendSubtotal: pricing.weekendSubtotal ?? '',

    costSubtotal: pricing.costSubtotal ?? '',

    sellingSubtotal: pricing.sellingSubtotal ?? '',

    markWeekend: pricing.markWeekend === true || pricing.markWeekend === 'true',

    usesNightlyBreakdown:
      pricing.usesNightlyBreakdown === true || pricing.usesNightlyBreakdown === 'true',

    chargePerRoom: Boolean(pricing.chargePerRoom),

    roomPricing: prepareHotelRoomPricingForForm(pricing.roomPricing),
  };
};

const prepareUmrahComponentForForm = (component = {}) => ({
  ...createEmptyUmrahComponent(component.componentType || 'other'),

  ...component,
  uiKey: getRecordId(component) || component.uiKey || createSectorKey(),
  operations: component.operations ? {
    ...component.operations,
    ...flightInputs(component.operations),
    ...visaInputs(component.operations),
    airlineId: getRecordId(component.operations.airlineId),
    originAirportId: getRecordId(component.operations.originAirportId),
    destinationAirportId: getRecordId(component.operations.destinationAirportId),
    returnAirlineId: getRecordId(component.operations.returnAirlineId),
    returnOriginAirportId: getRecordId(component.operations.returnOriginAirportId),
    returnDestinationAirportId: getRecordId(component.operations.returnDestinationAirportId),
    departureDateTime: normalizeDateForInput(component.operations.departureDateTime, true),
    returnDateTime: normalizeDateForInput(component.operations.returnDateTime, true),
    returnArrivalDateTime: normalizeDateForInput(component.operations.returnArrivalDateTime, true),
    dateTime: normalizeDateForInput(component.operations.dateTime, true),
  } : {},

  vendorId: getRecordId(component.vendorId),
  vendorDisplayName: savedVendorName(component),

  vendorType: component.vendorType === 'party' || component.vendorPartyId ? 'party' : 'vendor',

  vendorPartyId: getRecordId(component.vendorPartyId),

  hotelId: getRecordId(component.hotelId),
  hotelName: component.hotelId?.name || component.hotelName || '',

  serviceId: getRecordId(component.serviceId),

  costPrice: component.costPrice ?? '',

  costCurrency: component.costCurrency || DEFAULT_TRAVEL_CURRENCY,

  sellingPrice: component.sellingPrice ?? '',

  sellingCurrency: component.sellingCurrency || component.costCurrency || DEFAULT_TRAVEL_CURRENCY,

  paxPricing: Array.isArray(component.paxPricing)
    ? preparePaxPricingForForm(component.paxPricing)
    : [],

  quantityPricing: prepareQuantityPricingForForm(component.quantityPricing),

  hotelPricing: prepareUmrahHotelPricingForForm(component.hotelPricing),

  vendorPaidAmount: component.vendorPaidAmount ?? '',

  estimatedVendorPaidBase: Number(component.estimatedVendorPaidBase || 0),

  notes: component.notes || '',
});

const prepareBookingItemForForm = (item = {}) => {
  const itemType = item.itemType || 'service';
  const travelerIds = (item.travelerIds || [])
    .map((traveler) => getRecordId(traveler))
    .filter(Boolean);
  const preparedPassengerTickets = Array.isArray(item.ticketDetails?.passengerTickets)
    ? item.ticketDetails.passengerTickets.map(prepareTicketPassengerForForm)
    : [];
  const savedSectors = Array.isArray(item.ticketDetails?.sectors)
    ? item.ticketDetails.sectors.map(prepareMultiCitySectorForForm)
    : [];
  const legacyMultiCitySector =
    item.ticketDetails?.journeyType === 'multi_city' &&
    savedSectors.length === 0
      ? [
          prepareMultiCitySectorForForm({
            airline: item.ticketDetails?.airline,
            airlineId: item.ticketDetails?.airlineId,
            origin: item.ticketDetails?.origin,
            originAirportId: item.ticketDetails?.originAirportId,
            destination: item.ticketDetails?.destination,
            destinationAirportId: item.ticketDetails?.destinationAirportId,
            departureDateTime: item.ticketDetails?.departureDateTime,
            vendorType: item.vendorType,
            vendorId: item.vendorId,
            vendorPartyId: item.vendorPartyId,
            paxPricing: item.paxPricing,
            legacyFallback: true,
          }),
        ]
      : [];
  const preparedTravelerVisas = Array.isArray(item.visaDetails?.travelerVisas)
    ? item.visaDetails.travelerVisas.map(prepareVisaTravelerForForm)
    : [];
  const passengerTickets = itemType === 'air_ticket'
    ? alignTravelerDetailRows(
        travelerIds,
        preparedPassengerTickets,
        (travelerId) => ({ ...createEmptyTicketPassenger('adult'), travelerId })
      )
    : preparedPassengerTickets;
  const travelerVisas = itemType === 'visit_visa'
    ? alignTravelerDetailRows(
        travelerIds,
        preparedTravelerVisas,
        (travelerId) => ({ ...createEmptyVisaTraveler('adult'), travelerId })
      )
    : preparedTravelerVisas;

  return {
    ...createEmptyBookingItem(itemType),

    ...item,

    serviceId: getRecordId(item.serviceId),

    vendorId: getRecordId(item.vendorId),
    vendorDisplayName: savedVendorName(item),

    vendorType: item.vendorType === 'party' || item.vendorPartyId ? 'party' : 'vendor',

    vendorPartyId: getRecordId(item.vendorPartyId),

    travelerIds,

    costPrice: item.costPrice ?? '',

    costCurrency: item.costCurrency || DEFAULT_TRAVEL_CURRENCY,

    sellingPrice: item.sellingPrice ?? '',

    sellingCurrency: item.sellingCurrency || item.costCurrency || DEFAULT_TRAVEL_CURRENCY,

    paxPricing: Array.isArray(item.paxPricing) ? preparePaxPricingForForm(item.paxPricing) : [],

    quantityPricing: prepareQuantityPricingForForm(item.quantityPricing),

    vendorPaidAmount: item.vendorPaidAmount ?? '',

    estimatedVendorPaidBase: Number(item.estimatedVendorPaidBase || 0),

    ticketDetails: {
      ...defaultTicketDetails,

      ...(item.ticketDetails || {}),

      sameFlightForAll: item.ticketDetails?.sameFlightForAll !== false,

      airlineId: getRecordId(item.ticketDetails?.airlineId),
      returnAirlineId: getRecordId(item.ticketDetails?.returnAirlineId),

      originAirportId: getRecordId(item.ticketDetails?.originAirportId),

      destinationAirportId: getRecordId(item.ticketDetails?.destinationAirportId),

      returnOriginAirportId: getRecordId(item.ticketDetails?.returnOriginAirportId),

      returnDestinationAirportId: getRecordId(item.ticketDetails?.returnDestinationAirportId),

      ...flightInputs(item.ticketDetails || {}),
      returnArrivalDateTime: normalizeDateForInput(item.ticketDetails?.returnArrivalDateTime, true),
      departureDateTime: normalizeDateForInput(item.ticketDetails?.departureDateTime, true),

      returnDateTime: normalizeDateForInput(item.ticketDetails?.returnDateTime, true),

      sectors: savedSectors.length ? savedSectors : legacyMultiCitySector,

      passengerTickets,
    },

    visaDetails: {
      ...defaultVisaDetails,

      ...(item.visaDetails || {}),
      ...visaInputs(item.visaDetails || {}),

      travelerId: getRecordId(item.visaDetails?.travelerId),

      travelerVisas,
    },

    hotelDetails: {
      ...defaultHotelDetails,

      ...(item.hotelDetails || {}),

      city: item.hotelDetails?.city || item.hotelDetails?.hotelId?.city || '',

      hotelId: getRecordId(item.hotelDetails?.hotelId),
      hotelDisplayName: item.hotelDetails?.hotelId?.name || item.hotelDetails?.hotelDisplayName || '',

      checkIn: stayCalendarDate(item.hotelDetails?.checkIn),

      checkOut: stayCalendarDate(item.hotelDetails?.checkOut),

      chargePerRoom: Boolean(item.hotelDetails?.chargePerRoom),

      roomPricing: prepareHotelRoomPricingForForm(item.hotelDetails?.roomPricing),
    },

    umrahDetails: {
      ...defaultUmrahDetails,

      ...(item.umrahDetails || {}),
      groupLeaderId: getRecordId(item.umrahDetails?.groupLeaderId),

      ...(itemType === 'umrah_package' && item.umrahDetails?.packageMode !== 'custom_component_package' && {
        hotelStays: readUmrahHotelStays(item.umrahDetails, true).map((stay, index) => ({
          ...stay,
          stayId: stay.stayId || getRecordId(stay) || `restored-stay-${index}`,
          hotelId: getRecordId(stay.hotelId),
          hotelName: stay.hotelName || stay.hotelId?.name || '',
          checkIn: stayCalendarDate(stay.checkIn),
          checkOut: stayCalendarDate(stay.checkOut),
        })),
      }),

      makkahCheckIn: normalizeDateForInput(item.umrahDetails?.makkahCheckIn),
      makkahCheckOut: normalizeDateForInput(item.umrahDetails?.makkahCheckOut),
      madinahCheckIn: normalizeDateForInput(item.umrahDetails?.madinahCheckIn),
      madinahCheckOut: normalizeDateForInput(item.umrahDetails?.madinahCheckOut),
      departureDate: stayCalendarDate(item.umrahDetails?.departureDate),

      returnDate: stayCalendarDate(item.umrahDetails?.returnDate),

      makkahHotelId: getRecordId(item.umrahDetails?.makkahHotelId),

      madinahHotelId: getRecordId(item.umrahDetails?.madinahHotelId),

      makkahNights: getUmrahNightsInputValue(item.umrahDetails || {}, 'makkah'),

      madinahNights: getUmrahNightsInputValue(item.umrahDetails || {}, 'madinah'),

      syncPassengerCountsToComponents: item.umrahDetails?.syncPassengerCountsToComponents !== false,

      components: (item.umrahDetails?.components || []).map((component) =>
        prepareUmrahComponentForForm(component)
      ),

      plannerInfo: item.umrahDetails?.plannerInfo || null,

      pricingSummary: item.umrahDetails?.pricingSummary || null,
    },

    appointmentDetails: {
      ...(item.appointmentDetails || {}),
      dateTime: normalizeDateForInput(item.appointmentDetails?.dateTime, true),
    },
    tokenDetails: {
      ...(item.tokenDetails || {}),
      tokenDate: stayCalendarDate(item.tokenDetails?.tokenDate),
    },
    insuranceDetails: {
      ...(item.insuranceDetails || {}),
      coverageStartDate: stayCalendarDate(item.insuranceDetails?.coverageStartDate),
      coverageExpiryDate: stayCalendarDate(item.insuranceDetails?.coverageExpiryDate),
    },
    transportDetails: {
      ...defaultTransportDetails,

      ...(item.transportDetails || {}),

      dateTime: normalizeDateForInput(item.transportDetails?.dateTime, true),
    },
  };
};

const prepareVendorPaymentsForForm = (booking = {}, bookingItems = []) => {
  if (Array.isArray(booking.vendorPayments)) {
    return booking.vendorPayments.map((payment) => ({
      componentId: payment?.componentId || createTravelPaymentComponentId(),
      vendorType:
        payment?.vendorType === 'party' || payment?.vendorPartyId ? 'party' : 'vendor',
      vendorId: getRecordId(payment?.vendorId),
      vendorDisplayName: savedVendorName(payment || {}),
      vendorPartyId: getRecordId(payment?.vendorPartyId),
      paidAmount: payment?.paidAmount ?? '',
      paymentType: payment?.paymentType === 'credit' ? 'cash' : payment?.paymentType || 'cash',
      accountId: getRecordId(payment?.accountId),
    }));
  }

  const legacyPayments = new Map();
  const addLegacyPayment = (source, paidAmount) => {
    const vendorType = source?.vendorType === 'party' || source?.vendorPartyId ? 'party' : 'vendor';
    const vendorId = getRecordId(source?.vendorId);
    const vendorPartyId = getRecordId(source?.vendorPartyId);
    const id = vendorType === 'party' ? vendorPartyId : vendorId;
    const amount = Number(paidAmount || 0);

    if (!id || !(amount > 0)) {
      return;
    }

    const key = `${vendorType}:${id}`;
    const current = legacyPayments.get(key) || {
      componentId: createTravelPaymentComponentId(),
      vendorType,
      vendorId: vendorType === 'vendor' ? vendorId : '',
      vendorPartyId: vendorType === 'party' ? vendorPartyId : '',
      paidAmount: 0,
      paymentType: booking.vendorPaymentType === 'credit' ? 'cash' : booking.vendorPaymentType || 'cash',
      accountId: getRecordId(booking.vendorPaymentAccountId),
    };
    current.paidAmount += amount;
    legacyPayments.set(key, current);
  };

  bookingItems.forEach((item) => {
    const useComponents =
      item.itemType === 'umrah_package' &&
      item.umrahDetails?.packageMode === 'custom_component_package' &&
      Array.isArray(item.umrahDetails?.components) &&
      item.umrahDetails.components.length > 0;

    if (useComponents) {
      item.umrahDetails.components.forEach((component) =>
        addLegacyPayment(component, component.estimatedVendorPaidBase)
      );
      return;
    }

    addLegacyPayment(item, item.estimatedVendorPaidBase);
  });

  return [...legacyPayments.values()];
};

const prepareCustomerPaymentsForForm = (booking = {}) => {
  if (Array.isArray(booking.customerPayments)) {
    const rows = booking.customerPayments.map((payment) => ({
      componentId: payment?.componentId || createTravelPaymentComponentId(),
      receivedAmount: payment?.receivedAmount ?? '',
      paymentType: normalizeTravelPaymentTypeForEdit(payment?.paymentType),
      accountId: getRecordId(payment?.accountId),
    }));
    return rows.length ? rows : [createEmptyCustomerPayment()];
  }

  if (Number(booking.receivedAmount || 0) > 0) {
    return [{
      componentId: createTravelPaymentComponentId(),
      receivedAmount: booking.receivedAmount,
      paymentType: normalizeTravelPaymentTypeForEdit(booking.paymentType),
      accountId: getRecordId(booking.accountId),
    }];
  }
  return [createEmptyCustomerPayment()];
};

export const prepareBookingForForm = (booking = null, currencySettings = null) => {
  if (!booking) {
    return createInitialBookingForm();
  }

  const serviceType = booking.serviceType || 'mixed';

  const bookingItems =
    Array.isArray(booking.bookingItems) && booking.bookingItems.length > 0
      ? booking.bookingItems.map((item) => prepareBookingItemForForm(item))
      : [createEmptyBookingItem(serviceType === 'mixed' ? 'air_ticket' : serviceType)];

  return {
    serviceType,

    status: booking.status || 'draft',

    invoiceNumber: booking.invoiceNumber || booking.bookingNumber || '',

    invoiceDate:
      normalizeDateForInput(booking.invoiceDate) ||
      normalizeDateForInput(booking.createdAt) ||
      getLocalDateInputValue(),

    accountingPosted: Boolean(booking.accountingPosted),

    accountingStatus: booking.accountingStatus || 'unposted',

    updatedAt: booking.updatedAt || '',

    customerId: getRecordId(booking.customerId),

    customerType: booking.customerType === 'party' || booking.customerPartyId ? 'party' : 'customer',

    customerPartyId: getRecordId(booking.customerPartyId),

    travelers: (booking.travelers || []).map((traveler) => getRecordId(traveler)).filter(Boolean),

    bookingItems,

    currencyRateSnapshot:
      booking?._id || (booking?.currencyRateSnapshot || []).length
        ? resolveBookingCurrencyRateSnapshot(booking, currencySettings)
        : [],

    travelStartDate: normalizeDateForInput(booking.travelStartDate),

    travelEndDate: normalizeDateForInput(booking.travelEndDate),

    discountAmount: booking.discountAmount ?? '',

    additionalCharges: booking.additionalCharges ?? '',

    additionalChargesNotes: booking.additionalChargesNotes || '',

    receivedAmount: booking.receivedAmount ?? '',

    customerPayments: prepareCustomerPaymentsForForm(booking),

    paymentType: normalizeTravelPaymentTypeForEdit(booking.paymentType),

    accountId: getRecordId(booking.accountId),

    vendorPaidTotal: Number(booking.vendorPaidTotal || 0),

    vendorPaymentType: booking.vendorPaymentType || 'cash',

    vendorPaymentAccountId: getRecordId(booking.vendorPaymentAccountId),

    vendorPayments: prepareVendorPaymentsForForm(booking, bookingItems),

    attachments: Array.isArray(booking.attachments) ? booking.attachments : [],

    keepAttachmentKeys: (booking.attachments || [])
      .map((attachment) => attachment?.key)
      .filter(Boolean),

    notes: booking.notes || '',

    internalNotes: booking.internalNotes || '',

    reminderSettings: normalizeReminderSettingsForForm(booking.reminderSettings),
  };
};

export const formatDate = (value) => {
  if (!value) {
    return '-';
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  return formatBusinessDateForDisplay(date);
};

export const formatDateTime = (value) => {
  if (!value) {
    return '-';
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  return formatTimestampForDisplay(date);
};

export const formatBookingMoney = (amount, currency = DEFAULT_TRAVEL_CURRENCY) =>
  formatTravelCurrencyAmount(amount, currency || DEFAULT_TRAVEL_CURRENCY);

export const getCustomerName = (customer) =>
  typeof customer === 'object' ? customer?.name || '-' : '-';

export const getTravelerName = (traveler) =>
  typeof traveler === 'object' ? traveler?.fullName || '-' : '-';

export const getVendorName = (vendor) => (typeof vendor === 'object' ? vendor?.name || '-' : '-');

export const getHotelName = (hotel) => {
  if (!hotel || typeof hotel !== 'object') {
    return '-';
  }

  return [hotel.name, hotel.city].filter(Boolean).join(', ') || '-';
};
