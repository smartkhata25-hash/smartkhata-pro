import { OperationSummary } from '../../components/travel/bookings/form/TravelOperationFields';
import { getTravelAccountReturnTo } from '../../utils/travelContext';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { formatDocumentReference, formatReferenceText } from '../../utils/referenceDisplay';
import {
  FaArrowLeft,
  FaBed,
  FaCalendarAlt,
  FaCalendarCheck,
  FaCheckCircle,
  FaClipboardList,
  FaCoins,
  FaEdit,
  FaEye,
  FaFilePdf,
  FaFileInvoiceDollar,
  FaHistory,
  FaHotel,
  FaIdCard,
  FaMapMarkerAlt,
  FaMoneyBillWave,
  FaPaperclip,
  FaPassport,
  FaPlane,
  FaPlaneDeparture,
  FaPrint,
  FaReceipt,
  FaRoute,
  FaShareAlt,
  FaStickyNote,
  FaSuitcaseRolling,
  FaTimesCircle,
  FaTrash,
  FaUndo,
  FaUser,
  FaUsers,
  FaWallet,
} from 'react-icons/fa';

import {
  cancelTravelBooking,
  deleteTravelBooking,
  fetchTravelBookingById,
  getTravelBookingPdfUrl,
  getTravelBookingPreviewUrl,
  getTravelBookingPrintUrl,
  updateTravelBookingStatus,
} from '../../services/travelMasterService';
import {
  fetchTravelBookingReminders,
  fetchTravelReminderWhatsAppMessage,
  sendTravelReminderEmail,
} from '../../services/travelReminderService';

import { getCurrentLanguage, t } from '../../i18n/i18n';
import { hasPermission } from '../../utils/permissionHelper';
import { sharePdfDocument } from '../../utils/documentShare';
import {
  downloadBackendPdf,
  openBackendPreviewWindow,
  openBackendPrintWindow,
} from '../../utils/backendPrintDocument';
import { generateWhatsAppLink } from '../../utils/whatsapp';
import { formatTravelCurrencyAmount } from '../../utils/travelDisplay';

import {
  TravelActionButton,
  TravelErrorModal,
  buildTravelConfirmMessage,
  useTravelModal,
} from '../../components/travel/master/TravelMasterUI';
import { TravelReminderStatusPanel } from '../../components/travel/reminders/TravelReminderCenter';

import {
  formatBookingMoney,
  formatDate,
  formatDateTime,
  getCustomerName,
  getHotelName,
  getRecordId,
  getTravelerName,
  getVendorName,
} from '../../components/travel/bookings/travelBookingConfig';

import BookingStatusBadge from '../../components/travel/bookings/BookingStatusBadge';
import UmrahVoucherActions from '../../components/travel/umrah/UmrahVoucherActions';
import { InvoicePriceModeSelect } from '../../components/travel/bookings/form/TravelBookingDocumentButtons';
import { formatTransportRoute } from '../../components/travel/umrah/umrahTransportPlan';
import { buildTravelerOccurrences } from '../../components/travel/bookings/form/travelerOccurrenceUtils';
import {
  hasHotelStayDetails, readUmrahHotelStays, resolveUmrahCityNights, stayCalendarDate,
} from '../../components/travel/umrah/umrahStayNights';

const tabConfig = [
  {
    key: 'overview',
    labelKey: 'travel.booking.tabs.overview',
    icon: FaClipboardList,
  },
  {
    key: 'travelers',
    labelKey: 'travel.booking.tabs.travelers',
    icon: FaUsers,
  },
  {
    key: 'services',
    labelKey: 'travel.booking.tabs.services',
    icon: FaRoute,
  },
  {
    key: 'pricing',
    labelKey: 'travel.booking.tabs.pricing',
    icon: FaFileInvoiceDollar,
  },
  {
    key: 'vendors',
    labelKey: 'travel.booking.tabs.vendors',
    icon: FaUser,
  },
  {
    key: 'notes',
    labelKey: 'travel.booking.tabs.notes',
    icon: FaStickyNote,
  },
  {
    key: 'attachments',
    labelKey: 'travel.booking.tabs.attachments',
    icon: FaPaperclip,
  },
  {
    key: 'history',
    labelKey: 'travel.booking.tabs.history',
    icon: FaHistory,
  },
];

const getBookingCustomer = (booking) =>
  booking?.customer || booking?.customerPartyId || booking?.customerId;

const getBookingCustomerName = (booking) => getCustomerName(getBookingCustomer(booking));

const getBookingVendor = (source) => source?.vendor || source?.vendorPartyId || source?.vendorId;

const sectionClass = 'overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm';

const numberValue = (value) => {
  const amount = Number(value || 0);

  return Number.isFinite(amount) ? amount : 0;
};

const hasPricingValue = (value) => value !== undefined && value !== null && value !== '';

const getObjectName = (record, fallback = '-') => {
  if (!record || typeof record !== 'object') {
    return fallback;
  }

  return record.name || record.fullName || record.code || fallback;
};

const getTravelerLabel = (booking, traveler) => {
  if (traveler && typeof traveler === 'object') {
    return getTravelerName(traveler);
  }

  const match = (booking.travelers || []).find(
    (entry) => String(getRecordId(entry)) === String(traveler)
  );

  return getTravelerName(match);
};

const getItemTravelers = (booking, item) =>
  (item.travelerIds || [])
    .map((traveler) => getTravelerLabel(booking, traveler))
    .filter(Boolean)
    .join(', ') || '-';

const formatPlainMoney = (amount, currency = 'PKR') =>
  formatTravelCurrencyAmount(amount, currency || 'PKR');

const getPaxLabel = (paxType) => {
  if (paxType === 'child') {
    return 'Child';
  }

  if (paxType === 'infant') {
    return 'Infant';
  }

  return 'Adult';
};

const getRoomOccupancy = (room) => {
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

  return numberValue(room?.occupancy) || occupancyMap[room?.roomType] || 0;
};

const calculatePaxSourceTotals = (rows = []) =>
  rows.reduce(
    (totals, row) => {
      const count = numberValue(row?.count);

      totals.cost += count * numberValue(row?.costPrice);

      totals.selling += count * numberValue(row?.sellingPrice);

      return totals;
    },
    {
      cost: 0,
      selling: 0,
    }
  );

const isMultiCityTicket = (item) =>
  item?.itemType === 'air_ticket' && item?.ticketDetails?.journeyType === 'multi_city';

const calculateMultiCitySourceTotals = (item) =>
  (item?.ticketDetails?.sectors || []).reduce(
    (totals, sector) => {
      const sectorTotals = calculatePaxSourceTotals(sector?.paxPricing || []);
      totals.cost += sectorTotals.cost;
      totals.selling += sectorTotals.selling;
      return totals;
    },
    { cost: 0, selling: 0 }
  );

const calculateQuantitySourceTotals = (pricing) => {
  const quantity = numberValue(pricing?.quantity);

  return {
    cost: quantity * numberValue(pricing?.costPrice),

    selling: quantity * numberValue(pricing?.sellingPrice),
  };
};

const calculateHotelSourceTotals = ({ roomPricing = [], nights = 0, chargePerRoom = false }) => {
  const nightCount = numberValue(nights);

  return roomPricing.reduce(
    (totals, room) => {
      const multiplier = chargePerRoom ? numberValue(room?.quantity) : getRoomOccupancy(room);

      totals.cost += multiplier * numberValue(room?.costPrice) * nightCount;

      totals.selling += multiplier * numberValue(room?.sellingPrice) * nightCount;

      return totals;
    },
    {
      cost: 0,
      selling: 0,
    }
  );
};

const calculateComponentSourceTotals = (component) => {
  const type = String(component?.componentType || '').toLowerCase();

  if (
    ['air_ticket', 'visit_visa'].includes(type) &&
    Array.isArray(component?.paxPricing) &&
    component.paxPricing.length > 0
  ) {
    return calculatePaxSourceTotals(component.paxPricing);
  }

  if (type === 'hotel' && component?.hotelPricing) {
    if (component.hotelPricing.usesNightlyBreakdown === true) {
      const normalSubtotal = hasPricingValue(component.hotelPricing.normalSubtotal)
        ? numberValue(component.hotelPricing.normalSubtotal)
        : numberValue(component.hotelPricing.normalNights) *
          numberValue(component.hotelPricing.normalRate);
      const weekendSubtotal = hasPricingValue(component.hotelPricing.weekendSubtotal)
        ? numberValue(component.hotelPricing.weekendSubtotal)
        : numberValue(component.hotelPricing.weekendNights) *
          numberValue(component.hotelPricing.weekendRate || component.hotelPricing.normalRate);

      return {
        cost: hasPricingValue(component.hotelPricing.costSubtotal)
          ? numberValue(component.hotelPricing.costSubtotal)
          : normalSubtotal + weekendSubtotal,
        selling: hasPricingValue(component.hotelPricing.sellingSubtotal)
          ? numberValue(component.hotelPricing.sellingSubtotal)
          : normalSubtotal + weekendSubtotal,
      };
    }

    if (
      !Array.isArray(component.hotelPricing.roomPricing) ||
      component.hotelPricing.roomPricing.length === 0
    ) {
      return {
        cost: numberValue(component?.costPrice),
        selling: numberValue(component?.sellingPrice),
      };
    }

    return calculateHotelSourceTotals({
      roomPricing: component.hotelPricing.roomPricing,

      nights: component.hotelPricing.nights,

      chargePerRoom: component.hotelPricing.chargePerRoom === true,
    });
  }

  if (
    ['transport', 'appointment', 'token', 'insurance', 'service', 'other'].includes(type) &&
    component?.quantityPricing
  ) {
    return calculateQuantitySourceTotals(component.quantityPricing);
  }

  return {
    cost: numberValue(component?.costPrice),
    selling: numberValue(component?.sellingPrice),
  };
};

