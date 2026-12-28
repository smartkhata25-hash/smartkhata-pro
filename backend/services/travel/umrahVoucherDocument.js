const { formatBusinessDate, extractBusinessTime } = require("../../utils/businessDate");
const { renderVoucher, escape } = require("../../templates/umrahVoucherTemplate");

const id = (value) => String(value?._id || value || "");
const name = (record, fallback = "") => record?.name || record?.fullName || fallback;
const calendar = (value) => value ? formatBusinessDate(value) : "";
const time = (value) => value ? [calendar(value), extractBusinessTime(value)].filter(Boolean).join(" ") : "";
const dayOnly = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value || "").slice(0, 10);
const title = (value) => String(value || "").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const roomTitle = (value) => /sharing/i.test(value || "") ? "Sharing" : title(value);
const route = (from, to) => [from, to].filter(Boolean).join(" → ");
const isSaudiAirport = (airport, label) =>
  /^(SA|SAU)$/i.test(airport?.countryCode || "") || /^Saudi Arabia$/i.test(airport?.country || "") ||
  /^(JED|MED|OEJE|OEMA)(?:\b|$)/i.test(airport?.iataCode || label || "");

function flightRows(value, returning, sector = false) {
  const airport = (field) => {
    const record = value[field + "AirportId"];
    const label = [record?.iataCode, record?.city].filter(Boolean).join(" · ");
    const savedLabel = value[field];
    return label || (!/^[a-f\d]{24}$/i.test(savedLabel || "") && savedLabel) || name(record);
  };
  return (returning ? [
    ["Airline", name(value.returnAirlineId, value.returnAirline)],
    ["Flight Number", value.returnFlightNumber], ["PNR", value.returnPnr],
    ["Departure From", airport("returnOrigin")],
    ["Arrival To", airport("returnDestination")],
    ["Departure Date / Time", time(value.returnDateTime)], ["Arrival Date / Time", time(value.returnArrivalDateTime)],
    ["Baggage", value.returnBaggage],
  ] : [
    ["Airline", name(value.airlineId, value.airline)], ["Flight Number", value.flightNumber],
    ["PNR", sector ? value.pnr : value.outboundPnr], ["Departure From", airport("origin")],
    ["Arrival To", airport("destination")],
    ["Departure Date / Time", time(value.departureDateTime)], ["Arrival Date / Time", time(value.arrivalDateTime)],
    ["Baggage", sector ? value.baggage : value.outboundBaggage],
  ]).filter(([, content]) => content);
}

function flightsForTicket(ticket, parties, component = false) {
  if (!ticket) return [];
  const card = (data, label, returning, sector = false) => ({
    title: label,
    rows: flightRows(data, returning, sector),
  });
  const pair = (data, suffix = "") => {
    const hasReturn = ticket.journeyType === "round_trip" || data.returnDateTime || data.returnArrivalDateTime ||
      data.returnAirline || data.returnOrigin || data.returnDestination || data.returnFlightNumber ||
      data.returnAirlineId || data.returnOriginAirportId || data.returnDestinationAirportId || data.returnBaggage || data.returnPnr;
    const oneWayDeparture = component && !hasReturn && isSaudiAirport(data.originAirportId, data.origin) &&
      !isSaudiAirport(data.destinationAirportId, data.destination);
    const result = [card(data, (oneWayDeparture ? "Departure from KSA" : "Arrival in KSA") + suffix, false)];
    if (hasReturn) {
      result.push(card(data, "Departure from KSA" + suffix, true));
    }
    // A legacy common PNR or allowance has no known direction.
    if (!component && (data.pnr || data.baggage)) result.push({
      title: "Shared Flight Information" + suffix,
      rows: [["PNR", data.pnr], ["Baggage", data.baggage]].filter(([, value]) => value),
    });
    return result;
  };
  if (ticket.journeyType === "multi_city" && ticket.sectors?.length) {
    return ticket.sectors.map((sector, index) => card(sector, `Flight Sector ${index + 1}`, false, true));
  }
  if (ticket.sameFlightForAll === false && ticket.passengerTickets?.length) {
    return ticket.passengerTickets.flatMap((row, index) =>
      pair(row, ` · ${name(parties.get(id(row.travelerId)), row.passengerName || `Passenger ${index + 1}`)}`));
  }
  // Custom component's original baggage/PNR fields are its outbound fields.
  return pair(component ? { ...ticket, outboundPnr: ticket.pnr, outboundBaggage: ticket.baggage } : ticket);
}

