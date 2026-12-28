import { hasHotelStayDetails, readUmrahHotelStays, stayCalendarDate } from './umrahStayNights';

export const cleanTransportCity = (value) => {
  const city = String(value || '').trim().replace(/\s+(?:international\s+)?airport(?:\s*\([a-z]{3,4}\))?$/i, '').trim();
  if (/^[a-f\d]{24}$/i.test(city)) return '';
  const aliases = { mecca: 'Makkah', makkah: 'Makkah', medina: 'Madinah', madina: 'Madinah', madinah: 'Madinah', jeddah: 'Jeddah' };
  return aliases[city.toLowerCase()] || city;
};
const id = (value) => String(value?._id || value?.id || (typeof value === 'string' ? value : ''));
const key = (value) => String(value || '').trim().toLowerCase();
const airportFields = ['originAirportId', 'destinationAirportId', 'returnOriginAirportId', 'returnDestinationAirportId'];
const airportLabels = ['origin', 'destination', 'returnOrigin'];
const saudiAirportCities = { jed: 'Jeddah', med: 'Madinah', oeje: 'Jeddah', oema: 'Madinah' };
const airportCode = (value) => key(value).match(/^([a-z]{3,4})(?:\s*[-–—·/|]|$)/)?.[1] ||
  key(value).match(/\(([a-z]{3,4})\)/)?.[1];
const movementDate = (value) => {
  const local = typeof value === 'string' && value.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s|$)/);
  const date = local ? `${local[3]}-${local[2]}-${local[1]}` : stayCalendarDate(value);
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : '';
};

const flights = (item) => {
  const details = item.umrahDetails || {};
  const custom = details.packageMode === 'custom_component_package';
  const componentFlights = custom ? (details.components || []).flatMap((component, index) =>
    component.componentType === 'air_ticket'
      ? [{ flight: component.operations || {}, source: component.voucherSourceId || component._id || component.uiKey || 'component-' + index, custom: true }]
      : []) : [];
  if (componentFlights.length) return componentFlights;
  const ticket = item.ticketDetails || {};
  if (ticket.journeyType === 'multi_city' && ticket.sectors?.length) {
    return ticket.sectors.map((flight, index) => ({ flight, source: flight.voucherSourceId || flight._id || flight.uiKey || 'sector-' + index, sector: true }));
  }
  if (ticket.sameFlightForAll === false && ticket.passengerTickets?.length) {
    const occurrences = new Map();
    return ticket.passengerTickets.map((flight) => {
      const traveler = id(flight.travelerId);
      const count = (occurrences.get(traveler) || 0) + 1;
      occurrences.set(traveler, count);
      return { flight, source: traveler + '-' + count };
    });
  }
  return [{ flight: ticket, source: 'package-flight' }];
};

export function selectedVoucherAirportIds(items) {
  return [...new Set(items.filter((item) => ['air_ticket', 'umrah_package'].includes(item.itemType))
    .flatMap((item) => [
      ...flights(item).map(({ flight }) => flight), item.ticketDetails,
      ...(item.ticketDetails?.sectors || []), ...(item.ticketDetails?.passengerTickets || []),
    ].filter(Boolean).flatMap((flight) => airportFields.map((field) => id(flight[field]))))
    .filter((value) => /^[a-f\d]{24}$/i.test(value)))];
}

export function unresolvedVoucherAirportSearches(items, airports) {
  return [...new Set(items.filter((item) => item.itemType === 'umrah_package')
    .flatMap((item) => flights(item).flatMap(({ flight }) => airportLabels.flatMap((field) => {
      const label = typeof flight[field] === 'string' ? flight[field].trim() : '';
      if (!label || id(flight[field + 'AirportId'])) return [];
      const code = airportCode(label);
      const matched = airports.some((row) =>
        (code && [row.iataCode, row.icaoCode].some((value) => key(value) === code)) ||
        [row.name, ...(row.aliases || [])].some((value) => key(value) === key(label)));
      return matched ? [] : [code || label];
    }))))];
}

export const readComponentStays = (details) => (details.components || []).flatMap((component, index) => (
  component.componentType === 'hotel'
    ? [{ ...component.hotelPricing, hotelId: component.hotelId, stayId: component.voucherSourceId || component._id || component.uiKey || 'component-' + index }]
    : []
));

