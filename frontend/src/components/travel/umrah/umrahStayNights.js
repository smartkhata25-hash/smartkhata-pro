const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);

export const parseOptionalStayNights = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= 0 ? numeric : null;
};

export const normalizeCity = (value) => {
  const city = String(value || '').trim().toLowerCase();
  if (['makkah', 'mecca'].includes(city)) return 'makkah';
  if (['madinah', 'madina', 'medina'].includes(city)) return 'madinah';
  return city;
};

const resolvePlannerNights = (plannerInfo, city) => {
  if (!plannerInfo || typeof plannerInfo !== 'object') return null;
  const direct = plannerInfo[`${city}Nights`] ?? plannerInfo.cityNights?.[city];
  const parsedDirect = parseOptionalStayNights(direct);
  if (parsedDirect !== null) return parsedDirect;

  const stays = Array.isArray(plannerInfo.stays)
    ? plannerInfo.stays
    : Array.isArray(plannerInfo.travelInfos)
      ? plannerInfo.travelInfos
      : [];
  const stay = stays.find((entry) => normalizeCity(entry?.city) === city);
  return parseOptionalStayNights(stay?.nights ?? stay?.totalNights);
};

export const resolveUmrahCityNights = (umrahDetails = {}, cityValue) => {
  const city = normalizeCity(cityValue);
  if (!['makkah', 'madinah'].includes(city)) return null;

  const explicitKey = `${city}Nights`;
  if (hasOwn(umrahDetails, explicitKey)) {
    return parseOptionalStayNights(umrahDetails[explicitKey]);
  }

  const component = (umrahDetails.components || []).find(
    (entry) =>
      entry?.componentType === 'hotel' && normalizeCity(entry?.hotelPricing?.city) === city
  );
  const componentNights = parseOptionalStayNights(component?.hotelPricing?.nights);
  if (componentNights !== null) return componentNights;

  const summary = umrahDetails.pricingSummary?.hotels?.[city];
  const summaryNights = parseOptionalStayNights(summary?.totalNights ?? summary?.nights);
  if (summaryNights !== null) return summaryNights;

  return resolvePlannerNights(umrahDetails.plannerInfo, city);
};

export const getUmrahNightsInputValue = (umrahDetails, city) => {
  const value = resolveUmrahCityNights(umrahDetails, city);
  return value === null ? '' : value;
};

export const buildUmrahStayNightsPrefill = (makkahBreakdown = {}, madinahBreakdown = {}) => ({
  makkahNights: parseOptionalStayNights(makkahBreakdown.totalNights),
  madinahNights: parseOptionalStayNights(madinahBreakdown.totalNights),
});

export const hotelStayCities = ['makkah', 'madinah'];

export const stayCalendarDate = (value) => {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
  return typeof value === 'string' ? value.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || '' : '';
};

export const hotelStayNightCount = (checkIn, checkOut) => {
  const start = stayCalendarDate(checkIn);
  const end = stayCalendarDate(checkOut);
  if (!start || !end || end < start) return null;
  const nights = (Date.parse(end) - Date.parse(start)) / 86400000;
  return Number.isFinite(nights) ? nights : null;
};

export const createUmrahHotelStay = (city, checkIn = '', stayId) => ({
  stayId: stayId || (typeof window !== 'undefined' && window.crypto?.randomUUID?.()) ||
    `stay-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  city, hotelId: '', hotelName: '', checkIn, checkOut: '', nights: null, confirmationNumber: '',
});

export const hasHotelStayDetails = (stay) => Boolean(
  stay.hotelId || stay.hotelName || stay.checkIn || stay.checkOut || stay.confirmationNumber ||
  parseOptionalStayNights(stay.nights) !== null
);

export const readUmrahHotelStays = (details = {}, includeDefaults = false) => {
  if (Array.isArray(details.hotelStays)) return details.hotelStays;
  const planner = details.plannerInfo || {};
  const plannerStays = Array.isArray(planner.stays) ? planner.stays
    : Array.isArray(planner.itinerary) ? planner.itinerary.filter((entry) => entry?.type === 'stay') : [];
  const stays = hotelStayCities.map((city) => {
    const planned = plannerStays.find((stay) => normalizeCity(stay?.city) === city);
    const component = (details.components || []).find((entry) =>
      entry?.componentType === 'hotel' && normalizeCity(entry.hotelPricing?.city) === city);
    const hotelId = details[city + 'HotelId'] || component?.hotelId || '';
    const checkIn = stayCalendarDate(details[city + 'CheckIn'] || component?.hotelPricing?.checkIn || planned?.isoCheckIn || planned?.checkIn);
    const checkOut = stayCalendarDate(details[city + 'CheckOut'] || component?.hotelPricing?.checkOut || planned?.isoCheckOutDay || planned?.checkOut);
    return {
      ...createUmrahHotelStay(city, '', `legacy-${city}`),
      hotelId, hotelName: details[city + 'HotelName'] || hotelId?.name || '',
      checkIn, checkOut,
      nights: resolveUmrahCityNights(details, city) ?? hotelStayNightCount(checkIn, checkOut),
      confirmationNumber: details[city + 'Confirmation'] || component?.hotelPricing?.confirmationNumber || '',
    };
  });
  if (stays.every((stay) => stay.checkIn)) stays.sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  return includeDefaults ? stays : stays.filter(hasHotelStayDetails);
};

export const getHotelStayWarnings = (stay, stays, details) => {
  const checkIn = stayCalendarDate(stay.checkIn);
  const checkOut = stayCalendarDate(stay.checkOut);
  const departure = stayCalendarDate(details.departureDate);
  const returning = stayCalendarDate(details.returnDate);
  const reversed = checkIn && checkOut && checkOut < checkIn;
  const overlaps = checkIn && checkOut > checkIn && stays.some((other) => {
    const start = stayCalendarDate(other.checkIn);
    const end = stayCalendarDate(other.checkOut);
    return other.stayId !== stay.stayId && start && end > start && checkIn < end && start < checkOut;
  });
  const outside = [checkIn, checkOut].some((date) => date &&
    ((departure && date < departure) || (returning && date > returning)));
  return [
    reversed && 'hotelStayReversedDates', overlaps && 'hotelStayOverlap', outside && 'hotelStayOutsidePackage',
  ].filter(Boolean);
};

export function summarizeHotelNights(stays) {
  return stays.reduce((totals, stay) => {
    const nights = hotelStayNightCount(stay.checkIn, stay.checkOut);
    if (nights === null) return totals;
    const city = normalizeCity(stay.city);
    if (city === 'makkah' || city === 'madinah') totals[city] += nights;
    totals.all += nights;
    return totals;
  }, { makkah: 0, madinah: 0, all: 0 });
}
