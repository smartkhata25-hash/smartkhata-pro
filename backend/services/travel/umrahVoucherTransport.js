const TravelAirport = require("../../models/TravelAirport");

const key = (value) => String(value || "").trim().toLowerCase();
const id = (value) => String(value?._id || value || "");
const isId = (value) => /^[a-f\d]{24}$/i.test(value);
const airportCode = (value) => key(value).match(/^([a-z]{3,4})(?:\s*[-–—·/|]|$)/)?.[1] ||
  key(value).match(/\(([a-z]{3,4})\)/)?.[1];
const saudiAirportCities = { jed: "Jeddah", med: "Madinah", oeje: "Jeddah", oema: "Madinah" };
const day = (value) => {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
  const local = typeof value === "string" && value.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s|$)/);
  const date = local ? `${local[3]}-${local[2]}-${local[1]}` : String(value || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : "";
};
const cityName = (value) => {
  const city = String(value || "").trim().replace(/\s+(?:international\s+)?airport(?:\s*\([a-z]{3,4}\))?$/i, "").trim();
  const aliases = { mecca: "Makkah", makkah: "Makkah", medina: "Madinah", madina: "Madinah", madinah: "Madinah", jeddah: "Jeddah" };
  return isId(city) ? "" : aliases[key(city)] || city;
};
const fields = ["origin", "destination", "returnOrigin"];
const isSaudi = (airport) => ["sa", "sau"].includes(key(airport?.countryCode)) || key(airport?.country) === "saudi arabia";

function packageFlights(item) {
  const details = item.umrahDetails || {};
  if (details.packageMode === "custom_component_package") {
    const components = (details.components || []).flatMap((component, index) => component.componentType === "air_ticket"
      ? [{ flight: component.operations || {}, source: component.voucherSourceId || component._id || `component-${index}`, custom: true }] : []);
    if (components.length) return components;
  }
  const ticket = item.ticketDetails || {};
  if (ticket.journeyType === "multi_city" && ticket.sectors?.length) {
    return ticket.sectors.map((flight, index) => ({ flight, source: flight.voucherSourceId || flight._id || `sector-${index}`, sector: true }));
  }
  if (ticket.sameFlightForAll === false && ticket.passengerTickets?.length) {
    const occurrences = new Map();
    return ticket.passengerTickets.map((flight) => {
      const traveler = id(flight.travelerId);
      const count = (occurrences.get(traveler) || 0) + 1;
      occurrences.set(traveler, count);
      return { flight, source: `${traveler}-${count}` };
    });
  }
  return [{ flight: ticket, source: "package-flight" }];
}

function packageStays(details) {
  const components = details.components || [];
  const planner = details.plannerInfo || {};
  const plannedStays = planner.stays || (planner.itinerary || []).filter((row) => row?.type === "stay");
  const legacy = () => ["makkah", "madinah"].map((city) => {
    const component = components.find((row) => row.componentType === "hotel" && key(cityName(row.hotelPricing?.city)) === city);
    const planned = plannedStays.find((row) => key(cityName(row?.city)) === city);
    return { city, stayId: "legacy-" + city, hotelId: details[city + "HotelId"] || component?.hotelId,
      hotelName: details[city + "HotelName"], nights: details[city + "Nights"],
      checkIn: details[city + "CheckIn"] || component?.hotelPricing?.checkIn || planned?.isoCheckIn || planned?.checkIn,
      checkOut: details[city + "CheckOut"] || component?.hotelPricing?.checkOut || planned?.isoCheckOutDay || planned?.checkOut,
      confirmationNumber: details[city + "Confirmation"] || component?.hotelPricing?.confirmationNumber };
  }).sort((a, b) => day(a.checkIn) && day(b.checkIn) ? day(a.checkIn).localeCompare(day(b.checkIn)) : 0);
  const stays = details.packageMode === "custom_component_package"
    ? components.flatMap((component, index) => component.componentType === "hotel"
      ? [{ ...component.hotelPricing, hotelId: component.hotelId,
        stayId: component.voucherSourceId || component._id || `component-${index}` }] : [])
    : Array.isArray(details.hotelStays) ? details.hotelStays : legacy();
  return stays.filter((stay) => cityName(stay.city) &&
    (stay.hotelId || stay.hotelName || stay.checkIn || stay.checkOut || stay.confirmationNumber ||
      (stay.nights !== null && stay.nights !== undefined && stay.nights !== "")) &&
    (!stay.checkIn || !stay.checkOut || day(stay.checkOut) > day(stay.checkIn)));
}

