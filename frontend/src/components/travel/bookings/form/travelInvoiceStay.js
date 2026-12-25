import { getHotelNightBreakdown } from '../../../../utils/umrahCalculator';

const day = 86400000;
export function stayNights(start, end) {
  if (!start || !end) return '';
  const duration = (Date.parse(end) - Date.parse(start)) / day;
  return Number.isInteger(duration) && duration > 0 ? duration : '';
}

export function updateStay(pricing, changes) {
  const next = { ...pricing, ...changes };
  const nights = stayNights(next.checkIn, next.checkOut);
  if (!nights || (next.checkIn === pricing.checkIn && next.checkOut === pricing.checkOut)) return next;
  if (!pricing.usesNightlyBreakdown) return { ...next, nights };

  // Date changes use the saved rates. Opening a transferred stay never reprices it.
  let weekendNights = 0;
  if (pricing.markWeekend) {
    for (let i = 0; i < nights; i += 1) {
      const weekday = new Date(Date.parse(next.checkIn) + i * day).getUTCDay();
      if (weekday === 4 || weekday === 5) weekendNights += 1;
    }
  }
  const breakdown = getHotelNightBreakdown({
    nights, weekendNights, pricePerNight: pricing.normalRate, weekendPrice: pricing.weekendRate,
  }, { markWeekend: pricing.markWeekend });
  return {
    ...next, nights,
    normalNights: breakdown.normalNights, weekendNights: breakdown.weekendNights,
    normalSubtotal: breakdown.normalSubtotal, weekendSubtotal: breakdown.weekendSubtotal,
    sellingSubtotal: breakdown.subtotalSar,
  };
}