const componentRooms = (pricing = {}) => (pricing.roomPricing || []).map((room) => ({
  type: room.roomType === "custom" ? room.customRoomType || "Other / Custom" : roomTitle(room.roomType),
  rooms: pricing.chargePerRoom && !/sharing/i.test(room.roomType || "") && room.quantity > 0 ? room.quantity : "",
}));
const voucherRooms = (stay) => (stay.voucherRooms || []).map((room) => ({
  type: room.roomType === "custom" ? room.customRoomType || "Other / Custom" : roomTitle(room.roomType),
  rooms: room.roomType === "sharing" ? "" : room.rooms || "",
}));
const nightsBetween = (stay) => {
  const start = Date.parse(dayOnly(stay.checkIn));
  const end = Date.parse(dayOnly(stay.checkOut));
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? (end - start) / 86400000 : stay.nights ?? "";
};
const hotelRow = (stay, rooms) => ({
  city: title(stay.city), name: stay.hotelName || name(stay.hotelId), checkIn: calendar(stay.checkIn),
  checkOut: calendar(stay.checkOut), nights: nightsBetween(stay), confirmation: stay.confirmationNumber || "", rooms,
});
function hotelsForPackage(item, umrah, custom) {
  if (custom) return (umrah.components || []).filter((component) => component.componentType === "hotel").map((component) =>
    hotelRow({ ...component.hotelPricing, hotelId: component.hotelId, confirmationNumber: component.operations?.confirmationNumber },
      componentRooms(component.hotelPricing || {})));
  const stays = Array.isArray(umrah.hotelStays) ? umrah.hotelStays : ["makkah", "madinah"].map((city) => ({
    city, hotelId: umrah[city + "HotelId"], hotelName: umrah[city + "HotelName"],
    checkIn: umrah[city + "CheckIn"], checkOut: umrah[city + "CheckOut"],
    nights: umrah[city + "Nights"], confirmationNumber: umrah[city + "Confirmation"],
  })).sort((a, b) => a.checkIn && b.checkIn ? new Date(a.checkIn) - new Date(b.checkIn) : 0);
  const legacy = [
    ...(umrah.components || []).filter((entry) => entry.componentType === "hotel").map((entry) =>
      ({ ...entry.hotelPricing, hotelId: entry.hotelId })),
    item.hotelDetails,
  ].filter((entry) => entry?.roomType || entry?.roomPricing?.length);
  return stays.map((stay) => {
    if (Array.isArray(stay.voucherRooms)) return hotelRow(stay, voucherRooms(stay));
    const matches = legacy.filter((entry) => stay.hotelId && id(entry.hotelId) === id(stay.hotelId) &&
      stay.checkIn && stay.checkOut && dayOnly(stay.checkIn) === dayOnly(entry.checkIn) &&
      dayOnly(stay.checkOut) === dayOnly(entry.checkOut));
    const saved = matches.length === 1 ? matches[0] : null;
    const rooms = saved?.roomPricing?.length ? componentRooms(saved)
      : saved?.roomType ? [{ type: roomTitle(saved.roomType), rooms: /sharing/i.test(saved.roomType) ? "" : saved.rooms || "" }]
        : [];
    return hotelRow(stay, rooms);
  });
}