// Supply current suggestions when reading a saved booking or issuing a new voucher.
// The saved movement rows remain the authority for manual edits, order and removals.
async function refreshVoucherMovements(booking, userId) {
  const packages = booking.bookingItems.filter((item) => item.itemType === "umrah_package")
    .map((item) => ({ details: item.umrahDetails || {}, flights: packageFlights(item), stays: packageStays(item.umrahDetails || {}) }))
    .filter(({ stays }) => stays.length);
  if (!packages.length) return booking;
  const labels = new Set();
  const ids = new Set();
  for (const { flights } of packages) {
    for (const { flight } of flights) {
      for (const field of fields) {
        const ref = id(flight[field + "AirportId"]);
        if (isId(ref)) ids.add(ref);
        for (const value of [ref, flight[field]]) {
          if (typeof value === "string" && value.trim() && !isId(value)) labels.add(value.trim());
        }
      }
    }
  }
  const codes = [...new Set([...labels].map(airportCode).filter(Boolean))];
  const matches = [
    ...(ids.size ? [{ _id: { $in: [...ids] } }] : []),
    ...(codes.length ? [{ iataCode: { $in: codes } }, { icaoCode: { $in: codes } }] : []),
    ...(labels.size ? [{ name: { $in: [...labels] } }, { aliases: { $in: [...labels] } }] : []),
  ];
  const airports = matches.length ? await TravelAirport.find({ userId, $or: matches })
    .collation({ locale: "en", strength: 2 }).select("name aliases iataCode icaoCode city country countryCode").lean() : [];
  const resolve = (reference, label) => {
    const values = [id(reference), label, reference?.iataCode, reference?.icaoCode, reference?.name].filter(Boolean);
    const codeValues = values.map(airportCode).filter(Boolean);
    const record = airports.find((row) => id(row) === id(reference)) ||
      (reference?.city || reference?.country ? reference : null) ||
      airports.find((row) => codeValues.includes(key(row.iataCode)) || codeValues.includes(key(row.icaoCode)) ||
        [row.name, ...(row.aliases || [])].some((value) => value && values.some((entry) => key(entry) === key(value))));
    const fallback = (record?.iataCode || record?.icaoCode ? [record.iataCode, record.icaoCode].map(key) : codeValues)
      .map((code) => saudiAirportCities[code]).find(Boolean);
    return record || fallback ? {
      city: record?.city || fallback, country: record?.country || (fallback ? "Saudi Arabia" : ""), countryCode: record?.countryCode,
    } : null;
  };
  for (const { details, flights, stays } of packages) {
    const arrivals = [];
    const transfers = [];
    const departures = [];
    const add = (rows, kind, source, date, from, to) => {
      const [origin, destination, travelDate] = [cityName(from), cityName(to), day(date)];
      if (!origin || !destination || !travelDate) return;
      if (kind !== "intercity" &&
        rows.some((row) => row.date === travelDate && row.origin === origin && row.destination === destination)) return;
      const sourceKey = (kind === "intercity" ? "transfer" : kind) + ":" + source;
      rows.push({ kind, sourceKey, movementId: "auto:" + sourceKey, date: travelDate, origin, destination, vehicle: "Bus" });
    };
    const first = stays[0].city;
    const last = stays[stays.length - 1].city;
    for (const { flight, source, sector, custom } of flights) {
      const origin = resolve(flight.originAirportId, flight.origin);
      const destination = resolve(flight.destinationAirportId, flight.destination);
      const returnOrigin = resolve(flight.returnOriginAirportId, flight.returnOrigin);
      const leavesSaudi = isSaudi(origin) && destination && !isSaudi(destination);
      if (sector || (custom && leavesSaudi)) {
        if (leavesSaudi) add(departures, "departure", source, flight.departureDateTime, last, origin.city);
        if (sector && isSaudi(destination) && origin && !isSaudi(origin)) {
          add(arrivals, "arrival", source, flight.arrivalDateTime, destination.city, first);
        }
        continue;
      }
      add(arrivals, "arrival", source, flight.arrivalDateTime, destination?.city, first);
      add(departures, "departure", source, flight.returnDateTime, last, returnOrigin?.city);
    }
    for (let index = 1; index < stays.length; index += 1) {
      const previous = stays[index - 1];
      const next = stays[index];
      if (previous.stayId && next.stayId && key(cityName(previous.city)) !== key(cityName(next.city))) {
        add(transfers, "intercity", previous.stayId + ":" + next.stayId, previous.checkOut, previous.city, next.city);
      }
    }
    const rows = details.voucherMovements || [];
    const suggestions = [...arrivals, ...transfers, ...departures];
    const bySource = new Map(rows.filter((row) => row.sourceKey).map((row) => [row.sourceKey, row]));
    const suggested = suggestions.map((suggestion) => {
      const previous = bySource.get(suggestion.sourceKey);
      bySource.delete(suggestion.sourceKey);
      if (!previous) return suggestion;
      if (previous.suppressed) return previous;
      const overrides = previous.overrides || [];
      return { ...previous, ...suggestion,
        ...(overrides.includes("date") && { date: previous.date }),
        ...(overrides.includes("route") && { origin: previous.origin, destination: previous.destination, kind: previous.kind }),
        ...(overrides.includes("vehicle") && { vehicle: previous.vehicle }),
      };
    });
    const combined = [...suggested, ...rows.filter((row) => !row.sourceKey), ...bySource.values()];
    if (details.voucherMovementOrderLocked) {
      const positions = new Map(rows.map((row, index) => [row.sourceKey || row.movementId || row, index]));
      combined.sort((a, b) =>
        (positions.get(a.sourceKey || a.movementId || a) ?? Infinity) -
        (positions.get(b.sourceKey || b.movementId || b) ?? Infinity));
    }
    details.voucherMovements = combined;
  }
  return booking;
}

module.exports = { refreshVoucherMovements };