const InfoCard = ({ icon: Icon, label, value, tone = 'slate' }) => {
  const tones = {
    slate: 'border-slate-200 bg-gradient-to-br from-white to-slate-50 text-slate-600',

    cyan: 'border-cyan-100 bg-gradient-to-br from-cyan-50 to-white text-cyan-700',

    blue: 'border-blue-100 bg-gradient-to-br from-blue-50 to-white text-blue-700',

    violet: 'border-violet-100 bg-gradient-to-br from-violet-50 to-white text-violet-700',

    emerald: 'border-emerald-100 bg-gradient-to-br from-emerald-50 to-white text-emerald-700',

    amber: 'border-amber-100 bg-gradient-to-br from-amber-50 to-white text-amber-700',

    rose: 'border-rose-100 bg-gradient-to-br from-rose-50 to-white text-rose-700',
  };

  const toneClass = tones[tone] || tones.slate;

  return (
    <div className={`min-w-0 rounded-xl border p-3 ${toneClass}`}>
      <div className="flex items-center gap-2">
        {Icon && (
          <span className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-white shadow-sm ring-1 ring-black/5">
            <Icon aria-hidden="true" />
          </span>
        )}

        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-wide opacity-70">{label}</p>

          <div className="mt-1 truncate text-sm font-black text-slate-900">
            {value === undefined || value === null || value === '' ? '-' : value}
          </div>
        </div>
      </div>
    </div>
  );
};