export function suggestVoucherMovements(item, airports) {
  const details = item.umrahDetails || {};
  const custom = details.packageMode === 'custom_component_package';
  const stays = (custom ? readComponentStays(details) : readUmrahHotelStays(details))
    .filter((stay) => stay.city && hasHotelStayDetails(stay) &&
      (!stay.checkIn || !stay.checkOut || movementDate(stay.checkOut) > movementDate(stay.checkIn)));
  if (!stays.length) return [];
  const airport = (reference, label) => {
    const labels = [label, reference?.iataCode, reference?.icaoCode, reference?.name, reference].filter((value) => typeof value === 'string');
    const codes = labels.map(airportCode).filter(Boolean);
    const record = (id(reference) && airports.find((row) => id(row) === id(reference))) ||
      (reference && typeof reference === 'object' && (reference.city || reference.country) ? reference : null) ||
      airports.find((row) => codes.includes(key(row.iataCode)) || codes.includes(key(row.icaoCode)) ||
        [row.name, ...(row.aliases || [])].some((value) => value && labels.some((labelValue) => key(labelValue) === key(value))));
    const fallback = (record?.iataCode || record?.icaoCode ? [record.iataCode, record.icaoCode].map(key) : codes)
      .map((code) => saudiAirportCities[code]).find(Boolean);
    return record || fallback ? { city: record?.city || reference?.city || fallback,
      country: record?.country || reference?.country || (fallback ? 'Saudi Arabia' : ''),
      countryCode: record?.countryCode || reference?.countryCode } : null;
  };
  const isSaudi = (record) => ['sa', 'sau'].includes(key(record?.countryCode)) || key(record?.country) === 'saudi arabia';
  const arrival = [];
  const transfers = [];
  const returning = [];
  const add = (rows, sourceKey, kind, date, origin, destination) => {
    const actualDate = movementDate(date);
    const from = cleanTransportCity(origin);
    const to = cleanTransportCity(destination);
    if (!actualDate || !from || !to || (kind === 'intercity' && key(from) === key(to))) return;
    if (kind !== 'intercity' && rows.some((row) => row.date === actualDate && row.origin === from && row.destination === to)) return;
    rows.push({ sourceKey, movementId: 'auto:' + sourceKey, kind, date: actualDate, origin: from, destination: to, vehicle: 'Bus' });
  };
  const first = stays[0];
  const last = stays[stays.length - 1];
  for (const { flight, source, sector, custom: customFlight } of flights(item)) {
    const outboundOrigin = airport(flight.originAirportId, flight.origin);
    const outboundDestination = airport(flight.destinationAirportId, flight.destination);
    const returnOrigin = airport(flight.returnOriginAirportId, flight.returnOrigin);
    if (sector || (customFlight && isSaudi(outboundOrigin) && outboundDestination && !isSaudi(outboundDestination))) {
      if (isSaudi(outboundOrigin) && outboundDestination && !isSaudi(outboundDestination)) {
        add(returning, 'departure:' + source, 'departure', flight.departureDateTime, last.city, outboundOrigin?.city);
      }
      if (sector && isSaudi(outboundDestination) && outboundOrigin && !isSaudi(outboundOrigin)) {
        add(arrival, 'arrival:' + source, 'arrival', flight.arrivalDateTime, outboundDestination?.city, first.city);
      }
      continue;
    }
    add(arrival, 'arrival:' + source, 'arrival', flight.arrivalDateTime, outboundDestination?.city, first.city);
    add(returning, 'departure:' + source, 'departure', flight.returnDateTime, last.city, returnOrigin?.city);
  }
  for (let i = 1; i < stays.length; i += 1) {
    const previous = stays[i - 1];
    const next = stays[i];
    add(transfers, 'transfer:' + previous.stayId + ':' + next.stayId, 'intercity', previous.checkOut, previous.city, next.city);
  }
  return [...arrival, ...transfers, ...returning];
}

export function reconcileVoucherMovements(details, suggestions, keepUnresolved = false) {
  const saved = (details.voucherMovements || []).map((row, index) => ({
    ...row, movementId: row.movementId || 'legacy-movement-' + index,
  }));
  const bySource = new Map(saved.filter((row) => row.sourceKey).map((row) => [row.sourceKey, row]));
  const visible = suggestions.flatMap((suggestion) => {
    const previous = bySource.get(suggestion.sourceKey);
    bySource.delete(suggestion.sourceKey);
    if (previous?.suppressed) return [previous];
    const fields = previous?.overrides || [];
    const overrides = Object.fromEntries(fields.flatMap((field) => {
      const parts = field === 'route' ? ['origin', 'destination', 'routeType', 'kind']
        : field === 'vehicle' ? ['vehicle', 'vehiclePreset'] : [field];
      return parts.map((part) => [part, previous[part]]);
    }));
    return [{ ...suggestion, ...overrides, overrides: fields }];
  });
  visible.push(...saved.filter((row) => !row.sourceKey));
  for (const row of bySource.values()) {
    if (row.suppressed || row.overrides?.length ||
      (keepUnresolved && ['arrival', 'departure'].includes(row.kind))) visible.push(row);
  }
  if (details.voucherMovementOrderLocked) {
    const position = new Map(saved.map((row, index) => [row.sourceKey || row.movementId, index]));
    visible.sort((a, b) =>
      (position.get(a.sourceKey || a.movementId) ?? Infinity) -
      (position.get(b.sourceKey || b.movementId) ?? Infinity));
  }
  return visible;
}

export const formatTransportRoute = (row) => {
  const from = cleanTransportCity(row.origin);
  const to = cleanTransportCity(row.destination);
  if (row.routeType === 'ziyarat') return from ? from + ' Ziyarat' : '';
  if (from && key(from) === key(to) && (row.kind === 'arrival' || row.kind === 'departure')) {
    return from + (row.kind === 'arrival' ? ' · Arrival transfer' : ' · Departure transfer');
  }
  return [from, to].filter(Boolean).join(' → ');
};
