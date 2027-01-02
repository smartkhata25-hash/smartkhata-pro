import { updateStay } from '../../components/travel/bookings/form/travelInvoiceStay';
import {
  createUmrahHotelStay, getHotelStayWarnings, hasHotelStayDetails, hotelStayCities,
  hotelStayNightCount, normalizeCity, parseOptionalStayNights, readUmrahHotelStays, stayCalendarDate, summarizeHotelNights,
} from '../../components/travel/umrah/umrahStayNights';
import { readComponentStays, reconcileVoucherMovements, selectedVoucherAirportIds, suggestVoucherMovements, unresolvedVoucherAirportSearches } from '../../components/travel/umrah/umrahTransportPlan';
import TravelOperationFields from '../../components/travel/bookings/form/TravelOperationFields';
import UmrahVoucherSettings from '../../components/travel/umrah/UmrahVoucherSettings';
import UmrahVoucherActions, { isVoucherEligible, performVoucherOutput } from '../../components/travel/umrah/UmrahVoucherActions';
import { VoucherMovements, VoucherStayRooms } from '../../components/travel/umrah/UmrahVoucherOperations';
import { airlineFields, buildAirlinePayload, emptyAirlineForm } from './TravelAirlinesPage';
import { airportFields, buildAirportPayload, emptyAirportForm } from './TravelAirportsPage';
import { getTravelAccountReturnTo } from '../../utils/travelContext';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  FaCalendarAlt,
  FaArrowDown,
  FaArrowUp,
  FaChevronDown,
  FaChevronUp,
  FaClipboardList,
  FaCoins,
  FaCog,
  FaExchangeAlt,
  FaFilePdf,
  FaFileInvoiceDollar,
  FaHashtag,
  FaHotel,
  FaMapMarkerAlt,
  FaMoneyBillWave,
  FaPaperclip,
  FaPassport,
  FaPlane,
  FaPlaneArrival,
  FaPlaneDeparture,
  FaPlus,
  FaPrint,
  FaRoute,
  FaSave,
  FaSuitcase,
  FaTimes,
  FaTrash,
  FaShuttleVan,
  FaUniversity,
  FaUserTie,
  FaWallet,
} from 'react-icons/fa';

import {
  createTraveler,
  createTravelAirline,
  createTravelAirport,
  createTravelCity,
  createTravelBooking,
  createTravelCustomer,
  createTravelHotel,
  createTravelService,
  createTravelServiceCategory,
  createTravelVendor,
  fetchTravelAirlines,
  fetchTravelAirports,
  fetchTravelAirportById,
  fetchTravelBookingById,
  fetchTravelCustomers,
  fetchTravelCurrencySettings,
  fetchTravelHotels,
  fetchTravelCities,
  fetchTravelParties,
  fetchTravelPaymentAccounts,
  fetchTravelServiceCategories,
  fetchTravelServices,
  fetchTravelers,
  fetchTravelVendors,
  getTravelBookingPdfUrl,
  getTravelBookingPrintUrl,
  updateTravelCurrencyDefaultRate,
  updateTravelBooking,
} from '../../services/travelMasterService';
import { fetchTravelReminderSettings } from '../../services/travelReminderService';

import { t } from '../../i18n/i18n';
import useFormPersist from '../../hooks/useFormPersist';
import { hasPermission } from '../../utils/permissionHelper';
import { formatTravelCurrencyAmount } from '../../utils/travelDisplay';
import {
  downloadBackendPdf,
  openBackendPrintWindow,
  reserveBackendPrintWindow,
} from '../../utils/backendPrintDocument';

import {
  TravelActionButton,
  TravelCompactAutocomplete,
  TravelErrorModal,
  TravelFormModal,
  useTravelModal,
} from '../../components/travel/master/TravelMasterUI';
import { TravelBookingReminderControls } from '../../components/travel/reminders/TravelReminderCenter';

import {
  appendMultiCitySector,
  bookingItemTypeOptions,
  createEmptyBookingItem,
  createEmptyHotelRoomPricingRow,
  createEmptyMultiCitySector,
  createEmptyPaxPricingRow,
  createEmptyTicketPassenger,
  createEmptyUmrahComponent,
  createEmptyVisaTraveler,
  createInitialBookingForm,
  hotelRoomTypeOptions,
  JOURNEY_TYPES,
  insertMultiCityPricingRow,
  prepareBookingForForm,
  removeMultiCityPricingRowAt,
  removeMultiCitySectorAt,
  normalizeReminderSettingsForForm,
  travelBookingCurrencyOptions,
  UMRAH_COMPONENT_TYPES,
  umrahPackageModeOptions,
  newUmrahVisaDefaults,
} from '../../components/travel/bookings/travelBookingConfig';

import {
  createEmptyQuickServiceForm,
  emptyCategoryForm,
  emptyQuickCategoryForm,
  emptyServiceForm,
  quickCategoryFields,
  quickServiceFields,
  serviceFields,
} from '../../components/travel/services/travelServiceConfig';

import {
  emptyHotelForm,
  emptyQuickHotel,
  quickHotelFields,
} from '../../components/travel/hotels/travelHotelConfig';
import TravelHotelFormModal from '../../components/travel/hotels/TravelHotelFormModal';
import TravelCityAutocomplete from '../../components/travel/cities/TravelCityAutocomplete';
import {
  applyHotelCityChange,
  applyHotelSelection,
  appendHotelBookingItem,
  filterHotelsByCity,
  travelCountryRecords,
} from '../../components/travel/cities/travelCityUtils';

import {
  buildVendorOpeningPayload,
  emptyVendorForm,
} from '../../components/travel/vendors/travelVendorConfig';
import TravelVendorFormModal from '../../components/travel/vendors/TravelVendorFormModal';
import TravelCustomerFormModal from '../../components/travel/customers/TravelCustomerFormModal';
import {
  buildCustomerOpeningPayload,
  emptyCustomerForm,
} from '../../components/travel/customers/travelCustomerFormConfig';
import TravelTravelerFormModal from '../../components/travel/travelers/TravelTravelerFormModal';
import {
  cleanTravelerPayload,
  emptyTravelerForm,
} from '../../components/travel/travelers/travelTravelerFormConfig';
import {
  createBookingCustomerQuick,
  createBookingTravelerQuick,
  createBookingVendorQuick,
} from '../../components/travel/quickAdd/travelQuickAdd';

import BookingRelationModal from '../../components/travel/bookings/form/BookingRelationModal';
import MatchingTravelersModal from '../../components/travel/bookings/form/MatchingTravelersModal';
import TravelerDuplicateConfirmationModal from '../../components/travel/bookings/form/TravelerDuplicateConfirmationModal';
import TravelCurrencyRateModal from '../../components/travel/bookings/form/TravelCurrencyRateModal';
import TravelBookingDocumentButtons, { InvoicePriceModeSelect } from '../../components/travel/bookings/form/TravelBookingDocumentButtons';
import {
  createTravelBookingFormFingerprint,
  getTravelDocumentSaveChoices,
  getTravelInvoicePdfFileName,
  TRAVEL_DOCUMENT_ACTIONS,
} from '../../components/travel/bookings/form/travelBookingDocumentActions';
import {
  buildInvoiceExtraPaymentWarnings,
  calculateInvoicePaymentSummary,
  createEmptyCustomerPayment,
  createTravelPaymentComponentId,
  normalizeCustomerReceiptForPayload,
} from '../../components/travel/bookings/form/bookingPaymentUtils';
import {
  appendTravelerOccurrence,
  buildTravelerOccurrences,
  getTravelerAddDecision,
  removeTravelerOccurrence,
  updateTravelerDetailOccurrence,
} from '../../components/travel/bookings/form/travelerOccurrenceUtils';
import {
  canUseCustomerAsTraveler,
  getSelectedCustomerTravelerId,
  itemContainsTraveler,
  resolveCustomerTraveler,
} from '../../components/travel/bookings/form/customerTravelerUtils';

import {
  calculateBookingItemSourceTotals,
  calculateLocalTotals,
  calculateUmrahComponentSourceTotals,
  captureCurrencyRateSnapshot,
  compactPayload,
  deriveVendorCostGroups,
  findMissingConversionRate,
  getInvoiceCurrencyRate,
  getMissingInvoiceCurrencyRateSides,
  getVendorCounterpartyKey,
  isRowVendorMode,
  normalizeDualCurrencyRates,
  sanitizeDraftState,
  updateInvoiceCurrencyRate,
  upsertRecord,
} from '../../components/travel/bookings/form/bookingFormUtils';

import { DEFAULT_TRAVEL_CURRENCY } from '../../config/travelConfig';

const MAX_ATTACHMENTS = 3;

const sectionClasses =
  'relative overflow-visible rounded-xl border border-slate-200 bg-white shadow-sm';

const sectionBodyClasses = 'p-3 sm:p-4';

const fieldClass =
  'h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500';

const selectClass =
  'h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm font-bold text-slate-700 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500';

const umrahVisaTypes = [
  ['Umrah Visa', 'umrah'], ['1 Year Multiple Entry Visa', 'multipleEntry'],
  ['Tourist Visa', 'tourist'], ['Family Visit Visa', 'familyVisit'],
  ['Business Visit Visa', 'businessVisit'], ['Other Visa', 'other'],
];

const hasPackageTransport = (item) => item.itemType === 'umrah_package' &&
  item.umrahDetails?.packageMode !== 'custom_component_package' &&
  ['pickup', 'dropoff', 'dateTime', 'vehicleType'].some((key) => Boolean(item.transportDetails?.[key]));

const packageCardInputClasses = 'dark:[&_input]:border-slate-700 dark:[&_input]:bg-slate-900 dark:[&_input]:text-slate-100 dark:[&_select]:border-slate-700 dark:[&_select]:bg-slate-900 dark:[&_select]:text-slate-100';

const safeParseStoredUser = () => {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const rawUser = window.localStorage?.getItem('user');

    return rawUser ? JSON.parse(rawUser) : null;
  } catch (error) {
    console.error('Travel booking draft user parse failed:', error);
    return null;
  }
};

const getTravelBookingDraftKey = () => {
  if (typeof window === 'undefined') {
    return 'travel_booking_draft_v1:server';
  }

  const user = safeParseStoredUser();

  const tenantId =
    user?.businessOwnerId ||
    user?.businessOwner ||
    user?.ownerId ||
    user?._id ||
    window.localStorage?.getItem('userId') ||
    'anonymous';

  const actorId = user?._id || user?.id || window.localStorage?.getItem('userId') || 'anonymous';

  return `travel_booking_draft_v1:${tenantId}:${actorId}`;
};

const getRecordId = (record) =>
  typeof record === 'object' ? record?._id || record?.id || '' : record || '';

const buildCounterpartyOption = (record, type) => {
  const sourceId = getRecordId(record);

  return {
    ...record,
    _id: sourceId ? `${type}:${sourceId}` : '',
    sourceId,
    counterpartyType: type,
    entityType: type,
  };
};

const getCounterpartySelection = (value, record, fallbackType = 'vendor') => {
  if (record?.counterpartyType) {
    return {
      type: record.counterpartyType,
      id: record.sourceId || getRecordId(record),
      name: record.name,
    };
  }

  const rawValue = String(value || '');
  const [type, ...idParts] = rawValue.split(':');
  const id = idParts.join(':');

  if (id && ['customer', 'vendor', 'party'].includes(type)) {
    return { type, id };
  }

  return {
    type: fallbackType,
    id: getRecordId(value),
  };
};

const getCustomerCounterpartyValue = (formState = {}) =>
  formState.customerType === 'party' && getRecordId(formState.customerPartyId)
    ? `party:${getRecordId(formState.customerPartyId)}`
    : getRecordId(formState.customerId)
      ? `customer:${getRecordId(formState.customerId)}`
      : '';

const getVendorCounterpartyValue = (source = {}) =>
  source.vendorType === 'party' && getRecordId(source.vendorPartyId)
    ? `party:${getRecordId(source.vendorPartyId)}`
    : getRecordId(source.vendorId)
      ? `vendor:${getRecordId(source.vendorId)}`
      : '';

const applyVendorCounterpartyToItem = (item = {}, selection = {}) => {
  if (!selection.id) {
    return {
      ...item,
      vendorType: 'vendor',
      vendorId: '',
      vendorPartyId: '',
      vendorDisplayName: '',
    };
  }

  if (selection.type === 'party') {
    return {
      ...item,
      vendorType: 'party',
      vendorId: '',
      vendorPartyId: selection.id,
      vendorDisplayName: selection.name || '',
    };
  }

  return {
    ...item,
    vendorType: 'vendor',
    vendorId: selection.id,
    vendorPartyId: '',
    vendorDisplayName: selection.name || '',
  };
};

const getCustomerLabel = (customer) => customer?.name || '-';

const getCustomerMeta = (customer) =>
  [
    customer?.counterpartyType === 'party' ? t('travel.counterparty.party') : '',
    customer?.phone,
    customer?.email,
  ]
    .filter(Boolean)
    .join(' | ');

const getServiceLabel = (service) => service?.name || service?.code || '-';

const getVendorLabel = (vendor) => vendor?.name || '-';

const getTravelerLabel = (traveler) => traveler?.fullName || traveler?.name || '-';

const getTravelerMeta = (traveler) =>
  [traveler?.passportNumber, traveler?.mobile].filter(Boolean).join(' | ');

const getHotelLabel = (hotel) => [hotel?.name, hotel?.city].filter(Boolean).join(', ') || '-';
const getTravelCountryLabel = (country) => country.name;
const getTravelCountryCode = (country) => country.code;
const standaloneVisaTypes = [
  ['Visit Visa', 'travel.ops.standaloneVisa.visit'], ['Tourist Visa', 'travel.ops.visaOptions.tourist'],
  ['Family Visit Visa', 'travel.ops.visaOptions.familyVisit'], ['Business Visa', 'travel.ops.standaloneVisa.business'],
  ['Transit Visa', 'travel.ops.standaloneVisa.transit'], ['Umrah Visa', 'travel.ops.visaOptions.umrah'],
  ['Multiple Entry Visa', 'travel.ops.standaloneVisa.multiple'], ['Other Visa', 'travel.ops.visaOptions.other'],
];

const StandaloneDetailsCard = ({ icon: Icon, titleKey, accent = 'cyan', children }) => {
  const tone = {
    blue: 'border-blue-200 bg-blue-50/50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200',
    emerald: 'border-emerald-200 bg-emerald-50/50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200',
    violet: 'border-violet-200 bg-violet-50/50 text-violet-900 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-200',
    cyan: 'border-cyan-200 bg-cyan-50/50 text-cyan-900 dark:border-cyan-900 dark:bg-cyan-950/40 dark:text-cyan-200',
  }[accent];
  return (
    <section className={`min-w-0 rounded-xl border shadow-sm ${tone} ${packageCardInputClasses}`}>
      <h3 className="flex items-center gap-2 rounded-t-xl border-b border-current/10 px-3 py-2 text-sm font-bold">
        <Icon aria-hidden="true" />{t(titleKey)}
      </h3>
      <div className="p-3">{children}</div>
    </section>
  );
};

const getAirlineLabel = (airline) =>
  [airline?.name, airline?.iataCode ? `(${airline.iataCode})` : ''].filter(Boolean).join(' ') ||
  '-';

const getAirlineText = (airline) => airline?.name || airline?.iataCode || '';

const getAirlineMeta = (airline) =>
  [airline?.iataCode, airline?.icaoCode, airline?.country].filter(Boolean).join(' | ');

const getAirportLabel = (airport) =>
  [airport?.iataCode, [airport?.city, airport?.country].filter(Boolean).join(', ') || airport?.name]
    .filter(Boolean)
    .join(' - ') || '-';

const getAirportMeta = (airport) =>
  [airport?.name, airport?.countryCode].filter(Boolean).join(' | ');

const getAirportText = (airport) => airport?.iataCode || airport?.name || '';

const getFlightMasterSearchTerms = (record) =>
  [record.name, record.iataCode, record.icaoCode, record.city, record.country, record.countryCode,
    ...(Array.isArray(record.aliases) ? record.aliases : [])].filter(Boolean);
const searchBookingAirports = (search) => fetchTravelAirports({ search, status: 'active', limit: 30 });
const searchBookingAirlines = (search) => fetchTravelAirlines({ search, status: 'active', limit: 30 });
const searchBookingCities = (search) => fetchTravelCities({ search, status: 'active', limit: 30 });
const hotelSearchTerms = (hotel) => [hotel.name, hotel.city, hotel.country].filter(Boolean);
const searchBookingHotels = async (search, city) => {
  const scope = normalizeCity(city);
  const cities = scope === 'makkah' ? ['makkah', 'mecca'] : scope === 'madinah' ? ['madinah', 'madina', 'medina'] : [city || ''];
  const records = await Promise.all(cities.map((cityFilter) => fetchTravelHotels({
    search, city: cityFilter, status: 'active', limit: 30,
  })));
  return [...new Map(records.flat().filter((hotel) => !scope || normalizeCity(hotel.city) === scope)
    .map((hotel) => [String(hotel._id), hotel])).values()];
};

const isRecordActive = (record) => record?.isDeleted !== true && record?.isActive !== false;

const getVendorMeta = (vendor) =>
  [
    vendor?.counterpartyType === 'party' ? t('travel.counterparty.party') : '',
    vendor?.phone,
    vendor?.travelVendorType ? t(`travel.vendorTypes.${vendor.travelVendorType}`) : '',
  ]
    .filter(Boolean)
    .join(' | ');

const numberValue = (value) => {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? amount : 0;
};

const hasRecordReference = (value) => Boolean(getRecordId(value));

const mergeReferenceRecords = (current = [], loaded = []) => {
  const loadedRecords = Array.isArray(loaded) ? loaded : [];
  const loadedIds = new Set(loadedRecords.map((record) => String(record?._id || record?.id || '')));

  return [
    ...loadedRecords,
    ...(Array.isArray(current) ? current : []).filter(
      (record) => !loadedIds.has(String(record?._id || record?.id || ''))
    ),
  ];
};

const getBookingOptionalReferenceKeys = (bookingState = {}) => {
  const keys = new Set();
  const bookingItems = Array.isArray(bookingState.bookingItems) ? bookingState.bookingItems : [];

  const addFlightReferenceKeys = (details = {}) => {
    if (!details || typeof details !== 'object') {
      return;
    }

    if (hasRecordReference(details.airlineId)) {
      keys.add('airlines');
    }

    if (
      hasRecordReference(details.originAirportId) ||
      hasRecordReference(details.destinationAirportId) ||
      hasRecordReference(details.returnOriginAirportId) ||
      hasRecordReference(details.returnDestinationAirportId)
    ) {
      keys.add('airports');
    }
  };

  bookingItems.forEach((item = {}) => {
    const itemType = item.itemType || '';

    if (Array.isArray(item.travelerIds) && item.travelerIds.length > 0) {
      keys.add('travelers');
    }

    if (itemType === 'air_ticket') {
      keys.add('airlines');
      keys.add('airports');
    }

    if (itemType === 'visit_visa') {
      keys.add('travelers');
    }

    if (itemType === 'hotel' || hasRecordReference(item.hotelDetails?.hotelId)) {
      keys.add('hotels');
      keys.add('cities');
    }

    addFlightReferenceKeys(item.ticketDetails);

    (item.ticketDetails?.passengerTickets || []).forEach(addFlightReferenceKeys);

    if (itemType === 'umrah_package') {
      keys.add('airlines');
      keys.add('airports');
      keys.add('hotels');
      keys.add('cities');
    }

    const umrahDetails = item.umrahDetails || {};

    if (
      hasRecordReference(umrahDetails.makkahHotelId) ||
      hasRecordReference(umrahDetails.madinahHotelId)
    ) {
      keys.add('hotels');
    }

    (umrahDetails.components || []).forEach((component = {}) => {
      if (component.componentType === 'air_ticket') {
        keys.add('airlines');
        keys.add('airports');
      }
      if (component.componentType === 'hotel' || hasRecordReference(component.hotelId)) {
        keys.add('hotels');
        keys.add('cities');
      }
    });
  });

  return Array.from(keys);
};

const clearUmrahHotelPricingBreakdown = (pricing = {}) => {
  const next = {
    ...pricing,
    usesNightlyBreakdown: false,
    markWeekend: false,
  };

  [
    'normalNights',
    'weekendNights',
    'normalRate',
    'weekendRate',
    'normalSubtotal',
    'weekendSubtotal',
    'costSubtotal',
    'sellingSubtotal',
  ].forEach((field) => {
    delete next[field];
  });

  return next;
};

const formatMoney = (amount, currency = DEFAULT_TRAVEL_CURRENCY) =>
  formatTravelCurrencyAmount(amount, currency || DEFAULT_TRAVEL_CURRENCY);

const applyServiceDefaults = (item, service) => {
  const defaultCost =
    item.costPrice !== '' && item.costPrice !== undefined
      ? item.costPrice
      : service?.defaultCost || '';

  const defaultSelling =
    item.sellingPrice !== '' && item.sellingPrice !== undefined
      ? item.sellingPrice
      : service?.defaultSellingPrice || '';

  const currency =
    item.costCurrency ||
    item.sellingCurrency ||
    service?.defaultCostCurrency ||
    service?.defaultSellingCurrency ||
    DEFAULT_TRAVEL_CURRENCY;

  let paxPricing = Array.isArray(item.paxPricing) ? item.paxPricing.map((row) => ({ ...row })) : [];

  if (
    ['air_ticket', 'visit_visa', 'umrah_package'].includes(item.itemType) &&
    paxPricing.length === 0
  ) {
    paxPricing = [
      {
        ...createEmptyPaxPricingRow('adult'),
        costPrice: defaultCost,
        sellingPrice: defaultSelling,
      },
    ];
  }

  const adultIndex = paxPricing.findIndex((row) => row?.paxType === 'adult');

  if (['air_ticket', 'visit_visa', 'umrah_package'].includes(item.itemType) && adultIndex >= 0) {
    paxPricing[adultIndex] = {
      ...paxPricing[adultIndex],

      costPrice:
        paxPricing[adultIndex]?.costPrice !== '' && paxPricing[adultIndex]?.costPrice !== undefined
          ? paxPricing[adultIndex].costPrice
          : defaultCost,

      sellingPrice:
        paxPricing[adultIndex]?.sellingPrice !== '' &&
        paxPricing[adultIndex]?.sellingPrice !== undefined
          ? paxPricing[adultIndex].sellingPrice
          : defaultSelling,
    };
  }

  const usesQuantity = [
    'transport',
    'appointment',
    'token',
    'insurance',
    'service',
    'other',
  ].includes(item.itemType);

  const quantityPricing = usesQuantity
    ? {
        quantity: item.quantityPricing?.quantity ?? 1,

        unitLabel: item.quantityPricing?.unitLabel || 'Quantity',

        costPrice:
          item.quantityPricing?.costPrice !== '' && item.quantityPricing?.costPrice !== undefined
            ? item.quantityPricing.costPrice
            : defaultCost,

        sellingPrice:
          item.quantityPricing?.sellingPrice !== '' &&
          item.quantityPricing?.sellingPrice !== undefined
            ? item.quantityPricing.sellingPrice
            : defaultSelling,
      }
    : item.quantityPricing || null;

  return {
    ...item,

    serviceId: service?._id || '',

    title: item.title || service?.name || '',

    costPrice: defaultCost,

    sellingPrice: defaultSelling,

    costCurrency: currency,

    sellingCurrency: currency,

    paxPricing,

    quantityPricing,
  };
};

const getDefaultServiceTitle = (item) =>
  item.title || item.description || t(`travel.booking.itemTypes.${item.itemType || 'service'}`);

const FieldLabel = ({ children }) => (
  <span className="mb-1 block text-xs font-extrabold text-slate-500">{children}</span>
);

const TextField = ({
  labelKey,
  labelIcon: LabelIcon,
  value,
  onChange,
  type = 'text',
  disabled = false,
  min,
  step,
  inputMode,
}) => (
  <label className="min-w-0">
    <FieldLabel>
      {LabelIcon ? <span className="inline-flex items-center gap-1.5"><LabelIcon aria-hidden="true" />{t(labelKey)}</span> : t(labelKey)}
    </FieldLabel>

    <input
      type={type}
      value={value ?? ''}
      disabled={disabled}
      min={min}
      step={step}
      inputMode={inputMode}
      onChange={(event) => onChange(event.target.value)}
      className={fieldClass}
    />
  </label>
);