const transportCity = (value) => {
  const city = String(value || "").trim().replace(/\s+(?:international\s+)?airport(?:\s*\([a-z]{3,4}\))?$/i, "").trim();
  if (/^[a-f\d]{24}$/i.test(city)) return "";
  const aliases = { makkah: "Makkah", mecca: "Makkah", madinah: "Madinah", madina: "Madinah", medina: "Madinah", jeddah: "Jeddah" };
  return aliases[city.toLowerCase()] || city;
};
const movement = (data) => {
  const { origin: source, destination: target, pickup, dropoff, date, dateTime, kind, routeType,
    vehicle, vehicleType, remarks } = data || {};
  const origin = transportCity(source || pickup);
  const destination = transportCity(target || dropoff);
  let sector = route(origin, destination);
  if (routeType === "ziyarat") sector = origin ? `${origin} Ziyarat` : "";
  if (origin && origin.toLowerCase() === destination.toLowerCase() && ["arrival", "departure"].includes(kind)) {
    sector = kind === "arrival"
      ? `${origin} · Arrival transfer`
      : `${origin} · Departure transfer`;
  }
  return { date: dayOnly(date || dateTime), sector, vehicle: vehicle || vehicleType || "", remarks: remarks || "" };
};

function buildVoucherSnapshot(booking, branding, selectedSettings) {
  const packages = booking.bookingItems.filter((item) => item.itemType === "umrah_package");
  const travelers = new Map();
  for (const traveler of [...(booking.travelers || []), ...packages.flatMap((item) => item.travelerIds || [])]) {
    if (traveler?._id) travelers.set(id(traveler), traveler);
  }
  const selected = new Set(packages.flatMap((item) => (item.travelerIds || []).map(id)));
  const itineraryKeys = new Set(packages.map((item) => item.umrahDetails?.voucherItineraryKey).filter(Boolean));
  const allowRootFallback = booking.bookingItems.every((item) => item.itemType === "umrah_package" ||
    (item.itemType === "transport" && itineraryKeys.has(item.transportDetails?.voucherItineraryKey)));
  const pilgrims = [...travelers].filter(([key]) => selected.has(key) || (!selected.size && allowRootFallback)).map(([, traveler]) => ({
    name: name(traveler), passport: traveler.passportNumber || "",
  }));
  return {
    agencyName: branding.companyName || "",
    agencyLogo: branding.logoUrl || "",
    pilgrims,
    packages: packages.map((item) => {
      const umrah = item.umrahDetails || {};
      const custom = umrah.packageMode === "custom_component_package";
      const components = umrah.components || [];
      const settings = selectedSettings(umrah, item, custom);
      const air = custom ? components.filter((component) => component.componentType === "air_ticket") : [];
      const directFlights = air.flatMap((component) => flightsForTicket(component.operations, travelers, true)).filter((entry) => entry.rows.length);
      const transport = (umrah.voucherMovements || []).filter((row) => !row.suppressed).map(movement);
      const existingTransport = custom
        ? components.filter((component) => component.componentType === "transport").map((component) => movement(component.operations))
        : [movement(item.transportDetails)];
      const linkedTransport = umrah.voucherItineraryKey ? booking.bookingItems
        .filter((entry) => entry.itemType === "transport" &&
          entry.transportDetails?.voucherItineraryKey === umrah.voucherItineraryKey)
        .map((entry) => movement(entry.transportDetails)) : [];
      return {
        name: umrah.packageName, type: custom ? "Custom Component Package" : "Complete Vendor Package",
        groupCode: umrah.groupCode, leader: name(umrah.groupLeaderId, name(travelers.get(id(umrah.groupLeaderId)))),
        departure: calendar(umrah.departureDate), returning: calendar(umrah.returnDate),
        settings,
        flights: (directFlights.length ? directFlights : flightsForTicket(item.ticketDetails, travelers)).filter((entry) => entry.rows.length),
        hotels: hotelsForPackage(item, umrah, custom).filter((row) =>
          row.name || row.checkIn || row.checkOut || row.confirmation || row.nights > 0 || row.rooms.length),
        transport: [...transport, ...[...existingTransport, ...linkedTransport].filter((row) =>
          !transport.some((other) => row.date === other.date && row.sector === other.sector && row.vehicle === other.vehicle))]
          .filter((row) => row.date || row.sector || row.remarks),
      };
    }),
  };
}

module.exports = { buildVoucherSnapshot, renderVoucher, escape, dayOnly };