const FinancialCard = ({ icon: Icon, label, value, tone = 'slate' }) => {
  const tones = {
    slate: 'border-slate-200 from-white to-slate-50 text-slate-700',

    cyan: 'border-cyan-100 from-cyan-50 to-white text-cyan-700',

    blue: 'border-blue-100 from-blue-50 to-white text-blue-700',

    emerald: 'border-emerald-100 from-emerald-50 to-white text-emerald-700',

    amber: 'border-amber-100 from-amber-50 to-white text-amber-700',

    orange: 'border-orange-100 from-orange-50 to-white text-orange-700',

    rose: 'border-rose-100 from-rose-50 to-white text-rose-700',

    violet: 'border-violet-100 from-violet-50 to-white text-violet-700',
  };

  return (
    <div
      className={`rounded-xl border bg-gradient-to-br p-3 shadow-sm ${tones[tone] || tones.slate}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-black uppercase tracking-wide opacity-70">{label}</p>

        {Icon && <Icon aria-hidden="true" className="text-sm opacity-80" />}
      </div>

      <p className="mt-2 truncate text-base font-black">{value}</p>
    </div>
  );
};

const EmptyState = ({ text }) => (
  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-8 text-center text-sm font-bold text-slate-500">
    {text}
  </div>
);

const DetailGroup = ({ title, icon: Icon, children, tone = 'cyan' }) => {
  const tones = {
    cyan: 'from-cyan-50 via-white to-sky-50 border-cyan-100 text-cyan-700',
    violet: 'from-violet-50 via-white to-indigo-50 border-violet-100 text-violet-700',
    emerald: 'from-emerald-50 via-white to-teal-50 border-emerald-100 text-emerald-700',
    amber: 'from-amber-50 via-white to-orange-50 border-amber-100 text-amber-700',
  };

  return (
    <section className={sectionClass}>
      <div
        className={`flex items-center gap-2 border-b bg-gradient-to-r px-4 py-3 ${
          tones[tone] || tones.cyan
        }`}
      >
        {Icon && (
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white shadow-sm ring-1 ring-black/5">
            <Icon aria-hidden="true" />
          </span>
        )}

        <h2 className="text-sm font-black text-slate-900">{title}</h2>
      </div>

      <div className="p-4">{children}</div>
    </section>
  );
};

const PaxPricingTable = ({ rows, currency, defaultVendor = null }) => {
  const activeRows = (rows || []).filter((row) => numberValue(row?.count) > 0);

  if (!activeRows.length) {
    return null;
  }

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[800px] space-y-2">
        {activeRows.map((row, index) => {
          const count = numberValue(row.count);

          const totalCost = count * numberValue(row.costPrice);

          const totalSale = count * numberValue(row.sellingPrice);

          return (
            <div
              key={row._id || `${row.paxType}-${index}`}
              className="grid grid-cols-[100px_70px_minmax(120px,1fr)_minmax(120px,1fr)_minmax(120px,1fr)_minmax(120px,1fr)_minmax(150px,1fr)] items-center gap-2 rounded-xl border border-slate-200 bg-white p-2"
            >
              <span className="rounded-lg bg-cyan-50 px-2 py-2 text-center text-xs font-black text-cyan-700">
                {getPaxLabel(row.paxType)}
              </span>

              <span className="text-center text-sm font-black text-slate-800">{count}</span>

              <span className="text-sm font-bold text-slate-600">
                {formatPlainMoney(row.costPrice, currency)}
              </span>

              <span className="text-sm font-bold text-slate-600">
                {formatPlainMoney(row.sellingPrice, currency)}
              </span>

              <span className="text-sm font-black text-slate-800">
                {formatPlainMoney(totalCost, currency)}
              </span>

              <span className="text-sm font-black text-cyan-700">
                {formatPlainMoney(totalSale, currency)}
              </span>

              <span className="truncate text-sm font-bold text-violet-700">
                {getVendorName(getBookingVendor(row) || defaultVendor)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const HotelPricingDetails = ({ pricing, currency }) => {
  const roomRows = pricing?.roomPricing || [];
  const usesNightlyBreakdown = pricing?.usesNightlyBreakdown === true;

  if (!roomRows.length && !usesNightlyBreakdown) {
    return null;
  }

  const chargePerRoom = pricing?.chargePerRoom === true;

  const nights = numberValue(pricing?.nights);

  if (usesNightlyBreakdown) {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <InfoCard icon={FaBed} label="Total Nights" value={nights} tone="violet" />
          <InfoCard
            icon={FaCalendarAlt}
            label="Normal Nights"
            value={numberValue(pricing.normalNights)}
            tone="cyan"
          />
          <InfoCard
            icon={FaCalendarAlt}
            label="Weekend Nights"
            value={numberValue(pricing.weekendNights)}
            tone="amber"
          />
          <InfoCard
            icon={FaReceipt}
            label="Hotel Subtotal"
            value={formatPlainMoney(pricing.sellingSubtotal, currency)}
            tone="emerald"
          />
          <InfoCard
            icon={FaCalendarAlt}
            label="Check-in"
            value={formatDate(pricing.checkIn)}
            tone="cyan"
          />
          <InfoCard
            icon={FaCalendarAlt}
            label="Check-out"
            value={formatDate(pricing.checkOut)}
            tone="cyan"
          />
          <InfoCard
            icon={FaMoneyBillWave}
            label="Normal Rate"
            value={formatPlainMoney(pricing.normalRate, currency)}
          />
          <InfoCard
            icon={FaMoneyBillWave}
            label="Weekend Rate"
            value={formatPlainMoney(pricing.weekendRate, currency)}
            tone="amber"
          />
          <InfoCard
            icon={FaReceipt}
            label="Normal Subtotal"
            value={formatPlainMoney(pricing.normalSubtotal, currency)}
          />
          <InfoCard
            icon={FaReceipt}
            label="Weekend Subtotal"
            value={formatPlainMoney(pricing.weekendSubtotal, currency)}
            tone="amber"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-lg bg-violet-50 px-3 py-1.5 text-xs font-black text-violet-700">
          {nights} Night(s)
        </span>

        <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-700">
          {chargePerRoom ? 'Charge Per Room' : 'Charge Per Head'}
        </span>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[760px] space-y-2">
          {roomRows.map((room, index) => {
            const multiplier = chargePerRoom ? numberValue(room.quantity) : getRoomOccupancy(room);

            const totalCost = multiplier * numberValue(room.costPrice) * nights;

            const totalSale = multiplier * numberValue(room.sellingPrice) * nights;

            const roomName =
              room.roomType === 'custom' ? room.customRoomType || 'Custom' : room.roomType || '-';

            return (
              <div
                key={room._id || index}
                className="grid grid-cols-[130px_90px_90px_minmax(120px,1fr)_minmax(120px,1fr)_minmax(120px,1fr)_minmax(120px,1fr)] items-center gap-2 rounded-xl border border-slate-200 bg-white p-2"
              >
                <span className="capitalize text-sm font-black text-slate-800">
                  {roomName.replaceAll('_', ' ')}
                </span>

                <span className="text-center text-sm font-bold text-slate-600">
                  {getRoomOccupancy(room) || '-'} Person
                </span>

                <span className="text-center text-sm font-bold text-slate-600">
                  {numberValue(room.quantity) || '-'} Room
                </span>

                <span className="text-sm font-bold text-slate-600">
                  {formatPlainMoney(room.costPrice, currency)}
                </span>

                <span className="text-sm font-bold text-slate-600">
                  {formatPlainMoney(room.sellingPrice, currency)}
                </span>

                <span className="text-sm font-black text-slate-800">
                  {formatPlainMoney(totalCost, currency)}
                </span>

                <span className="text-sm font-black text-violet-700">
                  {formatPlainMoney(totalSale, currency)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

const QuantityPricingDetails = ({ pricing, currency }) => {
  if (!pricing) {
    return null;
  }

  const totals = calculateQuantitySourceTotals(pricing);

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <InfoCard
        icon={FaClipboardList}
        label={pricing.unitLabel || 'Quantity'}
        value={numberValue(pricing.quantity)}
        tone="cyan"
      />

      <InfoCard
        icon={FaCoins}
        label="Unit Cost"
        value={formatPlainMoney(pricing.costPrice, currency)}
      />

      <InfoCard
        icon={FaCoins}
        label="Unit Sale"
        value={formatPlainMoney(pricing.sellingPrice, currency)}
        tone="blue"
      />

      <InfoCard
        icon={FaWallet}
        label="Total Cost"
        value={formatPlainMoney(totals.cost, currency)}
        tone="amber"
      />

      <InfoCard
        icon={FaFileInvoiceDollar}
        label="Total Sale"
        value={formatPlainMoney(totals.selling, currency)}
        tone="emerald"
      />
    </div>
  );
};

const renderSavedFlight = (flight, direction = 'outbound') => {
  const returning = direction === 'return';
  const sector = direction === 'sector';
  const data = {
    ...flight,
    airline: getObjectName(flight.airlineId, flight.airline || ''),
    returnAirline: getObjectName(flight.returnAirlineId, flight.returnAirline || ''),
    origin: getObjectName(flight.originAirportId, flight.origin || ''),
    destination: getObjectName(flight.destinationAirportId, flight.destination || ''),
    returnOrigin: getObjectName(flight.returnOriginAirportId, flight.returnOrigin || ''),
    returnDestination: getObjectName(flight.returnDestinationAirportId, flight.returnDestination || ''),
  };
  const fields = returning ? ['returnAirline', 'returnFlightNumber', 'returnOrigin', 'returnDestination',
    'returnDateTime', 'returnArrivalDateTime', 'returnBaggage', 'returnPnr']
    : ['airline', 'flightNumber', 'origin', 'destination', 'departureDateTime', 'arrivalDateTime',
      ...(sector ? ['baggage', 'pnr'] : ['outboundBaggage', 'outboundPnr'])];
  if (!fields.some((field) => data[field] && data[field] !== '-')) return null;
  return (
    <section className={`min-w-0 rounded-lg border p-2 ${returning
      ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900 dark:bg-emerald-950/40'
      : 'border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/40'}`}>
      {!sector && <h4 className="mb-2 text-xs font-bold">{t(returning ? 'travel.ops.returnFlight' : 'travel.ops.outboundFlight')}</h4>}
      <OperationSummary data={data} fields={fields.filter((field) => data[field] !== '-')} />
    </section>
  );
};

const renderAirTicketDetails = (booking, item) => {
  const details = item.ticketDetails || {};
  const multiCity = details.journeyType === 'multi_city';
  const sectors = Array.isArray(details.sectors) ? details.sectors : [];
  const hasMultiCitySectors = multiCity && sectors.length > 0;

  const passengerTickets = details.passengerTickets || [];
  const passengerOccurrences = buildTravelerOccurrences(
    passengerTickets.map((passenger) => getRecordId(passenger.travelerId))
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <InfoCard
          icon={FaPlane}
          label={t('travel.booking.fields.journeyType')}
          value={t(`travel.booking.journeyTypes.${details.journeyType || 'one_way'}`)}
          tone="cyan"
        />

        <InfoCard
          icon={FaSuitcaseRolling}
          label={t('travel.booking.fields.travelClass')}
          value={details.travelClass}
        />

        <InfoCard
          icon={FaSuitcaseRolling}
          label={t('travel.booking.fields.baggage')}
          value={details.baggage}
        />
      </div>

      {!hasMultiCitySectors && details.sameFlightForAll !== false &&
        <div className="grid gap-2 lg:grid-cols-2">
          {renderSavedFlight(details)}
          {details.journeyType === 'round_trip' && renderSavedFlight(details, 'return')}
        </div>}

      {hasMultiCitySectors && (
        <div className="space-y-3">
          <p className="text-xs font-black uppercase tracking-wide text-slate-400">
            Multi-City Sectors
          </p>
          {sectors.map((sector, sectorIndex) => (
            <article
              key={sector._id || sectorIndex}
              className="rounded-xl border border-cyan-100 bg-gradient-to-br from-cyan-50/60 via-white to-blue-50/40 p-3"
            >
              <div className="mb-3 flex items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-cyan-600 text-xs font-black text-white">
                  {sectorIndex + 1}
                </span>
                <p className="text-sm font-black text-slate-900">Sector {sectorIndex + 1}</p>
              </div>
              {renderSavedFlight(sector, 'sector')}
              {Array.isArray(sector.paxPricing) && sector.paxPricing.length > 0 && (
                <div className="mt-3">
                  <PaxPricingTable
                    rows={sector.paxPricing}
                    currency={item.costCurrency || item.sellingCurrency || 'PKR'}
                    defaultVendor={getBookingVendor(sector)}
                  />
                </div>
              )}
            </article>
          ))}
          {sectors.length === 0 && <EmptyState text="No multi-city sectors found." />}
        </div>
      )}

      {passengerTickets.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-black uppercase tracking-wide text-slate-400">
            Passenger Ticket Details
          </p>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {passengerTickets.map((passenger, index) => {
              const travelerName =
                passenger.passengerName || getTravelerLabel(booking, passenger.travelerId);
              const occurrence = passengerOccurrences[index]?.occurrence || 0;

              return (
                <article
                  key={passenger._id || `${travelerName}-${index}`}
                  className="rounded-xl border border-cyan-100 bg-gradient-to-br from-cyan-50/60 via-white to-sky-50/40 p-3"
                >
                  <div className="mb-3 flex items-center gap-3">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-sm">
                      <FaUser />
                    </span>

                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-slate-900">
                        {travelerName || '-'}{occurrence > 0 ? ` · ${occurrence + 1}` : ''}
                      </p>

                      <p className="text-xs font-bold capitalize text-cyan-700">
                        {getPaxLabel(passenger.paxType)}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <InfoCard icon={FaIdCard} label="PNR" value={passenger.pnr} />

                    <InfoCard
                      icon={FaReceipt}
                      label="Ticket Number"
                      value={passenger.ticketNumber}
                    />

                  </div>
                  {!multiCity && details.sameFlightForAll === false && <div className="mt-2 space-y-2">
                    {renderSavedFlight(passenger)}
                    {details.journeyType === 'round_trip' && renderSavedFlight(passenger, 'return')}
                    {passenger.baggage && <p className="text-xs">{t('travel.booking.fields.baggage')}: {passenger.baggage}</p>}
                  </div>}
                </article>
              );
            })}
          </div>
        </div>
      ) : (
        (details.pnr || details.ticketNumber) && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <InfoCard icon={FaIdCard} label={t('travel.booking.fields.pnr')} value={details.pnr} />

            <InfoCard
              icon={FaReceipt}
              label={t('travel.booking.fields.ticketNumber')}
              value={details.ticketNumber}
            />
          </div>
        )
      )}
    </div>
  );
};

const renderVisaDetails = (booking, item) => {
  const details = item.visaDetails || {};

  const travelerVisas = details.travelerVisas || [];
  const visaOccurrences = buildTravelerOccurrences(
    travelerVisas.map((traveler) => getRecordId(traveler.travelerId))
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <InfoCard
          icon={FaMapMarkerAlt}
          label={t('travel.booking.fields.country')}
          value={details.country}
          tone="cyan"
        />

        <InfoCard
          icon={FaPassport}
          label={t('travel.booking.fields.visaType')}
          value={details.visaType}
          tone="violet"
        />

        <InfoCard
          icon={FaCalendarAlt}
          label={t('travel.booking.fields.duration')}
          value={details.duration}
          tone="emerald"
        />
      </div>

      {travelerVisas.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {travelerVisas.map((visaTraveler, index) => {
            const travelerName =
              visaTraveler.passengerName || getTravelerLabel(booking, visaTraveler.travelerId);
            const occurrence = visaOccurrences[index]?.occurrence || 0;

            return (
              <article
                key={visaTraveler._id || `${travelerName}-${index}`}
                className="rounded-xl border border-violet-100 bg-gradient-to-br from-violet-50/50 via-white to-indigo-50/40 p-3"
              >
                <div className="mb-3 flex items-center gap-3">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 text-white">
                    <FaPassport />
                  </span>

                  <div>
                    <p className="text-sm font-black text-slate-900">
                      {travelerName || '-'}{occurrence > 0 ? ` · ${occurrence + 1}` : ''}
                    </p>

                    <p className="text-xs font-bold text-violet-700">
                      {getPaxLabel(visaTraveler.paxType)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <InfoCard
                    icon={FaPassport}
                    label="Passport Number"
                    value={visaTraveler.travelerId?.passportNumber || visaTraveler.passportNumber}
                  />

                  {visaTraveler.reference && <InfoCard icon={FaIdCard} label={t('travel.ops.applicationReference')} value={visaTraveler.reference} />}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <InfoCard
            icon={FaPassport}
            label={t('travel.booking.fields.passportNumber')}
            value={details.travelerId?.passportNumber || details.passportNumber}
          />

          <InfoCard
            icon={FaIdCard}
            label={t('travel.booking.fields.reference')}
            value={details.reference}
          />
        </div>
      )}
    </div>
  );
};

const renderHotelDetails = (item) => {
  const details = item.hotelDetails || {};
  const hotelCity = details.city || details.hotelId?.city || '';

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <InfoCard
          icon={FaMapMarkerAlt}
          label={t('travel.fields.city')}
          value={hotelCity}
          tone="cyan"
        />

        <InfoCard
          icon={FaHotel}
          label={t('travel.booking.fields.hotel')}
          value={getHotelName(details.hotelId)}
          tone="violet"
        />

        <InfoCard
          icon={FaCalendarAlt}
          label={t('travel.booking.fields.checkIn')}
          value={formatDate(details.checkIn)}
          tone="cyan"
        />

        <InfoCard
          icon={FaCalendarAlt}
          label={t('travel.booking.fields.checkOut')}
          value={formatDate(details.checkOut)}
          tone="cyan"
        />

        <InfoCard
          icon={FaBed}
          label="Total Nights"
          value={details.nights ? `${details.nights} ${Number(details.nights) === 1 ? 'Night' : 'Nights'}` : '-'}
          tone="amber"
        />

        <InfoCard
          icon={FaReceipt}
          label={t('travel.booking.fields.confirmationNumber')}
          value={details.confirmationNumber}
        />
      </div>

      <HotelPricingDetails
        pricing={details}
        currency={item.costCurrency || item.sellingCurrency || 'PKR'}
      />
    </div>
  );
};

const renderUmrahComponent = (component, index) => {
  const type = component.componentType || 'other';
  const operations = component.operations || {};

  const totals = calculateComponentSourceTotals(component);

  const currency = component.costCurrency || component.sellingCurrency || 'PKR';

  return (
    <article
      key={component._id || `${type}-${component.label}-${index}`}
      className="overflow-hidden rounded-xl border border-violet-100 bg-white shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-violet-100 bg-gradient-to-r from-violet-50 via-white to-indigo-50 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600 text-xs font-black text-white">
            {index + 1}
          </span>

          <div>
            <p className="text-xs font-black capitalize text-violet-700">
              {t(`travel.booking.componentTypes.${type}`)}
            </p>

            <p className="text-sm font-black text-slate-900">
              {component.label || t(`travel.booking.itemTypes.${type}`)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-black text-slate-700">
            Cost: {formatPlainMoney(totals.cost, component.costCurrency || currency)}
          </span>

          <span className="rounded-lg bg-cyan-50 px-2.5 py-1 text-xs font-black text-cyan-700">
            Sale: {formatPlainMoney(totals.selling, component.sellingCurrency || currency)}
          </span>
        </div>
      </div>

      <div className="space-y-4 p-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <InfoCard
            icon={FaUser}
            label="Vendor"
            value={getVendorName(getBookingVendor(component))}
          />

          {type === 'hotel' && (
            <InfoCard
              icon={FaHotel}
              label="Hotel"
              value={getHotelName(component.hotelId)}
              tone="violet"
            />
          )}

          {['service', 'other'].includes(type) && (
            <InfoCard
              icon={FaClipboardList}
              label="Service"
              value={getObjectName(component.serviceId)}
              tone="cyan"
            />
          )}

          <InfoCard
            icon={FaWallet}
            label="Vendor Paid"
            value={formatPlainMoney(component.vendorPaidAmount, component.costCurrency || currency)}
            tone="amber"
          />

          {component.notes && (
            <InfoCard icon={FaStickyNote} label="Notes" value={component.notes} />
          )}
        </div>

        {type === 'air_ticket' ? (
          <div className="grid gap-2 lg:grid-cols-2">
            <section className="rounded-lg border border-blue-200 bg-blue-50/40 p-2 dark:border-blue-900 dark:bg-blue-950/40">
              <h4 className="mb-2 text-xs font-bold">{t('travel.ops.outboundFlight')}</h4>
              <OperationSummary
                data={{ ...operations, outboundBaggage: operations.baggage, outboundPnr: operations.pnr }}
                fields={['airline', 'flightNumber', 'origin', 'destination', 'departureDateTime', 'arrivalDateTime', 'outboundBaggage', 'outboundPnr']}
              />
            </section>
            {operations.journeyType === 'round_trip' && (
              <section className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2 dark:border-emerald-900 dark:bg-emerald-950/40">
                <h4 className="mb-2 text-xs font-bold">{t('travel.ops.returnFlight')}</h4>
                <OperationSummary data={operations}
                  fields={['returnAirline', 'returnFlightNumber', 'returnOrigin', 'returnDestination',
                    'returnDateTime', 'returnArrivalDateTime', 'returnBaggage', 'returnPnr']} />
              </section>
            )}
          </div>
        ) : <OperationSummary data={operations} />}
        {type === 'hotel' && <OperationSummary data={component.hotelPricing} fields={['city','checkIn','checkOut']} />}
        {['air_ticket', 'visit_visa'].includes(type) && (
          <PaxPricingTable rows={component.paxPricing} currency={currency} />
        )}

        {type === 'hotel' && (
          <HotelPricingDetails pricing={component.hotelPricing} currency={currency} />
        )}

        {['transport', 'appointment', 'token', 'insurance', 'service', 'other'].includes(type) && (
          <QuantityPricingDetails pricing={component.quantityPricing} currency={currency} />
        )}
      </div>
    </article>
  );
};

const operationDisplay = item => {
  const ticket = item.ticketDetails || {};
  const visa = item.visaDetails || {};
  const fields = ['visaNumber', 'visaExpiry'];
  return (
    <>
      {item.itemType === 'visit_visa' && <>
        <OperationSummary data={visa} fields={fields} />
        {(visa.travelerVisas || []).map((row, i) => row.visaNumber || row.visaExpiry ?
          <OperationSummary key={i} data={row} fields={['passengerName', ...fields]} /> : null)}
      </>}
      {item.itemType === 'appointment' && <OperationSummary data={{ ...item.appointmentDetails,
        appointmentDateTime: item.appointmentDetails?.dateTime, appointmentLocation: item.appointmentDetails?.location,
        serviceNotes: item.appointmentDetails?.notes,
      }} fields={['appointmentDateTime', 'appointmentLocation', 'reference', 'serviceNotes']} />}
      {item.itemType === 'token' && <OperationSummary data={{ ...item.tokenDetails, serviceNotes: item.tokenDetails?.notes }}
        fields={['tokenNumber', 'tokenDate', 'serviceNotes']} />}
      {item.itemType === 'insurance' && <OperationSummary data={{ ...item.insuranceDetails, serviceNotes: item.insuranceDetails?.notes }}
        fields={['policyNumber', 'coverageStartDate', 'coverageExpiryDate', 'serviceNotes']} />}
      {item.itemType === 'umrah_package' && item.umrahDetails?.packageMode !== 'custom_component_package' && <>
        <OperationSummary data={item.umrahDetails} />
        <OperationSummary
          data={{ ...ticket, returnAirline: getObjectName(ticket.returnAirlineId, ticket.returnAirline || '') }}
          fields={[
            'airline', 'flightNumber', 'origin', 'destination', 'departureDateTime', 'arrivalDateTime', 'outboundBaggage', 'outboundPnr',
            'returnAirline', 'returnFlightNumber', 'returnOrigin', 'returnDestination', 'returnDateTime',
            'returnArrivalDateTime', 'returnBaggage', 'returnPnr', 'pnr', 'baggage',
          ]}
        />
        <OperationSummary data={visa} />
        <OperationSummary data={item.transportDetails} />
        {(item.umrahDetails?.allocations || []).map((row, i) =>
          <div key={i} className="text-sm">
            {row.label} · {t('travel.ops.cost')}: {formatPlainMoney(row.cost, item.costCurrency)}
            {' · '}{t('travel.ops.sale')}: {formatPlainMoney(row.sale, item.sellingCurrency)}
          </div>)}
      </>}
    </>
  );
};

const renderItemSpecificDetails = (booking, item) => {
  if (item.itemType === 'air_ticket') {
    return renderAirTicketDetails(booking, item);
  }

  if (item.itemType === 'visit_visa') {
    return renderVisaDetails(booking, item);
  }

  if (item.itemType === 'hotel') {
    return renderHotelDetails(item);
  }

  if (item.itemType === 'umrah_package') {
    const details = item.umrahDetails || {};
    const pricingSummary = details.pricingSummary || {};
    const plannerInfo = details.plannerInfo || {};
    const baseCurrency = pricingSummary.totals?.baseCurrency || 'PKR';
    const completeVendorPackage = details.packageMode !== 'custom_component_package';
    const hotelStays = completeVendorPackage ? readUmrahHotelStays(details).filter(hasHotelStayDetails) : [];

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <InfoCard
            icon={FaClipboardList}
            label={t('travel.booking.fields.packageMode')}
            value={t(
              `travel.booking.packageModes.${details.packageMode || 'complete_vendor_package'}`
            )}
            tone="violet"
          />

          <InfoCard
            icon={FaSuitcaseRolling}
            label={t('travel.booking.fields.packageName')}
            value={details.packageName}
            tone="cyan"
          />

          <InfoCard
            icon={FaPlaneDeparture}
            label={t('travel.booking.fields.departureDate')}
            value={formatDate(details.departureDate)}
            tone="emerald"
          />

          <InfoCard
            icon={FaCalendarAlt}
            label={t('travel.booking.fields.returnDate')}
            value={formatDate(details.returnDate)}
            tone="emerald"
          />

          {details.groupCode && <InfoCard icon={FaIdCard} label={t('travel.voucher.groupCode')} value={details.groupCode} />}
          {details.groupLeaderId?.fullName && <InfoCard icon={FaUser} label={t('travel.voucher.groupLeader')} value={details.groupLeaderId.fullName} />}
          {details.voucherSettings?.providerName && <InfoCard icon={FaUser} label={t('travel.voucher.providerName')} value={details.voucherSettings.providerName} />}
          {details.voucherSettings?.shirkaCode && <InfoCard icon={FaIdCard} label={t('travel.voucher.shirkaCode')} value={details.voucherSettings.shirkaCode} />}
          {details.voucherMovements?.some((row) => !row.suppressed && (row.date || row.origin || row.destination || row.remarks)) && (
            <section className="col-span-full rounded-lg border border-teal-100 p-3 dark:border-teal-900">
              <h4 className="mb-1 text-sm font-bold">{t('travel.voucher.movements')}</h4>
              <ol className="divide-y divide-slate-100 text-xs dark:divide-slate-700">
                {details.voucherMovements.filter((row) => !row.suppressed && (row.date || row.origin || row.destination || row.remarks))
                  .map((row, index) => <li key={row.movementId || index} className="py-1.5">
                  {[formatDate(row.date), formatTransportRoute(row), row.vehicle, row.remarks]
                    .filter(Boolean).join(' · ')}
                </li>)}
              </ol>
            </section>
          )}
          {!completeVendorPackage && <>
          <InfoCard
            icon={FaHotel}
            label={t('travel.booking.fields.makkahHotel')}
            value={getHotelName(details.makkahHotelId)}
            tone="violet"
          />

          <InfoCard
            icon={FaBed}
            label={t('travel.booking.fields.makkahNights')}
            value={resolveUmrahCityNights(details, 'makkah') ?? '-'}
            tone="cyan"
          />

          <InfoCard
            icon={FaHotel}
            label={t('travel.booking.fields.madinahHotel')}
            value={getHotelName(details.madinahHotelId)}
            tone="violet"
          />

          <InfoCard
            icon={FaBed}
            label={t('travel.booking.fields.madinahNights')}
            value={resolveUmrahCityNights(details, 'madinah') ?? '-'}
            tone="cyan"
          />
          </>}
          {hotelStays.length > 0 && (
            <div className="col-span-full grid grid-cols-1 gap-3 lg:grid-cols-2">
              {hotelStays.map((stay, index) => (
                <article key={stay.stayId || index} className={`min-w-0 rounded-xl border p-3 ${
                  stay.city === 'makkah' ? 'border-amber-200 bg-amber-50/40 dark:border-amber-900 dark:bg-amber-950/30'
                    : 'border-violet-200 bg-violet-50/40 dark:border-violet-900 dark:bg-violet-950/30'
                }`}>
                  <h4 className="mb-2 flex items-center gap-2 text-sm font-bold">
                    <FaHotel aria-hidden="true" />
                    {index + 1}. {t('travel.booking.fields.' + stay.city + 'Hotel')}
                  </h4>
                  <dl className="grid grid-cols-2 gap-2 text-sm">
                    <div className="col-span-2"><dt>{t('travel.ops.hotelName')}</dt><dd className="font-semibold">{stay.hotelName || getHotelName(stay.hotelId)}</dd></div>
                    <div><dt>{t('travel.booking.fields.checkIn')}</dt><dd>{formatDate(stayCalendarDate(stay.checkIn)) || '-'}</dd></div>
                    <div><dt>{t('travel.booking.fields.checkOut')}</dt><dd>{formatDate(stayCalendarDate(stay.checkOut)) || '-'}</dd></div>
                    <div><dt>{t('travel.ops.totalNights')}</dt><dd>{stay.nights ?? '-'}</dd></div>
                    {stay.confirmationNumber && <div><dt>{t('travel.ops.confirmationNumber')}</dt><dd>{stay.confirmationNumber}</dd></div>}
                    {stay.voucherRooms?.length > 0 && <div className="col-span-full">
                      <dt>{t('travel.voucher.rooms')}</dt>
                      <dd>{stay.voucherRooms.map((room) =>
                        [room.customRoomType || t('travel.voucher.room.' + room.roomType),
                          room.roomType !== 'sharing' && room.rooms].filter(Boolean).join(' × ')).join(' · ')}</dd>
                    </div>}
                  </dl>
                </article>
              ))}
            </div>
          )}

          <InfoCard icon={FaUsers} label="Pax" value={pricingSummary.pax || '-'} tone="cyan" />

          <InfoCard
            icon={FaPlane}
            label="Airline"
            value={pricingSummary.airlineName || item.ticketDetails?.airline || '-'}
            tone="emerald"
          />

          <InfoCard
            icon={FaReceipt}
            label="Package Total"
            value={
              pricingSummary.totals?.SAR
                ? formatPlainMoney(pricingSummary.totals.SAR, 'SAR')
                : formatBookingMoney(item.estimatedSellingBase, baseCurrency)
            }
            tone="amber"
          />

          <InfoCard
            icon={FaReceipt}
            label="Visa Total"
            value={formatPlainMoney(pricingSummary.visaSAR, 'SAR')}
            tone="violet"
          />

          <InfoCard
            icon={FaCalendarAlt}
            label="Duration"
            value={plannerInfo.durationDays ? `${plannerInfo.durationDays} Day(s)` : '-'}
            tone="cyan"
          />

          <InfoCard
            icon={FaBed}
            label="Hotel Nights"
            value={plannerInfo.hotelNights ?? '-'}
            tone="emerald"
          />
        </div>

        {details.packageMode === 'complete_vendor_package' &&
          Array.isArray(item.paxPricing) &&
          item.paxPricing.length > 0 && (
            <PaxPricingTable
              rows={item.paxPricing}
              currency={item.costCurrency || item.sellingCurrency || 'PKR'}
            />
          )}

        {details.packageMode === 'custom_component_package' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <FaRoute className="text-violet-600" />

              <p className="text-sm font-black text-slate-900">Umrah Package Components</p>
            </div>

            {(details.components || []).map(renderUmrahComponent)}

            {(details.components || []).length === 0 && (
              <EmptyState text={t('travel.booking.detail.noComponents')} />
            )}
          </div>
        )}
      </div>
    );
  }

  if (item.itemType === 'transport') {
    const details = item.transportDetails || {};

    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <InfoCard
          icon={FaMapMarkerAlt}
          label={t('travel.booking.fields.pickup')}
          value={details.pickup}
          tone="cyan"
        />

        <InfoCard
          icon={FaMapMarkerAlt}
          label={t('travel.booking.fields.dropoff')}
          value={details.dropoff}
          tone="violet"
        />

        <InfoCard
          icon={FaCalendarAlt}
          label={t('travel.booking.fields.dateTime')}
          value={formatDateTime(details.dateTime)}
          tone="emerald"
        />

        <InfoCard
          icon={FaRoute}
          label={t('travel.booking.fields.vehicleType')}
          value={details.vehicleType}
        />
      </div>
    );
  }

  if (['appointment', 'token', 'insurance', 'service', 'other'].includes(item.itemType)) {
    return (
      <div className="space-y-3">
        <QuantityPricingDetails
          pricing={item.quantityPricing}
          currency={item.costCurrency || item.sellingCurrency || 'PKR'}
        />

        {item.description && (
          <InfoCard
            icon={FaStickyNote}
            label={t('travel.booking.fields.description')}
            value={formatReferenceText(item.description)}
          />
        )}
      </div>
    );
  }

  return item.description ? (
    <InfoCard
      icon={FaStickyNote}
      label={t('travel.booking.fields.description')}
      value={formatReferenceText(item.description)}
    />
  ) : null;
};

const TravelBookingDetailPage = () => {
  const { confirm: confirmTravel } = useTravelModal();
  const { id } = useParams();

  const navigate = useNavigate();
  const accountReturnLocation = useLocation();
  const returnPath = getTravelAccountReturnTo(accountReturnLocation, '/travel/bookings');
  const sourcePaymentComponent = new URLSearchParams(accountReturnLocation.search).get('paymentComponentId');
  const outletContext = useOutletContext() || {};
  const openTravelReminderCenter = outletContext.openTravelReminderCenter;
  const fetchTravelReminderSummary = outletContext.fetchTravelReminderSummary;

  const [booking, setBooking] = useState(null);
  useEffect(() => {
    if (sourcePaymentComponent && booking) document.getElementById('source-payment-component')?.scrollIntoView({ block: 'center' });
  }, [sourcePaymentComponent, booking]);
  const [bookingReminders, setBookingReminders] = useState([]);

  const [loading, setLoading] = useState(false);

  const [actionLoading, setActionLoading] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [invoicePriceMode, setInvoicePriceMode] = useState('');
  const [reminderActionLoading, setReminderActionLoading] = useState(false);

  const [pageError, setPageError] = useState('');

  const [activeTab, setActiveTab] = useState('overview');

  const canEdit = hasPermission('travel.bookings.edit');

  const canCancel = hasPermission('travel.bookings.cancel');

  const loadBooking = useCallback(async () => {
    try {
      setLoading(true);

      setPageError('');

      const [data, reminderState] = await Promise.all([
        fetchTravelBookingById(id),
        fetchTravelBookingReminders(id).catch(() => ({ reminders: [] })),
      ]);

      setBooking(data);
      setBookingReminders(Array.isArray(reminderState?.reminders) ? reminderState.reminders : []);
    } catch (error) {
      console.error('Travel booking detail load failed:', error);

      setPageError(t('travel.booking.detail.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadBooking();
  }, [loadBooking]);

  const refreshBookingReminders = async () => {
    const reminderState = await fetchTravelBookingReminders(id);

    setBookingReminders(Array.isArray(reminderState?.reminders) ? reminderState.reminders : []);
    await fetchTravelReminderSummary?.({ forceRefresh: true });
  };

  const vendors = useMemo(() => {
    const map = new Map();

    (booking?.bookingItems || []).forEach((item) => {
      const itemVendor = getBookingVendor(item);

      if (itemVendor && typeof itemVendor === 'object') {
        map.set(String(itemVendor._id), itemVendor);
      }

      (item.umrahDetails?.components || []).forEach((component) => {
        const componentVendor = getBookingVendor(component);

        if (componentVendor && typeof componentVendor === 'object') {
          map.set(String(componentVendor._id), componentVendor);
        }
      });

      (item.paxPricing || []).forEach((row) => {
        const rowVendor = getBookingVendor(row);

        if (rowVendor && typeof rowVendor === 'object') {
          map.set(String(rowVendor._id), rowVendor);
        }
      });

      (item.ticketDetails?.sectors || []).forEach((sector) => {
        const sectorVendor = getBookingVendor(sector);
        if (sectorVendor && typeof sectorVendor === 'object') {
          map.set(String(sectorVendor._id), sectorVendor);
        }
        (sector.paxPricing || []).forEach((row) => {
          const rowVendor = getBookingVendor(row);
          if (rowVendor && typeof rowVendor === 'object') {
            map.set(String(rowVendor._id), rowVendor);
          }
        });
      });
    });

    return [...map.values()];
  }, [booking]);

  const vendorFinancials = useMemo(() => {
    const map = new Map();
    const usesVendorPayments = Array.isArray(booking?.vendorPayments);
    const add = (source, cost, legacyPaid = 0) => {
      const vendor = getBookingVendor(source);
      const id = vendor?._id || vendor;

      if (!id) {
        return;
      }

      const key = String(id);
      const current = map.get(key) || { cost: 0, paid: 0 };
      current.cost += numberValue(cost);
      if (!usesVendorPayments) {
        current.paid += numberValue(legacyPaid);
      }
      map.set(key, current);
    };

    (booking?.bookingItems || []).forEach((item) => {
      const useComponents =
        item.itemType === 'umrah_package' &&
        item.umrahDetails?.packageMode === 'custom_component_package' &&
        Array.isArray(item.umrahDetails?.components) &&
        item.umrahDetails.components.length > 0;

      if (useComponents) {
        item.umrahDetails.components.forEach((component) =>
          add(component, component.estimatedCostBase, component.estimatedVendorPaidBase)
        );
        return;
      }

      if (isMultiCityTicket(item) && Array.isArray(item.ticketDetails?.sectors)) {
        item.ticketDetails.sectors.forEach((sector) => {
          (sector.paxPricing || []).forEach((row) => {
            const effectiveVendor = getBookingVendor(row) ? row : sector;
            add(effectiveVendor, row.estimatedCostBase);
          });
        });
        return;
      }

      const rowMode =
        Array.isArray(item.paxPricing) &&
        item.paxPricing.some((row) => Boolean(row.vendorId || row.vendorPartyId));

      if (rowMode) {
        item.paxPricing.forEach((row) => add(row, row.estimatedCostBase));
        return;
      }

      add(item, item.estimatedCostBase, item.estimatedVendorPaidBase);
    });

    (booking?.vendorPayments || []).forEach((payment) => {
      const vendor = getBookingVendor(payment);
      const id = vendor?._id || vendor;
      if (!id) {
        return;
      }
      const key = String(id);
      const current = map.get(key) || { cost: 0, paid: 0 };
      current.paid += numberValue(payment.paidAmount);
      map.set(key, current);
    });

    return map;
  }, [booking]);

  const handleStatusChange = async (status) => {
    try {
      setActionLoading(true);

      setPageError('');

      const updated = await updateTravelBookingStatus(id, status);

      setBooking(updated);
      if (updated.bookingItems?.some((item) => item.itemType === 'umrah_package')) await loadBooking();
    } catch (error) {
      console.error('Travel booking status change failed:', error);

      setPageError(error?.response?.data?.message || t('travel.booking.alerts.statusFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!(await confirmTravel(t('travel.booking.confirm.cancel')))) {
      return;
    }

    try {
      setActionLoading(true);

      setPageError('');

      const updated = await cancelTravelBooking(id);

      setBooking(updated);
    } catch (error) {
      console.error('Travel booking cancel failed:', error);

      setPageError(error?.response?.data?.message || t('travel.booking.alerts.cancelFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleArchive = async () => {
    if (!booking || !canEdit) {
      return;
    }

    const label = booking.invoiceNumber || booking.bookingNumber || t('travel.common.thisRecord');

    const confirmKey = booking.accountingPosted
      ? 'travel.booking.actions.voidConfirm'
      : 'travel.booking.actions.deleteConfirm';

    if (!(await confirmTravel(buildTravelConfirmMessage(confirmKey, label)))) {
      return;
    }

    try {
      setActionLoading(true);

      setPageError('');

      await deleteTravelBooking(id, {
        reason: booking.accountingPosted
          ? 'Travel invoice voided by user'
          : 'Travel booking archived by user',
      });

      navigate(returnPath);
    } catch (error) {
      console.error('Travel booking archive failed:', error);

      setPageError(error?.response?.data?.message || t('travel.booking.alerts.deleteFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleSharePdf = async () => {
    if (!booking?._id) {
      return;
    }

    try {
      setShareLoading(true);
      setPageError('');

      const invoiceNumber = booking.invoiceNumber || booking.bookingNumber || booking._id;
      const fileName = `TravelInvoice-${invoiceNumber}.pdf`;

      await sharePdfDocument({
        pdfUrl: getTravelBookingPdfUrl(booking._id, invoicePriceMode),
        token: localStorage.getItem('token'),
        fileName,
        title: fileName,
        text: fileName,
      });
    } catch (error) {
      console.error('Travel booking PDF share failed:', error);

      setPageError(t('pdf.shareFailed'));
    } finally {
      setShareLoading(false);
    }
  };

  const handlePreviewInvoice = async () => {
    if (!booking?._id) {
      return;
    }

    try {
      await openBackendPreviewWindow({ url: getTravelBookingPreviewUrl(booking._id, invoicePriceMode) });
    } catch (error) {
      setPageError(error.message || t('alerts.printWindowBlocked'));
    }
  };

  const handlePrintInvoice = async () => {
    if (!booking?._id) {
      return;
    }

    try {
      await openBackendPrintWindow({ url: getTravelBookingPrintUrl(booking._id, invoicePriceMode) });
    } catch (error) {
      setPageError(error.message || t('alerts.printWindowBlocked'));
    }
  };

  const handleDownloadPdf = async () => {
    if (!booking?._id) {
      return;
    }

    const invoiceNumber = booking.invoiceNumber || booking.bookingNumber || booking._id;

    try {
      await downloadBackendPdf({
        url: getTravelBookingPdfUrl(booking._id, invoicePriceMode),
        fileName: `TravelInvoice-${invoiceNumber}.pdf`,
      });
    } catch (error) {
      setPageError(error.message || t('pdf.shareFailed'));
    }
  };

  const handleReminderEmail = async (reminder) => {
    if (!reminder?._id) {
      return;
    }

    try {
      setReminderActionLoading(true);
      setPageError('');

      await sendTravelReminderEmail(reminder._id);
      await refreshBookingReminders();
    } catch (error) {
      console.error('Travel reminder email failed:', error);

      setPageError(error?.response?.data?.message || t('travel.reminders.emailFailed'));
    } finally {
      setReminderActionLoading(false);
    }
  };

  const handleReminderWhatsApp = async (reminder) => {
    if (!reminder?._id) {
      return;
    }

    try {
      setReminderActionLoading(true);
      setPageError('');

      const payload = await fetchTravelReminderWhatsAppMessage(reminder._id, getCurrentLanguage());
      const link = generateWhatsAppLink(payload?.phone, payload?.message);

      if (!link) {
        setPageError(t('travel.reminders.whatsappMissingPhone'));
        return;
      }

      const opened = window.open(link, '_blank');

      if (!opened) {
        setPageError(t('alerts.printWindowBlocked'));
      }
    } catch (error) {
      console.error('Travel reminder WhatsApp failed:', error);

      setPageError(error?.response?.data?.message || t('travel.reminders.whatsappFailed'));
    } finally {
      setReminderActionLoading(false);
    }
  };

  const baseCurrency = booking?.baseCurrency || 'PKR';

  const profit = numberValue(booking?.grossProfit ?? booking?.estimatedProfit);

  const renderOverview = () => (
    <div className="space-y-4">
      <DetailGroup title="Invoice Overview" icon={FaReceipt} tone="cyan">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <InfoCard icon={FaReceipt} label="Booking No" value={formatDocumentReference(booking.bookingNumber)} tone="cyan" />

          <InfoCard
            icon={FaFileInvoiceDollar}
            label="Invoice No"
            value={formatDocumentReference(booking.invoiceNumber)}
            tone="blue"
          />

          <InfoCard
            icon={FaCalendarAlt}
            label="Invoice Date"
            value={formatDate(booking.invoiceDate)}
            tone="violet"
          />

          <InfoCard
            icon={FaCheckCircle}
            label="Status"
            value={<BookingStatusBadge status={booking.status} />}
            tone="emerald"
          />

          <InfoCard
            icon={FaUser}
            label="Customer"
            value={getBookingCustomerName(booking)}
            tone="cyan"
          />

          <InfoCard
            icon={FaSuitcaseRolling}
            label="Service Type"
            value={t(`travel.booking.serviceTypes.${booking.serviceType || 'mixed'}`)}
            tone="violet"
          />

          <InfoCard
            icon={FaPlaneDeparture}
            label="Travel Start"
            value={formatDate(booking.travelStartDate)}
          />

          <InfoCard
            icon={FaCalendarCheck}
            label="Travel End"
            value={formatDate(booking.travelEndDate)}
          />
        </div>
      </DetailGroup>

      <DetailGroup title="Record Information" icon={FaHistory} tone="violet">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <InfoCard
            icon={FaCalendarAlt}
            label="Created"
            value={formatDateTime(booking.createdAt)}
          />

          <InfoCard
            icon={FaCalendarAlt}
            label="Last Updated"
            value={formatDateTime(booking.updatedAt)}
          />
        </div>
      </DetailGroup>
    </div>
  );

  const renderTravelers = () => {
    const travelerRows = booking.travelers || [];

    return (
      <DetailGroup title="Travelers" icon={FaUsers} tone="cyan">
        {travelerRows.length ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {travelerRows.map((traveler, index) => (
              <article
                key={getRecordId(traveler) || index}
                className="overflow-hidden rounded-xl border border-cyan-100 bg-gradient-to-br from-cyan-50/50 via-white to-sky-50/40 shadow-sm"
              >
                <div className="flex items-center gap-3 border-b border-cyan-100 p-3">
                  <span className="inline-flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-cyan-500 to-blue-600 text-lg text-white shadow-sm">
                    <FaUser />
                  </span>

                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-slate-900">
                      {getTravelerName(traveler)}
                    </p>

                    <p className="text-xs font-bold text-cyan-700">Traveler #{index + 1}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2">
                  <InfoCard icon={FaPassport} label="Passport" value={traveler.passportNumber} />

                  <InfoCard icon={FaUser} label="Mobile" value={traveler.mobile} />
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState text={t('travel.booking.detail.noTravelers')} />
        )}
      </DetailGroup>
    );
  };

  const renderServices = () => (
    <div className="space-y-4">
      {(booking.bookingItems || []).map((item, index) => {
        const currency = item.costCurrency || item.sellingCurrency || baseCurrency;

        let itemTotals = {
          cost: numberValue(item.costPrice),
          selling: numberValue(item.sellingPrice),
        };

        if (
          isMultiCityTicket(item) &&
          Array.isArray(item.ticketDetails?.sectors) &&
          item.ticketDetails.sectors.length > 0
        ) {
          itemTotals = calculateMultiCitySourceTotals(item);
        } else if (
          ['air_ticket', 'visit_visa'].includes(item.itemType) &&
          Array.isArray(item.paxPricing) &&
          item.paxPricing.length > 0
        ) {
          itemTotals = calculatePaxSourceTotals(item.paxPricing);
        }

        if (
          item.itemType === 'umrah_package' &&
          item.umrahDetails?.packageMode === 'complete_vendor_package' &&
          Array.isArray(item.paxPricing) &&
          item.paxPricing.length > 0
        ) {
          itemTotals = calculatePaxSourceTotals(item.paxPricing);
        }

        if (
          item.itemType === 'hotel' &&
          Array.isArray(item.hotelDetails?.roomPricing) &&
          item.hotelDetails.roomPricing.length > 0
        ) {
          itemTotals = calculateHotelSourceTotals({
            roomPricing: item.hotelDetails.roomPricing,

            nights: item.hotelDetails.nights,

            chargePerRoom: item.hotelDetails.chargePerRoom === true,
          });
        }

        if (
          ['transport', 'appointment', 'token', 'insurance', 'service', 'other'].includes(
            item.itemType
          ) &&
          item.quantityPricing
        ) {
          itemTotals = calculateQuantitySourceTotals(item.quantityPricing);
        }

        if (
          item.itemType === 'umrah_package' &&
          item.umrahDetails?.packageMode === 'custom_component_package'
        ) {
          itemTotals = (item.umrahDetails?.components || []).reduce(
            (totals, component) => {
              const componentTotals = calculateComponentSourceTotals(component);

              totals.cost += componentTotals.cost;

              totals.selling += componentTotals.selling;

              return totals;
            },
            {
              cost: 0,
              selling: 0,
            }
          );
        }

        return (
          <section key={item._id || index} className={sectionClass}>
            <div className="border-b border-slate-100 bg-gradient-to-r from-slate-50 via-white to-cyan-50/60 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-sm font-black text-white shadow-sm">
                    {index + 1}
                  </span>

                  <div className="min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-wide text-cyan-600">
                      {t(`travel.booking.itemTypes.${item.itemType}`)}
                    </p>

                    <h2 className="truncate text-base font-black text-slate-950">
                      {item.title ||
                        getObjectName(
                          item.serviceId,
                          t(`travel.booking.itemTypes.${item.itemType}`)
                        )}
                    </h2>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <span className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-black text-slate-700">
                    Cost: {formatPlainMoney(itemTotals.cost, item.costCurrency || currency)}
                  </span>

                  <span className="rounded-lg border border-cyan-100 bg-cyan-50 px-3 py-1.5 text-xs font-black text-cyan-700">
                    Sale: {formatPlainMoney(itemTotals.selling, item.sellingCurrency || currency)}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-4 p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <InfoCard
                  icon={FaClipboardList}
                  label="Service"
                  value={getObjectName(item.serviceId)}
                  tone="cyan"
                />

                <InfoCard
                  icon={FaUser}
                  label="Vendor"
                  value={getVendorName(getBookingVendor(item))}
                  tone="violet"
                />

                <InfoCard
                  icon={FaUsers}
                  label="Travelers"
                  value={getItemTravelers(booking, item)}
                  tone="emerald"
                />

                <InfoCard
                  icon={FaWallet}
                  label="Vendor Paid"
                  value={formatPlainMoney(item.vendorPaidAmount, item.costCurrency || currency)}
                  tone="amber"
                />
              </div>

              {['air_ticket', 'visit_visa'].includes(item.itemType) &&
                !isMultiCityTicket(item) &&
                Array.isArray(item.paxPricing) &&
                item.paxPricing.length > 0 && (
                  <PaxPricingTable rows={item.paxPricing} currency={currency} />
                )}

              {renderItemSpecificDetails(booking, item)}
              {operationDisplay(item)}
            </div>
          </section>
        );
      })}

      {(booking.bookingItems || []).length === 0 && <EmptyState text="No services found." />}
    </div>
  );

  const renderPricing = () => (
    <div className="space-y-4">
      <DetailGroup title="Invoice Financials" icon={FaFileInvoiceDollar} tone="emerald">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <FinancialCard
            icon={FaFileInvoiceDollar}
            label={t('travel.booking.fields.originalServiceAmount')}
            value={formatBookingMoney(
              Number(booking.serviceSellingTotal || 0) > 0
                ? booking.serviceSellingTotal
                : Math.max(
                    Number(booking.sellingTotal || 0) - Number(booking.additionalCharges || 0),
                    0
                  ),
              baseCurrency
            )}
            tone="cyan"
          />

          {Number(booking.additionalCharges || 0) > 0 && (
            <FinancialCard
              icon={FaCoins}
              label={t('travel.booking.fields.additionalCharges')}
              value={`${formatBookingMoney(booking.additionalCharges, baseCurrency)}${
                booking.additionalChargesNotes ? ` — ${booking.additionalChargesNotes}` : ''
              }`}
              tone="violet"
            />
          )}

          <FinancialCard
            icon={FaFileInvoiceDollar}
            label={t('travel.booking.fields.invoiceTotal')}
            value={formatBookingMoney(booking.sellingTotal, baseCurrency)}
            tone="cyan"
          />

          <FinancialCard
            icon={FaCoins}
            label="Discount"
            value={formatBookingMoney(booking.discountAmount, baseCurrency)}
            tone="violet"
          />

          <FinancialCard
            icon={FaFileInvoiceDollar}
            label="Net Sale"
            value={formatBookingMoney(booking.netSale, baseCurrency)}
            tone="blue"
          />

          <FinancialCard
            icon={FaWallet}
            label="Received"
            value={formatBookingMoney(booking.receivedAmount, baseCurrency)}
            tone="emerald"
          />

          <FinancialCard
            icon={FaWallet}
            label="Customer Due"
            value={formatBookingMoney(booking.customerDue, baseCurrency)}
            tone="rose"
          />

          <FinancialCard
            icon={FaCoins}
            label="Estimated Cost"
            value={formatBookingMoney(booking.costTotal, baseCurrency)}
            tone="amber"
          />

          <FinancialCard
            icon={FaMoneyBillWave}
            label="Vendor Paid"
            value={formatBookingMoney(booking.vendorPaidTotal, baseCurrency)}
            tone="amber"
          />

          <FinancialCard
            icon={FaUser}
            label="Vendor Payable"
            value={formatBookingMoney(booking.vendorPayable, baseCurrency)}
            tone="orange"
          />

          <FinancialCard
            icon={FaFileInvoiceDollar}
            label="Profit"
            value={formatBookingMoney(profit, baseCurrency)}
            tone={profit >= 0 ? 'emerald' : 'rose'}
          />

          <FinancialCard
            icon={FaUndo}
            label="Refunded"
            value={formatBookingMoney(booking.refundedAmount, baseCurrency)}
            tone="rose"
          />
        </div>
      </DetailGroup>

      <DetailGroup
        title={t('travel.booking.fields.currencyBreakdown')}
        icon={FaCoins}
        tone="violet"
      >
        {(booking.currencyBreakdown || []).length ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {(booking.currencyBreakdown || []).map((row) => (
              <article
                key={row.currency}
                className="rounded-xl border border-violet-100 bg-gradient-to-br from-violet-50/50 via-white to-indigo-50/40 p-3"
              >
                <p className="text-sm font-black text-violet-700">{row.currency}</p>

                <div className="mt-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-500">Sale</span>

                    <span className="font-black text-cyan-700">
                      {formatBookingMoney(row.sellingTotal, row.currency)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-500">Cost</span>

                    <span className="font-black text-slate-800">
                      {formatBookingMoney(row.costTotal, row.currency)}
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState text="No currency breakdown available." />
        )}
      </DetailGroup>
    </div>
  );

  const renderVendors = () => (
    <DetailGroup title="Vendors" icon={FaUser} tone="violet">
      {vendors.length ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {vendors.map((vendor) => {
            const financials = vendorFinancials.get(String(vendor._id));

            return (
              <article
                key={vendor._id}
                className="overflow-hidden rounded-xl border border-violet-100 bg-gradient-to-br from-violet-50/50 via-white to-indigo-50/40 shadow-sm"
              >
                <div className="flex items-center gap-3 border-b border-violet-100 p-3">
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 text-white">
                    <FaUser />
                  </span>

                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-slate-900">
                      {getVendorName(vendor)}
                    </p>

                    <p className="text-xs font-bold text-violet-700">
                      {vendor.travelVendorType
                        ? t(`travel.vendorTypes.${vendor.travelVendorType}`)
                        : 'Vendor'}
                    </p>
                  </div>
                </div>

                <div className="p-3">
                  <InfoCard icon={FaUser} label="Phone" value={vendor.phone} />
                  {financials && (
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <InfoCard
                        icon={FaCoins}
                        label="Allocated Cost"
                        value={formatBookingMoney(financials.cost, booking.baseCurrency || 'PKR')}
                      />
                      <InfoCard
                        icon={FaWallet}
                        label="Paid on Invoice"
                        value={formatBookingMoney(financials.paid, booking.baseCurrency || 'PKR')}
                        tone="amber"
                      />
                      <InfoCard
                        icon={FaMoneyBillWave}
                        label="Payable"
                        value={formatBookingMoney(
                          Math.max(financials.cost - financials.paid, 0),
                          booking.baseCurrency || 'PKR'
                        )}
                        tone="violet"
                      />
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState text={t('travel.booking.detail.noVendors')} />
      )}
    </DetailGroup>
  );

  const renderNotes = () => (
    <DetailGroup title="Notes" icon={FaStickyNote} tone="amber">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-amber-100 bg-amber-50/40 p-4">
          <p className="text-xs font-black uppercase tracking-wide text-amber-700">Notes</p>

          <p className="mt-2 whitespace-pre-wrap text-sm font-semibold leading-6 text-slate-700">
            {booking.notes || t('travel.booking.detail.noNotes')}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <p className="text-xs font-black uppercase tracking-wide text-slate-600">
            Internal Notes
          </p>

          <p className="mt-2 whitespace-pre-wrap text-sm font-semibold leading-6 text-slate-700">
            {booking.internalNotes || t('travel.booking.detail.noNotes')}
          </p>
        </div>
      </div>
    </DetailGroup>
  );

  const renderHistory = () => (
    <DetailGroup title="Status History" icon={FaHistory} tone="violet">
      {(booking.statusHistory || []).length ? (
        <div className="relative space-y-3">
          {(booking.statusHistory || []).map((row, index) => (
            <div
              key={`${row.status}-${row.changedAt}-${index}`}
              className="relative rounded-xl border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-3 pl-12"
            >
              <span className="absolute left-3 top-3 inline-flex h-7 w-7 items-center justify-center rounded-full bg-violet-100 text-violet-700">
                <FaHistory className="text-xs" />
              </span>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <BookingStatusBadge status={row.status} />

                <span className="text-xs font-bold text-slate-500">
                  {formatDateTime(row.changedAt)}
                </span>
              </div>

              {row.note && <p className="mt-2 text-sm font-semibold text-slate-700">{row.note}</p>}
            </div>
          ))}
        </div>
      ) : (
        <EmptyState text={t('travel.booking.detail.noHistory')} />
      )}
    </DetailGroup>
  );

  const renderAttachments = () => (
    <DetailGroup title="Attachments" icon={FaPaperclip} tone="cyan">
      {(booking.attachments || []).length ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(booking.attachments || []).map((attachment, index) => (
            <a
              key={attachment.key || attachment.url || index}
              href={attachment.url}
              target="_blank"
              rel="noreferrer"
              className="group flex items-center gap-3 rounded-xl border border-cyan-100 bg-gradient-to-br from-cyan-50/60 to-white p-3 transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-cyan-600 text-white">
                <FaPaperclip />
              </span>

              <div className="min-w-0">
                <p className="truncate text-sm font-black text-slate-800 group-hover:text-cyan-700">
                  {attachment.originalName || attachment.key || 'Attachment'}
                </p>

                <p className="mt-0.5 text-xs font-bold text-slate-400">Open attachment</p>
              </div>
            </a>
          ))}
        </div>
      ) : (
        <EmptyState text={t('travel.booking.empty.attachments')} />
      )}
    </DetailGroup>
  );

  const renderActiveTab = () => {
    if (!booking) {
      return null;
    }

    if (activeTab === 'travelers') {
      return renderTravelers();
    }

    if (activeTab === 'services') {
      return renderServices();
    }

    if (activeTab === 'pricing') {
      return renderPricing();
    }

    if (activeTab === 'vendors') {
      return renderVendors();
    }

    if (activeTab === 'notes') {
      return renderNotes();
    }

    if (activeTab === 'attachments') {
      return renderAttachments();
    }

    if (activeTab === 'history') {
      return renderHistory();
    }

    return renderOverview();
  };

  return (
    <div className="min-h-full min-w-0 overflow-x-hidden bg-gradient-to-br from-slate-50 via-white to-cyan-50/60 p-3 sm:p-4 md:p-5 lg:p-6">
      <TravelErrorModal
        open={Boolean(pageError)}
        message={pageError}
        onClose={() => setPageError('')}
      />

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-12 text-center text-sm font-bold text-slate-500">
          {t('travel.common.loading')}
        </div>
      )}

      {!loading && !booking && !pageError && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-12 text-center text-sm font-bold text-slate-500">
          {t('travel.booking.detail.notFound')}
        </div>
      )}

      {booking && (
        <div className="space-y-4">
          <section className="overflow-hidden rounded-2xl border border-cyan-100 bg-white shadow-sm">
            <div className="h-1 bg-gradient-to-r from-cyan-500 via-blue-500 to-emerald-500" />

            <div className="p-3 sm:p-4">
              {/* FIRST ROW — INVOICE + STATUS + ACTION ICONS */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-sm text-white shadow-sm">
                    <FaFileInvoiceDollar />
                  </span>

                  <h1 className="truncate text-lg font-black text-slate-950 sm:text-xl">
                    {formatDocumentReference(booking.invoiceNumber || booking.bookingNumber)}
                  </h1>

                  <BookingStatusBadge status={booking.status} />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <InvoicePriceModeSelect value={invoicePriceMode} onChange={setInvoicePriceMode} disabled={shareLoading} />
                  <button
                    type="button"
                    onClick={() => navigate(returnPath)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50"
                    title={t('travel.booking.actions.backToList')}
                  >
                    <FaArrowLeft />
                  </button>

                  <button
                    type="button"
                    disabled={shareLoading}
                    onClick={handlePreviewInvoice}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                    title={t('common.preview')}
                  >
                    <FaEye />
                  </button>

                  <button
                    type="button"
                    disabled={shareLoading}
                    onClick={handlePrintInvoice}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                    title={t('common.print')}
                  >
                    <FaPrint />
                  </button>

                  <button
                    type="button"
                    disabled={shareLoading}
                    onClick={handleDownloadPdf}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-amber-100 bg-amber-50 text-amber-700 transition hover:bg-amber-100 disabled:opacity-50"
                    title={t('pdf.download')}
                  >
                    <FaFilePdf />
                  </button>

                  <button
                    type="button"
                    disabled={shareLoading}
                    onClick={handleSharePdf}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-100 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
                    title={t('pdf.share')}
                  >
                    <FaShareAlt />
                  </button>

                  {canEdit && booking.status !== 'cancelled' && (
                    <button
                      type="button"
                      onClick={() => navigate(`/travel/bookings/${id}/edit`, { state: accountReturnLocation.state })}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-100 bg-cyan-50 text-cyan-700 transition hover:bg-cyan-100"
                      title={t('travel.booking.actions.edit')}
                    >
                      <FaEdit />
                    </button>
                  )}

                  {booking.accountingPosted && (
                    <button
                      type="button"
                      onClick={() => navigate(`/travel/refunds/new?invoiceId=${id}`)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-100 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100"
                      title={t('travel.refund.actions.new')}
                    >
                      <FaUndo />
                    </button>
                  )}

                  {canEdit && booking.status !== 'cancelled' && (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={handleArchive}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-100 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:opacity-50"
                      title={t('travel.common.delete')}
                    >
                      <FaTrash />
                    </button>
                  )}
                </div>
              </div>

              {booking.bookingItems?.length > 0 && (
                <div className="mt-2 flex justify-end">
                  <UmrahVoucherActions key={booking._id} kind="general" bookingId={booking._id} bookingStatus={booking.status} />
                </div>
              )}
              {booking.bookingItems?.some((item) => item.itemType === 'umrah_package') && (
                <div className="mt-2 flex justify-end">
                  <UmrahVoucherActions key={booking._id} bookingId={booking._id} bookingStatus={booking.status} />
                </div>
              )}
              {/* SECOND ROW — CUSTOMER / SERVICE / DATE */}
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-100 pt-3 text-sm font-bold text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <FaUser className="text-cyan-600" />
                  {getBookingCustomerName(booking)}
                </span>

                <span className="inline-flex items-center gap-1.5">
                  <FaSuitcaseRolling className="text-violet-600" />
                  {t(`travel.booking.serviceTypes.${booking.serviceType || 'mixed'}`)}
                </span>

                <span className="inline-flex items-center gap-1.5">
                  <FaCalendarAlt className="text-emerald-600" />
                  {formatDate(booking.invoiceDate)}
                </span>
              </div>

              {/* SINGLE COLUMN FINANCIAL TABLE */}
              <div className="mt-3 overflow-hidden rounded-xl border border-slate-200">
                <div className="divide-y divide-slate-100">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-2.5">
                    <span className="text-xs font-bold text-slate-500">Net Sale</span>
                    <span className="text-sm font-black text-cyan-700">
                      {formatBookingMoney(booking.netSale, baseCurrency)}
                    </span>
                  </div>

                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-2.5">
                    <span className="text-xs font-bold text-slate-500">Received</span>
                    <span className="text-sm font-black text-emerald-700">
                      {formatBookingMoney(booking.receivedAmount, baseCurrency)}
                    </span>
                  </div>

                  {(booking.customerPayments || []).filter(
                    (payment) => numberValue(payment.receivedAmount) > 0
                  ).map((payment) => (
                    <div
                      key={payment.componentId}
                      id={sourcePaymentComponent && String(payment.componentId) === sourcePaymentComponent ? 'source-payment-component' : undefined}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 bg-emerald-50/30 px-3 py-2"
                    >
                      <span className="truncate text-[11px] font-bold text-slate-600">
                        {payment.accountId?.name || payment.accountId?.code || 'Payment Account'} ·{' '}
                        {String(payment.paymentType || '').toUpperCase()}
                      </span>
                      <span className="text-xs font-black text-emerald-700">
                        {formatBookingMoney(payment.receivedAmount, baseCurrency)}
                      </span>
                    </div>
                  ))}

                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-2.5">
                    <span className="text-xs font-bold text-slate-500">Customer Due</span>
                    <span className="text-sm font-black text-rose-700">
                      {formatBookingMoney(booking.customerDue, baseCurrency)}
                    </span>
                  </div>

                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-2.5">
                    <span className="text-xs font-bold text-slate-500">Cost</span>
                    <span className="text-sm font-black text-amber-700">
                      {formatBookingMoney(booking.costTotal, baseCurrency)}
                    </span>
                  </div>

                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-2.5">
                    <span className="text-xs font-bold text-slate-500">Vendor Paid</span>
                    <span className="text-sm font-black text-amber-700">
                      {formatBookingMoney(booking.vendorPaidTotal, baseCurrency)}
                    </span>
                  </div>

                  {(booking.vendorPayments || []).filter(
                    (payment) => numberValue(payment.paidAmount) > 0
                  ).map((payment) => (
                    <div
                      key={payment.componentId}
                      id={sourcePaymentComponent && String(payment.componentId) === sourcePaymentComponent ? 'source-payment-component' : undefined}
                      className={'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 bg-amber-50/30 px-3 py-2' + (sourcePaymentComponent && String(payment.componentId) === sourcePaymentComponent ? ' ring-2 ring-cyan-600' : '')}
                    >
                      <span className="truncate text-[11px] font-bold text-slate-600">
                        {getBookingVendor(payment)?.name || 'Vendor'} ·{' '}
                        {payment.accountId?.name || payment.accountId?.code || 'Payment Account'} ·{' '}
                        {String(payment.paymentType || '').toUpperCase()}
                      </span>
                      <span className="text-xs font-black text-amber-700">
                        {formatBookingMoney(payment.paidAmount, baseCurrency)}
                      </span>
                    </div>
                  ))}

                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-2.5">
                    <span className="text-xs font-bold text-slate-500">Vendor Due</span>
                    <span className="text-sm font-black text-orange-700">
                      {formatBookingMoney(booking.vendorPayable, baseCurrency)}
                    </span>
                  </div>

                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 bg-emerald-50/40 px-3 py-2.5">
                    <span className="text-xs font-black text-slate-700">Profit</span>
                    <span
                      className={`text-sm font-black ${
                        profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatBookingMoney(profit, baseCurrency)}
                    </span>
                  </div>
                </div>
              </div>

              {/* STATUS ACTIONS */}
              <div className="mt-3 flex flex-wrap gap-2">
                {canEdit && booking.status === 'draft' && (
                  <TravelActionButton
                    icon={FaClipboardList}
                    variant="soft"
                    disabled={actionLoading}
                    onClick={() => handleStatusChange('quotation')}
                  >
                    {t('travel.booking.actions.saveQuotation')}
                  </TravelActionButton>
                )}

                {canEdit && ['draft', 'quotation'].includes(booking.status) && (
                  <TravelActionButton
                    icon={FaCheckCircle}
                    variant="success"
                    disabled={actionLoading}
                    onClick={() => handleStatusChange('confirmed')}
                  >
                    {t('travel.booking.actions.confirm')}
                  </TravelActionButton>
                )}

                {canEdit && booking.status === 'confirmed' && (
                  <TravelActionButton
                    icon={FaPlaneDeparture}
                    variant="soft"
                    disabled={actionLoading}
                    onClick={() => handleStatusChange('processing')}
                  >
                    {t('travel.booking.actions.markProcessing')}
                  </TravelActionButton>
                )}

                {canEdit && ['confirmed', 'processing'].includes(booking.status) && (
                  <TravelActionButton
                    icon={FaCalendarCheck}
                    variant="success"
                    disabled={actionLoading}
                    onClick={() => handleStatusChange('completed')}
                  >
                    {t('travel.booking.actions.markCompleted')}
                  </TravelActionButton>
                )}

                {canCancel && booking.status !== 'cancelled' && (
                  <TravelActionButton
                    icon={FaTimesCircle}
                    variant="danger"
                    disabled={actionLoading}
                    onClick={handleCancel}
                  >
                    {t('travel.booking.actions.cancelBooking')}
                  </TravelActionButton>
                )}
              </div>
            </div>
          </section>

          <TravelReminderStatusPanel
            bookingId={booking._id}
            reminders={bookingReminders}
            onOpenCenter={openTravelReminderCenter}
            onSendEmail={reminderActionLoading ? null : handleReminderEmail}
            onSendWhatsApp={reminderActionLoading ? null : handleReminderWhatsApp}
          />

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
            <div className="flex min-w-max gap-1">
              {tabConfig.map((tab) => {
                const Icon = tab.icon;

                const active = activeTab === tab.key;

                return (
                  <button
                    type="button"
                    key={tab.key}
                    onClick={() => setActiveTab(tab.key)}
                    className={`inline-flex h-10 items-center gap-2 rounded-xl px-3 text-xs font-black transition ${
                      active
                        ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon aria-hidden="true" />

                    <span>{t(tab.labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {renderActiveTab()}
        </div>
      )}
    </div>
  );
};

export default TravelBookingDetailPage;