const MoneyField = ({
  labelKey,
  value,
  onChange,
  disabled = false,
  accent = false,
  currency = DEFAULT_TRAVEL_CURRENCY,
  side,
  baseCurrency = DEFAULT_TRAVEL_CURRENCY,
  onRateClick,
}) => (
  <label className="min-w-0">
    <FieldLabel>{t(labelKey)}</FieldLabel>

    <div className="relative">
      <FaCoins
        aria-hidden="true"
        className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs ${
          accent ? 'text-amber-500' : 'text-slate-400'
        }`}
      />

      <input
        type="number"
        min="0"
        step="0.01"
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => {
          const nextValue = event.target.value;
          onChange(nextValue);
          if (onRateClick && Number(nextValue) > 0) {
            onRateClick({
              currency,
              side,
              sourceAmount: Number(nextValue),
              required: true,
            });
          }
        }}
        className={`${fieldClass} pl-8 ${onRateClick && currency !== baseCurrency ? 'pr-10' : ''} ${
          accent
            ? 'border-amber-200 bg-amber-50/40 focus:border-amber-400 focus:ring-amber-100'
            : ''
        }`}
      />

      {onRateClick && currency !== baseCurrency && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onRateClick({ currency, side, sourceAmount: Number(value || 0) })}
          className="absolute right-1 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-cyan-600 transition hover:bg-cyan-50 disabled:cursor-not-allowed disabled:text-slate-300"
          title={`${side === 'cost' ? 'Cost' : 'Sale'} conversion rate`}
          aria-label={`${side === 'cost' ? 'Cost' : 'Sale'} conversion rate for ${currency}`}
        >
          <FaExchangeAlt aria-hidden="true" />
        </button>
      )}
    </div>
  </label>
);

const CurrencySelect = ({ value, onChange, disabled = false }) => (
  <select
    value={value || DEFAULT_TRAVEL_CURRENCY}
    disabled={disabled}
    onChange={(event) => onChange(event.target.value)}
    className={selectClass}
  >
    {travelBookingCurrencyOptions.map((option) => (
      <option key={option.value} value={option.value}>
        {t(option.labelKey)}
      </option>
    ))}
  </select>
);

const SectionHeader = ({ icon: Icon, title, tone = 'cyan', action = null }) => {
  const tones = {
    cyan: 'from-cyan-50 via-white to-sky-50 text-cyan-700 border-cyan-100',
    emerald: 'from-emerald-50 via-white to-teal-50 text-emerald-700 border-emerald-100',
    amber: 'from-amber-50 via-white to-orange-50 text-amber-700 border-amber-100',
    violet: 'from-violet-50 via-white to-indigo-50 text-violet-700 border-violet-100',
  };

  const toneClass = tones[tone] || tones.cyan;

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 border-b bg-gradient-to-r px-3 py-2.5 sm:px-4 ${toneClass}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-white shadow-sm ring-1 ring-black/5">
          <Icon aria-hidden="true" />
        </span>

        <h2 className="truncate text-sm font-black text-slate-900">{title}</h2>
      </div>

      {action}
    </div>
  );
};

const MiniTotal = ({ labelKey, label = '', value, accent = 'text-slate-900', icon: Icon = FaCoins }) => (
  <div className="min-w-0 rounded-lg border border-slate-200 bg-gradient-to-br from-white to-slate-50 px-3 py-2.5 shadow-sm">
    <div className="flex items-center gap-2">
      <Icon aria-hidden="true" className="flex-shrink-0 text-xs text-slate-400" />

      <p className="truncate text-[10px] font-extrabold uppercase tracking-wide text-slate-400">
        {label || t(labelKey)}
      </p>
    </div>

    <p className={`mt-1 truncate text-sm font-black ${accent}`}>{value}</p>
  </div>
);

const TravelBookingFormPage = () => {
  const { confirm: confirmTravel, showWarning } = useTravelModal();
  const navigate = useNavigate();
  const location = useLocation();
  const accountReturnPath = getTravelAccountReturnTo(location, '');
  const { id } = useParams();
  const routePrefillAppliedRef = useRef(false);
  const lazyReferenceLoadedRef = useRef({});
  const quickAddLocksRef = useRef(new Set());
  const customerTravelerLocksRef = useRef(new Set());
  const hotelModalDraftRef = useRef(null);
  const extraPaymentConfirmationRef = useRef(false);
  const lastSavedFingerprintRef = useRef('');
  const pendingSubmitOptionsRef = useRef(null);
  const bookingSubmitLockRef = useRef(false);
  const documentActionLockRef = useRef(false);

  const isEditMode = Boolean(id);

  const canCreate = hasPermission('travel.bookings.create');
  const canEdit = hasPermission('travel.bookings.edit');
  const canManageTravelers = hasPermission('travel.travelers.manage');
  const canManageServices = hasPermission('travel.services.manage');
  const canManageHotels = hasPermission('travel.hotels.manage');
  const canManageAirlines = hasPermission('travel.airlines.manage');
  const canManageAirports = hasPermission('travel.airports.manage');
  const canManageVendors = hasPermission('travel.vendors.manage');
  const canManageSettings = hasPermission('travel.settings');

  const [formState, setFormState] = useState(() => createInitialBookingForm('air_ticket'));
  const [showServiceAndTitle, setShowServiceAndTitle] = useState(false);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [documentActionLoading, setDocumentActionLoading] = useState(false);
  const [documentPrompt, setDocumentPrompt] = useState(null);

  const [customers, setCustomers] = useState([]);
  const [parties, setParties] = useState([]);
  const [travelers, setTravelers] = useState([]);
  const [services, setServices] = useState([]);
  const [categories, setCategories] = useState([]);
  const [hotels, setHotels] = useState([]);
  const [cities, setCities] = useState([]);
  const [airlines, setAirlines] = useState([]);
  const [airports, setAirports] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [paymentAccounts, setPaymentAccounts] = useState([]);
  const [currencySettings, setCurrencySettings] = useState(null);
  const [reminderBusinessSettings, setReminderBusinessSettings] = useState(null);

  const [expandedItems, setExpandedItems] = useState({});
  const [voucherSettingsIndex, setVoucherSettingsIndex] = useState(null);
  const [openRowVendorKeys, setOpenRowVendorKeys] = useState({});
  const [collapsedSectorKeys, setCollapsedSectorKeys] = useState({});
  const [reminderPanelOpen, setReminderPanelOpen] = useState(false);

  const [modal, setModal] = useState(null);
  const [modalValues, setModalValues] = useState({});
  const [modalError, setModalError] = useState('');
  const [modalSaving, setModalSaving] = useState(false);
  const [advanceConfirmationStatus, setAdvanceConfirmationStatus] = useState('');
  const [repostConfirmation, setRepostConfirmation] = useState(null);
  const [voucherPrompt, setVoucherPrompt] = useState(null);
  const [invoicePriceMode, setInvoicePriceMode] = useState('');
  const [voucherOutputLoading, setVoucherOutputLoading] = useState(false);
  const [duplicateTravelerPrompt, setDuplicateTravelerPrompt] = useState(null);
  const [matchingTravelersPrompt, setMatchingTravelersPrompt] = useState(null);
  const [customerTravelerBusy, setCustomerTravelerBusy] = useState({});
  const [resolvedCustomerTravelerIds, setResolvedCustomerTravelerIds] = useState({});
  const [rateModal, setRateModal] = useState(null);
  const [rateModalSaving, setRateModalSaving] = useState(false);
  const [rateModalError, setRateModalError] = useState('');

  const postedInvoiceEditing = Boolean(isEditMode && formState.accountingPosted);
  const accountingLocked = Boolean(formState.accountingPosted && !isEditMode);
  const canAppendBookingEntries = !accountingLocked && !['cancelled', 'refunded'].includes(formState.status) &&
    (isEditMode ? canEdit : canCreate);

  const persistedDraftState = useMemo(() => sanitizeDraftState(formState), [formState]);

  const draftKey = useMemo(() => (!isEditMode ? getTravelBookingDraftKey() : null), [isEditMode]);

  const { clear: clearDraft } = useFormPersist(
    draftKey,
    persistedDraftState,
    (restored) =>
      setFormState((current) => ({
        ...current,
        ...(restored || {}),
        ...(Array.isArray(restored?.bookingItems) && {
          bookingItems: restored.bookingItems.map((item) => item.umrahDetails?.packageMode === 'custom_component_package'
            ? { ...item, umrahDetails: { ...item.umrahDetails,
              components: (item.umrahDetails.components || []).map((component) => ({
                ...component, uiKey: component.uiKey || getRecordId(component) || createEmptyUmrahComponent().uiKey,
              })),
            } } : item),
        }),
      })),
    {
      enabled: !isEditMode,
      expiryHours: 12,
      delay: 600,

      shouldSave: (value) =>
        Boolean(
          value?.customerId ||
          value?.customerPartyId ||
          value?.notes ||
          value?.receivedAmount ||
          value?.customerPayments?.some(
            (payment) => payment?.receivedAmount || payment?.accountId
          ) ||
          value?.vendorPayments?.some((payment) => payment?.paidAmount || payment?.accountId) ||
          value?.bookingItems?.some(
            (item) =>
              item.title ||
              item.serviceId ||
              item.costPrice ||
              item.sellingPrice ||
              item.vendorPaidAmount ||
              item.vendorPartyId ||
              item.paxPricing?.some(
                (row) => row?.costPrice || row?.sellingPrice || row?.vendorId || row?.vendorPartyId
              )
          )
        ),
    }
  );

  const ensureReferenceLoaded = useCallback(async (key, options = {}) => {
    if (!key) {
      return;
    }

    if (!options.forceRefresh && lazyReferenceLoadedRef.current[key]) {
      return;
    }

    lazyReferenceLoadedRef.current[key] = true;

    try {
      if (key === 'travelers') {
        const data = await fetchTravelers({}, options);
        setTravelers((current) => mergeReferenceRecords(current, data));
      }

      if (key === 'hotels') {
        const data = await fetchTravelHotels({}, options);
        setHotels((current) => mergeReferenceRecords(current, data));
      }

      if (key === 'cities') {
        const data = await fetchTravelCities({}, options);
        setCities((current) => mergeReferenceRecords(current, data));
      }

      if (key === 'airlines') {
        const data = await fetchTravelAirlines({}, options);
        setAirlines((current) => mergeReferenceRecords(current, data));
      }

      if (key === 'airports') {
        const data = await fetchTravelAirports({}, options);
        setAirports((current) => mergeReferenceRecords(current, data));
      }
    } catch (error) {
      lazyReferenceLoadedRef.current[key] = false;
      console.error('Travel invoice optional reference failed:', key, error);
    }
  }, []);

  const ensureReferencesLoaded = useCallback(
    (keys = [], options = {}) => {
      const uniqueKeys = [...new Set((keys || []).filter(Boolean))];

      if (uniqueKeys.length === 0) {
        return Promise.resolve();
      }

      return Promise.all(uniqueKeys.map((key) => ensureReferenceLoaded(key, options))).then(
        () => undefined
      );
    },
    [ensureReferenceLoaded]
  );

  const routePrefill = location.state?.travelBookingPrefill || null;
  const hasUmrahItems = formState.bookingItems.some((item) => item.itemType === 'umrah_package');
  useEffect(() => {
    if (hasUmrahItems) void ensureReferencesLoaded(['travelers', 'airports']);
  }, [hasUmrahItems, ensureReferencesLoaded]);
  const attemptedAirportIds = useRef(new Set());
  const savedAirportIds = useMemo(() => selectedVoucherAirportIds(formState.bookingItems), [formState.bookingItems]);
  useEffect(() => {
    const loaded = new Set(airports.map((airport) => String(airport._id)));
    for (const airportId of savedAirportIds) {
      if (loaded.has(airportId) || attemptedAirportIds.current.has(airportId)) continue;
      attemptedAirportIds.current.add(airportId);
      fetchTravelAirportById(airportId).then((record) => {
        if (record?._id) setAirports((current) => upsertRecord(current, record));
      }).catch(() => {});
    }
  }, [airports, savedAirportIds]);
  const attemptedAirportSearches = useRef(new Set());
  useEffect(() => {
    for (const search of unresolvedVoucherAirportSearches(formState.bookingItems, airports)) {
      if (attemptedAirportSearches.current.has(search)) continue;
      attemptedAirportSearches.current.add(search);
      fetchTravelAirports({ search, limit: 30 }).then((records) => {
        if (records?.length) setAirports((current) => records.reduce(upsertRecord, current));
      }).catch(() => {});
    }
  }, [airports, formState.bookingItems]);

  useEffect(() => {
    if (isEditMode || !routePrefill || routePrefillAppliedRef.current) {
      return;
    }

    routePrefillAppliedRef.current = true;
    clearDraft();

    const preparedPrefill = prepareBookingForForm(routePrefill);

    setFormState(preparedPrefill);
    void ensureReferencesLoaded(getBookingOptionalReferenceKeys(preparedPrefill));
  }, [clearDraft, ensureReferencesLoaded, isEditMode, routePrefill]);

  const loadReferences = useCallback(async () => {
    try {
      setLoading(true);
      setFormError('');

      const [
        customerData,
        partyData,
        categoryData,
        serviceData,
        vendorData,
        accountData,
        currencyData,
        reminderSettingsData,
      ] = await Promise.all([
        fetchTravelCustomers(),
        fetchTravelParties(),
        fetchTravelServiceCategories(),
        fetchTravelServices(),
        fetchTravelVendors(),
        fetchTravelPaymentAccounts(),
        fetchTravelCurrencySettings(),
        fetchTravelReminderSettings(),
      ]);

      setCustomers(Array.isArray(customerData) ? customerData : []);
      setParties(Array.isArray(partyData) ? partyData : []);
      setCategories(Array.isArray(categoryData) ? categoryData : []);
      setServices(Array.isArray(serviceData) ? serviceData : []);
      setVendors(Array.isArray(vendorData) ? vendorData : []);
      setPaymentAccounts(Array.isArray(accountData) ? accountData : []);
      setCurrencySettings(currencyData || null);
      setReminderBusinessSettings(reminderSettingsData || null);
      Object.assign(lazyReferenceLoadedRef.current, {
        customers: true,
        parties: true,
        categories: true,
        services: true,
        vendors: true,
        paymentAccounts: true,
      });
      setFormState((current) => {
        const currencyRateSnapshot =
          !isEditMode && !(current.currencyRateSnapshot || []).length
            ? captureCurrencyRateSnapshot(currencyData)
            : current.currencyRateSnapshot;
        const currentReminder = normalizeReminderSettingsForForm(current.reminderSettings);

        if (currentReminder.inheritBusinessDefaults === false) {
          return { ...current, currencyRateSnapshot };
        }

        return {
          ...current,
          currencyRateSnapshot,
          reminderSettings: normalizeReminderSettingsForForm({
            inheritBusinessDefaults: true,
            automaticRemindersEnabled: reminderSettingsData?.automaticRemindersEnabled,
            defaultLeadMinutes: reminderSettingsData?.defaultLeadMinutes,
            emailEnabled: reminderSettingsData?.emailEnabled,
            whatsappEnabled: reminderSettingsData?.whatsappEnabled,
          }),
        };
      });
    } catch (error) {
      console.error('Travel invoice references failed:', error);
      setFormError(t('travel.booking.alerts.referencesFailed'));
    } finally {
      setLoading(false);
    }
  }, [isEditMode]);

  useEffect(() => {
    loadReferences();
  }, [loadReferences]);

  useEffect(() => {
    if (!isEditMode) {
      return;
    }

    const loadBooking = async () => {
      try {
        setLoading(true);
        setFormError('');

        const [booking, latestReminderSettings, latestCurrencySettings] = await Promise.all([
          fetchTravelBookingById(id),
          fetchTravelReminderSettings(),
          fetchTravelCurrencySettings(),
        ]);

        const preparedBooking = prepareBookingForForm(booking, latestCurrencySettings);

        const bookingReminder = normalizeReminderSettingsForForm(preparedBooking.reminderSettings);

        const finalBooking =
          bookingReminder.inheritBusinessDefaults !== false
            ? {
                ...preparedBooking,
                reminderSettings: normalizeReminderSettingsForForm({
                  inheritBusinessDefaults: true,
                  automaticRemindersEnabled: latestReminderSettings?.automaticRemindersEnabled,
                  defaultLeadMinutes: latestReminderSettings?.defaultLeadMinutes,
                  emailEnabled: latestReminderSettings?.emailEnabled,
                  whatsappEnabled: latestReminderSettings?.whatsappEnabled,
                }),
              }
            : preparedBooking;

        setReminderBusinessSettings(latestReminderSettings || null);
        setCurrencySettings(latestCurrencySettings || null);
        setFormState(finalBooking);
        const packagesWithTransport = (finalBooking.bookingItems || []).flatMap((item, index) =>
          hasPackageTransport(item) ? [[index, true]] : []);
        if (packagesWithTransport.length) setExpandedItems((current) => ({
          ...current, ...Object.fromEntries(packagesWithTransport),
        }));
        lastSavedFingerprintRef.current = createTravelBookingFormFingerprint(finalBooking);

        void ensureReferencesLoaded([
          ...getBookingOptionalReferenceKeys(finalBooking),
          ...(packagesWithTransport.length ? ['travelers', 'hotels', 'airlines', 'airports'] : []),
        ]);
      } catch (error) {
        console.error('Travel invoice load failed:', error);
        setFormError(t('travel.booking.alerts.loadOneFailed'));
      } finally {
        setLoading(false);
      }
    };

    loadBooking();
  }, [ensureReferencesLoaded, id, isEditMode]);

  const vendorCostSummary = useMemo(
    () => deriveVendorCostGroups(formState, currencySettings),
    [currencySettings, formState]
  );

  const effectiveVendorPayments = useMemo(
    () =>
      vendorCostSummary.groups.flatMap((group) => {
        const currentRows = (formState.vendorPayments || []).filter(
          (payment) => getVendorCounterpartyKey(payment) === group.key
        );

        const rows = currentRows.length
          ? currentRows
          : [{
              componentId: `vendor-payment-${group.key}`,
              paidAmount: '',
              paymentType: 'cash',
              accountId: '',
            }];
        return rows.map((current) => ({
          componentId: current.componentId || createTravelPaymentComponentId(),
          vendorType: group.vendorType,
          vendorId: group.vendorId,
          vendorPartyId: group.vendorPartyId,
          paidAmount: current?.paidAmount ?? '',
          paymentType: current?.paymentType || 'cash',
          accountId: current?.accountId || '',
        }));
      }),
    [formState.vendorPayments, vendorCostSummary.groups]
  );

  const localTotals = useMemo(
    () =>
      calculateLocalTotals(
        { ...formState, vendorPayments: effectiveVendorPayments },
        currencySettings
      ),
    [currencySettings, effectiveVendorPayments, formState]
  );

  const baseCurrency = currencySettings?.baseCurrency || DEFAULT_TRAVEL_CURRENCY;
  const defaultCurrencyRates = useMemo(
    () => normalizeDualCurrencyRates(currencySettings),
    [currencySettings]
  );

  const buildCurrencyRateModal = ({
    currency,
    side,
    sourceAmount = 0,
    required = false,
    nextSide = null,
    snapshot = formState.currencyRateSnapshot,
  }) => {
    const code = String(currency || baseCurrency).toUpperCase();
    const defaultRow = defaultCurrencyRates.find((row) => row.currency === code);
    return {
      currency: code,
      side,
      sourceAmount,
      required,
      nextSide,
      currentInvoiceRate: getInvoiceCurrencyRate(snapshot, code, side, baseCurrency),
      currentDefaultRate:
        side === 'cost' ? defaultRow?.costRateToBase || 0 : defaultRow?.saleRateToBase || 0,
    };
  };

  const openCurrencyRateModal = ({
    currency,
    side,
    sourceAmount = 0,
    required = false,
    nextSide = null,
  }) => {
    const code = String(currency || baseCurrency).toUpperCase();
    if (code === String(baseCurrency).toUpperCase() || rateModal) return;
    const currentInvoiceRate = getInvoiceCurrencyRate(
      formState.currencyRateSnapshot,
      code,
      side,
      baseCurrency
    );
    if (required && currentInvoiceRate > 0) return;
    setRateModalError('');
    setRateModal(buildCurrencyRateModal({
      currency: code,
      side,
      sourceAmount,
      required,
      nextSide,
    }));
  };

  const promptForMissingCurrencyRates = (currency) => {
    if (rateModal) return;
    const missingSides = getMissingInvoiceCurrencyRateSides(
      formState.currencyRateSnapshot,
      currency,
      baseCurrency
    );
    if (!missingSides.length) return;
    openCurrencyRateModal({
      currency,
      side: missingSides[0],
      required: true,
      nextSide: missingSides[1] || null,
    });
  };

  const applyCurrencyRate = async (rate, makeDefault) => {
    if (!rateModal || rateModalSaving) return;
    try {
      setRateModalSaving(true);
      setRateModalError('');
      if (makeDefault) {
        const savedSettings = await updateTravelCurrencyDefaultRate(
          rateModal.currency,
          rateModal.side,
          rate
        );
        setCurrencySettings(savedSettings);
      }
      const nextSnapshot = updateInvoiceCurrencyRate(
        formState.currencyRateSnapshot,
        rateModal.currency,
        rateModal.side,
        rate
      );
      setFormState((current) => ({
        ...current,
        currencyRateSnapshot: updateInvoiceCurrencyRate(
          current.currencyRateSnapshot,
          rateModal.currency,
          rateModal.side,
          rate
        ),
      }));
      if (rateModal.nextSide) {
        setRateModal(buildCurrencyRateModal({
          currency: rateModal.currency,
          side: rateModal.nextSide,
          required: true,
          snapshot: nextSnapshot,
        }));
      } else {
        setRateModal(null);
      }
    } catch (error) {
      console.error('Travel invoice conversion rate update failed:', error);
      setRateModalError(
        error?.response?.data?.message || 'Conversion rate could not be updated.'
      );
    } finally {
      setRateModalSaving(false);
    }
  };

  const activeCustomers = useMemo(() => customers.filter(isRecordActive), [customers]);

  const activeParties = useMemo(() => parties.filter(isRecordActive), [parties]);

  const customerCounterparties = useMemo(
    () => [
      ...activeCustomers.map((customerRecord) =>
        buildCounterpartyOption(customerRecord, 'customer')
      ),
      ...activeParties
        .filter((party) => ['customer', 'both'].includes(party.role || 'both'))
        .map((party) => buildCounterpartyOption(party, 'party')),
    ],
    [activeCustomers, activeParties]
  );

  const activeTravelers = useMemo(() => travelers.filter(isRecordActive), [travelers]);

  const activeServices = useMemo(() => services.filter(isRecordActive), [services]);

  const activeHotels = useMemo(() => hotels.filter(isRecordActive), [hotels]);

  const activeCities = useMemo(() => cities.filter(isRecordActive), [cities]);

  const activeAirlines = useMemo(() => airlines.filter(isRecordActive), [airlines]);

  const activeAirports = useMemo(() => airports.filter(isRecordActive), [airports]);

  const activeVendors = useMemo(() => vendors.filter(isRecordActive), [vendors]);

  const vendorCounterparties = useMemo(
    () => [
      ...activeVendors.map((vendorRecord) => buildCounterpartyOption(vendorRecord, 'vendor')),
      ...activeParties
        .filter((party) => ['supplier', 'both'].includes(party.role || 'both'))
        .map((party) => buildCounterpartyOption(party, 'party')),
    ],
    [activeVendors, activeParties]
  );

  const totals = useMemo(() => {
    const invoiceSummary = calculateInvoicePaymentSummary({
      localTotals,
      vendorGroups: vendorCostSummary.groups,
      vendorPayments: effectiveVendorPayments,
      customerPayments: formState.customerPayments || [],
    });
    return {
      ...localTotals,
      ...invoiceSummary,
      vendorPaid: invoiceSummary.vendorPaidNow,
    };
  }, [effectiveVendorPayments, formState.customerPayments, localTotals, vendorCostSummary.groups]);

  const vendorNames = useMemo(() => {
    const names = {};
    const remember = (source) => {
      const key = getVendorCounterpartyValue(source);
      const name = source.vendorDisplayName;
      if (key && name && !/^(?:(?:vendor|party):|[a-f\d]{24}$)/i.test(name)) names[key] = name;
    };
    for (const item of formState.bookingItems) {
      remember(item);
      (item.paxPricing || []).forEach(remember);
      (item.umrahDetails?.components || []).forEach(remember);
      (item.ticketDetails?.sectors || []).forEach((sector) => {
        remember(sector);
        (sector.paxPricing || []).forEach(remember);
      });
    }
    (formState.vendorPayments || []).forEach(remember);
    for (const vendor of vendors) if (vendor.name) names['vendor:' + vendor._id] = vendor.name;
    for (const party of parties) if (party.name) names['party:' + party._id] = party.name;
    for (const { key } of totals.vendorBalances || []) names[key] ||= t('travel.ops.vendorUnavailable');
    return names;
  }, [formState.bookingItems, formState.vendorPayments, vendors, parties, totals.vendorBalances]);

  const advanceWarnings = useMemo(() => {
    const customerName = customerCounterparties.find(
      (record) => record._id === getCustomerCounterpartyValue(formState)
    )?.name || 'Customer';
    return buildInvoiceExtraPaymentWarnings(totals, { customerName, vendorNames });
  }, [customerCounterparties, formState, totals, vendorNames]);

  const modalFields = useMemo(() => {
    if (!modal) {
      return [];
    }

    if (modal.type === 'service') {
      return modal.mode === 'details' ? serviceFields : quickServiceFields;
    }

    if (modal.type === 'category') {
      return modal.mode === 'details' ? [] : quickCategoryFields;
    }

    if (modal.type === 'hotel') {
      return modal.mode === 'details' ? [] : quickHotelFields;
    }

    return [];
  }, [modal]);

  const updateRoot = (field, value) => {
    setFormState((current) => ({ ...current, [field]: value }));
  };

  const updateCustomerPayment = (componentId, field, value) => {
    setFormState((current) => {
      const rows = current.customerPayments?.length
        ? current.customerPayments
        : [createEmptyCustomerPayment()];
      return {
        ...current,
        customerPayments: rows.map((payment) =>
          payment.componentId === componentId ? { ...payment, [field]: value } : payment
        ),
      };
    });
  };

  const addCustomerPayment = () => {
    setFormState((current) => ({
      ...current,
      customerPayments: [...(current.customerPayments || []), createEmptyCustomerPayment()],
    }));
  };

  const removeCustomerPayment = (componentId) => {
    setFormState((current) => {
      const remaining = (current.customerPayments || []).filter(
        (payment) => payment.componentId !== componentId
      );
      return {
        ...current,
        customerPayments: remaining.length ? remaining : [createEmptyCustomerPayment()],
      };
    });
  };

  const updateVendorPayment = (vendorKey, componentId, field, value) => {
    setFormState((current) => {
      const group = vendorCostSummary.groups.find((candidate) => candidate.key === vendorKey);

      if (!group) {
        return current;
      }

      const existingRows = current.vendorPayments || [];
      const exists = existingRows.some((payment) => payment.componentId === componentId);
      const nextRows = exists
        ? existingRows.map((payment) =>
            payment.componentId === componentId ? { ...payment, [field]: value } : payment
          )
        : [
            ...existingRows,
            {
              componentId,
              vendorType: group.vendorType,
              vendorId: group.vendorId,
              vendorPartyId: group.vendorPartyId,
              paidAmount: '',
              paymentType: 'cash',
              accountId: '',
              [field]: value,
            },
          ];

      return {
        ...current,
        vendorPayments: nextRows,
      };
    });
  };

  const addVendorPayment = (group) => {
    setFormState((current) => ({
      ...current,
      vendorPayments: [
        ...(current.vendorPayments || []),
        {
          componentId: createTravelPaymentComponentId(),
          vendorType: group.vendorType,
          vendorId: group.vendorId,
          vendorPartyId: group.vendorPartyId,
          paidAmount: '',
          paymentType: 'cash',
          accountId: '',
        },
      ],
    }));
  };

  const removeVendorPayment = (componentId) => {
    setFormState((current) => ({
      ...current,
      vendorPayments: (current.vendorPayments || []).filter(
        (payment) => payment.componentId !== componentId
      ),
    }));
  };

  const updateReminderSettings = (value) => {
    setFormState((current) => ({
      ...current,
      reminderSettings: normalizeReminderSettingsForForm(value),
    }));
  };

  const updateItem = (index, updater) => {
    setFormState((current) => {
      const bookingItems = [...(current.bookingItems || [])];

      const currentItem = bookingItems[index] || createEmptyBookingItem();

      bookingItems[index] = typeof updater === 'function' ? updater(currentItem) : updater;

      return {
        ...current,

        serviceType:
          bookingItems.length === 1 ? bookingItems[0]?.itemType || current.serviceType : 'mixed',

        bookingItems,
      };
    });
  };

  const updateItemCurrency = (itemIndex, currency) => {
    updateItem(itemIndex, (currentItem) => ({
      ...currentItem,
      costCurrency: currency,
      sellingCurrency: currency,
    }));
    promptForMissingCurrencyRates(currency);
  };

  const updateUmrahComponentCurrency = (itemIndex, componentIndex, currency) => {
    updateItem(itemIndex, (currentItem) => {
      const nextUmrah = { ...(currentItem.umrahDetails || {}) };
      const nextComponents = [...(nextUmrah.components || [])];
      nextComponents[componentIndex] = {
        ...nextComponents[componentIndex],
        costCurrency: currency,
        sellingCurrency: currency,
      };
      return {
        ...currentItem,
        umrahDetails: { ...nextUmrah, components: nextComponents },
      };
    });
    promptForMissingCurrencyRates(currency);
  };

  const updateItemField = (index, field, value) => {
    updateItem(index, (item) => {
      if (field === 'itemType') {
        const nextItem = {
          ...item,
          itemType: value,
          ...(value === 'umrah_package' && !item.umrahDetails?.packageName ? {
            umrahDetails: { ...item.umrahDetails, packageName: t('travel.ops.packageDefault') },
          } : {}),
          ...(value === 'umrah_package' && item.itemType !== 'umrah_package' &&
            item.umrahDetails?.packageMode !== 'custom_component_package' ? {
              visaDetails: {
                ...item.visaDetails,
                country: item.visaDetails?.country || newUmrahVisaDefaults.country,
                visaType: item.visaDetails?.visaType || newUmrahVisaDefaults.visaType,
              },
            } : {}),
        };

        if (
          ['air_ticket', 'visit_visa', 'umrah_package'].includes(value) &&
          (!Array.isArray(nextItem.paxPricing) || nextItem.paxPricing.length === 0)
        ) {
          nextItem.paxPricing = [
            {
              ...createEmptyPaxPricingRow('adult'),
              costPrice: nextItem.costPrice ?? '',
              sellingPrice: nextItem.sellingPrice ?? '',
            },
          ];
        }

        if (
          value === 'hotel' &&
          (!Array.isArray(nextItem.hotelDetails?.roomPricing) ||
            nextItem.hotelDetails.roomPricing.length === 0)
        ) {
          nextItem.hotelDetails = {
            ...(nextItem.hotelDetails || {}),

            chargePerRoom: false,

            roomPricing: [
              {
                ...createEmptyHotelRoomPricingRow('double'),
                occupancy: 2,
              },
            ],
          };
        }

        if (
          ['transport', 'appointment', 'token', 'insurance', 'service', 'other'].includes(value)
        ) {
          nextItem.quantityPricing = {
            quantity: nextItem.quantityPricing?.quantity ?? 1,

            unitLabel: nextItem.quantityPricing?.unitLabel || 'Quantity',

            costPrice: nextItem.quantityPricing?.costPrice ?? nextItem.costPrice ?? '',

            sellingPrice: nextItem.quantityPricing?.sellingPrice ?? nextItem.sellingPrice ?? '',
          };
        }

        return nextItem;
      }

      return {
        ...item,
        [field]: value,
      };
    });
  };

  const updatePaxPricingRow = (itemIndex, rowIndex, field, value) => {
    updateItem(itemIndex, (item) => {
      const rows = Array.isArray(item.paxPricing) ? item.paxPricing.map((row) => ({ ...row })) : [];

      if (!rows[rowIndex]) {
        return item;
      }

      rows[rowIndex] = { ...rows[rowIndex], [field]: value };

      return {
        ...item,
        paxPricing: rows,
      };
    });
  };

  const addPaxPricingRow = (itemIndex, rowIndex, paxType) => {
    updateItem(itemIndex, (item) => {
      const rows = Array.isArray(item.paxPricing) ? item.paxPricing.map((row) => ({ ...row })) : [];
      const insertAt = Number.isInteger(rowIndex) ? rowIndex + 1 : rows.length;
      rows.splice(insertAt, 0, { ...createEmptyPaxPricingRow(paxType), count: 1 });

      return {
        ...item,
        paxPricing: rows,
      };
    });
  };

  const removePaxPricingRow = (itemIndex, rowIndex) => {
    updateItem(itemIndex, (item) => {
      const rows = (item.paxPricing || []).filter((_, index) => index !== rowIndex);
      return {
        ...item,
        paxPricing: rows.length ? rows : [createEmptyPaxPricingRow('adult')],
      };
    });
  };

  const updatePaxRowVendorCounterparty = (itemIndex, rowIndex, value, record) => {
    const selection = getCounterpartySelection(value, record, 'vendor');

    updateItem(itemIndex, (item) => {
      const rows = (item.paxPricing || []).map((row, index) =>
        index === rowIndex ? applyVendorCounterpartyToItem(row, selection) : { ...row }
      );
      const rowModeActive = rows.some((row) => Boolean(row.vendorId || row.vendorPartyId));

      return {
        ...item,
        ...(rowModeActive ? { vendorType: 'vendor', vendorId: '', vendorPartyId: '' } : {}),
        paxPricing: rows,
      };
    });
  };

  const updateJourneyType = (itemIndex, journeyType) => {
    updateItem(itemIndex, (item) => {
      const ticketDetails = { ...(item.ticketDetails || {}), journeyType };

      if (journeyType === 'multi_city' && !(ticketDetails.sectors || []).length) {
        const firstSector = {
          ...createEmptyMultiCitySector(),
          airline: ticketDetails.airline || '',
          airlineId: ticketDetails.airlineId || '',
          origin: ticketDetails.origin || '',
          originAirportId: ticketDetails.originAirportId || '',
          destination: ticketDetails.destination || '',
          destinationAirportId: ticketDetails.destinationAirportId || '',
          flightNumber: ticketDetails.flightNumber || '',
          arrivalDateTime: ticketDetails.arrivalDateTime || '',
          departureDateTime: ticketDetails.departureDateTime || '',
          vendorType: item.vendorType || 'vendor',
          vendorId: item.vendorId || '',
          vendorPartyId: item.vendorPartyId || '',
          paxPricing: (item.paxPricing || []).map((row) => ({ ...row })),
        };
        const secondSector = createEmptyMultiCitySector(firstSector.destination || '');
        ticketDetails.sectors = [firstSector, secondSector];
      }

      return { ...item, ticketDetails };
    });
  };

  const updateMultiCitySector = (itemIndex, sectorIndex, updates) => {
    updateItem(itemIndex, (item) => {
      const ticketDetails = { ...(item.ticketDetails || {}) };
      const sectors = (ticketDetails.sectors || []).map((sector, index) =>
        index === sectorIndex
          ? { ...sector, legacyFallback: false, ...updates }
          : { ...sector }
      );
      return { ...item, ticketDetails: { ...ticketDetails, sectors } };
    });
  };

  const addMultiCitySector = (itemIndex) => {
    if (!canAppendBookingEntries) return;
    const sectorIndex = formState.bookingItems[itemIndex].ticketDetails?.sectors?.length || 0;
    updateItem(itemIndex, (item) => {
      const ticketDetails = { ...(item.ticketDetails || {}) };
      const sectors = appendMultiCitySector(ticketDetails.sectors || []);
      return { ...item, ticketDetails: { ...ticketDetails, sectors } };
    });
    revealNewEntry(`travel-sector-${itemIndex}-${sectorIndex}`);
  };

  const removeMultiCitySector = (itemIndex, sectorIndex) => {
    updateItem(itemIndex, (item) => ({
      ...item,
      ticketDetails: {
        ...(item.ticketDetails || {}),
        sectors: removeMultiCitySectorAt(item.ticketDetails?.sectors || [], sectorIndex),
      },
    }));
  };

  const updateMultiCitySectorVendor = (itemIndex, sectorIndex, value, record) => {
    updateMultiCitySector(
      itemIndex,
      sectorIndex,
      applyVendorCounterpartyToItem(
        {},
        getCounterpartySelection(value, record, 'vendor')
      )
    );
  };

  const updateMultiCityPricingRow = (itemIndex, sectorIndex, rowIndex, updates) => {
    updateItem(itemIndex, (item) => {
      const ticketDetails = { ...(item.ticketDetails || {}) };
      const sectors = (ticketDetails.sectors || []).map((sector, index) => {
        if (index !== sectorIndex) return { ...sector };
        const paxPricing = (sector.paxPricing || []).map((row, priceIndex) =>
          priceIndex === rowIndex ? { ...row, ...updates } : { ...row }
        );
        return { ...sector, legacyFallback: false, paxPricing };
      });
      return { ...item, ticketDetails: { ...ticketDetails, sectors } };
    });
  };

  const addMultiCityPricingRow = (itemIndex, sectorIndex, paxType, rowIndex = null) => {
    updateItem(itemIndex, (item) => {
      const ticketDetails = { ...(item.ticketDetails || {}) };
      const sectors = insertMultiCityPricingRow(
        ticketDetails.sectors || [],
        sectorIndex,
        paxType,
        rowIndex
      );
      return { ...item, ticketDetails: { ...ticketDetails, sectors } };
    });
  };

  const removeMultiCityPricingRow = (itemIndex, sectorIndex, rowIndex) => {
    updateItem(itemIndex, (item) => {
      const ticketDetails = { ...(item.ticketDetails || {}) };
      const sectors = removeMultiCityPricingRowAt(
        ticketDetails.sectors || [],
        sectorIndex,
        rowIndex
      );
      return { ...item, ticketDetails: { ...ticketDetails, sectors } };
    });
  };

  const updateMultiCityRowVendor = (itemIndex, sectorIndex, rowIndex, value, record) => {
    updateMultiCityPricingRow(
      itemIndex,
      sectorIndex,
      rowIndex,
      applyVendorCounterpartyToItem({}, getCounterpartySelection(value, record, 'vendor'))
    );
  };

  const updateQuantityPricing = (itemIndex, field, value) => {
    updateItem(itemIndex, (item) => ({
      ...item,

      quantityPricing: {
        ...(item.quantityPricing || {
          quantity: 1,
          unitLabel: 'Quantity',
          costPrice: '',
          sellingPrice: '',
        }),

        [field]: value,
      },
    }));
  };

  const updateHotelRoomPricingRow = (itemIndex, roomIndex, field, value) => {
    updateItem(itemIndex, (item) => {
      const hotelDetails = {
        ...(item.hotelDetails || {}),
      };

      const roomPricing = Array.isArray(hotelDetails.roomPricing)
        ? hotelDetails.roomPricing.map((row) => ({ ...row }))
        : [];

      if (!roomPricing[roomIndex]) {
        return item;
      }

      const nextRoom = {
        ...roomPricing[roomIndex],
        [field]: value,
      };

      if (field === 'roomType') {
        const occupancyMap = {
          single: 1,
          double: 2,
          twin: 2,
          triple: 3,
          quad: 4,
          quint: 5,
          '5_sharing': 5,
          '6_sharing': 6,
          '7_sharing': 7,
          '8_sharing': 8,
        };

        if (occupancyMap[value]) {
          nextRoom.occupancy = occupancyMap[value];
        } else if (['family', 'sharing', 'custom'].includes(value)) {
          nextRoom.occupancy = '';
        }
      }

      roomPricing[roomIndex] = nextRoom;

      return {
        ...item,

        hotelDetails: {
          ...hotelDetails,
          roomPricing,
        },
      };
    });
  };

  const addHotelRoomPricingRow = (itemIndex) => {
    updateItem(itemIndex, (item) => ({
      ...item,

      hotelDetails: {
        ...(item.hotelDetails || {}),

        chargePerRoom: item.hotelDetails?.chargePerRoom === true,

        roomPricing: [
          ...(item.hotelDetails?.roomPricing || []),

          {
            ...createEmptyHotelRoomPricingRow('double'),
            occupancy: 2,
          },
        ],
      },
    }));
  };

  const removeHotelRoomPricingRow = (itemIndex, roomIndex) => {
    updateItem(itemIndex, (item) => ({
      ...item,

      hotelDetails: {
        ...(item.hotelDetails || {}),

        roomPricing: (item.hotelDetails?.roomPricing || []).filter(
          (_, index) => index !== roomIndex
        ),
      },
    }));
  };

  const updateHotelDate = (itemIndex, field, value) => {
    updateItem(itemIndex, (item) => {
      const hotelDetails = {
        ...(item.hotelDetails || {}),
        [field]: value,
      };

      const nights = hotelStayNightCount(hotelDetails.checkIn, hotelDetails.checkOut);
      if (hotelDetails.checkIn && hotelDetails.checkOut) hotelDetails.nights = nights ?? '';

      return {
        ...item,
        hotelDetails,
      };
    });
  };

  const createCityInline = async (name) => {
    try {
      const saved = await createTravelCity({ name });
      setCities((current) => upsertRecord(current, saved));
      return saved;
    } catch (error) {
      setFormError(error?.response?.data?.message || t('travel.cities.createFailed'));
      throw error;
    }
  };

  const updateHotelCity = (itemIndex, city) => {
    updateItem(itemIndex, (item) => ({
      ...item,
      hotelDetails: applyHotelCityChange(item.hotelDetails || {}, city, activeHotels),
    }));
  };

  const selectHotelForItem = (itemIndex, hotel) => {
    updateItem(itemIndex, (item) => ({
      ...item,
      hotelDetails: applyHotelSelection(item.hotelDetails || {}, hotel),
    }));
  };

  const updateItemDetails = (index, group, field, value) => {
    updateItem(index, (item) => ({
      ...item,

      [group]: {
        ...(item[group] || {}),
        [field]: value,
      },
    }));
  };

  const updateItemDetailFields = (index, group, updates = {}) => {
    updateItem(index, (item) => ({
      ...item,

      [group]: {
        ...(item[group] || {}),
        ...updates,
      },
    }));
  };

  const updateTicketMasterSelection = (itemIndex, idField, textField, record, getText) => {
    updateItemDetailFields(itemIndex, 'ticketDetails', {
      [idField]: record ? getRecordId(record) : '',
      [textField]: record ? getText(record) : '',
    });
  };

  const updateUmrahComponent = (itemIndex, componentIndex, field, value, componentKey) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];
      if (componentKey) componentIndex = components.findIndex((entry) => (entry.uiKey || entry._id) === componentKey);

      if (!components[componentIndex]) {
        return item;
      }

      if (field === 'componentType') {
        const currentComponent = components[componentIndex];

        const nextComponent = {
          ...createEmptyUmrahComponent(value),
          _id: currentComponent._id,
          uiKey: currentComponent.uiKey || currentComponent._id || createEmptyUmrahComponent().uiKey,

          label: currentComponent.label || '',

          vendorId: currentComponent.vendorId || '',

          hotelId: value === 'hotel' ? currentComponent.hotelId || '' : '',

          serviceId: ['service', 'other'].includes(value) ? currentComponent.serviceId || '' : '',

          costCurrency:
            currentComponent.costCurrency ||
            currentComponent.sellingCurrency ||
            DEFAULT_TRAVEL_CURRENCY,

          sellingCurrency:
            currentComponent.costCurrency ||
            currentComponent.sellingCurrency ||
            DEFAULT_TRAVEL_CURRENCY,

          vendorPaidAmount: '',

          notes: currentComponent.notes || '',
        };

        if (
          ['air_ticket', 'visit_visa'].includes(value) &&
          umrahDetails.syncPassengerCountsToComponents !== false &&
          Array.isArray(item.paxPricing) &&
          item.paxPricing.length > 0
        ) {
          nextComponent.paxPricing = item.paxPricing.map((row) => ({
            paxType: row.paxType,

            count: row.count ?? 0,

            costPrice: '',

            sellingPrice: '',
          }));
        }

        components[componentIndex] = nextComponent;
      } else {
        components[componentIndex] = {
          ...components[componentIndex],

          [field]: field === 'operations' ? { ...components[componentIndex].operations, ...value } : value,
        };
      }

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const updateUmrahComponentPaxRow = (itemIndex, componentIndex, paxType, field, value) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];

      if (!components[componentIndex]) {
        return item;
      }

      const component = {
        ...components[componentIndex],
      };

      const rows = Array.isArray(component.paxPricing)
        ? component.paxPricing.map((row) => ({ ...row }))
        : [];

      const rowIndex = rows.findIndex((row) => row?.paxType === paxType);

      if (rowIndex === -1) {
        rows.push({
          ...createEmptyPaxPricingRow(paxType),

          [field]: value,
        });
      } else {
        rows[rowIndex] = {
          ...rows[rowIndex],

          [field]: value,
        };
      }

      components[componentIndex] = {
        ...component,

        paxPricing: rows,
      };

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const addUmrahComponentPaxRow = (itemIndex, componentIndex, paxType) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];

      if (!components[componentIndex]) {
        return item;
      }

      const component = {
        ...components[componentIndex],
      };

      const rows = Array.isArray(component.paxPricing)
        ? component.paxPricing.map((row) => ({ ...row }))
        : [];

      if (rows.some((row) => row?.paxType === paxType)) {
        return item;
      }

      components[componentIndex] = {
        ...component,

        paxPricing: [...rows, createEmptyPaxPricingRow(paxType)],
      };

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const removeUmrahComponentPaxRow = (itemIndex, componentIndex, paxType) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];

      if (!components[componentIndex]) {
        return item;
      }

      components[componentIndex] = {
        ...components[componentIndex],

        paxPricing: (components[componentIndex].paxPricing || []).filter(
          (row) => row?.paxType !== paxType
        ),
      };

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const updateUmrahQuantityPricing = (itemIndex, componentIndex, field, value) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];

      if (!components[componentIndex]) {
        return item;
      }

      components[componentIndex] = {
        ...components[componentIndex],

        quantityPricing: {
          ...(components[componentIndex].quantityPricing || {
            quantity: 1,
            unitLabel: 'Quantity',
            costPrice: '',
            sellingPrice: '',
          }),

          [field]: value,
        },
      };

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const updatePackageStay = (itemIndex, componentIndex, changes) => {
    updateItem(itemIndex, item => {
      const components = [...item.umrahDetails.components];
      const component = components[componentIndex];
      if (!component) return item;
      const pricing = updateStay(component.hotelPricing || {}, changes);
      components[componentIndex] = {
        ...component,
        ...(changes.city !== undefined && changes.city !== component.hotelPricing?.city ? { hotelId: '' } : {}),
        hotelPricing: pricing,
      };
      return { ...item, umrahDetails: { ...item.umrahDetails, components } };
    });
  };

  const updateUmrahHotelPricingField = (itemIndex, componentIndex, field, value) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];

      if (!components[componentIndex]) {
        return item;
      }

      components[componentIndex] = {
        ...components[componentIndex],

        hotelPricing: clearUmrahHotelPricingBreakdown({
          ...(components[componentIndex].hotelPricing || {
            nights: '',
            chargePerRoom: false,
            roomPricing: [],
          }),

          [field]: value,
        }),
      };

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const updateUmrahHotelRoomRow = (itemIndex, componentIndex, roomIndex, field, value) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];

      if (!components[componentIndex]) {
        return item;
      }

      const component = {
        ...components[componentIndex],
      };

      const hotelPricing = {
        ...(component.hotelPricing || {
          nights: '',
          chargePerRoom: false,
          roomPricing: [],
        }),
      };

      const roomPricing = Array.isArray(hotelPricing.roomPricing)
        ? hotelPricing.roomPricing.map((row) => ({ ...row }))
        : [];

      if (!roomPricing[roomIndex]) {
        return item;
      }

      const nextRoom = {
        ...roomPricing[roomIndex],

        [field]: value,
      };

      if (field === 'roomType') {
        const occupancyMap = {
          single: 1,
          double: 2,
          twin: 2,
          triple: 3,
          quad: 4,
          quint: 5,
          '5_sharing': 5,
          '6_sharing': 6,
          '7_sharing': 7,
          '8_sharing': 8,
        };

        if (occupancyMap[value]) {
          nextRoom.occupancy = occupancyMap[value];
        } else if (['family', 'sharing', 'custom'].includes(value)) {
          nextRoom.occupancy = '';
        }
      }

      roomPricing[roomIndex] = nextRoom;

      components[componentIndex] = {
        ...component,

        hotelPricing: clearUmrahHotelPricingBreakdown({
          ...hotelPricing,

          roomPricing,
        }),
      };

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const addUmrahHotelRoomRow = (itemIndex, componentIndex) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];

      if (!components[componentIndex]) {
        return item;
      }

      const component = {
        ...components[componentIndex],
      };

      const hotelPricing = {
        ...(component.hotelPricing || {
          nights: '',
          chargePerRoom: false,
          roomPricing: [],
        }),
      };

      components[componentIndex] = {
        ...component,

        hotelPricing: clearUmrahHotelPricingBreakdown({
          ...hotelPricing,

          roomPricing: [
            ...(hotelPricing.roomPricing || []),

            {
              ...createEmptyHotelRoomPricingRow('double'),

              occupancy: 2,
            },
          ],
        }),
      };

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const removeUmrahHotelRoomRow = (itemIndex, componentIndex, roomIndex) => {
    updateItem(itemIndex, (item) => {
      const umrahDetails = {
        ...(item.umrahDetails || {}),
      };

      const components = [...(umrahDetails.components || [])];

      if (!components[componentIndex]) {
        return item;
      }

      const component = {
        ...components[componentIndex],
      };

      const hotelPricing = {
        ...(component.hotelPricing || {}),
      };

      components[componentIndex] = {
        ...component,

        hotelPricing: clearUmrahHotelPricingBreakdown({
          ...hotelPricing,

          roomPricing: (hotelPricing.roomPricing || []).filter((_, index) => index !== roomIndex),
        }),
      };

      return {
        ...item,

        umrahDetails: {
          ...umrahDetails,

          components,
        },
      };
    });
  };

  const addUmrahComponent = (itemIndex, type = 'service', city = '') => {
    const component = createEmptyUmrahComponent(type);
    if (city) {
      component.hotelPricing.city = city;
      component.hotelPricing.presetCity = city;
      component.label = t('travel.ops.' + city);
    }
    if (type === 'air_ticket') void ensureReferencesLoaded(['airlines', 'airports']);
    updateItem(itemIndex, (item) => {
      const details = item.umrahDetails || {};
      const components = details.components || [];
      const previousHotel = [...components].reverse().find((entry) => entry.componentType === 'hotel');
      const newComponent = type === 'hotel' ? {
        ...component,
        hotelPricing: { ...component.hotelPricing, checkIn: stayCalendarDate(previousHotel?.hotelPricing?.checkOut) },
      } : component;
      return { ...item, umrahDetails: { ...details,
        packageMode: details.packageMode || 'custom_component_package',
        components: [...components, newComponent],
      } };
    });
  };

  const removeUmrahComponent = async (itemIndex, componentKey) => {
    if (!(await confirmTravel(t('travel.ops.confirmRemoveComponent')))) return;
    updateItem(itemIndex, (item) => ({
      ...item,

      umrahDetails: {
        ...(item.umrahDetails || {}),

        components: (item.umrahDetails?.components || []).filter(
          (entry) => (entry.uiKey || entry._id) !== componentKey
        ),
      },
    }));
  };

  const moveUmrahComponent = (itemIndex, componentKey, offset) => {
    if (formState.accountingPosted) return;
    updateItem(itemIndex, (item) => {
      const components = [...(item.umrahDetails?.components || [])];
      const from = components.findIndex((entry) => (entry.uiKey || entry._id) === componentKey);
      const to = from + offset;
      if (from < 0 || to < 0 || to >= components.length) return item;
      [components[from], components[to]] = [components[to], components[from]];
      return { ...item, umrahDetails: { ...item.umrahDetails, components } };
    });
  };

  const revealNewEntry = (id, focusSelector) => {
    requestAnimationFrame(() => {
      const entry = document.getElementById(id);
      if (!entry) return;
      const target = focusSelector ? entry.querySelector(focusSelector) : entry;
      target?.focus({ preventScroll: true });
      entry.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  };

  const addBookingItem = (itemType = 'service') => {
    if (!canAppendBookingEntries) return;
    const index = formState.bookingItems.length;
    setFormState((current) => ({
      ...current,
      serviceType: 'mixed',
      bookingItems: [...(current.bookingItems || []), createEmptyBookingItem(itemType)],
    }));
    revealNewEntry(`travel-booking-item-${index}`, '[data-booking-item-type]');
  };

  const addVoucherTransportItem = (itemIndex) => {
    if (accountingLocked) return;
    const key = window.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
    setFormState((current) => {
      const item = current.bookingItems[itemIndex];
      if (item?.itemType !== 'umrah_package') return current;
      const voucherItineraryKey = item.umrahDetails?.voucherItineraryKey || key;
      const items = [...current.bookingItems];
      items[itemIndex] = { ...item, umrahDetails: { ...item.umrahDetails, voucherItineraryKey } };
      const transport = createEmptyBookingItem('transport');
      items.push({ ...transport, transportDetails: { ...transport.transportDetails, voucherItineraryKey } });
      return { ...current, serviceType: 'mixed', bookingItems: items };
    });
  };

  const addAnotherHotel = () => {
    const newIndex = (formState.bookingItems || []).length;
    setFormState((current) => appendHotelBookingItem(current, createEmptyBookingItem));
    setExpandedItems((current) => ({ ...current, [newIndex]: true }));
    void ensureReferencesLoaded(['hotels', 'cities']);
    window.setTimeout(() => {
      document.getElementById(`travel-booking-item-${newIndex}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 80);
  };

  const removeBookingItem = (index) => {
    setFormState((current) => {
      if ((current.bookingItems || []).length <= 1) {
        return current;
      }

      const bookingItems = current.bookingItems.filter((_, itemIndex) => itemIndex !== index);

      return {
        ...current,

        serviceType:
          bookingItems.length === 1 ? bookingItems[0]?.itemType || current.serviceType : 'mixed',

        bookingItems,
      };
    });
  };

  const updateItemVendorCounterparty = (itemIndex, value, record) => {
    const selection = getCounterpartySelection(value, record, 'vendor');

    updateItem(itemIndex, (item) => applyVendorCounterpartyToItem(item, selection));
  };

  const updateUmrahComponentVendorCounterparty = (itemIndex, componentIndex, value, record, componentKey) => {
    const selection = getCounterpartySelection(value, record, 'vendor');

    setFormState((current) => {
      const bookingItems = [...(current.bookingItems || [])];
      const item = bookingItems[itemIndex];

      if (!item) {
        return current;
      }

      const components = [...(item.umrahDetails?.components || [])];
      if (componentKey) componentIndex = components.findIndex((entry) => (entry.uiKey || entry._id) === componentKey);

      if (!components[componentIndex]) {
        return current;
      }

      components[componentIndex] = applyVendorCounterpartyToItem(
        components[componentIndex],
        selection
      );

      bookingItems[itemIndex] = {
        ...item,
        umrahDetails: {
          ...(item.umrahDetails || {}),
          components,
        },
      };

      return {
        ...current,
        bookingItems,
      };
    });
  };

  const addItemTravelerOccurrence = (
    itemIndex,
    travelerId,
    travelerRecord = null,
    { skipIfPresent = false, expectedCustomerId = '' } = {}
  ) => {
    setFormState((current) => {
      if (
        expectedCustomerId &&
        (current.customerType !== 'customer' ||
          String(getRecordId(current.customerId)) !== String(expectedCustomerId))
      ) {
        return current;
      }

      const bookingItems = [...(current.bookingItems || [])];
      const item = bookingItems[itemIndex];
      if (!item) return current;
      const traveler = travelerRecord || activeTravelers.find(
        (record) => String(record._id) === String(travelerId)
      );
      const passengerName = traveler?.fullName || traveler?.name || '';

      const rootTravelers = (current.travelers || []).some(
        (idValue) => String(idValue) === String(travelerId)
      )
        ? current.travelers
        : [...(current.travelers || []), travelerId];

      if (skipIfPresent && itemContainsTraveler(item, travelerId)) {
        return rootTravelers === current.travelers
          ? current
          : { ...current, travelers: rootTravelers };
      }

      bookingItems[itemIndex] = appendTravelerOccurrence(
        item,
        travelerId,
        (id) => ({ ...createEmptyTicketPassenger('adult'), travelerId: id, passengerName }),
        (id) => ({
          ...createEmptyVisaTraveler('adult'),
          travelerId: id,
          passengerName,
          passportNumber: traveler?.passportNumber || '',
        })
      );

      return {
        ...current,
        travelers: rootTravelers,
        bookingItems,
      };
    });
  };

  const requestAddItemTraveler = (itemIndex, travelerId, travelerRecord = null) => {
    const item = formState.bookingItems?.[itemIndex];
    if (!item || !travelerId) return;
    const decision = getTravelerAddDecision(item.travelerIds, travelerId);

    if (!decision.duplicate) {
      addItemTravelerOccurrence(itemIndex, travelerId, travelerRecord);
      return;
    }

    const traveler = travelerRecord || activeTravelers.find(
      (record) => String(record._id) === String(travelerId)
    );
    setDuplicateTravelerPrompt({
      itemIndex,
      travelerId,
      travelerRecord: traveler || null,
      travelerName: traveler ? getTravelerLabel(traveler) : String(travelerId),
    });
  };

  const removeItemTravelerOccurrence = (itemIndex, absoluteIndex) => {
    setFormState((current) => {
      const bookingItems = [...(current.bookingItems || [])];
      if (!bookingItems[itemIndex]) return current;
      const item = bookingItems[itemIndex];
      const leaderId = getRecordId(item.umrahDetails?.groupLeaderId);
      const next = removeTravelerOccurrence(item, absoluteIndex);
      const removedLeader = Boolean(leaderId && !itemContainsTraveler(next, leaderId));
      bookingItems[itemIndex] = removedLeader ? { ...next, umrahDetails: { ...next.umrahDetails, groupLeaderId: '' } } : next;
      const travelers = removedLeader && !bookingItems.some((entry) => itemContainsTraveler(entry, leaderId))
        ? (current.travelers || []).filter((entry) => getRecordId(entry) !== leaderId) : current.travelers;
      return { ...current, bookingItems, travelers };
    });
  };

  const selectVoucherLeader = (itemIndex, travelerId, traveler) => {
    if (accountingLocked) return;
    if (travelerId) addItemTravelerOccurrence(itemIndex, travelerId, traveler, { skipIfPresent: true });
    updateItemDetails(itemIndex, 'umrahDetails', 'groupLeaderId', travelerId);
  };

  const assignCustomerTravelerToItem = (itemIndex, customerId, traveler) => {
    if (!traveler?._id) return;

    setTravelers((current) => upsertRecord(current, traveler));
    setResolvedCustomerTravelerIds((current) => ({
      ...current,
      [String(customerId)]: traveler._id,
    }));
    addItemTravelerOccurrence(itemIndex, traveler._id, traveler, {
      skipIfPresent: true,
      expectedCustomerId: customerId,
    });
  };

  const handleEnsureCustomerTraveler = async (itemIndex) => {
    if (
      accountingLocked ||
      !canUseCustomerAsTraveler(formState)
    ) {
      return;
    }

    const customerId = getRecordId(formState.customerId);
    const requestKey = `${itemIndex}:${customerId}`;
    const customerLockKey = String(customerId);
    if (customerTravelerLocksRef.current.has(customerLockKey)) return;

    const customer = activeCustomers.find(
      (record) => String(getRecordId(record)) === String(customerId)
    );
    if (!customer) {
      setFormError(t('travel.booking.customerTraveler.customerUnavailable'));
      return;
    }
    if (!String(customer.name || '').trim()) {
      setFormError(t('travel.booking.customerTraveler.customerNameRequired'));
      return;
    }

    customerTravelerLocksRef.current.add(customerLockKey);
    setCustomerTravelerBusy((current) => ({ ...current, [requestKey]: true }));
    setFormError('');

    try {
      const result = await resolveCustomerTraveler({
        customer,
        loadedTravelers: activeTravelers,
        fetchTravelers,
        createTraveler,
        canCreate: canManageTravelers,
      });

      if (result.status === 'forbidden') {
        setFormError(t('travel.booking.customerTraveler.createPermissionDenied'));
        return;
      }
      if (result.status === 'invalid-name') {
        setFormError(t('travel.booking.customerTraveler.customerNameRequired'));
        return;
      }
      if (result.status !== 'resolved' && result.status !== 'choose') {
        setFormError(t('travel.booking.customerTraveler.customerUnavailable'));
        return;
      }

      if (result.status === 'choose') {
        setTravelers((current) => mergeReferenceRecords(current, result.matches));
        setMatchingTravelersPrompt({
          itemIndex,
          customerId,
          customerName: String(customer.name || '').trim(),
          travelers: result.matches,
        });
        return;
      }

      assignCustomerTravelerToItem(itemIndex, customerId, result.traveler);
    } catch (error) {
      console.error('Customer traveler resolution failed:', error);
      setFormError(
        error?.response?.data?.message || t('travel.booking.customerTraveler.resolveFailed')
      );
    } finally {
      customerTravelerLocksRef.current.delete(customerLockKey);
      setCustomerTravelerBusy((current) => ({ ...current, [requestKey]: false }));
    }
  };

  const getCustomerTravelerSelection = (item = {}) => {
    if (!canUseCustomerAsTraveler(formState)) return '';

    const customerId = getRecordId(formState.customerId);
    if (!customerId) return '';

    return getSelectedCustomerTravelerId({
      item,
      customerId,
      resolvedTravelerId: resolvedCustomerTravelerIds[String(customerId)],
      travelers: activeTravelers,
    });
  };

  const selectServiceForItem = (itemIndex, service) => {
    updateItem(itemIndex, (item) => applyServiceDefaults(item, service));
  };

  const toggleItemDetails = (index) => {
    if (!expandedItems[index]) {
      const item = formState.bookingItems?.[index];
      const keys = ['travelers', ...getBookingOptionalReferenceKeys({ bookingItems: [item] })];

      void ensureReferencesLoaded(keys);
    }

    setExpandedItems((current) => ({
      ...current,
      [index]: !current[index],
    }));
  };

  const openModal = (type, mode = 'quick', context = {}) => {
    const defaults = {
      airline: { ...emptyAirlineForm, name: context.query || '' },
      airport: { ...emptyAirportForm, name: context.query || '' },
      customer:
        { ...emptyCustomerForm, name: context.query || '' },

      traveler: { ...emptyTravelerForm, fullName: context.query || '' },

      service:
        mode === 'details'
          ? {
              ...emptyServiceForm,
              name: context.query || '',
              categoryId: categories[0]?._id || '',
            }
          : createEmptyQuickServiceForm(categories[0]?._id || ''),

      category:
        mode === 'details'
          ? {
              ...emptyCategoryForm,
              name: context.query || '',
            }
          : {
              ...emptyQuickCategoryForm,
              name: context.query || '',
            },

      hotel:
        mode === 'details'
          ? {
              ...emptyHotelForm,
              name: context.query || '',
              city: context.city || '',
            }
          : {
              ...emptyQuickHotel,
              name: context.query || '',
              city: context.city || '',
            },

      vendor:
        { ...emptyVendorForm, name: context.query || '' },
    };

    setModal({
      type,
      mode,
      context,
    });

    setModalValues(defaults[type] || {});

    setModalError('');
  };

  const closeModal = () => {
    setModal(null);
    setModalValues({});
    setModalError('');
  };

  const handleModalChange = (name, value) => {
    setModalValues((current) => ({
      ...current,
      [name]: value,
    }));
  };

  const assignCreatedRecord = (type, record, context = modal?.context || {}) => {
    if (!record?._id) {
      return;
    }

    const itemIndex = context.itemIndex;

    const componentIndex = context.componentIndex;
    const rowIndex = context.rowIndex;
    const sectorIndex = context.sectorIndex;
    const sectorRowIndex = context.sectorRowIndex;

    if (type === 'customer') {
      setCustomers((current) => upsertRecord(current, record));

      setFormState((current) => ({
        ...current,
        customerType: 'customer',
        customerId: record._id,
        customerPartyId: '',
      }));
    }

    if (type === 'traveler') {
      setTravelers((current) => upsertRecord(current, record));
      if (Number.isInteger(itemIndex)) {
        if (context.voucherLeader) selectVoucherLeader(itemIndex, record._id, record);
        else requestAddItemTraveler(itemIndex, record._id, record);
      }
    }

    if (type === 'service') {
      setServices((current) => upsertRecord(current, record));

      if (Number.isInteger(itemIndex) && Number.isInteger(rowIndex)) {
        updatePaxRowVendorCounterparty(
          itemIndex,
          rowIndex,
          `vendor:${record._id}`,
          buildCounterpartyOption(record, 'vendor')
        );
      } else if (Number.isInteger(itemIndex) && Number.isInteger(componentIndex)) {
        updateUmrahComponent(itemIndex, componentIndex, 'serviceId', record._id);
      } else if (Number.isInteger(itemIndex)) {
        selectServiceForItem(itemIndex, record);
      }
    }

    if (type === 'hotel') {
      setHotels((current) => upsertRecord(current, record));

      if (Number.isInteger(itemIndex) && context.stayId) {
        updatePackageHotelStay(itemIndex, context.stayId, { hotelId: record._id, hotelName: record.name || '' });
      } else if (Number.isInteger(itemIndex) && Number.isInteger(componentIndex)) {
        updateUmrahComponent(itemIndex, componentIndex, 'hotelId', record._id, context.componentKey);
        updateUmrahComponent(itemIndex, componentIndex, 'hotelName', record.name || '', context.componentKey);
      } else if (Number.isInteger(itemIndex)) {
        if (!context.group || context.group === 'hotelDetails') {
          selectHotelForItem(itemIndex, record);
        } else {
          updateItemDetails(
            itemIndex,
            context.group,
            context.field || 'hotelId',
            record._id
          );
        }
      }
    }

    if (type === 'vendor') {
      setVendors((current) => upsertRecord(current, record));

      if (
        Number.isInteger(itemIndex) &&
        Number.isInteger(sectorIndex) &&
        Number.isInteger(sectorRowIndex)
      ) {
        updateMultiCityRowVendor(
          itemIndex,
          sectorIndex,
          sectorRowIndex,
          `vendor:${record._id}`,
          buildCounterpartyOption(record, 'vendor')
        );
      } else if (Number.isInteger(itemIndex) && Number.isInteger(sectorIndex)) {
        updateMultiCitySectorVendor(
          itemIndex,
          sectorIndex,
          `vendor:${record._id}`,
          buildCounterpartyOption(record, 'vendor')
        );
      } else if (Number.isInteger(itemIndex) && Number.isInteger(rowIndex)) {
        updatePaxRowVendorCounterparty(
          itemIndex,
          rowIndex,
          `vendor:${record._id}`,
          buildCounterpartyOption(record, 'vendor')
        );
      } else if (Number.isInteger(itemIndex) && Number.isInteger(componentIndex)) {
        updateUmrahComponentVendorCounterparty(
          itemIndex,
          componentIndex,
          `vendor:${record._id}`,
          buildCounterpartyOption(record, 'vendor'),
          context.componentKey
        );
      } else if (Number.isInteger(itemIndex)) {
        updateItemVendorCounterparty(
          itemIndex,
          `vendor:${record._id}`,
          buildCounterpartyOption(record, 'vendor')
        );
      }
    }

    if (type === 'category') {
      setCategories((current) => upsertRecord(current, record));

      setModalValues((current) => ({
        ...current,
        categoryId: record._id,
      }));
    }
  };

  const quickAddRecord = async (type, query, context = {}) => {
    const name = String(query || '').trim();
    if (!name) return null;

    const lockKey = `${type}:${JSON.stringify(context)}:${name.toLowerCase()}`;
    if (quickAddLocksRef.current.has(lockKey)) return null;

    quickAddLocksRef.current.add(lockKey);
    setFormError('');

    try {
      let saved;

      if (type === 'customer') {
        saved = await createBookingCustomerQuick({
          query: name,
          customers,
          createCustomer: createTravelCustomer,
          fetchCustomers: async (...args) => {
            const refreshed = await fetchTravelCustomers(...args);
            setCustomers(Array.isArray(refreshed) ? refreshed : []);
            return refreshed;
          },
        });
        if (!saved) throw new Error(t('travel.booking.alerts.customerDuplicate'));
      } else if (type === 'traveler') {
        saved = await createBookingTravelerQuick({ query: name, createTraveler });
      } else if (type === 'vendor') {
        saved = await createBookingVendorQuick({ query: name, createVendor: createTravelVendor });
      } else {
        return null;
      }

      assignCreatedRecord(type, saved, context);
      return saved;
    } catch (error) {
      console.error(`Travel invoice ${type} quick add failed:`, error);
      setFormError(error?.response?.data?.message || error.message || t('travel.alerts.quickAddFailed'));
      throw error;
    } finally {
      quickAddLocksRef.current.delete(lockKey);
    }
  };

  const quickAddHotelVendor = async (query) => {
    const saved = await quickAddRecord('vendor', query);
    if (saved?._id) {
      setModalValues((current) => ({ ...current, vendorId: saved._id }));
    }
    return saved;
  };

  const openHotelVendorDetails = (query) => {
    hotelModalDraftRef.current = { modal, values: modalValues };
    openModal('vendor', 'details', { query, parentHotel: true });
  };

  const submitModal = async (event) => {
    event.preventDefault();

    if (!modal || modalSaving) {
      return;
    }

    const addingAirline = modal.type === 'airline';
    const addingAirport = modal.type === 'airport';
    if ((addingAirline || addingAirport) &&
        (accountingLocked || (addingAirline ? !canManageAirlines : !canManageAirports))) return;

    try {
      setModalSaving(true);
      setModalError('');

      let saved = null;

      if (addingAirline || addingAirport) {
        saved = addingAirline
          ? await createTravelAirline(buildAirlinePayload(modalValues))
          : await createTravelAirport(buildAirportPayload(modalValues));
        if (!saved?._id) {
          setModalError(t('travel.alerts.saveFailed'));
          return;
        }
        const setRecords = addingAirline ? setAirlines : setAirports;
        setRecords((current) => upsertRecord(current, saved));
        modal.context.onSelect(saved);
        closeModal();
        return;
      }

      if (modal.type === 'customer') {
        saved = await createTravelCustomer({
          ...buildCustomerOpeningPayload(modalValues),
          moduleScope: modalValues.moduleScope || 'travel',
        });

        if (saved?.duplicate) {
          setModalError(t('travel.booking.alerts.customerDuplicate'));
          return;
        }
      }

      if (modal.type === 'traveler') {
        saved = await createTraveler(cleanTravelerPayload(modalValues));
      }

      if (modal.type === 'service') {
        if (!modalValues.categoryId) {
          setModalError(t('travel.alerts.categoryRequired'));
          return;
        }

        saved = await createTravelService(modalValues);
      }

      if (modal.type === 'category') {
        saved = await createTravelServiceCategory(modalValues);
      }

      if (modal.type === 'hotel') {
        saved = await createTravelHotel(modalValues);
      }

      if (modal.type === 'vendor') {
        saved = await createTravelVendor(buildVendorOpeningPayload(modalValues));
      }

      if (modal.type === 'vendor' && modal.context?.parentHotel && hotelModalDraftRef.current) {
        setVendors((current) => upsertRecord(current, saved));
        const parent = hotelModalDraftRef.current;
        hotelModalDraftRef.current = null;
        setModal(parent.modal);
        setModalValues({ ...parent.values, vendorId: saved._id });
        setModalError('');
        return;
      }

      assignCreatedRecord(modal.type, saved, modal.context);

      closeModal();
    } catch (error) {
      console.error('Travel invoice modal save failed:', error);

      setModalError(error?.response?.data?.message || t('travel.alerts.quickAddFailed'));
    } finally {
      setModalSaving(false);
    }
  };

  const handleAttachmentChange = (event) => {
    const files = Array.from(event.target.files || []);

    if (!files.length) {
      return;
    }

    setFormState((current) => ({
      ...current,

      attachments: [...(current.attachments || []), ...files].slice(0, MAX_ATTACHMENTS),
    }));

    event.target.value = '';
  };

  const removeAttachment = (index) => {
    setFormState((current) => ({
      ...current,

      attachments: (current.attachments || []).filter(
        (_, attachmentIndex) => attachmentIndex !== index
      ),
    }));
  };

  const handleClearDraft = async () => {
    if (!(await confirmTravel(t('travel.booking.actions.clearDraftConfirm')))) {
      return;
    }

    clearDraft();

    setFormState({
      ...createInitialBookingForm('air_ticket'),
      currencyRateSnapshot: captureCurrencyRateSnapshot(currencySettings),
    });

    setExpandedItems({});
    setFormError('');
  };

  const validateBooking = (status) => {
    const isConfirming = ['confirmed', 'processing', 'completed'].includes(status);
    if (!formState.customerId && !formState.customerPartyId) {
      return 'Customer is required.';
    }

    if (
      numberValue(formState.additionalCharges) > 0 &&
      String(formState.additionalChargesNotes || '').trim().length < 3
    ) {
      return t('travel.booking.validation.additionalChargesNotes');
    }

    if (!Array.isArray(formState.bookingItems) || formState.bookingItems.length === 0) {
      return 'At least one invoice item is required.';
    }

    if (['quotation', 'confirmed', 'processing', 'completed'].includes(status)) {
      const missingRate = findMissingConversionRate(formState, currencySettings);
      if (missingRate) {
        const label = missingRate.side === 'cost' ? 'Cost' : 'Sale';
        return `${label} conversion rate for ${missingRate.currency} is not configured.`;
      }
    }

    for (let index = 0; index < formState.bookingItems.length; index += 1) {
      const item = formState.bookingItems[index];

      const stays = item.itemType === 'hotel' ? [item.hotelDetails] : [];
      if (item.itemType === 'umrah_package') {
        const details = item.umrahDetails || {};
        if (details.packageMode === 'custom_component_package') {
          (details.components || []).forEach(row => {
            if (row.componentType === 'hotel') stays.push(row.hotelPricing);
          });
        } else {
          ['makkah', 'madinah'].forEach(city => stays.push({
            checkIn: details[city + 'CheckIn'], checkOut: details[city + 'CheckOut'],
          }));
        }
      }
      if (stays.some(stay => stay?.checkIn && stay.checkOut && stay.checkOut <= stay.checkIn)) {
        return t('travel.ops.invalidStay');
      }

      const useComponents =
        item.itemType === 'umrah_package' &&
        item.umrahDetails?.packageMode === 'custom_component_package' &&
        Array.isArray(item.umrahDetails?.components) &&
        item.umrahDetails.components.length > 0;

      if (item.itemType === 'umrah_package' && item.umrahDetails?.packageMode === 'custom_component_package' && !useComponents) {
        return t('travel.ops.packageEmpty');
      }
      if (useComponents) {
        for (
          let componentIndex = 0;
          componentIndex < item.umrahDetails.components.length;
          componentIndex += 1
        ) {
          const component = item.umrahDetails.components[componentIndex];

          const componentTotals = calculateUmrahComponentSourceTotals(component);

          if (
            isConfirming &&
            numberValue(componentTotals.cost) > 0 &&
            !component.vendorId &&
            !component.vendorPartyId
          ) {
            return `Vendor is required in Umrah component ${componentIndex + 1}.`;
          }
        }

        continue;
      }

      const calculatedItemTotals = calculateBookingItemSourceTotals(item);
      const isMultiCityTicket =
        item.itemType === 'air_ticket' && item.ticketDetails?.journeyType === 'multi_city';

      if (isMultiCityTicket) {
        const sectors = Array.isArray(item.ticketDetails?.sectors)
          ? item.ticketDetails.sectors
          : [];
        const legacyOnly =
          sectors.length === 1 && sectors[0]?.legacyFallback === true && isEditMode;

        if (isConfirming && sectors.length < 2 && !legacyOnly) {
          return `At least two sectors are required in Multi-City item ${index + 1}.`;
        }

        for (let sectorIndex = 0; sectorIndex < sectors.length; sectorIndex += 1) {
          const sector = sectors[sectorIndex];
          if (legacyOnly && sector.legacyFallback === true) {
            continue;
          }
          const origin = sector.originAirportId || String(sector.origin || '').trim();
          const destination =
            sector.destinationAirportId || String(sector.destination || '').trim();

          if (isConfirming && !sector.airlineId && !String(sector.airline || '').trim()) {
            return `Airline is required in sector ${sectorIndex + 1}.`;
          }
          if (isConfirming && (!origin || !destination)) {
            return `Origin and destination are required in sector ${sectorIndex + 1}.`;
          }
          if (isConfirming && String(origin) === String(destination)) {
            return `Origin and destination must differ in sector ${sectorIndex + 1}.`;
          }
          if (isConfirming && !sector.departureDateTime) {
            return `Departure date and time are required in sector ${sectorIndex + 1}.`;
          }
          if ([sector.departureDateTime, sector.arrivalDateTime].some((value) => value && !Number.isFinite(Date.parse(value)))) {
            return t('travel.ops.invalidFlightDate') + ' ' + (sectorIndex + 1);
          }

          const sectorRows = Array.isArray(sector.paxPricing) ? sector.paxPricing : [];
          if (
            isConfirming &&
            sectorRows.reduce((sum, row) => sum + numberValue(row.count), 0) <= 0
          ) {
            return `At least one passenger is required in sector ${sectorIndex + 1}.`;
          }
          for (let rowIndex = 0; rowIndex < sectorRows.length; rowIndex += 1) {
            const row = sectorRows[rowIndex];
            if (
              isConfirming &&
              numberValue(row.count) > 0 &&
              numberValue(row.sellingPrice) <= 0
            ) {
              return `Selling Price is required in sector ${sectorIndex + 1}, row ${rowIndex + 1}.`;
            }
            if (
              isConfirming &&
              numberValue(row.count) > 0 &&
              numberValue(row.costPrice) > 0 &&
              !row.vendorId &&
              !row.vendorPartyId &&
              !sector.vendorId &&
              !sector.vendorPartyId
            ) {
              return `Vendor is required for every cost row in sector ${sectorIndex + 1}.`;
            }
          }
        }
      }

      if (
        (!isMultiCityTicket && ['air_ticket', 'visit_visa'].includes(item.itemType)) ||
        (item.itemType === 'umrah_package' &&
          item.umrahDetails?.packageMode !== 'custom_component_package')
      ) {
        const paxRows = Array.isArray(item.paxPricing) ? item.paxPricing : [];

        const totalPax = paxRows.reduce((sum, row) => sum + numberValue(row?.count), 0);

        if (totalPax <= 0) {
          return `At least one passenger is required in item ${index + 1}.`;
        }

        const invalidPaxRow = paxRows.find(
          (row) => numberValue(row?.count) > 0 && numberValue(row?.sellingPrice) <= 0
        );

        if (invalidPaxRow) {
          const label =
            invalidPaxRow.paxType === 'child'
              ? 'Child'
              : invalidPaxRow.paxType === 'infant'
                ? 'Infant'
                : 'Adult';

          return `${label} Selling Price is required in item ${index + 1}.`;
        }

        if (isConfirming && isRowVendorMode(item)) {
          const missingVendorRow = paxRows.find(
            (row) =>
              numberValue(row?.count) > 0 &&
              numberValue(row?.costPrice) > 0 &&
              !row?.vendorId &&
              !row?.vendorPartyId
          );

          if (missingVendorRow) {
            return `Every cost-bearing passenger row needs a vendor in item ${index + 1}.`;
          }
        }
      }

      if (
        isConfirming &&
        numberValue(calculatedItemTotals.cost) > 0 &&
        !isMultiCityTicket &&
        !isRowVendorMode(item) &&
        !item.vendorId &&
        !item.vendorPartyId
      ) {
        return `Vendor is required for cost in item ${index + 1}.`;
      }

      if (item.itemType === 'hotel') {
        const roomRows = Array.isArray(item.hotelDetails?.roomPricing)
          ? item.hotelDetails.roomPricing
          : [];

        if (roomRows.length === 0) {
          return `At least one room pricing row is required in Hotel item ${index + 1}.`;
        }

        if (numberValue(item.hotelDetails?.nights) <= 0) {
          return `Valid Check-in and Check-out dates are required in Hotel item ${index + 1}.`;
        }

        const chargePerRoom = item.hotelDetails?.chargePerRoom === true;

        for (let roomIndex = 0; roomIndex < roomRows.length; roomIndex += 1) {
          const room = roomRows[roomIndex];

          if (numberValue(room?.sellingPrice) <= 0) {
            return `Selling Price is required in Hotel room ${roomIndex + 1}.`;
          }

          if (chargePerRoom && numberValue(room?.quantity) <= 0) {
            return `Rooms quantity is required in Hotel room ${roomIndex + 1}.`;
          }

          if (!chargePerRoom && numberValue(room?.occupancy) <= 0) {
            return `Persons/occupancy is required in Hotel room ${roomIndex + 1}.`;
          }
        }
      }

      if (
        ['transport', 'appointment', 'token', 'insurance', 'service', 'other'].includes(
          item.itemType
        )
      ) {
        if (numberValue(item.quantityPricing?.quantity) <= 0) {
          return `Quantity is required in item ${index + 1}.`;
        }

        if (numberValue(item.quantityPricing?.sellingPrice) <= 0) {
          return `Selling Price is required in item ${index + 1}.`;
        }
      }
    }

    for (const payment of customerPaymentRows) {
      const receivedAmount = numberValue(payment.receivedAmount);
      if (receivedAmount > 0 && (!payment.paymentType || !payment.accountId)) {
        return 'Payment type and account are required for each customer receipt.';
      }
    }

    for (const payment of effectiveVendorPayments) {
      const paidAmount = numberValue(payment.paidAmount);

      if (paidAmount > 0 && (!payment.paymentType || !payment.accountId)) {
        return 'Payment type and account are required for each vendor payment.';
      }
    }

    return '';
  };

  const buildPayload = (status) => {
    const attachments = formState.attachments || [];

    const newAttachments = attachments.filter(
      (attachment) => typeof File !== 'undefined' && attachment instanceof File
    );

    const keepAttachmentKeys = attachments
      .filter((attachment) => !(typeof File !== 'undefined' && attachment instanceof File))
      .map((attachment) => attachment?.key)
      .filter(Boolean);

    const source = {
      ...formState,

      attachments: undefined,
      keepAttachmentKeys: undefined,
      invoiceNumber: undefined,
      accountingPosted: undefined,
      accountingStatus: undefined,

      status,

      vendorPaidTotal: totals.vendorPaid,

      vendorPayments: effectiveVendorPayments,

      vendorPaymentAccountId: undefined,

      vendorPaymentType: undefined,

      serviceType:
        formState.bookingItems.length === 1
          ? formState.bookingItems[0]?.itemType || formState.serviceType
          : 'mixed',

      bookingItems: (formState.bookingItems || []).map((item) => {
        const rowModeActive = isRowVendorMode(item);

        return {
          ...item,
          ...(rowModeActive ? { vendorType: 'vendor', vendorId: '', vendorPartyId: '' } : {}),
          vendorPaidAmount: 0,
          estimatedVendorPaidBase: 0,
          paxPricing: (item.paxPricing || []).map((row) => {
            const payloadRow = { ...row };
            delete payloadRow.uiKey;
            return payloadRow;
          }),
          ticketDetails: {
            ...(item.ticketDetails || {}),
            sectors: (
              item.ticketDetails?.sectors?.length === 1 &&
              item.ticketDetails.sectors[0]?.legacyFallback === true
                ? []
                : item.ticketDetails?.sectors || []
            ).map((sector) => {
              const payloadSector = {
                ...sector,
                voucherSourceId: sector.voucherSourceId || sector._id || sector.uiKey,
                paxPricing: (sector.paxPricing || []).map((row) => {
                  const payloadRow = { ...row };
                  delete payloadRow.uiKey;
                  return payloadRow;
                }),
              };
              delete payloadSector.uiKey;
              delete payloadSector.legacyFallback;
              return payloadSector;
            }),
          },
          umrahDetails: {
            ...(item.umrahDetails || {}),
            ...(item.itemType === 'umrah_package' && {
              voucherMovements: getPackageVoucherMovements(item),
            }),
            ...(item.itemType === 'umrah_package' && item.umrahDetails?.packageMode !== 'custom_component_package' && {
              hotelStays: readUmrahHotelStays(item.umrahDetails, true).map((stay) => ({
                ...stay, hotelId: getRecordId(stay.hotelId),
              })),
            }),
            components: (item.umrahDetails?.components || []).map((component) => ({
              ...component,
              vendorPaidAmount: 0,
              estimatedVendorPaidBase: 0,
            })),
          },
          title: item.title || getDefaultServiceTitle(item),
          travelerIds:
            item.travelerIds?.length || !['air_ticket', 'visit_visa'].includes(item.itemType)
              ? item.travelerIds
              : formState.travelers,
        };
      }),
    };

    const payload = compactPayload(normalizeCustomerReceiptForPayload(source));
    for (const [itemIndex, item] of source.bookingItems.entries()) {
      if (item.itemType !== 'umrah_package' || item.umrahDetails?.packageMode === 'custom_component_package') continue;
      (item.umrahDetails?.hotelStays || []).forEach((stay, stayIndex) => {
        if (Array.isArray(stay.voucherRooms) && !stay.voucherRooms.length) {
          const savedStay = payload.bookingItems?.[itemIndex]?.umrahDetails?.hotelStays?.[stayIndex];
          if (savedStay) savedStay.voucherRooms = [];
        }
      });
    }

    payload.keepAttachmentKeys = keepAttachmentKeys;

    if (newAttachments.length) {
      payload.attachments = newAttachments;
    }

    return payload;
  };

  const closeReservedPrintWindow = (options = {}) => {
    const targetWindow = options?.targetWindow;
    if (targetWindow && !targetWindow.closed) {
      targetWindow.close();
    }
  };

  const performInvoiceDocumentAction = async (
    action,
    bookingId,
    bookingRecord = {},
    targetWindow = null
  ) => {
    if (!bookingId || !action || documentActionLockRef.current) return false;

    try {
      documentActionLockRef.current = true;
      setDocumentActionLoading(true);
      setFormError('');

      if (action === TRAVEL_DOCUMENT_ACTIONS.PRINT) {
        await openBackendPrintWindow({
          url: getTravelBookingPrintUrl(bookingId, invoicePriceMode),
          targetWindow,
        });
      } else {
        await downloadBackendPdf({
          url: getTravelBookingPdfUrl(bookingId, invoicePriceMode),
          fileName: getTravelInvoicePdfFileName({ ...bookingRecord, _id: bookingId }),
        });
      }

      return true;
    } catch (error) {
      closeReservedPrintWindow({ targetWindow });
      setFormError(
        error?.message ||
          (action === TRAVEL_DOCUMENT_ACTIONS.PRINT
            ? 'Unable to open the invoice print window.'
            : 'Unable to download the invoice PDF.')
      );
      return false;
    } finally {
      documentActionLockRef.current = false;
      setDocumentActionLoading(false);
    }
  };

  const hasUnsavedInvoiceChanges = Boolean(
    isEditMode &&
      lastSavedFingerprintRef.current &&
      createTravelBookingFormFingerprint(formState) !== lastSavedFingerprintRef.current
  );

  const getVoucherPreviewData = (kind) => ({
    ...(kind === 'general' ? { invoiceDate: formState.invoiceDate, notes: formState.notes } : {}),
    travelers: (formState.travelers || []).map(getRecordId).filter(Boolean),
    bookingItems: formState.bookingItems.map((item) => {
      const { itemType, vendorId, travelerIds, ticketDetails, transportDetails, umrahDetails, hotelDetails } = item;
      if (itemType !== 'umrah_package') {
        if (kind !== 'general') return { itemType, ...(itemType === 'transport' && { transportDetails }) };
        const { title, visaDetails, appointmentDetails, tokenDetails, insuranceDetails, quantityPricing, paxPricing } = item;
        return {
          itemType, title, serviceId: getRecordId(item.serviceId) || undefined,
          travelerIds: (travelerIds || []).map(getRecordId).filter(Boolean),
          ticketDetails, transportDetails, hotelDetails, visaDetails, appointmentDetails, tokenDetails, insuranceDetails,
          quantityPricing: quantityPricing ? { quantity: quantityPricing.quantity } : undefined,
          paxPricing: (paxPricing || []).map(({ paxType, count }) => ({ paxType, count })),
        };
      }
      const { packageMode, packageName, groupCode, groupLeaderId, departureDate, returnDate,
        voucherSettings, voucherItineraryKey, components } = umrahDetails || {};
      return {
        itemType, vendorId: getRecordId(vendorId) || undefined,
        travelerIds: (travelerIds || []).map(getRecordId).filter(Boolean),
        ticketDetails, transportDetails, hotelDetails,
        ...(kind === 'general' ? { visaDetails: item.visaDetails } : {}),
        umrahDetails: {
          packageMode, packageName, groupCode, groupLeaderId, departureDate, returnDate, voucherSettings, voucherItineraryKey,
          components: (components || []).map(({ componentType, operations, hotelId, hotelPricing, serviceId, label }) =>
            ({ componentType, operations, hotelId, hotelPricing, ...(kind === 'general' ? { serviceId, label } : {}) })),
          voucherMovements: getPackageVoucherMovements(item),
          ...(packageMode !== 'custom_component_package' && {
            hotelStays: readUmrahHotelStays(umrahDetails).map((stay) => ({
              ...stay, hotelId: getRecordId(stay.hotelId) || undefined,
            })),
          }),
        },
      };
    }),
  });

  const requestVoucherOutput = (type, kind) => {
    if (isEditMode && isVoucherEligible(formState.status) && !hasUnsavedInvoiceChanges) {
      return performVoucherOutput({ bookingId: id, type, kind });
    }
    setVoucherPrompt({ type, kind });
    return undefined;
  };

  const handleVoucherChoice = async (saveChanges) => {
    if (!voucherPrompt || saving || voucherOutputLoading) return;
    const { type, kind } = voucherPrompt;
    if (!saveChanges) {
      setVoucherPrompt(null);
      setVoucherOutputLoading(true);
      try {
        await performVoucherOutput({ bookingId: id, type, kind });
      } catch (error) {
        setFormError(error.message || t('travel.voucher.loadFailed'));
      } finally {
        setVoucherOutputLoading(false);
      }
      return;
    }
    let targetWindow = null;
    try {
      if (type === 'print') targetWindow = reserveBackendPrintWindow('voucher');
    } catch (error) {
      setFormError(error.message);
      return;
    }
    setVoucherPrompt(null);
    const status = isVoucherEligible(formState.status) ? formState.status : 'confirmed';
    void submitBooking(status, false, false, { voucherDocumentAction: type, voucherKind: kind, targetWindow });
  };

  const handleDocumentRequest = (action) => {
    if (saving || loading || documentActionLoading) return;

    if (isEditMode && !hasUnsavedInvoiceChanges) {
      void performInvoiceDocumentAction(action, id, formState);
      return;
    }

    setDocumentPrompt({ action });
    if (postedInvoiceEditing) {
      showWarning(t('travel.booking.feedback.repostWarning'));
    } else if (!canSaveDocumentVersion) {
      showWarning(t('travel.booking.feedback.savePermissionWarning'));
    }
  };

  const handleDocumentSaveChoice = (status) => {
    if (!documentPrompt || saving || documentActionLoading) return;

    let targetWindow = null;
    if (documentPrompt.action === TRAVEL_DOCUMENT_ACTIONS.PRINT) {
      try {
        targetWindow = reserveBackendPrintWindow();
      } catch (error) {
        setFormError(error?.message || 'Print window blocked');
        return;
      }
    }

    const options = {
      documentAction: documentPrompt.action,
      targetWindow,
    };
    setDocumentPrompt(null);
    void submitBooking(status, false, false, options);
  };

  const submitBooking = async (
    status,
    advanceConfirmed = false,
    repostConfirmed = false,
    options = {}
  ) => {
    pendingSubmitOptionsRef.current = options;

    if (isEditMode && !canEdit) {
      closeReservedPrintWindow(options);
      setFormError(t('travel.alerts.permissionDenied'));
      return;
    }

    if (!isEditMode && !canCreate) {
      closeReservedPrintWindow(options);
      setFormError(t('travel.alerts.permissionDenied'));
      return;
    }

    const validationError = validateBooking(status);

    if (validationError) {
      closeReservedPrintWindow(options);
      setFormError(validationError);
      return;
    }

    if (
      !advanceConfirmed &&
      ['confirmed', 'processing', 'completed'].includes(status) &&
      advanceWarnings.length > 0
    ) {
      setAdvanceConfirmationStatus(status);
      return;
    }

    if (postedInvoiceEditing && !repostConfirmed) {
      setRepostConfirmation({ status, advanceConfirmed });
      return;
    }

    if (bookingSubmitLockRef.current) {
      closeReservedPrintWindow(options);
      return;
    }

    try {
      bookingSubmitLockRef.current = true;
      setSaving(true);
      setFormError('');

      const payload = buildPayload(status);

      if (postedInvoiceEditing) {
        payload.repostAccounting = true;
        payload.expectedUpdatedAt = formState.updatedAt;
      }

      const saved = isEditMode
        ? await updateTravelBooking(id, payload)
        : await createTravelBooking(payload);

      clearDraft();
      lastSavedFingerprintRef.current = createTravelBookingFormFingerprint(formState);

      if (options.documentAction) {
        await performInvoiceDocumentAction(
          options.documentAction,
          saved._id,
          saved,
          options.targetWindow
        );
        navigate(accountReturnPath || `/travel/bookings/${saved._id}/edit`, { replace: !isEditMode });
      } else if (options.voucherDocumentAction) {
        try {
          await performVoucherOutput({ bookingId: saved._id, type: options.voucherDocumentAction, kind: options.voucherKind, targetWindow: options.targetWindow });
        } catch (error) {
          showWarning(error.message || t('travel.voucher.loadFailed'));
        }
        navigate(accountReturnPath || `/travel/bookings/${saved._id}`);
      } else {
        navigate(accountReturnPath || `/travel/bookings/${saved._id}`);
      }

      pendingSubmitOptionsRef.current = null;
      return saved;
    } catch (error) {
      closeReservedPrintWindow(options);
      console.error('Travel invoice save failed:', error);

      setFormError(error?.response?.data?.message || t('travel.booking.alerts.saveFailed'));
    } finally {
      bookingSubmitLockRef.current = false;
      setSaving(false);
    }
  };

  const confirmExtraPaymentAndSave = () => {
    if (extraPaymentConfirmationRef.current || !advanceConfirmationStatus) return;
    extraPaymentConfirmationRef.current = true;
    const status = advanceConfirmationStatus;
    setAdvanceConfirmationStatus('');
    const options = pendingSubmitOptionsRef.current || {};
    void submitBooking(status, true, false, options).finally(() => {
      extraPaymentConfirmationRef.current = false;
    });
  };

  const renderTravelerPicker = (item, index) => {
    const customerId = canUseCustomerAsTraveler(formState)
      ? getRecordId(formState.customerId)
      : '';
    const lockKey = customerId ? `${index}:${customerId}` : '';
    const customerTravelerSelected = Boolean(getCustomerTravelerSelection(item));
    const resolvingCustomerTraveler = Boolean(lockKey && customerTravelerBusy[lockKey]);

    return (
    <div className="space-y-2 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-extrabold text-slate-500">
          {t('travel.booking.fields.itemTravelers')}
        </span>

        {customerId && (
          <label className={`inline-flex items-center gap-2 text-xs font-bold ${accountingLocked ? 'cursor-not-allowed text-slate-400' : 'cursor-pointer text-slate-600'}`}>
            <input
              type="checkbox"
              checked={customerTravelerSelected}
              disabled={accountingLocked || resolvingCustomerTraveler}
              onChange={(event) => {
                if (event.target.checked && !customerTravelerSelected) {
                  void handleEnsureCustomerTraveler(index);
                }
              }}
              className="h-4 w-4 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500 disabled:cursor-not-allowed"
            />
            <span>{t('travel.booking.customerTraveler.sameCustomer')}</span>
            {resolvingCustomerTraveler && (
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-cyan-200 border-t-cyan-600" aria-label={t('travel.booking.customerTraveler.resolving')} />
            )}
          </label>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {buildTravelerOccurrences(item.travelerIds || []).map((occurrence) => {
          const { travelerId, absoluteIndex } = occurrence;
          const traveler = activeTravelers.find(
            (record) => String(record._id) === String(travelerId)
          );

          return (
            <button
              type="button"
              key={occurrence.key}
              disabled={accountingLocked}
              onClick={() => removeItemTravelerOccurrence(index, absoluteIndex)}
              className="inline-flex items-center gap-2 rounded-full border border-cyan-100 bg-gradient-to-r from-cyan-50 to-sky-50 px-3 py-1 text-xs font-bold text-cyan-800 transition hover:shadow-sm disabled:opacity-70"
            >
              {traveler ? getTravelerLabel(traveler) : travelerId}
              {occurrence.occurrence > 0 ? ` · ${occurrence.occurrence + 1}` : ''}

              {!accountingLocked && <FaTimes aria-hidden="true" className="text-[10px]" />}
            </button>
          );
        })}
      </div>

      {!accountingLocked && (
        <TravelCompactAutocomplete
          value=""
          records={activeTravelers}
          getLabel={getTravelerLabel}
          getMeta={getTravelerMeta}
          placeholderKey="travel.booking.placeholders.selectTraveler"
          onChange={(value, record) => value && requestAddItemTraveler(index, value, record)}
          onQuickAdd={
            canManageTravelers
              ? (query) =>
                  quickAddRecord('traveler', query, {
                    query,
                    itemIndex: index,
                  })
              : null
          }
          onAddDetails={
            canManageTravelers
              ? (query) =>
                  openModal('traveler', 'details', {
                    query,
                    itemIndex: index,
                  })
              : null
          }
        />
      )}
    </div>
    );
  };

  const renderUmrahComponents = (item, itemIndex) => {
    const details = item.umrahDetails || {};

    if (details.packageMode !== 'custom_component_package') {
      return null;
    }

    const components = details.components || [];

    const renderComponentPaxPricing = (component, componentIndex) => {
      const rows = Array.isArray(component.paxPricing) ? component.paxPricing : [];

      const adultRow =
        rows.find((row) => row?.paxType === 'adult') || createEmptyPaxPricingRow('adult');

      const childRow = rows.find((row) => row?.paxType === 'child');

      const infantRow = rows.find((row) => row?.paxType === 'infant');

      const renderRow = (row, paxType) => {
        const label = paxType === 'child' ? 'Child' : paxType === 'infant' ? 'Infant' : 'Adult';

        return (
          <div
            key={paxType}
            className="grid grid-cols-[80px_80px_minmax(120px,1fr)_minmax(120px,1fr)_40px] items-end gap-2 rounded-lg border border-slate-200 bg-white p-2"
          >
            <div className="pb-2">
              <span className="text-xs font-black text-slate-700">{label}</span>
            </div>

            <label>
              <FieldLabel>{t('travel.ops.systemQty')}</FieldLabel>

              <input
                type="number"
                min="0"
                step="1"
                value={row?.count ?? ''}
                disabled={accountingLocked}
                onChange={(event) =>
                  updateUmrahComponentPaxRow(
                    itemIndex,
                    componentIndex,
                    paxType,
                    'count',
                    event.target.value
                  )
                }
                className={fieldClass}
              />
            </label>

            <MoneyField
              labelKey="travel.booking.fields.costPrice"
              value={row?.costPrice}
              disabled={accountingLocked}
              currency={component.costCurrency}
              side="cost"
              baseCurrency={baseCurrency}
              onRateClick={openCurrencyRateModal}
              onChange={(value) =>
                updateUmrahComponentPaxRow(itemIndex, componentIndex, paxType, 'costPrice', value)
              }
            />

            <MoneyField
              labelKey="travel.booking.fields.sellingPrice"
              value={row?.sellingPrice}
              disabled={accountingLocked}
              currency={component.sellingCurrency}
              side="sale"
              baseCurrency={baseCurrency}
              onRateClick={openCurrencyRateModal}
              onChange={(value) =>
                updateUmrahComponentPaxRow(
                  itemIndex,
                  componentIndex,
                  paxType,
                  'sellingPrice',
                  value
                )
              }
            />

            <div className="flex h-10 items-center justify-center">
              {!accountingLocked && paxType !== 'adult' && (
                <button
                  type="button"
                  onClick={() => removeUmrahComponentPaxRow(itemIndex, componentIndex, paxType)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600"
                >
                  <FaTrash aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        );
      };

      return (
        <div className="mt-2 overflow-x-auto rounded-lg border border-cyan-100 bg-cyan-50/40 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-black text-slate-800">{t('travel.ops.paxRates')}</p>

            {!accountingLocked && (
              <div className="flex gap-2">
                {!childRow && (
                  <button
                    type="button"
                    onClick={() => addUmrahComponentPaxRow(itemIndex, componentIndex, 'child')}
                    className="rounded-lg border border-violet-200 bg-white px-2 py-1 text-xs font-bold text-violet-700"
                  >
                    + Child
                  </button>
                )}

                {!infantRow && (
                  <button
                    type="button"
                    onClick={() => addUmrahComponentPaxRow(itemIndex, componentIndex, 'infant')}
                    className="rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs font-bold text-amber-700"
                  >
                    + Infant
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <div className="min-w-[600px] space-y-2">
              {renderRow(adultRow, 'adult')}

              {childRow && renderRow(childRow, 'child')}

              {infantRow && renderRow(infantRow, 'infant')}
            </div>
          </div>
        </div>
      );
    };

    const renderComponentQuantityPricing = (component, componentIndex) => {
      const pricing = component.quantityPricing || {
        quantity: 1,
        unitLabel: 'Quantity',
        costPrice: '',
        sellingPrice: '',
      };

      return (
        <div className="mt-2 grid grid-cols-1 gap-3 rounded-lg border border-emerald-100 bg-emerald-50/30 p-3 sm:grid-cols-3">
          <label>
            <FieldLabel>{pricing.unitLabel || 'Quantity'}</FieldLabel>

            <input
              type="number"
              min="0"
              step="1"
              value={pricing.quantity ?? ''}
              disabled={accountingLocked}
              onChange={(event) =>
                updateUmrahQuantityPricing(
                  itemIndex,
                  componentIndex,
                  'quantity',
                  event.target.value
                )
              }
              className={fieldClass}
            />
          </label>

          <MoneyField
            labelKey="travel.booking.fields.costPrice"
            value={pricing.costPrice}
            disabled={accountingLocked}
            currency={component.costCurrency}
            side="cost"
            baseCurrency={baseCurrency}
            onRateClick={openCurrencyRateModal}
            onChange={(value) =>
              updateUmrahQuantityPricing(itemIndex, componentIndex, 'costPrice', value)
            }
          />

          <MoneyField
            labelKey="travel.booking.fields.sellingPrice"
            value={pricing.sellingPrice}
            disabled={accountingLocked}
            currency={component.sellingCurrency}
            side="sale"
            baseCurrency={baseCurrency}
            onRateClick={openCurrencyRateModal}
            onChange={(value) =>
              updateUmrahQuantityPricing(itemIndex, componentIndex, 'sellingPrice', value)
            }
          />
        </div>
      );
    };

    const renderComponentHotelPricing = (component, componentIndex) => {
      const hotelPricing = component.hotelPricing || {
        nights: '',
        chargePerRoom: false,
        roomPricing: [],
      };

      const roomRows = Array.isArray(hotelPricing.roomPricing) ? hotelPricing.roomPricing : [];

      const chargePerRoom = hotelPricing.chargePerRoom === true;
      const showSavedBreakdown = hotelPricing.usesNightlyBreakdown === true;

      return (
        <div className="mt-2 overflow-x-auto rounded-lg border border-violet-100 bg-violet-50/30 p-2">
          {showSavedBreakdown && (
            <div className="mb-3 grid grid-cols-1 gap-2 rounded-lg border border-amber-100 bg-white p-2 text-xs font-bold text-slate-700 sm:grid-cols-4">
              <span>{t('travel.ops.nightsNormal')}: {hotelPricing.normalNights || 0}</span>
              <span>{t('travel.ops.nightsWeekend')}: {hotelPricing.weekendNights || 0}</span>
              <span>
                {t('travel.ops.normalPrice')}: {formatMoney(hotelPricing.normalRate, component.sellingCurrency)}
              </span>
              <span>
                {t('travel.ops.sumPrice')}: {formatMoney(hotelPricing.sellingSubtotal, component.sellingCurrency)}
              </span>
            </div>
          )}

          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">

            <label className="flex items-center">
              <span className="inline-flex h-10 w-full items-center gap-2 rounded-lg border border-violet-200 bg-white px-3">
                <input
                  type="checkbox"
                  checked={chargePerRoom}
                  disabled={accountingLocked}
                  onChange={(event) =>
                    updateUmrahHotelPricingField(
                      itemIndex,
                      componentIndex,
                      'chargePerRoom',
                      event.target.checked
                    )
                  }
                  className="h-4 w-4 accent-violet-600"
                />

                <span className="text-xs font-extrabold text-slate-700">{t('travel.ops.perRoom')}</span>
              </span>
            </label>

            {!accountingLocked && (
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => addUmrahHotelRoomRow(itemIndex, componentIndex)}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-violet-600 px-3 text-xs font-bold text-white"
                >
                  <FaPlus aria-hidden="true" />
                  {t('travel.ops.addCustomRoomType')}
                </button>
              </div>
            )}
          </div>

          <div className="space-y-2 overflow-x-auto">
            <div className="min-w-[720px] space-y-2">
              {roomRows.map((room, roomIndex) => {
                const customOccupancy = ['family', 'sharing', 'custom'].includes(room.roomType);

                return (
                  <div
                    key={roomIndex}
                    className="grid grid-cols-[132px_76px_76px_minmax(110px,1fr)_minmax(110px,1fr)_36px] items-end gap-2 rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <label>
                      <FieldLabel>{t('travel.ops.roomKind')}</FieldLabel>

                      <select
                        value={room.roomType || 'double'}
                        disabled={accountingLocked}
                        onChange={(event) =>
                          updateUmrahHotelRoomRow(
                            itemIndex,
                            componentIndex,
                            roomIndex,
                            'roomType',
                            event.target.value
                          )
                        }
                        className={selectClass}
                      >
                        {hotelRoomTypeOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label>
                      <FieldLabel>{t('travel.ops.perPerson')}</FieldLabel>

                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={room.occupancy ?? ''}
                        disabled={accountingLocked || chargePerRoom || !customOccupancy}
                        onChange={(event) =>
                          updateUmrahHotelRoomRow(
                            itemIndex,
                            componentIndex,
                            roomIndex,
                            'occupancy',
                            event.target.value
                          )
                        }
                        className={fieldClass}
                      />
                    </label>

                    <label>
                      <FieldLabel>{t('travel.ops.paxRooms')}</FieldLabel>

                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={room.quantity ?? ''}
                        disabled={accountingLocked || !chargePerRoom}
                        onChange={(event) =>
                          updateUmrahHotelRoomRow(
                            itemIndex,
                            componentIndex,
                            roomIndex,
                            'quantity',
                            event.target.value
                          )
                        }
                        className={fieldClass}
                      />
                    </label>

                    <MoneyField
                      labelKey="travel.booking.fields.costPrice"
                      value={room.costPrice}
                      disabled={accountingLocked}
                      currency={component.costCurrency}
                      side="cost"
                      baseCurrency={baseCurrency}
                      onRateClick={openCurrencyRateModal}
                      onChange={(value) =>
                        updateUmrahHotelRoomRow(
                          itemIndex,
                          componentIndex,
                          roomIndex,
                          'costPrice',
                          value
                        )
                      }
                    />

                    <MoneyField
                      labelKey="travel.booking.fields.sellingPrice"
                      value={room.sellingPrice}
                      disabled={accountingLocked}
                      currency={component.sellingCurrency}
                      side="sale"
                      baseCurrency={baseCurrency}
                      onRateClick={openCurrencyRateModal}
                      onChange={(value) =>
                        updateUmrahHotelRoomRow(
                          itemIndex,
                          componentIndex,
                          roomIndex,
                          'sellingPrice',
                          value
                        )
                      }
                    />

                    <div className="flex h-10 items-center justify-center">
                      {!accountingLocked && (
                        <button
                          type="button"
                          onClick={() =>
                            removeUmrahHotelRoomRow(itemIndex, componentIndex, roomIndex)
                          }
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600"
                        >
                          <FaTrash aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {room.roomType === 'custom' && (
                      <div className="col-span-full">
                        <TextField
                          labelKey="travel.booking.fields.roomType"
                          value={room.customRoomType}
                          disabled={accountingLocked}
                          onChange={(value) =>
                            updateUmrahHotelRoomRow(
                              itemIndex,
                              componentIndex,
                              roomIndex,
                              'customRoomType',
                              value
                            )
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      );
    };

    const renderOperations = (component, update) => {
      const data = component.operations || {};
      const edit = (key, value) => update({ [key]: value });
      if (component.componentType === 'air_ticket') {
        const roundTrip = data.journeyType === 'round_trip';
        return (
          <div className="mt-3 space-y-2">
            <label className="block max-w-56">
              <FieldLabel>{t('travel.ops.journey')}</FieldLabel>
              <select className={selectClass} value={data.journeyType || 'one_way'} disabled={accountingLocked}
                onChange={(event) => edit('journeyType', event.target.value)}>
                {['one_way', 'round_trip'].map((type) => <option key={type} value={type}>{t('travel.ops.' + type)}</option>)}
              </select>
            </label>
            <div className={roundTrip ? 'grid gap-2 lg:grid-cols-2' : 'grid gap-2'}>
              {(roundTrip ? [false, true] : [false]).map((returning) => {
                const Icon = returning ? FaPlaneArrival : FaPlaneDeparture;
                const fields = returning
                  ? ['returnFlightNumber', 'returnDateTime', 'returnArrivalDateTime', 'returnBaggage', 'returnPnr']
                  : ['flightNumber', 'departureDateTime', 'arrivalDateTime', 'baggage', 'pnr'];
                const title = t(returning ? 'travel.ops.returnFlight' : 'travel.ops.outboundFlight');
                return (
                  <fieldset key={String(returning)} disabled={accountingLocked} className={'min-w-0 rounded-xl border ' + (returning
                    ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900 dark:bg-emerald-950/30'
                    : 'border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/30')}>
                    <legend className="sr-only">{title}</legend>
                    <div aria-hidden="true" className={'flex items-center gap-2 rounded-t-xl border-b px-3 py-2 text-sm font-bold ' + (returning
                      ? 'border-emerald-100 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'border-blue-100 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300')}>
                      <Icon />{title}
                    </div>
                    <div className="grid gap-2 p-3 sm:grid-cols-2">
                      {renderTicketPickers(data, update, [returning ? 'returnAirline' : 'airline'], true)}
                      <TextField labelKey="travel.ops.flightNumber" labelIcon={FaHashtag} value={data[fields[0]]}
                        onChange={(value) => edit(fields[0], value)} />
                      {renderTicketPickers(data, update, returning ? ['returnOrigin', 'returnDestination'] : ['origin', 'destination'], true)}
                      {['departureDateTime', 'arrivalDateTime'].map((label, offset) => (
                        <TextField key={label} labelKey={'travel.ops.' + label} labelIcon={FaCalendarAlt} type="datetime-local"
                          value={data[fields[offset + 1]]} onChange={(value) => edit(fields[offset + 1], value)} />
                      ))}
                      <TextField labelKey={returning ? 'travel.ops.returnBaggage' : 'travel.ops.outboundBaggage'}
                        labelIcon={FaSuitcase} value={data[fields[3]]} onChange={(value) => edit(fields[3], value)} />
                      <TextField labelKey={returning ? 'travel.ops.returnPnr' : 'travel.ops.outboundPnr'}
                        labelIcon={FaHashtag} value={data[fields[4]]} onChange={(value) => edit(fields[4], value)} />
                    </div>
                  </fieldset>
                );
              })}
            </div>
          </div>
        );
      }

      if (component.componentType === 'visit_visa' || component.componentType === 'transport') {
        const visa = component.componentType === 'visit_visa';
        const Icon = visa ? FaPassport : FaShuttleVan;
        const title = t(visa ? 'travel.ops.visaDetails' : 'travel.ops.customTransportDetails');
        const fields = visa
          ? [['duration', 'travel.booking.fields.duration'], ['visaNumber', 'travel.ops.visaNumber'], ['visaExpiry', 'travel.ops.visaExpiry', 'date']]
          : [['pickup', 'travel.ops.pickupLocation'], ['dropoff', 'travel.ops.dropoffLocation'],
            ['dateTime', 'travel.ops.pickupDateTime', 'datetime-local'], ['vehicleType', 'travel.ops.vehicleType']];
        return (
          <fieldset disabled={accountingLocked} className="mt-3 min-w-0 rounded-lg border border-cyan-200 bg-cyan-50/40 dark:border-cyan-900 dark:bg-cyan-950/30">
            <legend className="sr-only">{title}</legend>
            <div aria-hidden="true" className="flex items-center gap-2 rounded-t-lg border-b border-cyan-100 bg-cyan-50 px-3 py-2 text-sm font-bold text-cyan-800 dark:border-cyan-900 dark:bg-cyan-950 dark:text-cyan-300">
              <Icon />{title}
            </div>
            <div className="grid gap-2 p-3 sm:grid-cols-2">
              {visa && <>
                <TextField labelKey="travel.booking.fields.country" value={data.country} onChange={(value) => edit('country', value)} />
                <label className="min-w-0">
                  <FieldLabel>{t('travel.ops.visaType')}</FieldLabel>
                  <select className={selectClass} value={data.visaType || ''} onChange={(event) => edit('visaType', event.target.value)}>
                    <option value="">—</option>
                    {data.visaType && !umrahVisaTypes.some(([value]) => value === data.visaType) &&
                      <option value={data.visaType}>{data.visaType}</option>}
                    {umrahVisaTypes.map(([value, key]) => (
                      <option key={value} value={value}>{t('travel.ops.visaOptions.' + key)}</option>
                    ))}
                  </select>
                </label>
              </>}
              {fields.map(([key, labelKey, type]) => (
                <TextField key={key} labelKey={labelKey} type={type} value={data[key]} onChange={(value) => edit(key, value)} />
              ))}
            </div>
          </fieldset>
        );
      }

      if (component.componentType === 'hotel') return null;
      return (
        <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2 xl:grid-cols-4 empty:hidden [&:not(:empty)]:mt-3">
          <TravelOperationFields type={component.componentType} data={data} disabled={accountingLocked} onEdit={edit} />
        </div>
      );
    };

    const componentStyles = {
      air_ticket: [FaPlane, 'border-blue-200 dark:border-blue-900', 'bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-200'],
      makkah: [FaHotel, 'border-amber-200 dark:border-amber-900', 'bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'],
      madinah: [FaHotel, 'border-violet-200 dark:border-violet-900', 'bg-violet-50 text-violet-900 dark:bg-violet-950/60 dark:text-violet-200'],
      hotel: [FaHotel, 'border-violet-200 dark:border-violet-900', 'bg-violet-50 text-violet-900 dark:bg-violet-950/60 dark:text-violet-200'],
      visit_visa: [FaPassport, 'border-cyan-200 dark:border-cyan-900', 'bg-cyan-50 text-cyan-900 dark:bg-cyan-950/60 dark:text-cyan-200'],
      transport: [FaShuttleVan, 'border-emerald-200 dark:border-emerald-900', 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200'],
      appointment: [FaCalendarAlt, 'border-indigo-200 dark:border-indigo-900', 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200'],
      token: [FaHashtag, 'border-slate-200 dark:border-slate-700', 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200'],
      insurance: [FaFileInvoiceDollar, 'border-slate-200 dark:border-slate-700', 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200'],
      other: [FaClipboardList, 'border-slate-200 dark:border-slate-700', 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200'],
    };

    return (
      <div className="col-span-full min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-xs font-bold text-slate-600 dark:text-slate-300">{t('travel.ops.quick')}</span>
          {!accountingLocked && [
            ['air_ticket', 'air', 'air_ticket'], ['hotel', 'makkah', 'makkah'], ['hotel', 'madinah', 'madinah'],
            ['visit_visa', 'visa', 'visit_visa'], ['transport', 'route', 'transport'],
          ].map(([type, key, style]) => {
            const [Icon, border, accent] = componentStyles[style];
            const label = type === 'hotel' ? 'travel.booking.fields.' + key + 'Hotel' : 'travel.booking.itemTypes.' + type;
            return (
              <button key={key} type="button"
                className={'inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold hover:brightness-95 focus-visible:outline-cyan-500 ' + border + ' ' + accent}
                onClick={() => addUmrahComponent(itemIndex, type, type === 'hotel' ? key : '')}>
                <Icon aria-hidden="true" />{t(label)}
              </button>
            );
          })}
          {!accountingLocked && (
            <TravelActionButton icon={FaPlus} variant="secondary" onClick={() => addUmrahComponent(itemIndex)}>
              {t('travel.ops.addCustomComponent')}
            </TravelActionButton>
          )}
        </div>

        {components.length === 0 && (
          <div className="rounded-lg border border-dashed border-violet-200 px-3 py-4 text-center text-xs font-semibold text-slate-500 dark:border-slate-700 dark:text-slate-300">
            {t('travel.ops.begin')}
          </div>
        )}

        {components.map((component, componentIndex) => {
          const { componentType } = component;
          const componentKey = component.uiKey || component._id;
          const componentTotals = calculateUmrahComponentSourceTotals(component);
          const usesPax = ['air_ticket', 'visit_visa'].includes(componentType);
          const usesHotel = componentType === 'hotel';
          const hotel = component.hotelPricing || {};
          const city = String(hotel.city || '').trim().toLowerCase();
          const presetCity = usesHotel && (
            ['makkah', 'mecca'].includes(city) ? 'makkah' : ['madinah', 'madina', 'medina'].includes(city) ? 'madinah' : ''
          );
          const defaultCityLabel = presetCity && t('travel.ops.' + presetCity);
          const fixedCity = presetCity && (hotel.presetCity === presetCity ||
            (!hotel.presetCity && [presetCity, defaultCityLabel.toLowerCase()].includes(String(component.label || '').trim().toLowerCase())));
          const [Icon, border, accent] = componentStyles[presetCity || componentType] || componentStyles.other;
          const title = presetCity ? t('travel.booking.fields.' + presetCity + 'Hotel')
            : t('travel.booking.itemTypes.' + componentType);
          const updateComponent = (field, value) => updateUmrahComponent(itemIndex, componentIndex, field, value, componentKey);
          const editOperations = (updates) => updateComponent('operations', updates);
          const editStay = (changes) => updatePackageStay(itemIndex, componentIndex, changes);
          const context = { itemIndex, componentIndex, componentKey };
          const hotelWarnings = usesHotel ? getHotelStayWarnings({
            stayId: componentKey, checkIn: hotel.checkIn, checkOut: hotel.checkOut,
          }, components.filter((entry) => entry.componentType === 'hotel').map((entry) => ({
            stayId: entry.uiKey || entry._id, checkIn: entry.hotelPricing?.checkIn, checkOut: entry.hotelPricing?.checkOut,
          })), details) : [];
          if (usesHotel && hotel.checkIn && hotel.checkIn === hotel.checkOut) {
            hotelWarnings.push('customHotelCheckoutAfterCheckIn');
          }

          return (
            <article key={componentKey} className={'min-w-0 rounded-xl border bg-white shadow-sm dark:bg-slate-900 ' + border + ' ' + packageCardInputClasses}>
              <header className={'flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b px-3 py-2 ' + border + ' ' + accent}>
                <h3 className="flex min-w-0 items-center gap-2 text-sm font-bold">
                  <Icon aria-hidden="true" className="shrink-0" />
                  <span className="break-words">{componentIndex + 1}. {title}</span>
                </h3>
                {!accountingLocked && (
                  <div className="flex items-center gap-1">
                    {!formState.accountingPosted && [[FaArrowUp, -1, 'moveComponentUp'], [FaArrowDown, 1, 'moveComponentDown']].map(([ActionIcon, offset, label]) => (
                      <button key={label} type="button" title={t('travel.ops.' + label)} aria-label={t('travel.ops.' + label)}
                        disabled={componentIndex + offset < 0 || componentIndex + offset >= components.length}
                        onClick={() => moveUmrahComponent(itemIndex, componentKey, offset)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded hover:bg-white/80 disabled:opacity-40 dark:hover:bg-slate-700">
                        <ActionIcon aria-hidden="true" />
                      </button>
                    ))}
                    <button type="button" title={t('travel.common.delete')} aria-label={t('travel.common.delete')}
                      onClick={() => removeUmrahComponent(itemIndex, componentKey)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-rose-700 hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-950">
                      <FaTrash aria-hidden="true" />
                    </button>
                  </div>
                )}
              </header>

              <div className="p-3">
                <div className="grid min-w-0 gap-x-3 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">
                  <label className="min-w-0">
                    <FieldLabel>{t('travel.booking.fields.component')}</FieldLabel>
                    <select value={componentType || 'service'} disabled={accountingLocked} className={selectClass}
                      onChange={(event) => updateComponent('componentType', event.target.value)}>
                      {UMRAH_COMPONENT_TYPES.map((type) => (
                        <option key={type} value={type}>{t('travel.booking.itemTypes.' + type)}</option>
                      ))}
                    </select>
                  </label>
                  <TextField labelKey="travel.booking.fields.itemTitle" value={component.label || ''} disabled={accountingLocked}
                    onChange={(value) => updateComponent('label', value)} />

                  {usesHotel && !fixedCity && (
                    <TravelCityAutocomplete inputId={'package-city-' + itemIndex + '-' + componentKey}
                      value={hotel.city || ''} cities={activeCities} hotels={activeHotels} disabled={accountingLocked}
                      onSearch={searchBookingCities}
                      onCreate={canManageHotels ? createCityInline : null} onChange={(value) => editStay({ city: value })} />
                  )}
                  {usesHotel && (
                    <TravelCompactAutocomplete labelKey="travel.ops.hotelName" labelIcon={FaHotel}
                      value={getRecordId(component.hotelId) || ''} savedLabel={component.hotelName || ''}
                      records={activeHotels.filter((record) => {
                        if (String(record._id) === String(getRecordId(component.hotelId))) return true;
                        const hotelCity = String(record.city || '').toLowerCase();
                        if (presetCity === 'makkah') return /makkah|mecca/.test(hotelCity);
                        if (presetCity === 'madinah') return /madinah|madina|medina/.test(hotelCity);
                        return !city || hotelCity === city;
                      })}
                      disabled={accountingLocked} getLabel={getHotelLabel} getMeta={(record) => record?.country || ''}
                      getSearchTerms={hotelSearchTerms} searchScope={hotel.city || ''}
                      onSearch={(query) => searchBookingHotels(query, hotel.city)}
                      placeholderKey="travel.placeholders.hotelName"
                      onChange={(value, record) => {
                        if (record) setHotels((current) => upsertRecord(current, record));
                        updateComponent('hotelId', value);
                        updateComponent('hotelName', record?.name || '');
                      }}
                      onQuickAdd={canManageHotels && !accountingLocked ? (query) => openModal('hotel', 'quick', { ...context, city: hotel.city, query }) : null}
                      onAddDetails={canManageHotels && !accountingLocked ? (query) => openModal('hotel', 'details', { ...context, city: hotel.city, query }) : null} />
                  )}
                  <TravelCompactAutocomplete labelKey="travel.booking.fields.vendor" value={getVendorCounterpartyValue(component)}
                    records={vendorCounterparties} disabled={accountingLocked} getLabel={getVendorLabel} getMeta={getVendorMeta}
                    placeholderKey="travel.placeholders.vendorName"
                    onChange={(value, record) => updateUmrahComponentVendorCounterparty(itemIndex, componentIndex, value, record, componentKey)}
                    onQuickAdd={canManageVendors ? (query) => quickAddRecord('vendor', query, context) : null}
                    onAddDetails={canManageVendors ? (query) => openModal('vendor', 'details', { ...context, query }) : null} />

                  {usesHotel && <>
                    <TextField labelKey="travel.booking.fields.checkIn" labelIcon={FaCalendarAlt} type="date" value={hotel.checkIn}
                      disabled={accountingLocked} onChange={(value) => editStay({ checkIn: value })} />
                    <TextField labelKey="travel.booking.fields.checkOut" labelIcon={FaCalendarAlt} type="date" value={hotel.checkOut}
                      disabled={accountingLocked} onChange={(value) => editStay({ checkOut: value })} />
                    <TextField labelKey="travel.ops.totalNights" type="number" min="0" step="1" value={hotel.nights ?? ''}
                      disabled={accountingLocked || Boolean(hotel.checkIn && hotel.checkOut)}
                      onChange={(value) => updateUmrahHotelPricingField(itemIndex, componentIndex, 'nights', value)} />
                  </>}

                  {!usesHotel && ['service', 'other'].includes(componentType) && (
                    <TravelCompactAutocomplete labelKey="travel.booking.fields.service"
                      value={getRecordId(component.serviceId) || ''} records={activeServices} disabled={accountingLocked}
                      getLabel={getServiceLabel} getMeta={(service) => service?.code || ''}
                      placeholderKey="travel.placeholders.serviceName" onChange={(value) => updateComponent('serviceId', value)} />
                  )}

                  <label className="min-w-0">
                    <FieldLabel>{t('travel.fields.currency')}</FieldLabel>
                    <CurrencySelect value={component.costCurrency} disabled={accountingLocked}
                      onChange={(value) => updateUmrahComponentCurrency(itemIndex, componentIndex, value)} />
                  </label>

                  {usesHotel && (
                    <TextField labelKey="travel.booking.fields.confirmationNumberOptional" value={component.operations?.confirmationNumber}
                      disabled={accountingLocked} onChange={(value) => editOperations({ confirmationNumber: value })} />
                  )}
                  {hotelWarnings.length > 0 && (
                    <ul aria-live="polite" className="col-span-full space-y-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      {hotelWarnings.map((warning) => <li key={warning}>{t('travel.ops.' + warning)}</li>)}
                    </ul>
                  )}
                </div>

                {renderOperations(component, editOperations)}
                {usesPax && renderComponentPaxPricing(component, componentIndex)}
                {usesHotel && renderComponentHotelPricing(component, componentIndex)}
                {!usesPax && !usesHotel && renderComponentQuantityPricing(component, componentIndex)}
                <dl className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <dt>{t('travel.ops.costAmount')}</dt><dd className="font-bold tabular-nums">{formatMoney(componentTotals.cost, component.costCurrency)}</dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 border-s border-slate-200 ps-3 dark:border-slate-700">
                    <dt>{t('travel.ops.saleAmount')}</dt><dd className="font-bold tabular-nums">{formatMoney(componentTotals.selling, component.sellingCurrency)}</dd>
                  </div>
                </dl>
              </div>
            </article>
          );
        })}
      </div>
    );
  };

  const updateTicketPassengerDetails = (itemIndex, absoluteIndex, updates = {}) => {
    updateItem(itemIndex, (item) => {
      const ticketDetails = {
        ...(item.ticketDetails || {}),
      };

      const travelerId = item.travelerIds?.[absoluteIndex];
      if (!travelerId) return item;

      const traveler = activeTravelers.find((record) => String(record._id) === String(travelerId));
      const passengerTickets = updateTravelerDetailOccurrence(
        item.travelerIds || [],
        ticketDetails.passengerTickets || [],
        absoluteIndex,
        updates,
        (id) => ({
          ...createEmptyTicketPassenger('adult'),
          travelerId: id,
          passengerName: traveler?.fullName || traveler?.name || '',
        })
      );

      return {
        ...item,

        ticketDetails: {
          ...ticketDetails,

          passengerTickets,
        },
      };
    });
  };

  const updateVisaTravelerDetail = (itemIndex, absoluteIndex, field, value) => {
    updateItem(itemIndex, (item) => {
      const visaDetails = {
        ...(item.visaDetails || {}),
      };

      const travelerId = item.travelerIds?.[absoluteIndex];
      if (!travelerId) return item;

      const traveler = activeTravelers.find((record) => String(record._id) === String(travelerId));
      const travelerVisas = updateTravelerDetailOccurrence(
        item.travelerIds || [],
        visaDetails.travelerVisas || [],
        absoluteIndex,
        { [field]: value },
        (id) => ({
          ...createEmptyVisaTraveler('adult'),
          travelerId: id,
          passengerName: traveler?.fullName || traveler?.name || '',
          passportNumber: traveler?.passportNumber || '',
        })
      );

      return {
        ...item,

        visaDetails: {
          ...visaDetails,

          travelerVisas,
        },
      };
    });
  };

  const renderMultiCitySectors = (item, itemIndex) => {
    const sectors = Array.isArray(item.ticketDetails?.sectors)
      ? item.ticketDetails.sectors
      : [];
    const totals = calculateBookingItemSourceTotals(item);

    return (
      <div className="space-y-3 rounded-xl border border-cyan-100 bg-gradient-to-br from-cyan-50/60 via-white to-blue-50/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="flex items-center gap-2 text-sm font-black text-slate-900">
              <FaRoute className="text-cyan-600" aria-hidden="true" />
              Multi-City Sectors
            </p>
            <p className="text-[11px] font-semibold text-slate-500">
              Each sector has independent passenger pricing and vendor allocation.
            </p>
          </div>

          {canAppendBookingEntries && (
            <button
              type="button"
              onClick={() => addMultiCitySector(itemIndex)}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 px-3 text-xs font-extrabold text-white shadow-sm"
              title={t('travel.ops.addSector')}
              aria-label={t('travel.ops.addSector')}
            >
              <FaPlus aria-hidden="true" />
              {t('travel.ops.addSector')}
            </button>
          )}
        </div>

        {sectors.map((sector, sectorIndex) => {
          const sectorKey = sector._id || sector.uiKey || `sector-${sectorIndex}`;
          const collapsed = collapsedSectorKeys[sectorKey] === true;
          const rows = Array.isArray(sector.paxPricing) ? sector.paxPricing : [];
          const sectorTotals = rows.reduce(
            (result, row) => {
              const count = numberValue(row.count);
              result.cost += count * numberValue(row.costPrice);
              result.selling += count * numberValue(row.sellingPrice);
              return result;
            },
            { cost: 0, selling: 0 }
          );

          return (
            <section key={sectorKey} id={`travel-sector-${itemIndex}-${sectorIndex}`} tabIndex={-1} className="scroll-mt-24 overflow-visible rounded-xl border border-slate-200 bg-white shadow-sm">
              <header className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-cyan-600 text-xs font-black text-white">
                    {sectorIndex + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-black text-slate-800">
                      {t('travel.ops.sectorOf')} {sectorIndex + 1} — {sector.origin || 'Origin'} → {sector.destination || 'Destination'}
                    </p>
                    <p className="text-[10px] font-semibold text-slate-500">
                      Cost {formatMoney(sectorTotals.cost, item.costCurrency)} · Sale {formatMoney(sectorTotals.selling, item.sellingCurrency)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {expandedItems[itemIndex] && <button
                    type="button"
                    onClick={() =>
                      setCollapsedSectorKeys((current) => ({
                        ...current,
                        [sectorKey]: !current[sectorKey],
                      }))
                    }
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-100 bg-white text-cyan-700"
                    title={t(collapsed ? 'travel.ops.openSector' : 'travel.ops.closeSector')}
                    aria-label={t(collapsed ? 'travel.ops.openSector' : 'travel.ops.closeSector') + ' ' + (sectorIndex + 1)}
                  >
                    {collapsed ? <FaChevronDown aria-hidden="true" /> : <FaChevronUp aria-hidden="true" />}
                  </button>}
                  {!accountingLocked && (
                    <button
                      type="button"
                      onClick={() => removeMultiCitySector(itemIndex, sectorIndex)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600"
                      title={t('travel.ops.removeSector')}
                      aria-label={t('travel.ops.removeSector') + ' ' + (sectorIndex + 1)}
                    >
                      <FaTrash aria-hidden="true" />
                    </button>
                  )}
                </div>
              </header>


                <div className="space-y-3 p-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {expandedItems[itemIndex] && !collapsed && <>
                    {renderStandaloneFlightFields(sector, (updates) => updateMultiCitySector(itemIndex, sectorIndex, updates), 'sector')}
                    <p className="col-span-full text-xs text-slate-500 dark:text-slate-400">{t('travel.ops.flightLocalTime')}</p>
                    </>}
                    <TravelCompactAutocomplete
                      labelKey="travel.booking.fields.vendor"
                      value={getVendorCounterpartyValue(sector)}
                      records={vendorCounterparties}
                      disabled={accountingLocked}
                      getLabel={getVendorLabel}
                      getMeta={getVendorMeta}
                      placeholderKey="travel.placeholders.vendorName"
                      onChange={(value, record) => updateMultiCitySectorVendor(itemIndex, sectorIndex, value, record)}
                      onQuickAdd={canManageVendors ? (query) => quickAddRecord('vendor', query, { itemIndex, sectorIndex }) : null}
                      onAddDetails={canManageVendors ? (query) => openModal('vendor', 'details', { query, itemIndex, sectorIndex }) : null}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <p className="text-xs font-black text-slate-800">{t('travel.ops.paxRates')}</p>
                    {!accountingLocked && (
                      <div className="flex gap-2">
                        {[
                          ['adult', 'Adult', 'border-cyan-200 bg-cyan-50 text-cyan-700'],
                          ['child', 'Child', 'border-violet-200 bg-violet-50 text-violet-700'],
                          ['infant', 'Infant', 'border-amber-200 bg-amber-50 text-amber-700'],
                        ].map(([paxType, label, colors]) => (
                          <button
                            key={paxType}
                            type="button"
                            onClick={() => addMultiCityPricingRow(itemIndex, sectorIndex, paxType)}
                            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-extrabold ${colors}`}
                            title={`Add ${label} row`}
                            aria-label={`Add ${label} row to sector ${sectorIndex + 1}`}
                          >
                            <FaPlus aria-hidden="true" /> {label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="overflow-x-auto">
                    <div className="min-w-[820px] space-y-2">
                      {rows.map((row, rowIndex) => {
                        const rowKey = row._id || row.uiKey || `${sectorKey}-${rowIndex}`;
                        const vendorKey = `sector-row-${sectorKey}-${rowKey}`;
                        const showVendor = Boolean(row.vendorId || row.vendorPartyId || openRowVendorKeys[vendorKey]);
                        return (
                          <div key={rowKey} className={`grid items-end gap-2 rounded-lg border border-slate-200 p-2 ${showVendor ? 'grid-cols-[75px_70px_1fr_1fr_1.4fr_112px]' : 'grid-cols-[75px_70px_1fr_1fr_112px]'}`}>
                            <span className="pb-3 text-xs font-black capitalize text-slate-700">{row.paxType || 'adult'}</span>
                            <label><FieldLabel>{t('travel.ops.systemQty')}</FieldLabel><input type="number" min="0" step="1" value={row.count ?? ''} disabled={accountingLocked} onChange={(event) => updateMultiCityPricingRow(itemIndex, sectorIndex, rowIndex, { count: event.target.value })} className={fieldClass} /></label>
                            <MoneyField labelKey="travel.booking.fields.costPrice" value={row.costPrice} disabled={accountingLocked} currency={item.costCurrency} side="cost" baseCurrency={baseCurrency} onRateClick={openCurrencyRateModal} onChange={(value) => updateMultiCityPricingRow(itemIndex, sectorIndex, rowIndex, { costPrice: value })} />
                            <MoneyField labelKey="travel.booking.fields.sellingPrice" value={row.sellingPrice} disabled={accountingLocked} currency={item.sellingCurrency} side="sale" baseCurrency={baseCurrency} onRateClick={openCurrencyRateModal} onChange={(value) => updateMultiCityPricingRow(itemIndex, sectorIndex, rowIndex, { sellingPrice: value })} />
                            {showVendor && <TravelCompactAutocomplete labelKey="travel.booking.fields.vendor" value={getVendorCounterpartyValue(row)} records={vendorCounterparties} disabled={accountingLocked} getLabel={getVendorLabel} getMeta={getVendorMeta} placeholderKey="travel.placeholders.vendorName" onChange={(value, record) => updateMultiCityRowVendor(itemIndex, sectorIndex, rowIndex, value, record)} onQuickAdd={canManageVendors ? (query) => quickAddRecord('vendor', query, { itemIndex, sectorIndex, sectorRowIndex: rowIndex }) : null} onAddDetails={canManageVendors ? (query) => openModal('vendor', 'details', { query, itemIndex, sectorIndex, sectorRowIndex: rowIndex }) : null} />}
                            <div className="flex h-10 items-center justify-end gap-2">
                              {!accountingLocked && <>
                                <button type="button" onClick={() => addMultiCityPricingRow(itemIndex, sectorIndex, row.paxType || 'adult', rowIndex)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-50 text-cyan-700" title="Add matching row" aria-label="Add matching passenger row"><FaPlus aria-hidden="true" /></button>
                                <button type="button" onClick={() => setOpenRowVendorKeys((current) => ({ ...current, [vendorKey]: true }))} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-700" title="Choose row vendor" aria-label="Choose row vendor"><FaUserTie aria-hidden="true" /></button>
                                <button type="button" onClick={() => removeMultiCityPricingRow(itemIndex, sectorIndex, rowIndex)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600" title="Delete pricing row" aria-label="Delete pricing row"><FaTrash aria-hidden="true" /></button>
                              </>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

            </section>
          );
        })}

        {canAppendBookingEntries && (
          <TravelActionButton icon={FaPlus} variant="secondary" onClick={() => addMultiCitySector(itemIndex)}>
            {t('travel.ops.addSector')}
          </TravelActionButton>
        )}

        {sectors.length === 0 && (
          <p className="rounded-lg border border-dashed border-cyan-200 p-4 text-center text-xs font-semibold text-slate-500">
            Add at least two sectors before confirming this Multi-City invoice.
          </p>
        )}

        <div className="grid grid-cols-1 gap-2 border-t border-cyan-100 pt-3 sm:grid-cols-4">
          <label><FieldLabel>{t('travel.fields.currency')}</FieldLabel><CurrencySelect value={item.costCurrency} disabled={accountingLocked} onChange={(value) => updateItemCurrency(itemIndex, value)} /></label>
          <div className="rounded-lg border bg-white px-3 py-2"><p className="flex items-center gap-1 text-[10px] font-bold uppercase text-slate-400"><FaCoins /> {t('travel.ops.costTotal')}</p><p className="font-black">{formatMoney(totals.cost, item.costCurrency)}</p></div>
          <div className="rounded-lg border border-cyan-100 bg-white px-3 py-2"><p className="flex items-center gap-1 text-[10px] font-bold uppercase text-cyan-500"><FaFileInvoiceDollar /> Total Sale</p><p className="font-black text-cyan-700">{formatMoney(totals.selling, item.sellingCurrency)}</p></div>
          <div className="rounded-lg border border-emerald-100 bg-white px-3 py-2"><p className="flex items-center gap-1 text-[10px] font-bold uppercase text-emerald-500"><FaMoneyBillWave /> Profit</p><p className="font-black text-emerald-700">{formatMoney(totals.selling - totals.cost, item.sellingCurrency)}</p></div>
        </div>
      </div>
    );
  };

  const renderPackageAllocations = (item, index) => {
    const allocations = item.umrahDetails?.allocations || [];
    const changeRows = rows => updateItemDetails(index, 'umrahDetails', 'allocations', rows);
    return (
      <details className="col-span-full rounded-lg border border-slate-200 p-2">
        <summary className="cursor-pointer text-xs font-bold text-slate-600">{t('travel.ops.alloc')}</summary>
        <p className="mt-1 text-xs text-slate-500">{t('travel.ops.allocationHint')}</p>
        {allocations.map((row, position) => {
          const changeField = (key, value) => changeRows(allocations.map((entry, i) =>
            i === position ? { ...entry, [key]: value } : entry));
          return (
            <div key={position} className="mt-2 grid grid-cols-[minmax(0,2fr)_1fr_1fr_auto] items-end gap-2">
              <TextField labelKey="travel.ops.service" value={row.label} disabled={accountingLocked}
                onChange={value => changeField('label', value)} />
              {['cost', 'sale'].map(side => (
                <label key={side} className="min-w-0">
                  <FieldLabel>{t('travel.ops.' + side)} ({side === 'sale' ? item.sellingCurrency : item.costCurrency})</FieldLabel>
                  <input className={fieldClass} type="number" min="0" step="0.01" value={row[side] ?? ''}
                    disabled={accountingLocked} onChange={event => changeField(side, event.target.value)} />
                </label>
              ))}
              {!accountingLocked && <button type="button" className="p-2 text-rose-600"
                aria-label={t('travel.ops.clear')}
                onClick={() => changeRows(allocations.filter((_, i) => i !== position))}>
                <FaTrash aria-hidden="true" />
              </button>}
            </div>
          );
        })}
        {!accountingLocked && <button type="button" className="mt-2 text-xs font-bold text-cyan-700"
          onClick={() => changeRows([...allocations, { label: '', cost: '', sale: '' }])}>
          + {t('travel.ops.allocate')}
        </button>}
      </details>
    );
  };

  const renderTicketPickers = (ticket, update, fields = ['airline', 'origin', 'destination'], showIcons = false) => {
    return fields.map((field) => {
      const airline = field === 'airline' || field === 'returnAirline';
      const type = airline ? 'airline' : 'airport';
      const section = airline ? 'airlines' : 'airports';
      const idField = field + (airline ? 'Id' : 'AirportId');
      const getText = airline ? getAirlineText : getAirportText;
      const onSelect = (record) => {
        if (record) (airline ? setAirlines : setAirports)((current) => upsertRecord(current, record));
        update({ [idField]: record ? getRecordId(record) : '', [field]: record ? getText(record) : '' });
      };
      return (
        <TravelCompactAutocomplete
          key={field}
          labelKey={'travel.booking.fields.' + (airline ? 'airline' : field + 'Airport')}
          labelIcon={showIcons ? (airline ? FaPlane : FaMapMarkerAlt) : undefined}
          value={getRecordId(ticket[idField]) || ''}
          savedLabel={ticket[field] || ''}
          records={airline ? activeAirlines : activeAirports}
          onSearch={airline ? searchBookingAirlines : searchBookingAirports}
          getLabel={airline ? getAirlineLabel : getAirportLabel}
          getMeta={airline ? getAirlineMeta : getAirportMeta}
          getSearchTerms={getFlightMasterSearchTerms}
          placeholderKey={'travel.' + section + '.search'}
          emptyKey={'travel.' + section + '.empty'}
          disabled={accountingLocked}
          onChange={(value, record) => onSelect(value ? record : null)}
          addDetailsLabelKey={'travel.' + section + '.addNew'}
          onAddDetails={!accountingLocked && (airline ? canManageAirlines : canManageAirports)
            ? (query) => openModal(type, 'details', { query, onSelect })
            : null}
        />
      );
    });
  };

  const changePackageHotelStays = (itemIndex, change) => {
    updateItem(itemIndex, (item) => ({
      ...item,
      umrahDetails: {
        ...item.umrahDetails,
        hotelStays: change(readUmrahHotelStays(item.umrahDetails, true)),
      },
    }));
  };

  const updatePackageHotelStay = (itemIndex, stayId, updates) => {
    changePackageHotelStays(itemIndex, (stays) => stays.map((stay) => {
      if (stay.stayId !== stayId) return stay;
      const next = { ...stay, ...updates };
      if ('checkIn' in updates || 'checkOut' in updates) {
        next.nights = hotelStayNightCount(next.checkIn, next.checkOut);
      }
      return next;
    }));
  };

  const movePackageHotelStay = (itemIndex, stayId, offset) => {
    changePackageHotelStays(itemIndex, (stays) => {
      const from = stays.findIndex((stay) => stay.stayId === stayId);
      const to = from + offset;
      if (from < 0 || to < 0 || to >= stays.length) return stays;
      const next = [...stays];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  };

  const getPackageVoucherMovements = (item) => {
    const known = new Set(airports.map((airport) => String(airport._id)));
    const unresolved = selectedVoucherAirportIds([item]).some((airportId) => !known.has(airportId));
    return reconcileVoucherMovements(item.umrahDetails || {}, suggestVoucherMovements(item, airports), unresolved);
  };

  const renderPackageVoucherTransport = (item, index) => (
    <div className="col-span-full">
      <VoucherMovements rows={getPackageVoucherMovements(item)} disabled={accountingLocked}
        onChange={(rows, orderLocked) => updateItemDetailFields(index, 'umrahDetails', {
          voucherMovements: rows,
          ...(orderLocked !== undefined && { voucherMovementOrderLocked: orderLocked }),
        })} />
    </div>
  );

  const renderUmrahNightsSummary = (stays) => {
    const total = summarizeHotelNights(stays);
    return (
      <dl className="col-span-full grid grid-cols-1 gap-2 sm:grid-cols-3">
        {[
          ['totalMakkahNights', total.makkah, 'border-amber-200 bg-amber-50/60 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'],
          ['totalMadinahNights', total.madinah, 'border-violet-200 bg-violet-50/60 text-violet-900 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-200'],
          ['totalHotelNights', total.all, 'border-teal-200 bg-teal-50/60 text-teal-900 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-200'],
        ].map(([label, value, accent]) => (
          <div key={label} className={`flex min-w-0 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-center ${accent}`}>
            <dt className="text-xs font-medium">{t('travel.ops.' + label)}</dt>
            <dd className="text-sm font-bold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    );
  };

  const renderCompleteServiceDetails = (item, index, cityHotels) => {
    const details = item.umrahDetails || {};
    const ticket = item.ticketDetails || {};
    const visa = item.visaDetails || {};
    const transport = item.transportDetails || {};
    const savedVisaType = visa.visaType && !umrahVisaTypes.some(([value]) => value === visa.visaType);
    const update = group => (key, value) => updateItemDetails(index, group, key, value);
    const updateTicket = (updates) => updateItemDetailFields(index, 'ticketDetails', updates);
    const renderFlight = (returning) => {
      const FlightIcon = returning ? FaPlaneArrival : FaPlaneDeparture;
      const title = t(returning ? 'travel.ops.returnFlight' : 'travel.ops.outboundFlight');
      const airline = returning ? 'returnAirline' : 'airline';
      const airports = returning ? ['returnOrigin', 'returnDestination'] : ['origin', 'destination'];
      const fields = [
        [returning ? 'returnDateTime' : 'departureDateTime', 'departureDateTime', 'datetime-local', FaCalendarAlt],
        [returning ? 'returnArrivalDateTime' : 'arrivalDateTime', 'arrivalDateTime', 'datetime-local', FaCalendarAlt],
        [returning ? 'returnBaggage' : 'outboundBaggage', returning ? 'returnBaggage' : 'outboundBaggage', 'text', FaSuitcase],
        [returning ? 'returnPnr' : 'outboundPnr', returning ? 'returnPnr' : 'outboundPnr', 'text', FaHashtag],
      ];
      const flightNumber = returning ? 'returnFlightNumber' : 'flightNumber';
      return (
        <fieldset disabled={accountingLocked} className={`min-w-0 rounded-xl border shadow-sm ${
          returning ? 'border-emerald-200 bg-emerald-50/30 dark:border-emerald-900 dark:bg-emerald-950/30'
            : 'border-blue-200 bg-blue-50/30 dark:border-blue-900 dark:bg-blue-950/30'
        } dark:[&_input]:border-slate-700 dark:[&_input]:bg-slate-900 dark:[&_input]:text-slate-100 dark:[&_label>div]:text-slate-300`}>
          <legend className="sr-only">{title}</legend>
          <div aria-hidden="true" className={`flex items-center gap-2 rounded-t-xl border-b px-3 py-2 text-sm font-bold ${
            returning ? 'border-emerald-100 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
              : 'border-blue-100 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300'
          }`}>
            <FlightIcon />
            {title}
          </div>
          <div className="grid grid-cols-1 gap-x-3 gap-y-2 p-3 sm:grid-cols-2">
            {renderTicketPickers(ticket, updateTicket, [airline], true)}
            <TextField labelKey="travel.ops.flightNumber" labelIcon={FaHashtag} value={ticket[flightNumber]}
              onChange={(value) => updateTicket({ [flightNumber]: value })} />
            {renderTicketPickers(ticket, updateTicket, airports, true)}
            {fields.map(([key, label, type, icon]) => (
              <TextField key={key} labelKey={'travel.ops.' + label} labelIcon={icon}
                type={type} value={ticket[key]} onChange={(value) => updateTicket({ [key]: value })} />
            ))}
          </div>
        </fieldset>
      );
    };
    const stays = readUmrahHotelStays(details, true);
    const stayRows = stays.map((stay) => ({
      stay,
      warnings: getHotelStayWarnings(stay, stays, details),
      nights: hotelStayNightCount(stay.checkIn, stay.checkOut) ?? parseOptionalStayNights(stay.nights),
    }));
    return (
      <>
        <div className="col-span-full grid grid-cols-1 gap-3 lg:grid-cols-2">
          {renderFlight(false)}
          {renderFlight(true)}
          {ticket.pnr && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t('travel.ops.legacyPnr')}: {ticket.pnr}
            </p>
          )}
          {ticket.baggage && (
            <p className="self-end pb-2 text-xs text-slate-600">
              {t('travel.booking.fields.baggage')}: {ticket.baggage}
            </p>
          )}
        </div>
        <section className="col-span-full space-y-3">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {stayRows.map(({ stay, warnings, nights }, position) => {
              const { city, stayId } = stay;
              const hotelTitle = t('travel.booking.fields.' + city + 'Hotel');
              const updateStayFields = (updates) => updatePackageHotelStay(index, stayId, updates);
              const openHotel = (mode, query) => openModal('hotel', mode, {
                query, itemIndex: index, stayId, city: city === 'makkah' ? 'Makkah' : 'Madinah',
              });
              const removeStay = async () => {
                if (hasHotelStayDetails(stay) && !(await confirmTravel(t('travel.ops.confirmRemoveHotelStay')))) return;
                changePackageHotelStays(index, (current) => current.filter((entry) => entry.stayId !== stayId));
              };
              return (
                <fieldset key={stayId} disabled={accountingLocked} className={`min-w-0 rounded-xl border shadow-sm ${packageCardInputClasses} ${
                  city === 'makkah' ? 'border-amber-200 bg-amber-50/30 dark:border-amber-900 dark:bg-amber-950/30'
                    : 'border-violet-200 bg-violet-50/30 dark:border-violet-900 dark:bg-violet-950/30'
                }`}>
                  <legend className="sr-only">{position + 1}. {hotelTitle}</legend>
                  <div className={`flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b px-3 py-2 text-sm font-bold ${
                    city === 'makkah' ? 'border-amber-100 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                      : 'border-violet-100 bg-violet-50 text-violet-800 dark:border-violet-900 dark:bg-violet-950/60 dark:text-violet-300'
                  }`}>
                    <span className="inline-flex items-center gap-2"><FaHotel aria-hidden="true" />{position + 1}. {hotelTitle}</span>
                    {!accountingLocked && (
                      <div className="flex gap-1">
                        {[[FaArrowUp, -1, 'moveHotelStayUp'], [FaArrowDown, 1, 'moveHotelStayDown']].map(([Icon, offset, label]) => (
                          <button key={label} type="button" title={t('travel.ops.' + label)} aria-label={t('travel.ops.' + label)}
                            disabled={position + offset < 0 || position + offset >= stays.length}
                            onClick={() => movePackageHotelStay(index, stayId, offset)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-slate-200/70 disabled:opacity-35 dark:hover:bg-slate-700">
                            <Icon aria-hidden="true" />
                          </button>
                        ))}
                        <button type="button" title={t('travel.ops.removeHotelStay')} aria-label={t('travel.ops.removeHotelStay')}
                          onClick={removeStay} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-rose-700 hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-950">
                          <FaTrash aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-x-3 gap-y-2 p-3 sm:grid-cols-2">
                    <TravelCompactAutocomplete className="sm:col-span-2" labelKey="travel.ops.hotelName"
                      value={getRecordId(stay.hotelId) || ''} savedLabel={stay.hotelName || stay.hotelId?.name || ''} records={cityHotels[city]}
                      onSearch={(query) => searchBookingHotels(query, city)} searchScope={city} getSearchTerms={hotelSearchTerms}
                      disabled={accountingLocked} getLabel={getHotelLabel} getMeta={(hotel) => hotel?.country || ''}
                      placeholderKey="travel.placeholders.hotelName"
                      onChange={(value, record) => {
                        if (record) setHotels((current) => upsertRecord(current, record));
                        updateStayFields({ hotelId: value, hotelName: record?.name || '' });
                      }}
                      onQuickAdd={!accountingLocked && canManageHotels ? (query) => openHotel('quick', query) : null}
                      onAddDetails={!accountingLocked && canManageHotels ? (query) => openHotel('details', query) : null} />
                    <TextField type="date" labelIcon={FaCalendarAlt} labelKey="travel.booking.fields.checkIn"
                      value={stay.checkIn} onChange={(value) => updateStayFields({ checkIn: value })} />
                    <TextField type="date" labelIcon={FaCalendarAlt} labelKey="travel.booking.fields.checkOut"
                      value={stay.checkOut} onChange={(value) => updateStayFields({ checkOut: value })} />
                    <TextField labelKey="travel.ops.totalNights" type="number" value={nights ?? ''} disabled />
                    <TextField labelKey="travel.booking.fields.confirmationNumberOptional" value={stay.confirmationNumber}
                      onChange={(value) => updateStayFields({ confirmationNumber: value })} />
                    <div className="sm:col-span-2">
                      <VoucherStayRooms rows={stay.voucherRooms} disabled={accountingLocked}
                        onChange={(rows) => updateStayFields({ voucherRooms: rows })} />
                    </div>
                    {warnings.length > 0 && (
                      <ul aria-live="polite" className="space-y-1 text-xs font-semibold text-amber-800 sm:col-span-2 dark:text-amber-300">
                        {warnings.map((warning) => <li key={warning}>{t('travel.ops.' + warning)}</li>)}
                      </ul>
                    )}
                  </div>
                </fieldset>
              );
            })}
          </div>
          {!accountingLocked && (
            <details className="group w-fit rounded-lg border border-cyan-200 bg-white dark:border-cyan-900 dark:bg-slate-900">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-bold text-cyan-800 dark:text-cyan-300 [&::-webkit-details-marker]:hidden">
                <FaPlus aria-hidden="true" />{t('travel.ops.addHotelStay')}
              </summary>
              <div className="flex gap-2 border-t border-cyan-100 p-2 dark:border-cyan-900">
                {hotelStayCities.map((city) => (
                  <TravelActionButton key={city} variant="secondary" onClick={(event) => {
                    event.currentTarget.closest('details').open = false;
                    changePackageHotelStays(index, (current) => [
                      ...current, createUmrahHotelStay(city, stayCalendarDate(current[current.length - 1]?.checkOut)),
                    ]);
                  }}>{t('travel.ops.' + city)}</TravelActionButton>
                ))}
              </div>
            </details>
          )}
          {renderUmrahNightsSummary(stays)}
        </section>
        <fieldset disabled={accountingLocked} className={`col-span-full min-w-0 rounded-xl border border-cyan-200 bg-cyan-50/40 shadow-sm dark:border-cyan-900 dark:bg-cyan-950/30 ${packageCardInputClasses}`}>
          <legend className="sr-only">{t('travel.ops.visaDetails')}</legend>
          <div aria-hidden="true" className="flex items-center gap-2 rounded-t-xl border-b border-cyan-100 bg-cyan-50 px-3 py-2 text-sm font-bold text-cyan-800 dark:border-cyan-900 dark:bg-cyan-950/60 dark:text-cyan-300">
            <FaPassport />{t('travel.ops.visaDetails')}
          </div>
          <div className="grid grid-cols-1 gap-x-3 gap-y-2 p-3 sm:grid-cols-2 xl:grid-cols-3">
            <TextField labelKey="travel.booking.fields.country" value={visa.country}
              onChange={(value) => update('visaDetails')('country', value)} />
            <label className="min-w-0">
              <FieldLabel>{t('travel.ops.visaType')}</FieldLabel>
              <select className={selectClass} value={visa.visaType || ''}
                onChange={(event) => update('visaDetails')('visaType', event.target.value)}>
                <option value="">—</option>
                {savedVisaType && <option value={visa.visaType}>{visa.visaType}</option>}
                {umrahVisaTypes.map(([value, key]) => (
                  <option key={value} value={value}>{t('travel.ops.visaOptions.' + key)}</option>
                ))}
              </select>
            </label>
            <TextField labelKey="travel.booking.fields.duration" value={visa.duration}
              onChange={(value) => update('visaDetails')('duration', value)} />
            <TextField labelKey="travel.ops.visaNumber" value={visa.visaNumber}
              onChange={(value) => update('visaDetails')('visaNumber', value)} />
            <TextField labelKey="travel.ops.visaExpiry" labelIcon={FaCalendarAlt} type="date" value={visa.visaExpiry}
              onChange={(value) => update('visaDetails')('visaExpiry', value)} />
          </div>
        </fieldset>
        {renderPackageVoucherTransport(item, index)}
        <details className={`group col-span-full min-w-0 rounded-xl border border-slate-200 bg-slate-50/60 shadow-sm dark:border-slate-700 dark:bg-slate-900/60 ${packageCardInputClasses}`}>
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold text-slate-700 focus-visible:outline-cyan-500 dark:text-slate-200 [&::-webkit-details-marker]:hidden">
            <FaShuttleVan aria-hidden="true" />
            {t('travel.voucher.separateOrLegacyTransport')}
            <FaChevronDown aria-hidden="true" className="ms-auto text-xs transition-transform group-open:rotate-180" />
          </summary>
          <fieldset disabled={accountingLocked} className="border-t border-slate-200 p-3 dark:border-slate-700">
            <details open={hasPackageTransport(item)}>
              <summary className="cursor-pointer text-xs font-bold">{t('travel.voucher.timedTransport')}</summary>
            <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
              {[
                ['pickup', 'pickupLocation', 'text'], ['dropoff', 'dropoffLocation', 'text'],
                ['dateTime', 'pickupDateTime', 'datetime-local'], ['vehicleType', 'vehicleType', 'text'],
              ].map(([key, label, type]) => (
                <TextField key={key} labelKey={'travel.ops.' + label} type={type} value={transport[key]}
                  onChange={(value) => update('transportDetails')(key, value)} />
              ))}
            </div>
            </details>
            {!accountingLocked && (
              <div className="mt-3">
                <TravelActionButton icon={FaPlus} variant="secondary" onClick={() => addVoucherTransportItem(index)}>
                  {t('travel.ops.addSeparateTransport')}
                </TravelActionButton>
              </div>
            )}
          </fieldset>
        </details>
      </>
    );
  };

  const renderPackageInformation = (item, index) => {
    const details = item.umrahDetails || {};
    const voucher = details.voucherSettings;
    return (
      <section className="mt-3 rounded-xl border border-cyan-200 bg-cyan-50/40 p-3 shadow-sm sm:p-4 dark:border-cyan-900 dark:bg-cyan-950/30 dark:[&_input:not([type=checkbox])]:border-slate-700 dark:[&_input:not([type=checkbox])]:bg-slate-900 dark:[&_input:not([type=checkbox])]:text-slate-100 dark:[&_select]:border-slate-700 dark:[&_select]:bg-slate-900 dark:[&_select]:text-slate-100">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-cyan-950 dark:text-cyan-200">
            <FaClipboardList aria-hidden="true" className="text-cyan-700 dark:text-cyan-400" />
            {t('travel.ops.packageInformation')}
          </h3>
          {!accountingLocked && <button type="button" title={t('travel.voucher.settings')}
            aria-label={t('travel.voucher.settings')} onClick={() => setVoucherSettingsIndex(index)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-cyan-200 bg-white text-cyan-800 hover:bg-cyan-100 dark:border-cyan-900 dark:bg-slate-900 dark:text-cyan-200">
            <FaCog aria-hidden="true" />
          </button>}
        </div>
        <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">
          <label className="min-w-0">
            <FieldLabel>{t('travel.booking.fields.packageMode')}</FieldLabel>
            <select
              value={details.packageMode || 'complete_vendor_package'}
              disabled={accountingLocked}
              onChange={(event) => updateItemDetails(index, 'umrahDetails', 'packageMode', event.target.value)}
              className={selectClass}
            >
              {umrahPackageModeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0">
            <FieldLabel>{t('travel.booking.fields.packageName')}</FieldLabel>
            <input className={fieldClass} list={'umrah-names-' + index} value={details.packageName || ''}
              disabled={accountingLocked}
              onChange={event => updateItemDetails(index, 'umrahDetails', 'packageName', event.target.value)} />
            <datalist id={'umrah-names-' + index}>
              {['packageDefault', 'economy', 'standard', 'vip', 'ramadan'].map(key =>
                <option key={key} value={t('travel.ops.' + key)} />)}
            </datalist>
          </label>
          {expandedItems[index] && <>
            <TextField labelKey="travel.booking.fields.departureDate" labelIcon={FaCalendarAlt}
              type="date" value={details.departureDate} disabled={accountingLocked}
              onChange={(value) => updateItemDetails(index, 'umrahDetails', 'departureDate', value)} />
            <TextField labelKey="travel.booking.fields.returnDate" labelIcon={FaCalendarAlt}
              type="date" value={details.returnDate} disabled={accountingLocked}
              onChange={(value) => updateItemDetails(index, 'umrahDetails', 'returnDate', value)} />
          </>}
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <TextField labelKey="travel.voucher.groupCode" value={details.groupCode} disabled={accountingLocked}
            onChange={(value) => updateItemDetails(index, 'umrahDetails', 'groupCode', value)} />
          <TravelCompactAutocomplete labelKey="travel.voucher.groupLeader" value={getRecordId(details.groupLeaderId) || ''}
            records={activeTravelers} getLabel={getTravelerLabel} getMeta={getTravelerMeta}
            savedLabel={details.groupLeaderId?.fullName || ''} disabled={accountingLocked}
            placeholderKey="travel.booking.placeholders.selectTraveler"
            onChange={(value, record) => selectVoucherLeader(index, value, record)}
            onQuickAdd={canManageTravelers && !accountingLocked ? (query) => quickAddRecord('traveler', query, {
              itemIndex: index, voucherLeader: true,
            }) : null}
            onAddDetails={canManageTravelers && !accountingLocked ? (query) => openModal('traveler', 'details', {
              query, itemIndex: index, voucherLeader: true,
            }) : null} />
          <TravelCompactAutocomplete labelKey="travel.voucher.providerName" value={voucher?.vendorId || ''}
            records={activeVendors} getLabel={getVendorLabel} getMeta={getVendorMeta} savedLabel={voucher?.providerName || ''}
            disabled={accountingLocked} onChange={(value, record) => {
              updateItemDetails(index, 'umrahDetails', 'voucherSettings', {
                ...voucher, vendorId: value, providerName: record?.name || '', profileId: null,
              });
              if (value) setVoucherSettingsIndex(index);
            }} />
          <TextField labelKey="travel.voucher.shirkaCode" value={voucher?.shirkaCode} disabled={accountingLocked}
            onChange={(value) => updateItemDetails(index, 'umrahDetails', 'voucherSettings', { ...voucher, shirkaCode: value })} />
        </div>
        {expandedItems[index] && renderTravelerPicker(item, index)}
      </section>
    );
  };

  const renderStandalonePassengerType = (value, onChange) => (
    <label className="min-w-0">
      <FieldLabel>{t('travel.ops.standalonePassengerType')}</FieldLabel>
      <select value={value || 'adult'} disabled={accountingLocked} className={selectClass}
        onChange={(event) => onChange(event.target.value)}>
        {['adult', 'child', 'infant'].map((type) => (
          <option key={type} value={type}>{t('travel.ops.' + type)}</option>
        ))}
      </select>
    </label>
  );

  const renderStandaloneFlightFields = (flight, update, direction) => {
    const returning = direction === 'return';
    const sector = direction === 'sector';
    const fields = returning
      ? ['returnFlightNumber', 'returnDateTime', 'returnArrivalDateTime', 'returnBaggage', 'returnPnr']
      : ['flightNumber', 'departureDateTime', 'arrivalDateTime', sector ? 'baggage' : 'outboundBaggage', sector ? 'pnr' : 'outboundPnr'];
    const invalidDate = fields.slice(1, 3).some((field) => flight[field] && !Number.isFinite(Date.parse(flight[field])));
    return (
      <>
        {renderTicketPickers(flight, update, [returning ? 'returnAirline' : 'airline'], true)}
        <TextField labelKey="travel.ops.flightNumber" labelIcon={FaHashtag} value={flight[fields[0]]}
          disabled={accountingLocked} onChange={(value) => update({ [fields[0]]: value })} />
        {renderTicketPickers(flight, update, returning ? ['returnOrigin', 'returnDestination'] : ['origin', 'destination'], true)}
        {['departureDateTime', 'arrivalDateTime'].map((label, index) => (
          <TextField key={label} labelKey={'travel.ops.' + label} labelIcon={FaCalendarAlt} type="datetime-local"
            value={flight[fields[index + 1]]} disabled={accountingLocked} onChange={(value) => update({ [fields[index + 1]]: value })} />
        ))}
        <TextField labelKey={sector ? 'travel.booking.fields.baggage' : returning ? 'travel.ops.returnBaggage' : 'travel.ops.outboundBaggage'}
          labelIcon={FaSuitcase} value={flight[fields[3]]} disabled={accountingLocked} onChange={(value) => update({ [fields[3]]: value })} />
        <TextField labelKey={sector ? 'travel.booking.fields.pnr' : returning ? 'travel.ops.returnPnr' : 'travel.ops.outboundPnr'}
          labelIcon={FaHashtag} value={flight[fields[4]]} disabled={accountingLocked} onChange={(value) => update({ [fields[4]]: value })} />
        {invalidDate && <p role="alert" className="col-span-full text-xs text-amber-800 dark:text-amber-300">{t('travel.ops.invalidFlightDate')}</p>}
      </>
    );
  };

  const renderStandaloneFlights = (flight, update, roundTrip) => (
    <div className={roundTrip ? 'grid min-w-0 gap-2 lg:grid-cols-2' : 'grid min-w-0 gap-2'}>
      <StandaloneDetailsCard icon={FaPlaneDeparture} titleKey="travel.ops.outboundFlight" accent="blue">
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">{renderStandaloneFlightFields(flight, update, 'outbound')}</div>
      </StandaloneDetailsCard>
      {roundTrip && (
        <StandaloneDetailsCard icon={FaPlaneArrival} titleKey="travel.ops.returnFlight" accent="emerald">
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">{renderStandaloneFlightFields(flight, update, 'return')}</div>
        </StandaloneDetailsCard>
      )}
      {(flight.pnr || flight.baggage) && <p className="col-span-full text-xs text-slate-600 dark:text-slate-300">
        {[flight.pnr && t('travel.ops.legacyPnr') + ': ' + flight.pnr,
          flight.baggage && t('travel.booking.fields.baggage') + ': ' + flight.baggage].filter(Boolean).join(' · ')}
      </p>}
    </div>
  );

  const renderAdvancedDetails = (item, index) => {
    if (!expandedItems[index] && !['air_ticket', 'umrah_package'].includes(item.itemType)) {
      return null;
    }

    if (item.itemType === 'air_ticket') {
      const details = item.ticketDetails || {};
      const multiCity = details.journeyType === 'multi_city';
      const shared = details.sameFlightForAll !== false;
      const roundTrip = details.journeyType === 'round_trip';
      const updateTicket = (updates) => updateItemDetailFields(index, 'ticketDetails', updates);

      return (
        <div className="space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="min-w-0">
              <FieldLabel>{t('travel.ops.journey')}</FieldLabel>
              <select value={details.journeyType || 'one_way'} disabled={accountingLocked} className={selectClass}
                onChange={(event) => updateJourneyType(index, event.target.value)}>
                {JOURNEY_TYPES.map((type) => <option key={type} value={type}>{t('travel.ops.' + type)}</option>)}
              </select>
            </label>
            {expandedItems[index] && <>
              {!multiCity && <label className="flex items-end">
                <span className="inline-flex h-10 w-full items-center gap-2 rounded-lg border border-cyan-100 bg-cyan-50/50 px-3 dark:border-cyan-900 dark:bg-cyan-950/40">
                  <input type="checkbox" checked={shared} disabled={accountingLocked} className="h-4 w-4 accent-cyan-600"
                    onChange={(event) => updateTicket({ sameFlightForAll: event.target.checked })} />
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{t('travel.ops.sameFlight')}</span>
                </span>
              </label>}
              <TextField labelKey="travel.booking.fields.travelClass" value={details.travelClass} disabled={accountingLocked}
                onChange={(value) => updateTicket({ travelClass: value })} />
              <TextField labelKey="travel.booking.fields.ticketNumber" value={details.ticketNumber} disabled={accountingLocked}
                onChange={(value) => updateTicket({ ticketNumber: value })} />
            </>}
          </div>

          {multiCity && renderMultiCitySectors(item, index)}
          {expandedItems[index] && !multiCity && shared && renderStandaloneFlights(details, updateTicket, roundTrip)}
          {expandedItems[index] && (multiCity || !shared) && (details.pnr || details.baggage) && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {[details.pnr && t('travel.ops.legacyPnr') + ': ' + details.pnr,
                details.baggage && t('travel.booking.fields.baggage') + ': ' + details.baggage].filter(Boolean).join(' · ')}
            </p>
          )}
          {expandedItems[index] && (item.travelerIds || []).length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200">{t('travel.ops.passengerTicketDetails')}</h3>
              {buildTravelerOccurrences(item.travelerIds).map(({ key, travelerId, absoluteIndex, occurrence }) => {
                const traveler = activeTravelers.find((record) => String(record._id) === String(travelerId));
                const passenger = details.passengerTickets?.[absoluteIndex] || {};
                const edit = (updates) => updateTicketPassengerDetails(index, absoluteIndex, updates);
                return (
                  <article key={key} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                    <h4 className="text-xs font-bold text-cyan-800 dark:text-cyan-300">
                      {traveler ? getTravelerLabel(traveler) : travelerId}{occurrence > 0 ? ' · ' + (occurrence + 1) : ''}
                    </h4>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {renderStandalonePassengerType(passenger.paxType, (value) => edit({ paxType: value }))}
                      <TextField labelKey="travel.booking.fields.ticketNumber" value={passenger.ticketNumber} disabled={accountingLocked}
                        onChange={(value) => edit({ ticketNumber: value })} />
                      {(shared || multiCity) && <TextField labelKey="travel.ops.passengerPnr" value={passenger.pnr} disabled={accountingLocked}
                        onChange={(value) => edit({ pnr: value })} />}
                    </div>
                    {!multiCity && !shared && renderStandaloneFlights(passenger, edit, roundTrip)}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (item.itemType === 'visit_visa') {
      const details = item.visaDetails || {};
      const travelers = buildTravelerOccurrences(item.travelerIds || []);
      const edit = (key, value) => updateItemDetails(index, 'visaDetails', key, value);
      const visaTypes = standaloneVisaTypes;
      return (
        <StandaloneDetailsCard icon={FaPassport} titleKey="travel.ops.visaDetails">
          <div className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <TravelCompactAutocomplete labelKey="travel.booking.fields.country"
              value={details.country || ''} savedLabel={details.country || ''} records={travelCountryRecords}
              getLabel={getTravelCountryLabel} getMeta={getTravelCountryCode} disabled={accountingLocked}
              onChange={(value) => edit('country', value)} />
            <label className="min-w-0">
              <FieldLabel>{t('travel.ops.visaType')}</FieldLabel>
              <select value={details.visaType || ''} disabled={accountingLocked} className={selectClass}
                onChange={(event) => edit('visaType', event.target.value)}>
                <option value="">—</option>
                {details.visaType && !visaTypes.some(([value]) => value === details.visaType) &&
                  <option value={details.visaType}>{details.visaType}</option>}
                {visaTypes.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
              </select>
            </label>
            <TextField labelKey="travel.booking.fields.duration" value={details.duration} disabled={accountingLocked}
              onChange={(value) => edit('duration', value)} />
            <TravelOperationFields type="visa" data={details} disabled={accountingLocked} onEdit={edit} />
            {travelers.length === 0 && !details.travelerId && <TextField labelKey="travel.booking.fields.passportNumber"
              value={details.passportNumber} disabled={accountingLocked} onChange={(value) => edit('passportNumber', value)} />}
          </div>
          <details className="mt-2 rounded-lg border border-cyan-100 p-2 dark:border-cyan-900">
            <summary className="cursor-pointer text-xs font-bold">{t('travel.ops.visaAdditionalDetails')}</summary>
            <div className="mt-2">
              <TextField labelKey="travel.ops.applicationReference" value={details.reference} disabled={accountingLocked}
                onChange={(value) => edit('reference', value)} />
            </div>
          </details>
          {travelers.map(({ key, absoluteIndex, travelerId, occurrence }) => {
            const traveler = activeTravelers.find((record) => String(record._id) === String(travelerId));
            const visa = details.travelerVisas?.[absoluteIndex] || {};
            const editTraveler = (field, value) => updateVisaTravelerDetail(index, absoluteIndex, field, value);
            const passport = traveler?.passportNumber || visa.passportNumber;
            return (
              <article key={key} className="mt-2 rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
                <h4 className="mb-2 text-xs font-bold text-cyan-800 dark:text-cyan-300">
                  {traveler ? getTravelerLabel(traveler) : travelerId}{occurrence > 0 ? ' · ' + (occurrence + 1) : ''}
                </h4>
                {passport && <p className="mb-2 text-xs text-slate-600 dark:text-slate-300">
                  {t('travel.booking.fields.passportNumber')}: {passport}
                </p>}
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {renderStandalonePassengerType(visa.paxType, (value) => editTraveler('paxType', value))}
                  <TravelOperationFields type="visa" data={visa} disabled={accountingLocked} onEdit={editTraveler} />
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-bold">{t('travel.ops.visaAdditionalDetails')}</summary>
                  <div className="mt-2"><TextField labelKey="travel.ops.applicationReference" value={visa.reference} disabled={accountingLocked}
                    onChange={(value) => editTraveler('reference', value)} /></div>
                </details>
              </article>
            );
          })}
        </StandaloneDetailsCard>
      );
    }

    if (item.itemType === 'hotel') {
      const details = item.hotelDetails || {};
      const filteredHotels = filterHotelsByCity(activeHotels, details.city);
      const invalidDates = details.checkIn && details.checkOut && details.checkOut <= details.checkIn;
      const overlap = details.checkIn && details.checkOut > details.checkIn && formState.bookingItems.some((other, otherIndex) =>
        otherIndex !== index && other.itemType === 'hotel' && other.hotelDetails?.checkIn &&
        other.hotelDetails.checkOut > other.hotelDetails.checkIn &&
        details.checkIn < other.hotelDetails.checkOut && other.hotelDetails.checkIn < details.checkOut);

      return (
        <StandaloneDetailsCard icon={FaHotel} titleKey="travel.ops.accommodationDetails" accent="violet">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <TravelCityAutocomplete
              inputId={`hotel-city-${index}`}
              onSearch={searchBookingCities}
              value={details.city || ''}
              onChange={(value) => updateHotelCity(index, value)}
              cities={activeCities}
              hotels={activeHotels}
              onCreate={canManageHotels ? createCityInline : null}
              disabled={accountingLocked}
            />

            <TravelCompactAutocomplete
              labelKey="travel.booking.fields.hotel"
              value={getRecordId(details.hotelId) || ''}
              savedLabel={details.hotelDisplayName || ''}
              records={filteredHotels}
              onSearch={(query) => searchBookingHotels(query, details.city)}
              searchScope={details.city || ''}
              getSearchTerms={hotelSearchTerms}
              disabled={accountingLocked}
              getLabel={getHotelLabel}
              getMeta={(hotel) => hotel?.country || ''}
              placeholderKey="travel.placeholders.hotelName"
              onChange={(value, hotel) => {
                if (!value) {
                  updateItemDetailFields(index, 'hotelDetails', { hotelId: '', hotelDisplayName: '' });
                  return;
                }
                if (hotel) setHotels((current) => upsertRecord(current, hotel));
                selectHotelForItem(index, hotel);
              }}
              onQuickAdd={
                canManageHotels
                  ? (query) => {
                      if (!details.city) {
                        setFormError(t('travel.booking.alerts.selectCityFirst'));
                        document.getElementById(`hotel-city-${index}`)?.focus();
                        return;
                      }
                      return (
                      openModal('hotel', 'quick', {
                        query,
                        itemIndex: index,
                        city: details.city,
                      })
                      );
                    }
                  : null
              }
              onAddDetails={
                canManageHotels
                  ? (query) => {
                      if (!details.city) {
                        setFormError(t('travel.booking.alerts.selectCityFirst'));
                        document.getElementById(`hotel-city-${index}`)?.focus();
                        return;
                      }
                      return (
                      openModal('hotel', 'details', {
                        query,
                        itemIndex: index,
                        city: details.city,
                      })
                      );
                    }
                  : null
              }
            />

            <TextField
              labelKey="travel.booking.fields.checkIn"
              type="date"
              value={details.checkIn}
              disabled={accountingLocked}
              onChange={(value) => updateHotelDate(index, 'checkIn', value)}
            />

            <TextField
              labelKey="travel.booking.fields.checkOut"
              type="date"
              value={details.checkOut}
              disabled={accountingLocked}
              onChange={(value) => updateHotelDate(index, 'checkOut', value)}
            />
            <TextField labelKey="travel.ops.totalNights" type="number" min="0" step="1"
              value={details.nights ?? ''} disabled={accountingLocked || Boolean(details.checkIn && details.checkOut)}
              onChange={(value) => updateItemDetails(index, 'hotelDetails', 'nights', value)} />

            <TextField
              labelKey="travel.booking.fields.confirmationNumberOptional"
              value={details.confirmationNumber}
              disabled={accountingLocked}
              onChange={(value) =>
                updateItemDetails(index, 'hotelDetails', 'confirmationNumber', value)
              }
            />
          </div>
          {(invalidDates || overlap) && <ul aria-live="polite" className="mt-2 space-y-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
            {invalidDates && <li>{t('travel.ops.customHotelCheckoutAfterCheckIn')}</li>}
            {overlap && <li>{t('travel.ops.hotelStayOverlap')}</li>}
          </ul>}
        </StandaloneDetailsCard>
      );
    }

    if (item.itemType === 'umrah_package') {
      const details = item.umrahDetails || {};
      const ticketDetails = item.ticketDetails || {};

      const makkahHotels = activeHotels.filter((hotel) => {
        const city = String(hotel?.city || '').toLowerCase();

        return city.includes('makkah') || city.includes('mecca');
      });

      const madinahHotels = activeHotels.filter((hotel) => {
        const city = String(hotel?.city || '').toLowerCase();

        return city.includes('madinah') || city.includes('madina') || city.includes('medina');
      });

      return (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {expandedItems[index] && <>

          {details.packageMode === 'custom_component_package' && <TravelCompactAutocomplete
            labelKey="travel.booking.fields.airline"
            value={ticketDetails.airlineId || ''}
            records={activeAirlines}
            getLabel={getAirlineLabel}
            getMeta={getAirlineMeta}
            placeholderKey="travel.airlines.search"
            emptyKey="travel.airlines.empty"
            disabled={accountingLocked}
            onChange={(value, airline) =>
              updateTicketMasterSelection(
                index,
                'airlineId',
                'airline',
                value ? airline : null,
                getAirlineText
              )
            }
          />}

          {details.packageMode !== 'custom_component_package' && <>
          {renderCompleteServiceDetails(item, index, { makkah: makkahHotels, madinah: madinahHotels })}

          {renderPackageAllocations(item, index)}
          </>}
          </>}
          {renderUmrahComponents(item, index)}
          {details.packageMode === 'custom_component_package' && readComponentStays(details).length > 0 &&
            renderUmrahNightsSummary(readComponentStays(details))}
          {(details.packageMode === 'custom_component_package' || !expandedItems[index]) &&
            (expandedItems[index] || getPackageVoucherMovements(item).some((row) => !row.suppressed)) &&
            renderPackageVoucherTransport(item, index)}
        </div>
      );
    }

    const operation = {
      transport: [FaShuttleVan, 'customTransportDetails', 'transportDetails', [
        ['pickup', 'pickupLocation', 'text', FaMapMarkerAlt], ['dropoff', 'dropoffLocation', 'text', FaMapMarkerAlt],
        ['dateTime', 'pickupDateTime', 'datetime-local', FaCalendarAlt], ['vehicleType', 'vehicleType'],
      ], 'emerald'],
      appointment: [FaCalendarAlt, 'appointmentDetails', 'appointmentDetails', [
        ['dateTime', 'appointmentDateTime', 'datetime-local', FaCalendarAlt], ['location', 'appointmentLocation', 'text', FaMapMarkerAlt],
        ['reference', 'reference'],
      ]],
      token: [FaHashtag, 'tokenDetails', 'tokenDetails', [
        ['tokenNumber', 'tokenNumber'], ['tokenDate', 'tokenDate', 'date', FaCalendarAlt],
      ]],
      insurance: [FaClipboardList, 'insuranceDetails', 'insuranceDetails', [
        ['policyNumber', 'policyNumber'], ['coverageStartDate', 'coverageStartDate', 'date', FaCalendarAlt],
        ['coverageExpiryDate', 'coverageExpiryDate', 'date', FaCalendarAlt],
      ]],
    }[item.itemType];
    return (
      <div className="space-y-2">
        {operation && (() => {
          const [Icon, label, group, fields, accent] = operation;
          const values = item[group] || {};
          const edit = (key, value) => updateItemDetails(index, group, key, value);
          return (
            <StandaloneDetailsCard icon={Icon} titleKey={'travel.ops.' + label} accent={accent}>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {fields.map(([key, fieldLabel, type, icon]) => (
                  <TextField key={key} labelKey={'travel.ops.' + fieldLabel} labelIcon={icon} type={type}
                    value={values[key]} disabled={accountingLocked} onChange={(value) => edit(key, value)} />
                ))}
                {item.itemType !== 'transport' && <label className="block min-w-0">
                  <FieldLabel>{t('travel.ops.serviceNotes')}</FieldLabel>
                  <textarea value={values.notes || ''} disabled={accountingLocked}
                    onChange={(event) => edit('notes', event.target.value)} rows={2}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900" />
                </label>}
              </div>
            </StandaloneDetailsCard>
          );
        })()}
        {item.itemType !== 'transport' && <label className="block">
          <FieldLabel>{t('travel.booking.fields.description')}</FieldLabel>
          <textarea value={item.description || ''} disabled={accountingLocked}
            onChange={(event) => updateItemField(index, 'description', event.target.value)} rows={2}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
        </label>}
      </div>
    );
  };

  const renderInvoiceAdditionalChargesFields = (itemIndex) => {
    if (itemIndex !== 0) return null;

    return (
      <div className="col-span-full grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MoneyField
          labelKey="travel.booking.fields.additionalCharges"
          value={formState.additionalCharges}
          currency={baseCurrency}
          disabled={accountingLocked}
          onChange={(value) => updateRoot('additionalCharges', value)}
        />

        <label>
          <FieldLabel>{t('travel.booking.fields.additionalChargesNotes')}</FieldLabel>
          <input
            type="text"
            value={formState.additionalChargesNotes || ''}
            disabled={accountingLocked}
            onChange={(event) => updateRoot('additionalChargesNotes', event.target.value)}
            placeholder={t('travel.booking.placeholders.additionalChargesNotes')}
            className={fieldClass}
          />
        </label>
      </div>
    );
  };

  const renderPaxPricing = (item, itemIndex) => {
    const rows =
      Array.isArray(item.paxPricing) && item.paxPricing.length
        ? item.paxPricing
        : [createEmptyPaxPricingRow('adult')];

    const renderPaxRow = (row, rowIndex) => {
      const paxType = row?.paxType || 'adult';
      const label = paxType === 'child' ? 'Child' : paxType === 'infant' ? 'Infant' : 'Adult';
      const rowKey = row?.uiKey || `${paxType}-${rowIndex}`;
      const showRowVendor =
        Boolean(row?.vendorId || row?.vendorPartyId) || Boolean(openRowVendorKeys[rowKey]);

      return (
        <div
          key={rowKey}
          className={`relative grid items-end gap-2 rounded-lg border border-slate-200 bg-white p-2 ${
            showRowVendor
              ? 'grid-cols-[76px_72px_minmax(105px,0.7fr)_minmax(105px,0.7fr)_minmax(260px,1.6fr)_112px]'
              : 'grid-cols-[76px_72px_minmax(150px,1fr)_minmax(150px,1fr)_112px]'
          }`}
        >
          <div className="pb-2">
            <span
              className={`inline-flex rounded-full px-2.5 py-1 text-xs font-black ${
                paxType === 'adult'
                  ? 'bg-cyan-50 text-cyan-700'
                  : paxType === 'child'
                    ? 'bg-violet-50 text-violet-700'
                    : 'bg-amber-50 text-amber-700'
              }`}
            >
              {label}
            </span>
          </div>

          <label className="min-w-0">
            <FieldLabel>{t('travel.ops.systemQty')}</FieldLabel>

            <input
              type="number"
              min="0"
              step="1"
              value={row?.count ?? ''}
              disabled={accountingLocked}
              onChange={(event) =>
                updatePaxPricingRow(itemIndex, rowIndex, 'count', event.target.value)
              }
              className={fieldClass}
            />
          </label>

          <MoneyField
            labelKey="travel.booking.fields.costPrice"
            value={row?.costPrice}
            disabled={accountingLocked}
            currency={item.costCurrency}
            side="cost"
            baseCurrency={baseCurrency}
            onRateClick={openCurrencyRateModal}
            onChange={(value) => updatePaxPricingRow(itemIndex, rowIndex, 'costPrice', value)}
          />

          <MoneyField
            labelKey="travel.booking.fields.sellingPrice"
            value={row?.sellingPrice}
            disabled={accountingLocked}
            currency={item.sellingCurrency}
            side="sale"
            baseCurrency={baseCurrency}
            onRateClick={openCurrencyRateModal}
            onChange={(value) => updatePaxPricingRow(itemIndex, rowIndex, 'sellingPrice', value)}
          />

          {showRowVendor && (
            <div className="relative z-30 min-w-0">
              <TravelCompactAutocomplete
                labelKey="travel.booking.fields.vendor"
                value={getVendorCounterpartyValue(row)}
                records={vendorCounterparties}
                disabled={accountingLocked}
                getLabel={getVendorLabel}
                getMeta={getVendorMeta}
                placeholderKey="travel.placeholders.vendorName"
                onChange={(value, record) =>
                  updatePaxRowVendorCounterparty(itemIndex, rowIndex, value, record)
                }
                onQuickAdd={
                  canManageVendors
                    ? (query) => quickAddRecord('vendor', query, { itemIndex, rowIndex })
                    : null
                }
                onAddDetails={
                  canManageVendors
                    ? (query) => openModal('vendor', 'details', { query, itemIndex, rowIndex })
                    : null
                }
              />
            </div>
          )}

          <div className="flex h-10 items-center justify-end gap-2">
            {!accountingLocked && (
              <>
                <button
                  type="button"
                  onClick={() => addPaxPricingRow(itemIndex, rowIndex, paxType)}
                  className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-cyan-50 text-cyan-700 transition hover:bg-cyan-100"
                  title="Add row"
                  aria-label="Add row"
                >
                  <FaPlus aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setOpenRowVendorKeys((current) => ({ ...current, [rowKey]: true }))
                  }
                  className={`inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700 transition hover:bg-amber-100 ${
                    showRowVendor ? 'ring-1 ring-amber-200' : ''
                  }`}
                  title="Add vendor"
                  aria-label="Add vendor"
                >
                  <FaUserTie aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => removePaxPricingRow(itemIndex, rowIndex)}
                  className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600 transition hover:bg-rose-100"
                  title="Delete row"
                  aria-label="Delete row"
                >
                  <FaTrash aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>
      );
    };

    const sourceTotals = calculateBookingItemSourceTotals({ ...item, paxPricing: rows });

    return (
      <div className="relative z-10 mt-3 overflow-visible rounded-xl border border-cyan-100 bg-gradient-to-br from-cyan-50/60 via-white to-sky-50/50 p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-black text-slate-900">{t('travel.ops.paxRates')}</p>
          </div>

          {!accountingLocked && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => addPaxPricingRow(itemIndex, null, 'child')}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2.5 text-xs font-extrabold text-violet-700 transition hover:bg-violet-100"
              >
                <FaPlus aria-hidden="true" />
                Child
              </button>

              <button
                type="button"
                onClick={() => addPaxPricingRow(itemIndex, null, 'infant')}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-xs font-extrabold text-amber-700 transition hover:bg-amber-100"
              >
                <FaPlus aria-hidden="true" />
                Infant
              </button>
            </div>
          )}
        </div>

        <div className="relative overflow-visible">
          <div className="min-w-[760px] space-y-2 overflow-visible">{rows.map(renderPaxRow)}</div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {renderInvoiceAdditionalChargesFields(itemIndex)}

          <label>
            <FieldLabel>{t('travel.fields.currency')}</FieldLabel>

            <CurrencySelect
              value={item.costCurrency}
              disabled={accountingLocked}
              onChange={(value) => updateItemCurrency(itemIndex, value)}
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
              <p className="text-[10px] font-extrabold uppercase text-slate-400">{t('travel.ops.costTotal')}</p>

              <p className="mt-1 text-sm font-black text-slate-800">
                {formatMoney(sourceTotals.cost, item.costCurrency)}
              </p>
            </div>

            <div className="rounded-lg border border-cyan-100 bg-white px-3 py-2">
              <p className="text-[10px] font-extrabold uppercase text-cyan-500">{t('travel.ops.saleTotal')}</p>

              <p className="mt-1 text-sm font-black text-cyan-700">
                {formatMoney(sourceTotals.selling, item.sellingCurrency)}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderHotelRoomPricing = (item, itemIndex) => {
    const details = item.hotelDetails || {};

    const roomRows = Array.isArray(details.roomPricing) ? details.roomPricing : [];

    const chargePerRoom = details.chargePerRoom === true;

    const sourceTotals = calculateBookingItemSourceTotals(item);

    return (
      <div className="mt-2 rounded-xl border border-violet-100 bg-violet-50/40 p-3 dark:border-violet-900 dark:bg-violet-950/30">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="flex items-center gap-2 text-xs font-bold text-violet-900 dark:text-violet-200">
              <FaHotel aria-hidden="true" />{t('travel.ops.standaloneRoomPricing')}
            </p>

            <p className="mt-0.5 text-[11px] font-semibold text-slate-500">
              {chargePerRoom ? 'Room × Rate × Nights' : 'Persons × Rate × Nights'} —{' '}
              {numberValue(details.nights)} night(s)
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-violet-200 bg-white px-3">
              <input
                type="checkbox"
                checked={chargePerRoom}
                disabled={accountingLocked}
                onChange={(event) =>
                  updateItemDetails(
                    itemIndex,
                    'hotelDetails',
                    'chargePerRoom',
                    event.target.checked
                  )
                }
                className="h-4 w-4 accent-violet-600"
              />

              <span className="text-xs font-extrabold text-slate-700">{t('travel.ops.perRoom')}</span>
            </label>

            {!accountingLocked && (
              <button
                type="button"
                onClick={() => addHotelRoomPricingRow(itemIndex)}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 px-3 text-xs font-extrabold text-white shadow-sm transition hover:-translate-y-0.5"
              >
                <FaPlus aria-hidden="true" />
                {t('travel.ops.addRoom')}
              </button>
            )}
          </div>
        </div>

        {roomRows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-violet-200 px-3 py-2 text-center text-xs text-slate-600 dark:border-violet-900 dark:text-slate-300">
            {t('travel.ops.noStandaloneRooms')}
          </p>
        ) : (
          <div className="space-y-2 overflow-x-auto">
            <div className="min-w-[650px] space-y-2">
              {roomRows.map((room, roomIndex) => {
                const customOccupancy = ['family', 'sharing', 'custom'].includes(room.roomType);

                return (
                  <div
                    key={`${itemIndex}-room-${roomIndex}`}
                    className="grid grid-cols-[135px_68px_68px_minmax(115px,1fr)_minmax(115px,1fr)_36px] items-end gap-2 rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <label className="min-w-0">
                      <FieldLabel>{t('travel.ops.roomKind')}</FieldLabel>

                      <select
                        value={room.roomType || 'double'}
                        disabled={accountingLocked}
                        onChange={(event) =>
                          updateHotelRoomPricingRow(
                            itemIndex,
                            roomIndex,
                            'roomType',
                            event.target.value
                          )
                        }
                        className={selectClass}
                      >
                        {hotelRoomTypeOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="min-w-0">
                      <FieldLabel>{t('travel.ops.perPerson')}</FieldLabel>

                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={room.occupancy ?? ''}
                        disabled={accountingLocked || chargePerRoom || !customOccupancy}
                        onChange={(event) =>
                          updateHotelRoomPricingRow(
                            itemIndex,
                            roomIndex,
                            'occupancy',
                            event.target.value
                          )
                        }
                        className={fieldClass}
                      />
                    </label>

                    <label className="min-w-0">
                      <FieldLabel>{t('travel.ops.paxRooms')}</FieldLabel>

                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={room.quantity ?? ''}
                        disabled={accountingLocked || !chargePerRoom}
                        onChange={(event) =>
                          updateHotelRoomPricingRow(
                            itemIndex,
                            roomIndex,
                            'quantity',
                            event.target.value
                          )
                        }
                        className={fieldClass}
                      />
                    </label>

                    <MoneyField
                      labelKey="travel.booking.fields.costPrice"
                      value={room.costPrice}
                      disabled={accountingLocked}
                      currency={item.costCurrency}
                      side="cost"
                      baseCurrency={baseCurrency}
                      onRateClick={openCurrencyRateModal}
                      onChange={(value) =>
                        updateHotelRoomPricingRow(itemIndex, roomIndex, 'costPrice', value)
                      }
                    />

                    <MoneyField
                      labelKey="travel.booking.fields.sellingPrice"
                      value={room.sellingPrice}
                      disabled={accountingLocked}
                      currency={item.sellingCurrency}
                      side="sale"
                      baseCurrency={baseCurrency}
                      onRateClick={openCurrencyRateModal}
                      onChange={(value) =>
                        updateHotelRoomPricingRow(itemIndex, roomIndex, 'sellingPrice', value)
                      }
                    />

                    <div className="flex h-10 items-center justify-center">
                      {!accountingLocked && (
                        <button
                          type="button"
                          onClick={() => removeHotelRoomPricingRow(itemIndex, roomIndex)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-xs text-rose-600 transition hover:bg-rose-100 sm:h-9 sm:w-9 sm:text-sm"
                          title="Remove room"
                        >
                          <FaTrash aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {room.roomType === 'custom' && (
                      <div className="col-span-full">
                        <TextField
                          labelKey="travel.booking.fields.roomType"
                          value={room.customRoomType}
                          disabled={accountingLocked}
                          onChange={(value) =>
                            updateHotelRoomPricingRow(itemIndex, roomIndex, 'customRoomType', value)
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {renderInvoiceAdditionalChargesFields(itemIndex)}

          <label>
            <FieldLabel>{t('travel.fields.currency')}</FieldLabel>

            <CurrencySelect
              value={item.costCurrency}
              disabled={accountingLocked}
              onChange={(value) => updateItemCurrency(itemIndex, value)}
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
              <p className="text-[10px] font-extrabold uppercase text-slate-400">{t('travel.ops.costTotal')}</p>

              <p className="mt-1 text-sm font-black text-slate-800">
                {formatMoney(sourceTotals.cost, item.costCurrency)}
              </p>
            </div>

            <div className="rounded-lg border border-violet-100 bg-white px-3 py-2">
              <p className="text-[10px] font-extrabold uppercase text-violet-500">{t('travel.ops.saleTotal')}</p>

              <p className="mt-1 text-sm font-black text-violet-700">
                {formatMoney(sourceTotals.selling, item.sellingCurrency)}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderQuantityPricing = (item, itemIndex) => {
    const pricing = item.quantityPricing || {
      quantity: 1,
      unitLabel: 'Quantity',
      costPrice: '',
      sellingPrice: '',
    };

    const sourceTotals = calculateBookingItemSourceTotals({
      ...item,
      quantityPricing: pricing,
    });

    return (
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {renderInvoiceAdditionalChargesFields(itemIndex)}

        <label className="min-w-0">
          <FieldLabel>{t('travel.ops.systemQty')}</FieldLabel>

          <input
            type="number"
            min="1"
            step="1"
            value={pricing.quantity ?? ''}
            disabled={accountingLocked}
            onChange={(event) => updateQuantityPricing(itemIndex, 'quantity', event.target.value)}
            className={fieldClass}
          />
        </label>

        <MoneyField
          labelKey="travel.booking.fields.costPrice"
          value={pricing.costPrice}
          disabled={accountingLocked}
          currency={item.costCurrency}
          side="cost"
          baseCurrency={baseCurrency}
          onRateClick={openCurrencyRateModal}
          onChange={(value) => updateQuantityPricing(itemIndex, 'costPrice', value)}
        />

        <MoneyField
          labelKey="travel.booking.fields.sellingPrice"
          value={pricing.sellingPrice}
          disabled={accountingLocked}
          currency={item.sellingCurrency}
          side="sale"
          baseCurrency={baseCurrency}
          onRateClick={openCurrencyRateModal}
          onChange={(value) => updateQuantityPricing(itemIndex, 'sellingPrice', value)}
        />

        <label>
          <FieldLabel>{t('travel.fields.currency')}</FieldLabel>

          <CurrencySelect
            value={item.costCurrency}
            disabled={accountingLocked}
            onChange={(value) => updateItemCurrency(itemIndex, value)}
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <p className="text-[10px] font-extrabold uppercase text-slate-400">{t('travel.ops.costTotal')}</p>

            <p className="mt-1 text-sm font-black text-slate-800">
              {formatMoney(sourceTotals.cost, item.costCurrency)}
            </p>
          </div>

          <div className="rounded-lg border border-cyan-100 bg-white px-3 py-2">
            <p className="text-[10px] font-extrabold uppercase text-cyan-500">{t('travel.ops.saleTotal')}</p>

            <p className="mt-1 text-sm font-black text-cyan-700">
              {formatMoney(sourceTotals.selling, item.sellingCurrency)}
            </p>
          </div>
        </div>
      </div>
    );
  };

  const getFlightDateIssues = (item) => {
    if (!['air_ticket', 'umrah_package'].includes(item.itemType)) return [];
    const ticket = item.ticketDetails || {};
    const earlierArrival = (departure, arrival) => Boolean(departure && arrival && Date.parse(arrival) < Date.parse(departure));
    const issueFor = (flight, label) => {
      if (!flight) return [];
      const outbound = earlierArrival(flight.departureDateTime, flight.arrivalDateTime);
      const returning = earlierArrival(flight.returnDateTime, flight.returnArrivalDateTime);
      return outbound || returning ? [label] : [];
    };
    if (item.umrahDetails?.packageMode === 'custom_component_package') {
      return (item.umrahDetails.components || []).flatMap((component, index) =>
        component.componentType === 'air_ticket'
          ? issueFor(component.operations, `${t('travel.booking.fields.component')} ${index + 1}`) : []);
    }
    if (ticket.journeyType === 'multi_city' && ticket.sectors?.length) {
      return ticket.sectors.flatMap((sector, index) => issueFor(sector, `${t('travel.ops.sectorOf')} ${index + 1}`));
    }
    return [
      ...issueFor(ticket, t('travel.ops.flightDetails')),
      ...(ticket.passengerTickets || []).flatMap((passenger, index) =>
        issueFor(passenger, passenger.passengerName || `${t('travel.ops.passengerTicketDetails')} ${index + 1}`)),
    ];
  };

  const renderInvoiceRow = (item, index) => {
    const flightDateIssues = getFlightDateIssues(item);
    const useComponents =
      item.itemType === 'umrah_package' &&
      item.umrahDetails?.packageMode === 'custom_component_package';
    const isMultiCity =
      item.itemType === 'air_ticket' && item.ticketDetails?.journeyType === 'multi_city';
    const rowVendorsActive = !useComponents && !isMultiCity && isRowVendorMode(item);

    return (
      <div
        id={`travel-booking-item-${index}`}
        key={item._id || item.uiKey || index}
        className="relative scroll-mt-24 overflow-visible rounded-xl border border-slate-200 bg-white shadow-sm transition hover:border-cyan-200 hover:shadow-md"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-gradient-to-r from-slate-50 via-white to-cyan-50/50 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500 to-blue-600 text-xs font-black text-white shadow-sm">
              {index + 1}
            </span>

            <span className="truncate text-xs font-extrabold text-slate-600">
              {getDefaultServiceTitle(item)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => toggleItemDetails(index)}
              className="inline-flex h-8 gap-1 px-2 text-xs font-bold items-center justify-center rounded-lg border border-cyan-100 bg-white text-cyan-700 transition hover:bg-cyan-50"
              title={t('travel.booking.actions.optionalDetails')}
              aria-expanded={Boolean(expandedItems[index])}
            >
              <span>{t(expandedItems[index] ? 'travel.ops.collapse' : 'travel.booking.actions.optionalDetails')}</span>
              {expandedItems[index] ? (
                <FaChevronUp aria-hidden="true" />
              ) : (
                <FaChevronDown aria-hidden="true" />
              )}
            </button>

            {!accountingLocked && formState.bookingItems.length > 1 && (
              <button
                type="button"
                onClick={() => removeBookingItem(index)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-rose-500 to-red-600 text-white shadow-sm transition hover:-translate-y-0.5"
                title={t('travel.booking.actions.removeItem')}
              >
                <FaTrash aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="p-3">
          {flightDateIssues.length > 0 && (
            <p role="status" className="mb-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100">
              {t('travel.ops.arrivalBeforeDeparture')} {flightDateIssues.join(', ')}
            </p>
          )}
          <div
            className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
              showServiceAndTitle
                ? useComponents
                  ? 'xl:grid-cols-3'
                  : 'xl:grid-cols-4'
                : useComponents
                  ? 'xl:grid-cols-1'
                  : 'xl:grid-cols-2'
            }`}
          >
            <label className="min-w-0">
              <FieldLabel>{t('travel.booking.fields.bookingItem')}</FieldLabel>

              <select
                data-booking-item-type
                value={item.itemType || 'service'}
                disabled={accountingLocked}
                onChange={(event) => updateItemField(index, 'itemType', event.target.value)}
                className={selectClass}
              >
                {bookingItemTypeOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </option>
                ))}
              </select>
            </label>

            {showServiceAndTitle && (
              <>
                <TravelCompactAutocomplete
                  labelKey="travel.booking.fields.service"
                  value={getRecordId(item.serviceId) || ''}
                  records={activeServices}
                  disabled={accountingLocked}
                  getLabel={getServiceLabel}
                  getMeta={(service) => service?.code || ''}
                  placeholderKey="travel.placeholders.serviceName"
                  onChange={(_, service) => selectServiceForItem(index, service || {})}
                  onQuickAdd={
                    canManageServices
                      ? (query) =>
                          openModal('service', 'quick', {
                            query,
                            itemIndex: index,
                          })
                      : null
                  }
                  onAddDetails={
                    canManageServices
                      ? (query) =>
                          openModal('service', 'details', {
                            query,
                            itemIndex: index,
                          })
                      : null
                  }
                />

                <TextField
                  labelKey="travel.booking.fields.itemTitle"
                  value={item.title}
                  disabled={accountingLocked}
                  onChange={(value) => updateItemField(index, 'title', value)}
                />
              </>
            )}

            {!useComponents && !isMultiCity && (
              <div>
                <TravelCompactAutocomplete
                  labelKey="travel.booking.fields.vendor"
                  value={getVendorCounterpartyValue(item)}
                  records={vendorCounterparties}
                  disabled={accountingLocked || rowVendorsActive}
                  getLabel={getVendorLabel}
                  getMeta={getVendorMeta}
                  placeholderKey="travel.placeholders.vendorName"
                  onChange={(value, record) => updateItemVendorCounterparty(index, value, record)}
                  onQuickAdd={
                    canManageVendors && !rowVendorsActive
                      ? (query) => quickAddRecord('vendor', query, { itemIndex: index })
                      : null
                  }
                  onAddDetails={
                    canManageVendors && !rowVendorsActive
                      ? (query) => openModal('vendor', 'details', { query, itemIndex: index })
                      : null
                  }
                />
                {rowVendorsActive && (
                  <p className="mt-1 text-[11px] font-bold text-amber-700">Row vendors active</p>
                )}
              </div>
            )}
          </div>

          {item.itemType === 'umrah_package' && renderPackageInformation(item, index)}

          {!useComponents &&
            ['air_ticket', 'visit_visa'].includes(item.itemType) &&
            !isMultiCity &&
            renderPaxPricing(item, index)}

          {!useComponents &&
            item.itemType === 'umrah_package' &&
            item.umrahDetails?.packageMode !== 'custom_component_package' &&
            renderPaxPricing(item, index)}

          {!useComponents &&
            ['transport', 'appointment', 'token', 'insurance', 'service', 'other'].includes(
              item.itemType
            ) &&
            renderQuantityPricing(item, index)}

          {expandedItems[index] && item.itemType !== 'umrah_package' && renderTravelerPicker(item, index)}

          {renderAdvancedDetails(item, index)}
          {item.itemType === 'hotel' && renderHotelRoomPricing(item, index)}
          {item.itemType === 'hotel' && !formState.bookingItems.slice(index + 1).some((entry) => entry.itemType === 'hotel') && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-100 bg-violet-50/40 px-3 py-2 dark:border-violet-900 dark:bg-violet-950/30">
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-violet-900 dark:text-violet-200">
                <div className="flex gap-1.5"><dt>{t('travel.ops.totalHotelStays')}</dt>
                  <dd className="font-bold tabular-nums">{formState.bookingItems.filter((entry) => entry.itemType === 'hotel').length}</dd>
                </div>
                <div className="flex gap-1.5"><dt>{t('travel.ops.totalHotelNights')}</dt>
                  <dd className="font-bold tabular-nums">{formState.bookingItems.reduce((sum, entry) => {
                    if (entry.itemType !== 'hotel') return sum;
                    const stay = entry.hotelDetails || {};
                    if (stay.checkIn && stay.checkOut) return sum + (hotelStayNightCount(stay.checkIn, stay.checkOut) ?? 0);
                    return sum + (!stay.checkIn && !stay.checkOut ? parseOptionalStayNights(stay.nights) ?? 0 : 0);
                  }, 0)}</dd>
                </div>
              </dl>
              {!accountingLocked && <TravelActionButton icon={FaPlus} variant="secondary" onClick={addAnotherHotel}>
                {t('travel.booking.actions.addAnotherHotel')}
              </TravelActionButton>}
            </div>
          )}
        </div>
      </div>
    );
  };

  const attachments = formState.attachments || [];

  const customerPaymentRows = formState.customerPayments?.length
    ? formState.customerPayments
    : [createEmptyCustomerPayment()];

  const canSubmitFinal = !saving && !loading && (!isEditMode || !accountingLocked);
  const canSaveDocumentVersion = isEditMode ? canEdit : canCreate;
  const canViewVoucher = hasPermission('travel.bookings.view');
  const hasEligibleSavedVoucherBooking = isEditMode && isVoucherEligible(formState.status);
  const canSaveForVoucher = canSaveDocumentVersion && canEdit && canViewVoucher && !accountingLocked &&
    (!isEditMode || hasEligibleSavedVoucherBooking || ['draft', 'quotation'].includes(formState.status));
  const documentSaveChoices = getTravelDocumentSaveChoices({
    isEditMode,
    postedInvoiceEditing,
    currentStatus: formState.status,
  });

  return (
    <div className="min-h-full min-w-0 overflow-x-hidden bg-gradient-to-br from-slate-50 via-white to-cyan-50/60 p-3 sm:p-4 md:p-5 lg:p-6">
      <TravelErrorModal open={Boolean(formError)} message={formError} onClose={() => setFormError('')} />

      {voucherPrompt && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-4" role="dialog"
          aria-modal="true" aria-labelledby="voucher-action-title">
          <div className="w-full max-w-lg rounded-xl border border-teal-200 bg-white p-4 shadow-xl dark:border-teal-800 dark:bg-slate-900">
            <h2 id="voucher-action-title" className="text-lg font-bold">{t('travel.voucher.' + voucherPrompt.type)}</h2>
            <p className="my-3 text-sm text-slate-700 dark:text-slate-200">
              {t(hasEligibleSavedVoucherBooking ? 'travel.voucher.chooseSavedInvoice' : 'travel.voucher.confirmInvoiceFirst')}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <TravelActionButton variant="secondary" onClick={() => setVoucherPrompt(null)}>Cancel</TravelActionButton>
              {hasEligibleSavedVoucherBooking && (
                <TravelActionButton variant="secondary" onClick={() => handleVoucherChoice(false)}>
                  {t('travel.voucher.useSavedInvoice')}
                </TravelActionButton>
              )}
              {canSaveForVoucher && (
                <TravelActionButton variant="success" onClick={() => handleVoucherChoice(true)}>
                  {t(hasEligibleSavedVoucherBooking ? 'travel.voucher.saveInvoiceChanges' : 'travel.voucher.confirmInvoiceAndContinue')}
                </TravelActionButton>
              )}
            </div>
          </div>
        </div>
      )}

      {documentPrompt && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="travel-document-action-title"
        >
          <div className="w-full max-w-lg overflow-hidden rounded-xl border border-cyan-200 bg-white shadow-2xl">
            <div className="bg-gradient-to-r from-cyan-700 to-blue-700 px-5 py-4 text-white">
              <h2 id="travel-document-action-title" className="text-lg font-black">
                {documentPrompt.action === TRAVEL_DOCUMENT_ACTIONS.PRINT
                  ? 'Print Invoice'
                  : 'Download Invoice PDF'}
              </h2>
            </div>
            <div className="space-y-3 p-5">
              <p className="text-sm font-semibold leading-6 text-slate-700">
                {isEditMode
                  ? 'This form contains changes that are not part of the last saved invoice. Save a new version before continuing, or use the last saved version.'
                  : 'An official invoice must be saved before it can be printed or downloaded. Choose how you want to save it.'}
              </p>

            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 p-4">
              <TravelActionButton
                variant="secondary"
                disabled={saving || documentActionLoading}
                onClick={() => setDocumentPrompt(null)}
              >
                Cancel
              </TravelActionButton>

              {isEditMode && (
                <TravelActionButton
                  icon={documentPrompt.action === TRAVEL_DOCUMENT_ACTIONS.PRINT ? FaPrint : FaFilePdf}
                  variant="secondary"
                  disabled={saving || documentActionLoading}
                  onClick={() => {
                    const action = documentPrompt.action;
                    setDocumentPrompt(null);
                    void performInvoiceDocumentAction(action, id, formState);
                  }}
                >
                  {documentPrompt.action === TRAVEL_DOCUMENT_ACTIONS.PRINT
                    ? 'Print Last Saved'
                    : 'PDF Last Saved'}
                </TravelActionButton>
              )}

              {canSaveDocumentVersion &&
                documentSaveChoices.map((choice) => (
                  <TravelActionButton
                    key={choice.status}
                    icon={documentPrompt.action === TRAVEL_DOCUMENT_ACTIONS.PRINT ? FaPrint : FaFilePdf}
                    variant={choice.status === 'confirmed' || choice.requiresRepost ? 'success' : 'soft'}
                    disabled={saving || documentActionLoading}
                    onClick={() => handleDocumentSaveChoice(choice.status)}
                  >
                    {choice.label} &amp;{' '}
                    {documentPrompt.action === TRAVEL_DOCUMENT_ACTIONS.PRINT ? 'Print' : 'PDF'}
                  </TravelActionButton>
                ))}
            </div>
          </div>
        </div>
      )}

      <TravelerDuplicateConfirmationModal
        open={Boolean(duplicateTravelerPrompt)}
        travelerName={duplicateTravelerPrompt?.travelerName || ''}
        onCancel={() => setDuplicateTravelerPrompt(null)}
        onAddAgain={() => {
          const prompt = duplicateTravelerPrompt;
          setDuplicateTravelerPrompt(null);
          if (prompt) {
            addItemTravelerOccurrence(
              prompt.itemIndex,
              prompt.travelerId,
              prompt.travelerRecord
            );
          }
        }}
      />

      <MatchingTravelersModal
        open={Boolean(matchingTravelersPrompt)}
        customerName={matchingTravelersPrompt?.customerName || ''}
        travelers={matchingTravelersPrompt?.travelers || []}
        onCancel={() => setMatchingTravelersPrompt(null)}
        onSelect={(traveler) => {
          const prompt = matchingTravelersPrompt;
          setMatchingTravelersPrompt(null);
          if (
            prompt &&
            formState.customerType === 'customer' &&
            String(getRecordId(formState.customerId)) === String(prompt.customerId)
          ) {
            assignCustomerTravelerToItem(prompt.itemIndex, prompt.customerId, traveler);
          }
        }}
      />

      {advanceConfirmationStatus && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="advance-confirmation-title">
          <div className="w-full max-w-lg overflow-hidden rounded-xl border border-emerald-200 bg-white shadow-2xl">
            <div className="bg-gradient-to-r from-emerald-700 to-teal-700 px-5 py-4 text-white">
              <h2 id="advance-confirmation-title" className="text-lg font-black">Extra Payment Confirmation</h2>
            </div>
            <div className="space-y-3 p-5">
              {advanceWarnings.map((row) => (
                <div key={row.key} className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-3">
                  <div className="font-black text-slate-900">{row.label}: {row.name}</div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div><span className="block font-bold text-slate-500">{row.key === 'customer' ? 'Invoice Total' : 'Vendor Cost'}</span>{formatMoney(row.amount, baseCurrency)}</div>
                    <div><span className="block font-bold text-slate-500">{row.key === 'customer' ? 'Received Now' : 'Paid Now'}</span>{formatMoney(row.paymentNow, baseCurrency)}</div>
                    <div><span className="block font-bold text-slate-500">{row.key === 'customer' ? 'Invoice Due' : 'Vendor Due'}</span>{formatMoney(row.due, baseCurrency)}</div>
                    <div><span className="block font-bold text-emerald-700">Extra Payment</span>{formatMoney(row.extraPayment, baseCurrency)}</div>
                  </div>
                  <p className="mt-2 text-xs font-semibold leading-5 text-slate-600">
                    {row.key === 'customer'
                      ? `This payment exceeds the current invoice by ${formatMoney(row.extraPayment, baseCurrency)}. The full receipt will be recorded in the customer ledger. The final ledger balance depends on any existing outstanding amounts or advances.`
                      : `This payment exceeds this invoice's cost for this vendor by ${formatMoney(row.extraPayment, baseCurrency)}. The full payment will be recorded in that vendor's ledger, whose final balance also reflects existing transactions.`}
                  </p>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 p-4">
              <TravelActionButton
                variant="secondary"
                disabled={saving}
                onClick={() => {
                  closeReservedPrintWindow(pendingSubmitOptionsRef.current || {});
                  pendingSubmitOptionsRef.current = null;
                  setAdvanceConfirmationStatus('');
                }}
              >
                Cancel
              </TravelActionButton>
              <TravelActionButton variant="success" disabled={saving} onClick={confirmExtraPaymentAndSave}>Confirm &amp; Save</TravelActionButton>
            </div>
          </div>
        </div>
      )}

      {repostConfirmation && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="repost-confirmation-title">
          <div className="w-full max-w-lg overflow-hidden rounded-xl border border-amber-200 bg-white shadow-2xl">
            <div className="bg-gradient-to-r from-amber-600 to-orange-600 px-5 py-4 text-white">
              <h2 id="repost-confirmation-title" className="text-lg font-black">Update Posted Invoice?</h2>
            </div>
            <div className="p-5">
              <p className="text-sm font-semibold leading-6 text-slate-700">
                This invoice has already been posted to accounting. The previous accounting entries will be safely reversed and the updated invoice will be posted again.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 p-4">
              <TravelActionButton
                variant="secondary"
                disabled={saving}
                onClick={() => {
                  closeReservedPrintWindow(pendingSubmitOptionsRef.current || {});
                  pendingSubmitOptionsRef.current = null;
                  setRepostConfirmation(null);
                }}
              >
                Cancel
              </TravelActionButton>
              <TravelActionButton
                variant="success"
                disabled={saving}
                onClick={() => {
                  const confirmation = repostConfirmation;
                  setRepostConfirmation(null);
                  void submitBooking(
                    confirmation.status,
                    confirmation.advanceConfirmed,
                    true,
                    pendingSubmitOptionsRef.current || {}
                  );
                }}
              >
                Update &amp; Repost
              </TravelActionButton>
            </div>
          </div>
        </div>
      )}

      {loading && (
        <div className="mb-3 rounded-xl border border-cyan-200 bg-gradient-to-r from-cyan-50 to-sky-50 px-4 py-3 text-sm font-bold text-cyan-700">
          {t('travel.common.loading')}
        </div>
      )}

      <div className="space-y-4">
        <section className={sectionClasses}>
          <div className="flex flex-col gap-2 border-b border-violet-100 bg-gradient-to-r from-violet-50 via-white to-indigo-50 px-3 py-2.5 sm:px-4 xl:flex-row xl:items-end xl:justify-between">
            {/* LEFT SIDE: Invoice + Date + Customer */}
            <div className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
              <div className="flex h-10 flex-shrink-0 items-center gap-2 pr-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white text-violet-700 shadow-sm ring-1 ring-black/5">
                  <FaClipboardList aria-hidden="true" />
                </span>

                <h2 className="whitespace-nowrap text-sm font-black text-slate-900">
                  {isEditMode ? 'Edit Invoice' : 'New Invoice'}
                </h2>
              </div>

              <div className="w-[155px] flex-shrink-0">
                <input
                  type="date"
                  value={formState.invoiceDate || ''}
                  disabled={accountingLocked}
                  onChange={(event) => updateRoot('invoiceDate', event.target.value)}
                  aria-label="Invoice Date"
                  className={fieldClass}
                />
              </div>

              <TravelCompactAutocomplete
                className="min-w-[260px] flex-1 xl:max-w-[520px]"
                value={getCustomerCounterpartyValue(formState)}
                records={customerCounterparties}
                disabled={accountingLocked}
                getLabel={getCustomerLabel}
                getMeta={getCustomerMeta}
                placeholderKey="travel.booking.placeholders.customerSearch"
                emptyKey="travel.booking.empty.customers"
                onChange={(value, record) => {
                  const selection = getCounterpartySelection(value, record, 'customer');

                  setFormState((current) => ({
                    ...current,
                    customerType: selection.type === 'party' ? 'party' : 'customer',
                    customerId: selection.type === 'party' ? '' : selection.id,
                    customerPartyId: selection.type === 'party' ? selection.id : '',
                  }));
                }}
                onQuickAdd={canCreate ? (query) => quickAddRecord('customer', query) : null}
                onAddDetails={
                  canCreate ? (query) => openModal('customer', 'details', { query }) : null
                }
              />
            </div>

            {/* RIGHT SIDE: Actions */}
            <div className="flex flex-shrink-0 flex-wrap items-end gap-2">
              <label
                className="inline-flex h-9 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-violet-200 bg-white px-3 text-xs font-extrabold text-slate-700 shadow-sm transition hover:border-violet-300 hover:bg-violet-50"
                title="Show Service and Item Title"
              >
                <input
                  type="checkbox"
                  checked={showServiceAndTitle}
                  onChange={(event) => setShowServiceAndTitle(event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-violet-600 focus:ring-violet-500"
                />
                <span>Service / Custom Title</span>
              </label>

              {canAppendBookingEntries && (
                <button
                  type="button"
                  onClick={() => addBookingItem('service')}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-600 to-blue-600 px-3 text-xs font-extrabold text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                >
                  <FaPlus aria-hidden="true" />
                  {t('travel.booking.actions.addService')}
                </button>
              )}

              {!isEditMode && (
                <TravelActionButton
                  icon={FaTrash}
                  variant="secondary"
                  onClick={handleClearDraft}
                  disabled={loading || saving}
                >
                  {t('travel.booking.actions.clearDraft')}
                </TravelActionButton>
              )}

              <TravelActionButton
                icon={FaTimes}
                variant="secondary"
                onClick={() => navigate(accountReturnPath || '/travel/bookings')}
              >
                {t('travel.common.cancel')}
              </TravelActionButton>
            </div>
          </div>

          <div className={`${sectionBodyClasses} space-y-3`}>
            {(formState.bookingItems || []).map(renderInvoiceRow)}
            {canAppendBookingEntries && (
              <TravelActionButton icon={FaPlus} variant="secondary" onClick={() => addBookingItem('service')}>
                {t('travel.booking.actions.addService')}
              </TravelActionButton>
            )}
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          {/* LEFT SIDE — PAYMENTS ONLY */}
          <div className="overflow-hidden rounded-xl border border-emerald-100 bg-white shadow-sm">
            <SectionHeader icon={FaMoneyBillWave} title="Payments & Totals" tone="emerald" />

            <div className={sectionBodyClasses}>
              <div className="space-y-4">
                {/* CUSTOMER RECEIPT */}
                <div className="rounded-xl border border-emerald-100 bg-gradient-to-br from-emerald-50/80 via-white to-teal-50/60 p-3">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm">
                        <FaWallet aria-hidden="true" />
                      </span>
                      <div>
                        <p className="text-sm font-black text-slate-900">Customer Receipt</p>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] font-semibold">
                          <span className="text-emerald-700">Received <strong className="text-base tabular-nums">{formatMoney(totals.customerReceived, baseCurrency)}</strong></span>
                          <span className="text-amber-800">Customer Due <strong className="text-base tabular-nums">{formatMoney(totals.customerDue, baseCurrency)}</strong></span>
                        </div>
                      </div>
                    </div>
                    {!accountingLocked && (
                      <button
                        type="button"
                        onClick={addCustomerPayment}
                        title="Add payment account"
                        aria-label="Add customer payment account"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm hover:bg-emerald-700"
                      >
                        <FaPlus aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  <div className="mb-3 max-w-xs">
                    <MoneyField
                      labelKey="travel.booking.fields.discountAmount"
                      value={formState.discountAmount}
                      disabled={accountingLocked}
                      onChange={(value) => updateRoot('discountAmount', value)}
                    />

                  </div>

                  <div className="space-y-2">
                    {customerPaymentRows.map((payment) => (
                      <div
                        key={payment.componentId}
                        className="grid grid-cols-1 items-end gap-2 rounded-lg border border-emerald-100 bg-white p-2 sm:grid-cols-[minmax(120px,1fr)_130px_minmax(150px,1fr)_36px]"
                      >
                        <MoneyField
                          labelKey="travel.booking.fields.receivedAmount"
                          value={payment.receivedAmount}
                          disabled={accountingLocked}
                          onChange={(value) =>
                            updateCustomerPayment(payment.componentId, 'receivedAmount', value)
                          }
                        />
                        <label>
                          <FieldLabel>{t('travel.booking.fields.paymentType')}</FieldLabel>
                          <select
                            value={payment.paymentType || 'cash'}
                            disabled={accountingLocked}
                            onChange={(event) =>
                              updateCustomerPayment(
                                payment.componentId,
                                'paymentType',
                                event.target.value
                              )
                            }
                            className={selectClass}
                          >
                            <option value="cash">{t('payment.cash')}</option>
                            <option value="online">{t('payment.online')}</option>
                            <option value="cheque">{t('payment.cheque')}</option>
                          </select>
                        </label>
                        <label>
                          <FieldLabel>{t('travel.booking.fields.paymentAccount')}</FieldLabel>
                          <select
                            value={payment.accountId || ''}
                            disabled={accountingLocked}
                            onChange={(event) =>
                              updateCustomerPayment(
                                payment.componentId,
                                'accountId',
                                event.target.value
                              )
                            }
                            className={selectClass}
                          >
                            <option value="">{t('travel.booking.placeholders.paymentAccount')}</option>
                            {paymentAccounts.map((account) => (
                              <option key={account._id} value={account._id}>
                                {[account.name, account.code].filter(Boolean).join(' - ')}
                              </option>
                            ))}
                          </select>
                        </label>
                        {!accountingLocked && (
                          <button
                            type="button"
                            onClick={() => removeCustomerPayment(payment.componentId)}
                            title="Remove payment row"
                            aria-label="Remove customer payment row"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100"
                          >
                            <FaTrash aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                </div>

                {/* VENDOR PAYMENT */}
                <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-orange-50 p-3">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-sm">
                        <FaUserTie aria-hidden="true" />
                      </span>

                      <div>
                        <p className="text-sm font-black text-slate-900">Vendor Payment</p>

                        <p className="text-[13px] font-semibold text-emerald-700">
                          Paid now <strong className="text-base tabular-nums">{formatMoney(totals.vendorPaid, baseCurrency)}</strong>
                        </p>
                      </div>
                    </div>
                  </div>

                  {vendorCostSummary.hasUnassignedCost && (
                    <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                      Unassigned vendor cost:{' '}
                      {formatMoney(vendorCostSummary.unassignedCostBase, baseCurrency)}
                    </div>
                  )}

                  <div className="space-y-2">
                    {vendorCostSummary.groups.map((group) => {
                      const payments = effectiveVendorPayments.filter(
                        (candidate) => getVendorCounterpartyKey(candidate) === group.key
                      );
                      const payment = payments[0];
                      const paidAmount = numberValue(payment?.paidAmount);

                      const vendorBalance = totals.vendorBalances.find((row) => row.key === group.key);

                      return (
                        <div
                          key={group.key}
                          className="rounded-lg border border-amber-100 bg-white p-2"
                        >
                          <div className="mb-2 flex justify-end">
                            {!accountingLocked && (
                              <button
                                type="button"
                                onClick={() => addVendorPayment(group)}
                                title="Add vendor payment account"
                                aria-label="Add vendor payment account"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 text-white shadow-sm hover:bg-amber-600"
                              >
                                <FaPlus aria-hidden="true" />
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-[minmax(150px,1fr)_130px_130px_130px_40px] items-end gap-2 overflow-x-auto">
                            <div className="min-w-[150px] pb-2">
                              <p className="break-words text-sm font-black text-slate-900">
                                {vendorNames[group.key] || t('travel.ops.vendorUnavailable')}
                              </p>

                              <div className="mt-0.5 flex flex-wrap gap-x-2.5 text-[13px] font-semibold tabular-nums">
                                <span className="text-slate-700">Cost <strong className="text-[15px]">{formatMoney(group.totalCostBase, baseCurrency)}</strong></span>
                                <span className="text-emerald-700">Paid <strong className="text-[15px]">{formatMoney(vendorBalance?.vendorPaidNow || 0, baseCurrency)}</strong></span>
                                <span className="text-amber-800">Due <strong className="text-[15px]">{formatMoney(vendorBalance?.invoiceVendorDue || 0, baseCurrency)}</strong></span>
                                {vendorBalance?.extraVendorPayment > 0 && (
                                  <span className="text-emerald-700">Extra <strong className="text-[15px]">{formatMoney(vendorBalance.extraVendorPayment, baseCurrency)}</strong></span>
                                )}
                              </div>
                            </div>

                            <MoneyField
                              labelKey="travel.booking.fields.vendorPaidAmount"
                              value={payment?.paidAmount ?? ''}
                              disabled={accountingLocked}
                              accent
                              onChange={(value) =>
                                updateVendorPayment(
                                  group.key,
                                  payment.componentId,
                                  'paidAmount',
                                  value
                                )
                              }
                            />

                            {paidAmount > 0 && (
                              <label>
                                <FieldLabel>Payment Type</FieldLabel>

                                <select
                                  value={payment?.paymentType || 'cash'}
                                  disabled={accountingLocked}
                                  onChange={(event) =>
                                    updateVendorPayment(
                                      group.key,
                                      payment.componentId,
                                      'paymentType',
                                      event.target.value
                                    )
                                  }
                                  className={selectClass}
                                >
                                  <option value="cash">{t('payment.cash')}</option>
                                  <option value="online">{t('payment.online')}</option>
                                  <option value="cheque">{t('payment.cheque')}</option>
                                </select>
                              </label>
                            )}

                            {paidAmount > 0 && (
                              <label>
                                <FieldLabel>Payment Account</FieldLabel>

                                <select
                                  value={payment?.accountId || ''}
                                  disabled={accountingLocked}
                                  onChange={(event) =>
                                    updateVendorPayment(
                                      group.key,
                                      payment.componentId,
                                      'accountId',
                                      event.target.value
                                    )
                                  }
                                  className={selectClass}
                                >
                                  <option value="">
                                    {t('travel.booking.placeholders.paymentAccount')}
                                  </option>

                                  {paymentAccounts.map((account) => (
                                    <option key={account._id} value={account._id}>
                                      {[account.name, account.code].filter(Boolean).join(' - ')}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                            {!accountingLocked && (
                              <button
                                type="button"
                                onClick={() => removeVendorPayment(payment.componentId)}
                                title="Remove vendor payment row"
                                aria-label="Remove vendor payment row"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100"
                              >
                                <FaTrash aria-hidden="true" />
                              </button>
                            )}
                          </div>

                          {payments.slice(1).map((extraPayment) => (
                            <div
                              key={extraPayment.componentId}
                              className="mt-2 grid grid-cols-[minmax(150px,1fr)_130px_130px_130px_40px] items-end gap-2 overflow-x-auto rounded-lg border border-amber-100 bg-amber-50/30 p-2"
                            >
                              <div />
                              <MoneyField
                                labelKey="travel.booking.fields.vendorPaidAmount"
                                value={extraPayment.paidAmount ?? ''}
                                disabled={accountingLocked}
                                accent
                                onChange={(value) =>
                                  updateVendorPayment(
                                    group.key,
                                    extraPayment.componentId,
                                    'paidAmount',
                                    value
                                  )
                                }
                              />
                              <label>
                                <FieldLabel>Payment Type</FieldLabel>
                                <select
                                  value={extraPayment.paymentType || 'cash'}
                                  disabled={accountingLocked}
                                  onChange={(event) =>
                                    updateVendorPayment(
                                      group.key,
                                      extraPayment.componentId,
                                      'paymentType',
                                      event.target.value
                                    )
                                  }
                                  className={selectClass}
                                >
                                  <option value="cash">{t('payment.cash')}</option>
                                  <option value="online">{t('payment.online')}</option>
                                  <option value="cheque">{t('payment.cheque')}</option>
                                </select>
                              </label>
                              <label>
                                <FieldLabel>Payment Account</FieldLabel>
                                <select
                                  value={extraPayment.accountId || ''}
                                  disabled={accountingLocked}
                                  onChange={(event) =>
                                    updateVendorPayment(
                                      group.key,
                                      extraPayment.componentId,
                                      'accountId',
                                      event.target.value
                                    )
                                  }
                                  className={selectClass}
                                >
                                  <option value="">
                                    {t('travel.booking.placeholders.paymentAccount')}
                                  </option>
                                  {paymentAccounts.map((account) => (
                                    <option key={account._id} value={account._id}>
                                      {[account.name, account.code].filter(Boolean).join(' - ')}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {!accountingLocked && (
                                <button
                                  type="button"
                                  onClick={() => removeVendorPayment(extraPayment.componentId)}
                                  title="Remove vendor payment row"
                                  aria-label="Remove vendor payment row"
                                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100"
                                >
                                  <FaTrash aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      );
                    })}

                    {!vendorCostSummary.groups.length && !vendorCostSummary.hasUnassignedCost && (
                      <p className="text-xs font-semibold text-slate-500">No vendor costs yet.</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT SIDE — SUMMARY + ACTION BUTTONS */}
          <div className="flex flex-col gap-3">
            <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-slate-50 via-white to-cyan-50/50 p-3 shadow-sm">
              <div className="mb-3 flex items-center gap-2">
                <FaUniversity className="text-cyan-600" />

                <p className="text-sm font-black text-slate-900">Invoice Summary</p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <MiniTotal
                  label="Original Service Amount"
                  value={formatMoney(totals.serviceSelling, baseCurrency)}
                  icon={FaFileInvoiceDollar}
                />

                {totals.additionalCharges > 0 && (
                  <MiniTotal
                    label="Additional Charges"
                    value={formatMoney(totals.additionalCharges, baseCurrency)}
                    accent="text-violet-700"
                    icon={FaPlus}
                  />
                )}

                <MiniTotal
                  label="Invoice Total"
                  value={formatMoney(totals.invoiceTotal, baseCurrency)}
                  accent="text-blue-700"
                  icon={FaFileInvoiceDollar}
                />

                <MiniTotal
                  label="Customer Received"
                  value={formatMoney(totals.customerReceived, baseCurrency)}
                  accent="text-emerald-700"
                  icon={FaMoneyBillWave}
                />

                <MiniTotal
                  label="Customer Due"
                  value={formatMoney(totals.customerDue, baseCurrency)}
                  accent={totals.customerDue > 0 ? 'text-rose-700' : 'text-slate-700'}
                  icon={FaWallet}
                />

                <MiniTotal
                  label="Estimated Cost"
                  value={formatMoney(totals.estimatedCost, baseCurrency)}
                  icon={FaCoins}
                />

                <MiniTotal
                  label="Vendor Paid Now"
                  value={formatMoney(totals.vendorPaidNow, baseCurrency)}
                  accent="text-amber-700"
                  icon={FaMoneyBillWave}
                />

                <MiniTotal
                  label="Vendor Due"
                  value={formatMoney(totals.vendorDue, baseCurrency)}
                  accent="text-orange-700"
                  icon={FaUserTie}
                />

                <div className="col-span-2">
                  <MiniTotal
                    label="Estimated Profit"
                    value={formatMoney(totals.estimatedProfit, baseCurrency)}
                    accent={totals.estimatedProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}
                    icon={FaFileInvoiceDollar}
                  />
                </div>
              </div>
            </div>

            {/* ACTION BUTTONS UNDER INVOICE SUMMARY */}
            <div className="flex flex-wrap justify-end gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              {!accountingLocked && !postedInvoiceEditing && (
                <>
                  <TravelActionButton
                    icon={FaSave}
                    variant="secondary"
                    disabled={saving || loading}
                    onClick={() => submitBooking('draft')}
                  >
                    {t('travel.booking.actions.saveDraft')}
                  </TravelActionButton>

                  <TravelActionButton
                    icon={FaClipboardList}
                    variant="soft"
                    disabled={saving || loading}
                    onClick={() => submitBooking('quotation')}
                  >
                    {t('travel.booking.actions.saveQuotation')}
                  </TravelActionButton>

                  <TravelActionButton
                    icon={FaFileInvoiceDollar}
                    variant="success"
                    disabled={saving || loading || !canSubmitFinal}
                    onClick={() => submitBooking('confirmed')}
                  >
                    {saving
                      ? t('travel.common.saving')
                      : t('travel.booking.actions.confirmInvoice')}
                  </TravelActionButton>
                </>
              )}

              {postedInvoiceEditing && (
                <>
                  <div className="inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-800">
                    <FaFileInvoiceDollar aria-hidden="true" />
                    Posted Invoice — Editing will repost accounting
                  </div>

                  <TravelActionButton
                    icon={FaSave}
                    variant="success"
                    disabled={saving || loading || !canSubmitFinal}
                    onClick={() =>
                      submitBooking(
                        ['confirmed', 'processing', 'completed'].includes(formState.status)
                          ? formState.status
                          : 'confirmed'
                      )
                    }
                  >
                    {saving ? t('travel.common.saving') : 'Update & Repost'}
                  </TravelActionButton>
                </>
              )}

              {accountingLocked && !postedInvoiceEditing && (
                <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-extrabold text-emerald-700">
                  <FaSave aria-hidden="true" />
                  Accounting Posted
                </div>
              )}

              <InvoicePriceModeSelect value={invoicePriceMode} onChange={setInvoicePriceMode}
                disabled={loading || saving || documentActionLoading} />
              <TravelBookingDocumentButtons
                disabled={
                  saving ||
                  loading ||
                  documentActionLoading ||
                  (!isEditMode && !canCreate)
                }
                onPrint={() => handleDocumentRequest(TRAVEL_DOCUMENT_ACTIONS.PRINT)}
                onPdf={() => handleDocumentRequest(TRAVEL_DOCUMENT_ACTIONS.PDF)}
              />
            </div>
            {!loading && formState.bookingItems.length > 0 && (
              <div className="mt-2 border-t border-slate-200 pt-2 dark:border-slate-700">
                <UmrahVoucherActions kind="general" bookingId={id} bookingStatus={formState.status}
                  getPreviewData={canSaveDocumentVersion ? () => getVoucherPreviewData('general') : undefined}
                  canOutput={canViewVoucher && (hasEligibleSavedVoucherBooking || canSaveForVoucher)}
                  disabled={saving || voucherOutputLoading} onOutput={requestVoucherOutput} />
              </div>
            )}
            {!loading && hasUmrahItems && (
              <div className="mt-2 border-t border-slate-200 pt-2 dark:border-slate-700">
                <UmrahVoucherActions key={id || 'new-voucher'} bookingId={id} bookingStatus={formState.status}
                  getPreviewData={canSaveDocumentVersion ? getVoucherPreviewData : undefined}
                  canOutput={canViewVoucher && (hasEligibleSavedVoucherBooking || canSaveForVoucher)}
                  disabled={saving || voucherOutputLoading} onOutput={requestVoucherOutput} />
              </div>
            )}
          </div>
        </section>

        <section className="overflow-visible rounded-xl border border-cyan-100 bg-white shadow-sm">
          {/* COMPACT MAIN ROW */}
          <div className="flex flex-wrap items-center gap-2 bg-gradient-to-r from-cyan-50 via-white to-sky-50 px-3 py-2.5">
            {/* Reminder title */}
            <div className="flex flex-shrink-0 items-center gap-2">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white text-cyan-700 shadow-sm ring-1 ring-black/5">
                <span className="text-base">🔔</span>
              </span>

              <span className="text-sm font-black text-slate-900">Reminder</span>
            </div>

            {/* Small Notes field */}
            <div className="min-w-[220px] flex-1">
              <input
                type="text"
                value={formState.notes || ''}
                disabled={accountingLocked}
                onChange={(event) => updateRoot('notes', event.target.value)}
                placeholder="Notes"
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-50"
              />
            </div>

            {/* Attachment icon only */}
            <label
              className={`relative inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-cyan-200 bg-white text-cyan-700 shadow-sm transition hover:bg-cyan-50 ${
                attachments.length >= MAX_ATTACHMENTS
                  ? 'cursor-not-allowed opacity-50'
                  : 'cursor-pointer'
              }`}
              title="Attach files"
            >
              <FaPaperclip aria-hidden="true" />

              {attachments.length > 0 && (
                <span className="absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-cyan-600 px-1 text-center text-[10px] font-black text-white">
                  {attachments.length}
                </span>
              )}

              <input
                type="file"
                multiple
                accept="image/*,.pdf"
                className="hidden"
                disabled={accountingLocked || attachments.length >= MAX_ATTACHMENTS}
                onChange={handleAttachmentChange}
              />
            </label>

            {/* Current reminder status */}
            <span className="hidden rounded-full border border-cyan-100 bg-white px-2.5 py-1 text-[11px] font-extrabold text-cyan-700 sm:inline-flex">
              {formState.reminderSettings?.enabled === false
                ? 'Disabled'
                : `${Number(formState.reminderSettings?.leadMinutes || 1440) / 60}h before`}
            </span>

            {/* Expand / Collapse */}
            <button
              type="button"
              onClick={() => setReminderPanelOpen((current) => !current)}
              className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-cyan-200 hover:bg-cyan-50 hover:text-cyan-700"
              title={reminderPanelOpen ? 'Hide reminder settings' : 'Show reminder settings'}
              aria-label={reminderPanelOpen ? 'Hide reminder settings' : 'Show reminder settings'}
            >
              {reminderPanelOpen ? (
                <FaChevronUp aria-hidden="true" />
              ) : (
                <FaChevronDown aria-hidden="true" />
              )}
            </button>
          </div>

          {/* EXPANDED AREA */}
          {reminderPanelOpen && (
            <div className="border-t border-cyan-100 bg-white p-2">
              <TravelBookingReminderControls
                value={formState.reminderSettings}
                businessSettings={reminderBusinessSettings}
                disabled={accountingLocked}
                onChange={updateReminderSettings}
                embedded
              />

              {/* Attached files only when expanded */}
              {attachments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-100 pt-2">
                  {attachments.map((attachment, index) => (
                    <div
                      key={attachment.key || `${attachment.name}-${index}`}
                      className="flex max-w-[280px] items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
                    >
                      {attachment.url ? (
                        <a
                          href={attachment.url}
                          target="_blank"
                          rel="noreferrer"
                          className="min-w-0 truncate text-xs font-bold text-cyan-700"
                        >
                          {attachment.originalName || attachment.name || attachment.key}
                        </a>
                      ) : (
                        <span className="min-w-0 truncate text-xs font-bold text-slate-700">
                          {attachment.name}
                        </span>
                      )}

                      {!accountingLocked && (
                        <button
                          type="button"
                          onClick={() => removeAttachment(index)}
                          className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-rose-600 hover:bg-rose-50"
                          title={t('travel.booking.actions.removeAttachment')}
                        >
                          <FaTimes aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {(modal?.type === 'airline' || modal?.type === 'airport') && (
        <TravelFormModal
          open
          titleKey={modal.type === 'airline' ? 'travel.airlines.addNew' : 'travel.airports.addNew'}
          fields={modal.type === 'airline' ? airlineFields : airportFields}
          values={modalValues}
          onChange={handleModalChange}
          onClose={() => { if (!modalSaving) closeModal(); }}
          onSubmit={submitModal}
          submitting={modalSaving}
          error={modalError}
        />
      )}

      {voucherSettingsIndex !== null && formState.bookingItems[voucherSettingsIndex] && !accountingLocked && (
        <UmrahVoucherSettings key={voucherSettingsIndex}
          value={formState.bookingItems[voucherSettingsIndex].umrahDetails?.voucherSettings}
          vendors={activeVendors} canManage={canManageSettings} onClose={() => setVoucherSettingsIndex(null)}
          onApply={(settings) => {
            updateItemDetails(voucherSettingsIndex, 'umrahDetails', 'voucherSettings', settings);
            setVoucherSettingsIndex(null);
          }} />
      )}

      <TravelCustomerFormModal
        open={modal?.type === 'customer' && modal?.mode === 'details'}
        values={modalValues}
        onChange={handleModalChange}
        onClose={closeModal}
        onSubmit={submitModal}
        submitting={modalSaving}
        error={modalError}
      />

      <TravelTravelerFormModal
        open={modal?.type === 'traveler' && modal?.mode === 'details'}
        showTicketNameSuggestion={formState.bookingItems[modal?.context?.itemIndex]?.itemType === 'air_ticket'}
        values={modalValues}
        onChange={handleModalChange}
        onClose={closeModal}
        onSubmit={submitModal}
        submitting={modalSaving}
        error={modalError}
      />

      <TravelVendorFormModal
        open={modal?.type === 'vendor' && modal?.mode === 'details'}
        categories={categories}
        values={modalValues}
        onChange={handleModalChange}
        onClose={() => {
          if (modal?.context?.parentHotel && hotelModalDraftRef.current) {
            const parent = hotelModalDraftRef.current;
            hotelModalDraftRef.current = null;
            setModal(parent.modal);
            setModalValues(parent.values);
            setModalError('');
          } else {
            closeModal();
          }
        }}
        onSubmit={submitModal}
        submitting={modalSaving}
        error={modalError}
      />

      <TravelHotelFormModal
        open={modal?.type === 'hotel' && modal?.mode === 'details'}
        activeVendors={activeVendors}
        canManageVendors={canManageVendors}
        values={modalValues}
        onChange={handleModalChange}
        onClose={closeModal}
        onSubmit={submitModal}
        submitting={modalSaving}
        error={modalError}
        onQuickAddVendor={quickAddHotelVendor}
        onAddVendorDetails={openHotelVendorDetails}
        cities={activeCities}
        hotels={activeHotels}
        canManageCities={canManageHotels}
        onCreateCity={createCityInline}
      />

      <TravelCurrencyRateModal
        open={Boolean(rateModal)}
        currency={rateModal?.currency}
        side={rateModal?.side}
        currentInvoiceRate={rateModal?.currentInvoiceRate}
        currentDefaultRate={rateModal?.currentDefaultRate}
        baseCurrency={baseCurrency}
        sourceAmount={rateModal?.sourceAmount}
        required={Boolean(rateModal?.required)}
        canMakeDefault={canManageSettings}
        saving={rateModalSaving}
        error={rateModalError}
        onClose={() => {
          if (rateModalSaving) return;
          setRateModal(null);
          setRateModalError('');
        }}
        onApply={applyCurrencyRate}
      />

      <BookingRelationModal
        modal={
          modal &&
          (['service', 'category'].includes(modal.type) ||
            (modal.type === 'hotel' && modal.mode === 'quick'))
            ? modal
            : null
        }
        modalFields={modalFields}
        modalValues={modalValues}
        categories={categories}
        submitting={modalSaving}
        error={modalError}
        onChange={handleModalChange}
        onClose={closeModal}
        onSubmit={submitModal}
        onQuickAddCategory={(query) => openModal('category', 'quick', { query })}
      />
    </div>
  );
};

export default TravelBookingFormPage;
