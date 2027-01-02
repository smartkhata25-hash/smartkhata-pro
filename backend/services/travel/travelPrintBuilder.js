const {
  extractBusinessTime,
  formatBusinessDate,
} = require("../../utils/businessDate");
const { amountInWords } = require("../../utils/amountInWords");
const { formatMoney: formatMoneyValue, roundMoney } = require("../../utils/money");
const { formatReferencesForDisplay } = require("../../utils/referenceDisplay");
const {
  formatStayNights,
  resolveUmrahCityNights,
} = require("./umrahStayNights");

const getLogoUrl = (header = {}) =>
  header.showLogo === true && header.logoUrl ? header.logoUrl : "";

const cleanText = (value) => {
  if (value === null || value === undefined || typeof value === "object") return "";

  const clean = String(value).trim().replace(/\s+/g, " ");

  return /^(?:undefined|null|nan)$/i.test(clean) ? "" : clean;
};

const unwrapSavedDate = (value) => {
  if (!value || typeof value !== "object" || value instanceof Date) return value;

  return value.iso || value.value || "";
};

const formatDate = (date) => {
  try {
    return formatBusinessDate(unwrapSavedDate(date)) || "";
  } catch (_) {
    return "";
  }
};

const formatTime = (date) => {
  const savedDate = unwrapSavedDate(date);

  if (typeof savedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(savedDate.trim())) {
    return "";
  }

  const time = extractBusinessTime(savedDate);

  if (!time) return "";
  const [hour, minute] = time.split(":").map(Number);
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;

  return `${displayHour}:${String(minute).padStart(2, "0")} ${suffix}`;
};

const formatDateTime = (date) => {
  const formattedDate = formatDate(date);
  const formattedTime = formatTime(date);

  return [formattedDate, formattedTime].filter(Boolean).join(", ");
};

const safeNumber = (value) => {
  const amount = Number(value || 0);

  return Number.isFinite(amount) ? amount : 0;
};

const formatMoney = (value, currency = "PKR") => {
  const code = String(currency || "PKR").trim().toUpperCase();
  const amount = formatMoneyValue(value);

  return code === "PKR" ? amount : `${code} ${amount}`;
};

const invoiceMoney = (value, currency = "PKR") => {
  const code = String(currency || "PKR").trim().toUpperCase();
  return `${code} ${roundMoney(safeNumber(value)).toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
};

const humanize = (value = "") =>
  String(value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

const getName = (record, fallback = "") => {
  if (!record) return fallback;

  if (typeof record === "object") {
    return record.name || record.fullName || record.code || fallback;
  }

  return String(record || fallback);
};

const getDisplayName = (record, fallback = "") => {
  const name = cleanText(getName(record, fallback));

  return /^[a-f\d]{24}$/i.test(name) ? cleanText(fallback) : name;
};

const joinValues = (...values) => values.filter(Boolean).join(" - ");

const normalizeTravelerName = (value = "") =>
  String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

const getTravelerId = (traveler) => {
  if (!traveler) return "";

  if (typeof traveler === "object") {
    return String(traveler._id || traveler.id || "");
  }

  return String(traveler);
};

const buildTopTravelerIndex = (booking = {}) => {
  const travelers = Array.isArray(booking.travelers) ? booking.travelers : [];

  return {
    hasTravelers: travelers.length > 0,
    ids: new Set(travelers.map(getTravelerId).filter(Boolean)),
    names: new Set(
      travelers.map((traveler) => normalizeTravelerName(getName(traveler))).filter(Boolean),
    ),
  };
};

const isTopTraveler = (traveler, name, topTravelerIndex) => {
  if (!topTravelerIndex?.hasTravelers) return false;

  const id = getTravelerId(traveler);
  const normalizedName = normalizeTravelerName(name || getName(traveler));

  if (id) {
    return topTravelerIndex.ids.has(id);
  }

  return Boolean(normalizedName && topTravelerIndex.names.has(normalizedName));
};

const AUTO_CURRENCY_SUMMARY_PATTERNS = {
  sar: /^(?:Total SAR|کل SAR)\s*:\s*SAR\s+-?\d[\d,]*(?:\.\d+)?$/i,
  base: /^(?:Total Base|کل بیس)\s*:\s*[A-Z]{3}\s+-?\d[\d,]*(?:\.\d+)?$/i,
  usd: /^(?:Total USD|کل USD)\s*:\s*USD\s+-?\d[\d,]*(?:\.\d+)?$/i,
};

const getAutoCurrencySummaryType = (value = "") => {
  const segment = String(value || "").trim().replace(/\s+/g, " ");

  return (
    Object.entries(AUTO_CURRENCY_SUMMARY_PATTERNS).find(([, pattern]) =>
      pattern.test(segment),
    )?.[0] || ""
  );
};

const sanitizeCustomerFacingDescription = (value = "") => {
  const lines = String(value || "")
    .split(/\r?\n/)
    .map((line) => line.split(/\s*\|\s*/));
  const summaryTypes = new Set(
    lines.flatMap((segments) => segments.map(getAutoCurrencySummaryType)).filter(Boolean),
  );

  if (!["sar", "base", "usd"].every((type) => summaryTypes.has(type))) {
    return String(value || "").trim();
  }

  return lines
    .map((segments) =>
      segments
        .filter((segment) => !getAutoCurrencySummaryType(segment))
        .map((segment) => segment.trim())
        .filter(Boolean)
        .join(" | "),
    )
    .filter(Boolean)
    .join("\n")
    .trim();
};

const hasNumericValue = (value) =>
  value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));

const amountsReconcile = (left, right) => {
  const leftAmount = Number(left);
  const rightAmount = Number(right);
  const tolerance = Math.max(0.05, Math.abs(rightAmount) * 0.000001);

  return Math.abs(leftAmount - rightAmount) <= tolerance;
};

const buildPaxRateLines = (item = {}, baseCurrency = "PKR") => {
  const multiCitySectors =
    cleanText(item?.ticketDetails?.journeyType).toLowerCase() === "multi_city" &&
    Array.isArray(item?.ticketDetails?.sectors)
      ? item.ticketDetails.sectors
      : [];
  const sectorRows = multiCitySectors.flatMap((sector, sectorIndex) =>
    (Array.isArray(sector?.paxPricing) ? sector.paxPricing : []).map((row) => ({
      ...row,
      sectorIndex,
    })),
  );
  const rows = (sectorRows.length > 0
    ? sectorRows
    : Array.isArray(item.paxPricing)
      ? item.paxPricing
      : []
  ).filter(
    (row) => Number(row?.count) > 0,
  );

  if (
    rows.length === 0 ||
    rows.some(
      (row) =>
        !Number.isInteger(Number(row.count)) ||
        !hasNumericValue(row.sellingPrice) ||
        Number(row.sellingPrice) < 0,
    )
  ) {
    return [];
  }

  const sourceTotal = rows.reduce(
    (sum, row) => sum + Number(row.count) * Number(row.sellingPrice),
    0,
  );
  const sourceReconciles =
    hasNumericValue(item.sellingPrice) && amountsReconcile(sourceTotal, item.sellingPrice);
  const rowsHaveBaseTotals = rows.every((row) => hasNumericValue(row.estimatedSellingBase));
  const baseTotal = rows.reduce(
    (sum, row) => sum + Number(row.estimatedSellingBase || 0),
    0,
  );
  const baseReconciles =
    rowsHaveBaseTotals &&
    hasNumericValue(item.estimatedSellingBase) &&
    amountsReconcile(baseTotal, item.estimatedSellingBase);

  if (!sourceReconciles && !baseReconciles) {
    return [];
  }

  const currency = String(item.sellingCurrency || baseCurrency || "PKR").toUpperCase();

  if (sectorRows.length > 0) {
    return rows.map((row) => {
      const paxLabel = humanize(row.paxType || "adult");
      return `Sector ${row.sectorIndex + 1} ${paxLabel}: ${Number(row.count)} \u00d7 ${invoiceMoney(Number(row.sellingPrice), currency)}`;
    });
  }

  const groupedRates = new Map();

  rows.forEach((row) => {
    const rate = Number(row.sellingPrice);
    const key = `${currency}:${rate.toFixed(2)}`;
    const current = groupedRates.get(key) || { count: 0, rate };

    current.count += Number(row.count);
    groupedRates.set(key, current);
  });

  return Array.from(groupedRates.values()).map(
    ({ count, rate }) => `${count} \u00d7 ${invoiceMoney(rate, currency)}`,
  );
};

const getAccountLabel = (account) => {
  if (!account) return "";

  if (typeof account !== "object") {
    return "";
  }

  return joinValues(account.name, account.code);
};

const buildTravelHeader = (settings = {}, headerSettings = {}) => {
  const logoUrl = getLogoUrl(headerSettings);
  const showBusinessDetails = settings.showHeader !== false;

  if (!showBusinessDetails && !logoUrl) return null;

  return {
    companyName: showBusinessDetails ? headerSettings.companyName || "" : "",
    address:
      showBusinessDetails && headerSettings.showCompanyAddress
        ? headerSettings.address || ""
        : "",
    phone:
      showBusinessDetails && headerSettings.showCompanyPhone
        ? headerSettings.phone || ""
        : "",
    taxNumber:
      showBusinessDetails && headerSettings.showTaxNumber
        ? headerSettings.taxNumber || ""
        : "",
    logoUrl,
  };
};

const buildSharedTravelPrintShell = (printSetting) => {
  if (!printSetting?.travelInvoice) {
    throw new Error("Travel print settings missing");
  }

  const doc = printSetting.travelInvoice;
  const settings = doc.settings || {};
  const headerSettings = doc.header || {};
  const layout = doc.layout || {};

  return {
    header: buildTravelHeader(settings, headerSettings),
    footer:
      settings.showFooter === false
        ? null
        : {
            message: headerSettings.footerMessage || "",
            showStamp: settings.showStamp !== false,
          },
    page: {
      pageWidth: layout.pageWidth || "standard",
    },
  };
};

const getItemTravelers = (booking, item, topTravelerIndex, includeTop = false) => {
  const travelersById = new Map(
    (booking.travelers || []).map((traveler) => [
      String(traveler?._id || traveler),
      traveler,
    ]),
  );

  return (item.travelerIds || [])
    .map((traveler) => {
      if (traveler && typeof traveler === "object") {
        return {
          name: getName(traveler),
          traveler,
        };
      }

      const resolvedTraveler = travelersById.get(String(traveler));

      return {
        name: getName(resolvedTraveler),
        traveler: resolvedTraveler || traveler,
      };
    })
    .filter(
      ({ name, traveler }) =>
        name && (includeTop || !isTopTraveler(traveler, name, topTravelerIndex)),
    )
    .map(({ name }) => name)
    .join(", ");
};

const summarizePassengerRows = (rows = [], topTravelerIndex) =>
  rows
    .map((row) => {
      const passengerName = row.passengerName || getName(row.travelerId);
      const displayName = isTopTraveler(
        row.travelerId,
        passengerName,
        topTravelerIndex,
      )
        ? ""
        : passengerName;

      return joinValues(
        displayName,
        row.passportNumber,
        row.pnr,
        row.ticketNumber || row.reference,
      );
    })
    .filter(Boolean);

const cleanBaggage = (value) => cleanText(value);

const buildTicketBaggageDetails = (ticket = {}) => {
  const sharedBaggage = cleanBaggage(ticket.baggage);
  const passengerTickets = Array.isArray(ticket.passengerTickets)
    ? ticket.passengerTickets
    : [];
  const passengerBaggage = passengerTickets
    .map((passenger, index) => ({
      baggage: cleanBaggage(passenger.baggage),
      index,
      passenger,
    }))
    .filter(({ baggage }) => baggage);
  const normalizedPassengerBaggage = new Set(
    passengerBaggage.map(({ baggage }) => baggage.toLowerCase()),
  );

  if (
    !sharedBaggage &&
    passengerBaggage.length > 0 &&
    passengerBaggage.length === passengerTickets.length &&
    normalizedPassengerBaggage.size === 1
  ) {
    return [`Baggage: ${passengerBaggage[0].baggage}`];
  }

  const details = sharedBaggage ? [`Baggage: ${sharedBaggage}`] : [];
  const normalizedSharedBaggage = sharedBaggage.toLowerCase();

  passengerBaggage.forEach(({ baggage, index, passenger }) => {
    if (normalizedSharedBaggage && baggage.toLowerCase() === normalizedSharedBaggage) {
      return;
    }

    const passengerLabel =
      passenger.passengerName ||
      getName(passenger.travelerId) ||
      passenger.passportNumber ||
      passenger.ticketNumber ||
      passenger.pnr ||
      `Passenger ${index + 1}`;

    details.push(`Baggage (${passengerLabel}): ${baggage}`);
  });

  return details;
};

const getLocationName = (value, populatedValue) =>
  cleanText(value) || getDisplayName(populatedValue);

const buildRoute = (origin, destination) => {
  const from = cleanText(origin);
  const to = cleanText(destination);

  if (from && to) return `${from} to ${to}`;
  return from || to;
};

const formatCount = (value, singular, plural = `${singular}s`) => {
  const count = Number(value);

  if (!Number.isFinite(count) || count <= 0) return "";
  return `${count} ${count === 1 ? singular : plural}`;
};

const getRoomType = (room = {}) =>
  cleanText(room.customRoomType) || cleanText(room.roomType);

const buildRoomLines = (roomPricing = [], fallback = {}) => {
  const rooms = Array.isArray(roomPricing) ? roomPricing : [];
  const grouped = new Map();

  rooms.forEach((room) => {
    const roomType = getRoomType(room);
    const quantity = Number(room?.quantity);
    const occupancy = Number(room?.occupancy);

    if (!roomType && !(Number.isFinite(quantity) && quantity > 0)) return;

    const key = `${roomType.toLowerCase()}|${Number.isFinite(occupancy) ? occupancy : 0}`;
    const current = grouped.get(key) || {
      roomType,
      quantity: 0,
      occupancy: Number.isFinite(occupancy) && occupancy > 0 ? occupancy : 0,
    };

    current.quantity += Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
    grouped.set(key, current);
  });

  if (grouped.size > 0) {
    return Array.from(grouped.values()).map(({ roomType, quantity, occupancy }) => {
      const parts = [];

      if (roomType) parts.push(`Room Type: ${humanize(roomType)}`);
      if (quantity > 0) parts.push(`Rooms: ${quantity}`);
      if (occupancy > 0) parts.push(`Occupancy: ${occupancy}`);

      return parts.join(" - ");
    });
  }

  const roomType = cleanText(fallback.roomType);
  const quantity = Number(fallback.rooms);
  const adults = Number(fallback.adults);
  const children = Number(fallback.children);
  const showQuantity = Number.isFinite(quantity) && quantity > 0 && (quantity > 1 || roomType);
  const occupancy = [];

  if (Number.isFinite(adults) && adults > 0 && (adults > 1 || children > 0)) {
    occupancy.push(formatCount(adults, "Adult"));
  }
  if (Number.isFinite(children) && children > 0) {
    occupancy.push(formatCount(children, "Child", "Children"));
  }

  return [
    roomType ? `Room Type: ${humanize(roomType)}` : "",
    showQuantity ? `Rooms: ${quantity}` : "",
    occupancy.length > 0 ? `Occupancy: ${occupancy.join(", ")}` : "",
  ].filter(Boolean);
};

const getPassengerLabel = (passenger, index, topTravelerIndex) => {
  const passengerName = cleanText(
    passenger?.passengerName || getName(passenger?.travelerId),
  );

  if (passengerName && !isTopTraveler(
    passenger?.travelerId,
    passengerName,
    topTravelerIndex,
  )) {
    return passengerName;
  }

  return `Passenger ${index + 1}`;
};

const buildPassengerFlightDetails = (ticket = {}, topTravelerIndex) => {
  const canShowReturn = cleanText(ticket.journeyType).toLowerCase() === "round_trip";
  const shared = {
    airline: getDisplayName(ticket.airlineId, ticket.airline),
    route: buildRoute(
      getLocationName(ticket.origin, ticket.originAirportId),
      getLocationName(ticket.destination, ticket.destinationAirportId),
    ),
    departure: formatDateTime(ticket.departureDateTime),
    returnRoute: canShowReturn
      ? buildRoute(
          getLocationName(ticket.returnOrigin, ticket.returnOriginAirportId),
          getLocationName(ticket.returnDestination, ticket.returnDestinationAirportId),
        )
      : "",
    returnDate: canShowReturn ? formatDateTime(ticket.returnDateTime) : "",
    travelClass: cleanText(ticket.travelClass),
    flightNumber: cleanText(ticket.flightNumber),
    arrival: formatDateTime(ticket.arrivalDateTime),
    outboundBaggage: cleanText(ticket.outboundBaggage),
    outboundPnr: cleanText(ticket.outboundPnr),
    returnAirline: canShowReturn ? getDisplayName(ticket.returnAirlineId, ticket.returnAirline) : "",
    returnFlightNumber: canShowReturn ? cleanText(ticket.returnFlightNumber) : "",
    returnArrival: canShowReturn ? formatDateTime(ticket.returnArrivalDateTime) : "",
    returnBaggage: canShowReturn ? cleanText(ticket.returnBaggage) : "",
    returnPnr: canShowReturn ? cleanText(ticket.returnPnr) : "",
  };

  const rows = (Array.isArray(ticket.passengerTickets) ? ticket.passengerTickets : [])
    .map((passenger, index) => {
      const passengerValues = {
        airline: getDisplayName(passenger.airlineId, passenger.airline),
        route: buildRoute(
          getLocationName(passenger.origin, passenger.originAirportId),
          getLocationName(passenger.destination, passenger.destinationAirportId),
        ),
        departure: formatDateTime(passenger.departureDateTime),
        returnRoute: canShowReturn
          ? buildRoute(
              getLocationName(passenger.returnOrigin, passenger.returnOriginAirportId),
              getLocationName(passenger.returnDestination, passenger.returnDestinationAirportId),
            )
          : "",
        returnDate: canShowReturn ? formatDateTime(passenger.returnDateTime) : "",
        travelClass: cleanText(passenger.travelClass),
        flightNumber: cleanText(passenger.flightNumber),
        arrival: formatDateTime(passenger.arrivalDateTime),
        outboundBaggage: cleanText(passenger.outboundBaggage || (ticket.sameFlightForAll === false ? passenger.baggage : "")),
        outboundPnr: cleanText(passenger.outboundPnr),
        returnAirline: canShowReturn ? getDisplayName(passenger.returnAirlineId, passenger.returnAirline) : "",
        returnFlightNumber: canShowReturn ? cleanText(passenger.returnFlightNumber) : "",
        returnArrival: canShowReturn ? formatDateTime(passenger.returnArrivalDateTime) : "",
        returnBaggage: canShowReturn ? cleanText(passenger.returnBaggage) : "",
        returnPnr: canShowReturn ? cleanText(passenger.returnPnr) : "",
      };
      const differingValues = Object.entries(passengerValues)
        .filter(([key, value]) => value && (ticket.sameFlightForAll === false || value.toLowerCase() !== shared[key].toLowerCase()))
        .map(([key, value]) => {
          const labels = {
            airline: "Airline",
            route: "Route",
            departure: "Departure",
            returnRoute: "Return Route",
            returnDate: "Return",
            travelClass: "Class",
            flightNumber: "Flight Number", arrival: "Arrival",
            outboundBaggage: "Outbound Baggage", outboundPnr: "Outbound PNR",
            returnAirline: "Return Airline", returnFlightNumber: "Return Flight Number",
            returnArrival: "Return Arrival", returnBaggage: "Return Baggage", returnPnr: "Return PNR",
          };

          return `${labels[key]}: ${value}`;
        });

      return differingValues.length > 0
        ? {
            label: getPassengerLabel(passenger, index, topTravelerIndex),
            values: differingValues,
          }
        : null;
    })
    .filter(Boolean);
  const grouped = new Map();

  rows.forEach((row) => {
    const key = row.values.join("|").toLowerCase();
    const current = grouped.get(key) || { labels: [], values: row.values };

    current.labels.push(row.label);
    grouped.set(key, current);
  });

  return Array.from(grouped.values()).map(({ labels, values }) => {
    const label = labels.length === 1
      ? labels[0]
      : labels.every((value) => /^Passenger \d+$/.test(value))
        ? `Passengers ${labels.map((value) => value.replace("Passenger ", "")).join(", ")}`
        : `Passengers ${labels.join(", ")}`;

    return `Flight (${label}): ${values.join(", ")}`;
  });
};

const normalizeDetail = (value) => cleanText(value).toLowerCase();

const dedupeDetails = (details) => {
  const seen = new Set();

  return details.filter((detail) => {
    const normalized = normalizeDetail(detail);

    if (!normalized || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
};

const pushTextLines = (details, value, prefix = "") => {
  String(value || "")
    .split(/\r?\n/)
    .map(cleanText)
    .filter(Boolean)
    .forEach((line) => details.push(`${prefix}${line}`));
};

const getPlannerStay = (plannerInfo, city) => {
  if (!plannerInfo || typeof plannerInfo !== "object") return null;
  const stays = Array.isArray(plannerInfo.stays)
    ? plannerInfo.stays
    : Array.isArray(plannerInfo.itinerary)
      ? plannerInfo.itinerary.filter((entry) => entry?.type === "stay")
      : [];

  return stays.find(
    (stay) => cleanText(stay?.city).toLowerCase() === city.toLowerCase(),
  ) || null;
};

const getUmrahHotelComponent = (components, city) =>
  components.find((component) => {
    if (cleanText(component?.componentType).toLowerCase() !== "hotel") return false;
    const componentCity = cleanText(
      component?.hotelPricing?.city || component?.hotelId?.city,
    ).toLowerCase();

    return componentCity === city.toLowerCase();
  }) || null;

const buildUmrahStayDetails = (umrah, city) => {
  const cityLabel = humanize(city);
  const components = Array.isArray(umrah.components) ? umrah.components : [];
  const component = getUmrahHotelComponent(components, city);
  const plannerStay = getPlannerStay(umrah.plannerInfo, city);
  const topHotel = city === "makkah" ? umrah.makkahHotelId : umrah.madinahHotelId;
  const hotelName = getDisplayName(topHotel) || getDisplayName(component?.hotelId);
  const pricing = component?.hotelPricing || {};
  const checkIn = formatDate(umrah[city + "CheckIn"] || pricing.checkIn || plannerStay?.isoCheckIn || plannerStay?.checkIn);
  const checkOut = formatDate(
    umrah[city + "CheckOut"] || pricing.checkOut || plannerStay?.isoCheckOutDay || plannerStay?.checkOut,
  );
  const nights = formatStayNights(resolveUmrahCityNights(umrah, city));
  const details = [];

  if (hotelName) details.push(`${cityLabel} Hotel: ${hotelName}`);
  if (checkIn) details.push(`${cityLabel} Check-in: ${checkIn}`);
  if (checkOut) details.push(`${cityLabel} Check-out: ${checkOut}`);
  if (nights) details.push(`${cityLabel} Stay: ${nights}`);
  if (cleanText(umrah[city + "Confirmation"])) {
    details.push(`${cityLabel} Confirmation: ${cleanText(umrah[city + "Confirmation"])}`);
  }
  buildRoomLines(pricing.roomPricing).forEach((room) =>
    details.push(`${cityLabel} ${room}`),
  );

  return details;
};

const getOtherInvoiceFields = (item) => ({
  appointment: [
    ["Appointment", formatDateTime(item.appointmentDetails?.dateTime)],
    ["Location / Center", item.appointmentDetails?.location],
    ["Reference", item.appointmentDetails?.reference],
    ["Notes", item.appointmentDetails?.notes],
  ],
  token: [
    ["Token Number", item.tokenDetails?.tokenNumber],
    ["Token Date", formatDate(item.tokenDetails?.tokenDate)],
    ["Notes", item.tokenDetails?.notes],
  ],
  insurance: [
    ["Policy Number", item.insuranceDetails?.policyNumber],
    ["Coverage Start", formatDate(item.insuranceDetails?.coverageStartDate)],
    ["Coverage Expiry", formatDate(item.insuranceDetails?.coverageExpiryDate)],
    ["Notes", item.insuranceDetails?.notes],
  ],
}[cleanText(item.itemType).toLowerCase()] || []);

const buildItemDetails = (booking, item) => {
  const details = [];
  const type = String(item.itemType || "").toLowerCase();
  const topTravelerIndex = buildTopTravelerIndex(booking);
  const travelers = getItemTravelers(booking, item, topTravelerIndex);

  if (travelers) {
    details.push(`Travelers: ${travelers}`);
  }

  if (type === "air_ticket") {
    const ticket = item.ticketDetails || {};
    const isMultiCity = cleanText(ticket.journeyType).toLowerCase() === "multi_city";
    const hasMultiCitySectors =
      isMultiCity && Array.isArray(ticket.sectors) && ticket.sectors.length > 0;
    const airline = getDisplayName(ticket.airlineId, ticket.airline);
    const route = buildRoute(
      getLocationName(ticket.origin, ticket.originAirportId),
      getLocationName(ticket.destination, ticket.destinationAirportId),
    );
    const returnRoute = buildRoute(
      getLocationName(ticket.returnOrigin, ticket.returnOriginAirportId),
      getLocationName(ticket.returnDestination, ticket.returnDestinationAirportId),
    );

    if (hasMultiCitySectors) {
      (ticket.sectors || []).forEach((sector, sectorIndex) => {
        const sectorAirline = getDisplayName(sector.airlineId, sector.airline);
        const sectorRoute = buildRoute(
          getLocationName(sector.origin, sector.originAirportId),
          getLocationName(sector.destination, sector.destinationAirportId),
        );
        const sectorDeparture = formatDateTime(sector.departureDateTime);
        const values = [sectorAirline, cleanText(sector.flightNumber), sectorRoute,
          sectorDeparture && `Departure: ${sectorDeparture}`,
          formatDateTime(sector.arrivalDateTime) && `Arrival: ${formatDateTime(sector.arrivalDateTime)}`,
          cleanText(sector.baggage) && `Baggage: ${cleanText(sector.baggage)}`,
          cleanText(sector.pnr) && `PNR: ${cleanText(sector.pnr)}`].filter(Boolean);
        if (values.length > 0) details.push(`Sector ${sectorIndex + 1}: ${values.join(" | ")}`);
      });
    } else if (ticket.sameFlightForAll !== false) {
      if (airline) details.push(`Airline: ${airline}`);
      if (route) details.push(`Route: ${route}`);
      if (formatDateTime(ticket.departureDateTime)) {
        details.push(`Departure: ${formatDateTime(ticket.departureDateTime)}`);
      }
      const canShowReturn = cleanText(ticket.journeyType).toLowerCase() === "round_trip";

      if (canShowReturn && returnRoute) details.push(`Return Route: ${returnRoute}`);
      if (canShowReturn && formatDateTime(ticket.returnDateTime)) {
        details.push(`Return: ${formatDateTime(ticket.returnDateTime)}`);
      }
      const fields = [
        ["Flight Number", cleanText(ticket.flightNumber)], ["Arrival", formatDateTime(ticket.arrivalDateTime)],
        ["Outbound Baggage", cleanText(ticket.outboundBaggage)], ["Outbound PNR", cleanText(ticket.outboundPnr)],
        ...(canShowReturn ? [
          ["Return Airline", getDisplayName(ticket.returnAirlineId, ticket.returnAirline)],
          ["Return Flight Number", cleanText(ticket.returnFlightNumber)],
          ["Return Arrival", formatDateTime(ticket.returnArrivalDateTime)],
          ["Return Baggage", cleanText(ticket.returnBaggage)], ["Return PNR", cleanText(ticket.returnPnr)],
        ] : []),
      ];
      fields.forEach(([label, value]) => { if (value) details.push(`${label}: ${value}`); });
    }
    if (cleanText(ticket.travelClass)) details.push(`Class: ${cleanText(ticket.travelClass)}`);
    if (ticket.sameFlightForAll !== false && cleanText(ticket.pnr)) details.push(`PNR: ${cleanText(ticket.pnr)}`);
    if (cleanText(ticket.ticketNumber)) {
      details.push(`Ticket Number: ${cleanText(ticket.ticketNumber)}`);
    }

    summarizePassengerRows(ticket.passengerTickets, topTravelerIndex).forEach((row) =>
      details.push(`Passenger Details: ${row}`),
    );

    if (!hasMultiCitySectors && ticket.sameFlightForAll === false) {
      buildPassengerFlightDetails(ticket, topTravelerIndex).forEach((row) =>
        details.push(row),
      );
    }

    if (ticket.sameFlightForAll !== false) buildTicketBaggageDetails(ticket).forEach((row) => details.push(row));
  }

  if (type === "visit_visa") {
    const visa = item.visaDetails || {};

    if (cleanText(visa.country)) details.push(`Country: ${cleanText(visa.country)}`);
    if (cleanText(visa.visaType)) details.push(`Visa Type: ${cleanText(visa.visaType)}`);
    if (cleanText(visa.duration)) details.push(`Duration: ${cleanText(visa.duration)}`);
    const linkedPassport = cleanText(visa.travelerId?.passportNumber);
    if (linkedPassport || cleanText(visa.passportNumber)) {
      details.push(`Passport: ${linkedPassport || cleanText(visa.passportNumber)}`);
    }
    if (cleanText(visa.reference)) details.push(`Application Reference: ${cleanText(visa.reference)}`);
    if (cleanText(visa.visaNumber)) details.push(`Visa Number: ${cleanText(visa.visaNumber)}`);
    if (formatDate(visa.visaExpiry)) details.push(`Visa Expiry: ${formatDate(visa.visaExpiry)}`);

    const visaTravelers = (visa.travelerVisas || []).map((row) => ({
      ...row, passportNumber: row.travelerId?.passportNumber || row.passportNumber,
    }));
    summarizePassengerRows(visaTravelers, topTravelerIndex).forEach((row) =>
      details.push(`Passenger Visa: ${row}`),
    );
    visaTravelers.forEach((row, index) => {
      const values = [
        cleanText(row.visaNumber) && `Visa Number: ${cleanText(row.visaNumber)}`,
        formatDate(row.visaExpiry) && `Visa Expiry: ${formatDate(row.visaExpiry)}`,
      ].filter(Boolean);
      if (values.length) details.push(`${getPassengerLabel(row, index, topTravelerIndex)}: ${values.join(" | ")}`);
    });
  }

  if (type === "hotel") {
    const hotel = item.hotelDetails || {};
    const hotelName = getDisplayName(hotel.hotelId);
    const city = cleanText(hotel.city || hotel.hotelId?.city);
    const nights = safeNumber(hotel.nights);
    const stayLabel = nights > 0 ? `${nights} ${nights === 1 ? "Night" : "Nights"}` : "";

    if (hotelName) details.push(`Hotel: ${hotelName}`);
    if (city) details.push(`City: ${city}`);
    if (formatDate(hotel.checkIn)) details.push(`Check-in: ${formatDate(hotel.checkIn)}`);
    if (formatDate(hotel.checkOut)) details.push(`Check-out: ${formatDate(hotel.checkOut)}`);
    if (stayLabel) details.push(`Stay: ${stayLabel}`);
    buildRoomLines(hotel.roomPricing, hotel).forEach((room) =>
      details.push(room),
    );
    if (cleanText(hotel.confirmationNumber)) {
      details.push(`Confirmation: ${cleanText(hotel.confirmationNumber)}`);
    }
  }

  if (type === "umrah_package") {
    const umrah = item.umrahDetails || {};

    const components = Array.isArray(umrah.components) ? umrah.components : [];

    if (cleanText(umrah.packageName)) {
      details.push(`Package: ${cleanText(umrah.packageName)}`);
    }
    if (formatDate(umrah.departureDate)) {
      details.push(`Departure Date: ${formatDate(umrah.departureDate)}`);
    }
    if (formatDate(umrah.returnDate)) {
      details.push(`Return Date: ${formatDate(umrah.returnDate)}`);
    }
    if (umrah.packageMode !== "custom_component_package") {
      const ticket = item.ticketDetails || {};
      const flights = [
        ["Outbound", ticket.airlineId, ticket.airline, ticket.flightNumber,
          ticket.origin, ticket.destination, ticket.departureDateTime, ticket.arrivalDateTime, ticket.outboundBaggage, ticket.outboundPnr],
        ["Return", ticket.returnAirlineId, ticket.returnAirline, ticket.returnFlightNumber,
          ticket.returnOrigin, ticket.returnDestination, ticket.returnDateTime, ticket.returnArrivalDateTime, ticket.returnBaggage, ticket.returnPnr],
      ];
      for (const [label, airlineId, airline, number, origin, destination, departure, arrival, baggage, pnr] of flights) {
        const values = [
          getDisplayName(airlineId, airline),
          cleanText(number),
          buildRoute(origin, destination),
          departure && `Departure: ${formatDateTime(departure)}`,
          arrival && `Arrival: ${formatDateTime(arrival)}`,
          cleanBaggage(baggage) && `Baggage: ${cleanBaggage(baggage)}`,
          cleanText(pnr) && `PNR: ${cleanText(pnr)}`,
        ].filter(Boolean);
        if (values.length) details.push(`${label} Flight: ${values.join(" | ")}`);
      }
      if (cleanText(ticket.pnr)) details.push(`PNR: ${cleanText(ticket.pnr)}`);
      if (cleanBaggage(ticket.baggage)) details.push(`Baggage: ${cleanBaggage(ticket.baggage)}`);
      const visa = item.visaDetails || {};
      const visaValues = [visa.country, visa.visaType, visa.duration,
        visa.visaNumber && `Visa Number: ${visa.visaNumber}`,
        visa.visaExpiry && `Visa Expiry: ${formatDate(visa.visaExpiry)}`].filter(Boolean);
      if (visaValues.length) details.push(`Visa: ${visaValues.join(" | ")}`);
      const transport = item.transportDetails || {};
      const transportValues = [buildRoute(transport.pickup, transport.dropoff),
        formatDateTime(transport.dateTime), cleanText(transport.vehicleType)].filter(Boolean);
      if (transportValues.length) details.push(`Transport: ${transportValues.join(" | ")}`);
    }
    const customPackage = umrah.packageMode === "custom_component_package";
    if (!customPackage && Array.isArray(umrah.hotelStays)) {
      let sequence = 0;
      for (const stay of umrah.hotelStays) {
        const values = [
          cleanText(stay.hotelName) || getDisplayName(stay.hotelId),
          stay.checkIn && `Check-in: ${formatDate(stay.checkIn)}`,
          stay.checkOut && `Check-out: ${formatDate(stay.checkOut)}`,
          formatStayNights(stay.nights),
          cleanText(stay.confirmationNumber) && `Confirmation: ${cleanText(stay.confirmationNumber)}`,
        ].filter(Boolean);
        if (values.length) details.push(`Stay ${++sequence} · ${humanize(stay.city)}: ${values.join(" | ")}`);
      }
    } else if (!customPackage || !components.some((component) => component.componentType === "hotel")) {
      const cities = ["makkah", "madinah"];
      if (umrah.packageMode !== "custom_component_package" &&
          umrah.makkahCheckIn && umrah.madinahCheckIn &&
          new Date(umrah.madinahCheckIn) < new Date(umrah.makkahCheckIn)) cities.reverse();
      cities.forEach((city) => details.push(...buildUmrahStayDetails(umrah, city)));
    }

    components.forEach((component, index) => {
      const componentType = cleanText(component.componentType).toLowerCase();
      const label = cleanText(component.label) || getDisplayName(component.serviceId);
      const hotelName = getDisplayName(component.hotelId);
      const includedLabel = label || hotelName || humanize(componentType);

      if (customPackage) {
        const operations = component.operations || {};
        const componentLabel = `${index + 1}. ${includedLabel}`;
        details.push(componentLabel);
        if (componentType === "hotel") {
          const pricing = component.hotelPricing || {};
          const values = [hotelName, humanize(pricing.city),
            pricing.checkIn && `Check-in: ${formatDate(pricing.checkIn)}`,
            pricing.checkOut && `Check-out: ${formatDate(pricing.checkOut)}`,
            formatStayNights(pricing.nights),
            operations.confirmationNumber && `Confirmation: ${operations.confirmationNumber}`].filter(Boolean);
          if (values.length) details.push(`Stay ${index + 1}: ${values.join(" | ")}`);
          buildRoomLines(pricing.roomPricing).forEach((row) => details.push(`Stay ${index + 1} ${row}`));
        } else if (componentType === "air_ticket") {
          const addFlight = (label, airline, flightNo, origin, destination, departure, arrival, baggage, pnr) => {
            const values = [airline, flightNo, buildRoute(origin, destination),
              departure && `Departure: ${formatDateTime(departure)}`,
              arrival && `Arrival: ${formatDateTime(arrival)}`,
              baggage && `Baggage: ${baggage}`, pnr && `PNR: ${pnr}`].filter(Boolean);
            if (values.length) details.push(`${index + 1}. ${label}: ${values.join(" | ")}`);
          };
          addFlight("Outbound Flight", getDisplayName(operations.airlineId, operations.airline), operations.flightNumber,
            operations.origin, operations.destination, operations.departureDateTime, operations.arrivalDateTime,
            operations.baggage, operations.pnr);
          if (operations.journeyType === "round_trip") {
            addFlight("Return Flight", getDisplayName(operations.returnAirlineId, operations.returnAirline), operations.returnFlightNumber,
              operations.returnOrigin, operations.returnDestination, operations.returnDateTime, operations.returnArrivalDateTime,
              operations.returnBaggage, operations.returnPnr);
          }
        } else {
          const values = componentType === "visit_visa"
            ? [operations.country, operations.visaType, operations.duration,
                operations.visaNumber && `Visa Number: ${operations.visaNumber}`,
                operations.visaExpiry && `Visa Expiry: ${formatDate(operations.visaExpiry)}`]
            : componentType === "transport"
              ? [buildRoute(operations.pickup, operations.dropoff), formatDateTime(operations.dateTime), operations.vehicleType]
              : [formatDateTime(operations.dateTime), operations.reference];
          if (values.some(Boolean)) details.push(`${componentLabel}: ${values.filter(Boolean).join(" | ")}`);
        }
      } else if (componentType !== "hotel" && includedLabel) {
        details.push(`Included ${humanize(componentType) || "Service"}: ${includedLabel}`);
      } else if (componentType === "hotel" && label && label !== hotelName) {
        details.push(`Included Hotel: ${label}`);
      }
      if (cleanText(component.notes)) {
        pushTextLines(
          details,
          sanitizeCustomerFacingDescription(component.notes),
          `Component Notes${includedLabel ? ` (${includedLabel})` : ""}: `,
        );
      }
    });
  }

  if (type === "transport") {
    const transport = item.transportDetails || {};

    const route = buildRoute(transport.pickup, transport.dropoff);

    if (route) details.push(`Route: ${route}`);
    if (formatDateTime(transport.dateTime)) {
      details.push(`Date/Time: ${formatDateTime(transport.dateTime)}`);
    }
    if (cleanText(transport.vehicleType)) {
      details.push(`Vehicle: ${cleanText(transport.vehicleType)}`);
    }
  }

  getOtherInvoiceFields(item).forEach(([label, value]) => {
    if (cleanText(value)) details.push(`${label}: ${cleanText(value)}`);
  });

  if (item.description) {
    pushTextLines(details, sanitizeCustomerFacingDescription(item.description));
  }

  return dedupeDetails(details);
};

// The amount column remains authoritative. Only present saved sale values,
// never supplier rates or a reconstructed currency conversion.
const packageSaleLines = (item, baseCurrency, mode) => {
  if (mode !== "services") return [];
  const details = item.umrahDetails || {};
  const custom = details.packageMode === "custom_component_package";
  const rows = custom ? details.components : details.allocations;
  if (!Array.isArray(rows) || !rows.length) return [];
  const currency = custom ? baseCurrency : item.sellingCurrency || baseCurrency;
  const total = Number(custom ? item.estimatedSellingBase : item.sellingPrice);
  if (!(total > 0) || !Number.isFinite(total)) return [];

  const lines = [];
  let cents = 0;
  for (const row of rows) {
    const amount = custom ? row?.estimatedSellingBase : row?.sale;
    if (amount == null || amount === "" || !Number.isFinite(Number(amount)) || Number(amount) < 0) return [];
    const name = sanitizeCustomerFacingDescription(row.label || "") || (custom && (
      getName(row.hotelId) || getName(row.serviceId) || humanize(row.componentType)
    ));
    if (!name) return [];
    cents += Math.round(Number(amount) * 100);
    lines.push(name + ": " + invoiceMoney(Number(amount), currency));
  }
  return cents === Math.round(total * 100) ? lines : [];
};

const flightColumns = ["Airline", "From / To", "Departure", "Arrival", "Baggage", "PNR"];
const airportLabel = (saved, airport) => {
  const label = getDisplayName(saved);
  const code = /^([A-Z]{3,4})(?:\s*[-–—·]|$)|\(([A-Z]{3,4})\)$/.exec(label);
  return cleanText(airport?.iataCode) || code?.[1] || code?.[2] || cleanText(airport?.icaoCode) || label || getDisplayName(airport);
};
const passengerCounts = (rows = []) => {
  const counts = rows.reduce((result, row) => {
    const type = row.paxType || "adult";
    result[type] = (result[type] || 0) + Math.max(0, safeNumber(row.count));
    return result;
  }, {});
  return [formatCount(counts.adult, "Adult"), formatCount(counts.child, "Child", "Children"),
    formatCount(counts.infant, "Infant")].filter(Boolean).join(", ");
};

function invoiceFlightRows(ticket = {}, showSavedReturn = false) {
  const leg = (record, name, returning = false) => {
    const field = (key) => record[returning ? `return${key[0].toUpperCase()}${key.slice(1)}` : key];
    return [
      name, getDisplayName(field("airlineId"), field("airline")), field("flightNumber"),
      airportLabel(field("origin"), field("originAirportId")),
      airportLabel(field("destination"), field("destinationAirportId")),
      formatDateTime(returning ? record.returnDateTime : record.departureDateTime),
      formatDateTime(field("arrivalDateTime")),
      returning ? record.returnBaggage : record.outboundBaggage || record.baggage,
      returning ? record.returnPnr : record.outboundPnr || record.pnr,
      returning ? record.returnTravelClass : record.travelClass,
    ];
  };
  const hasFlight = (row) => row.slice(1).some(Boolean);
  if (ticket.journeyType === "multi_city" && ticket.sectors?.length) {
    return ticket.sectors.map((sector, index) => leg(sector, `Sector ${index + 1}`)).filter(hasFlight);
  }
  const roundTrip = ticket.journeyType === "round_trip" || (showSavedReturn && hasFlight(leg(ticket, "Return", true)));
  const legs = (record, name = "") => [
    leg(record, [name, "Outbound"].filter(Boolean).join(" · ")),
    ...(roundTrip ? [leg(record, [name, "Return"].filter(Boolean).join(" · "), true)] : []),
  ];
  const shared = legs(ticket);
  const rows = ticket.sameFlightForAll === false ? [] : shared.filter(hasFlight);
  for (const [index, passenger] of (ticket.passengerTickets || []).entries()) {
    const name = getDisplayName(passenger.travelerId, passenger.passengerName) || `Passenger ${index + 1}`;
    for (const [position, row] of legs(passenger, name).entries()) {
      if (!hasFlight(row)) continue;
      if (ticket.sameFlightForAll === false) rows.push(row);
      else if (row.slice(1).some((value, col) => value && normalizeDetail(value) !== normalizeDetail(shared[position][col + 1]))) {
        rows.push(row.map((value, col) => col === 0 ? value : value || shared[position][col]));
      }
    }
  }
  return rows.length ? rows : shared.filter(hasFlight);
}

const invoiceTable = (title, columns, rows) => ({ title, columns, rows });
const invoiceFacts = (title, rows) => invoiceTable(title, ["Detail", "Value"], rows.filter(([, value]) => value !== "" && value != null));
const invoiceQuantityPrice = (quantity, currency) =>
  Number(quantity?.quantity) > 0 && Number(quantity.sellingPrice) > 0
    ? `${[quantity.quantity, cleanText(quantity.unitLabel)].filter(Boolean).join(" ")} \u00d7 ${invoiceMoney(quantity.sellingPrice, currency)}`
    : "";

function invoiceTicketSections(ticket, title = "Flight Details", showSavedReturn = false, item, showPrices = false, currency, voucher = false) {
  const passengers = (ticket.passengerTickets || []).map((passenger, index) => [
    getDisplayName(passenger.travelerId, passenger.passengerName) || `Passenger ${index + 1}`,
    passenger.paxType ? humanize(passenger.paxType) : "",
    passenger.travelerId?.passportNumber || passenger.passportNumber, passenger.ticketNumber || passenger.reference,
    passenger.pnr && passenger.pnr !== ticket.pnr ? passenger.pnr : "",
    (ticket.journeyType === "multi_city" || passenger.outboundBaggage) && passenger.baggage !== (passenger.outboundBaggage || ticket.baggage) ? passenger.baggage : "",
  ]).filter((row) => row.slice(1).some(Boolean));
  const flightRows = invoiceFlightRows(ticket, showSavedReturn);
  const sectors = ticket.journeyType === "multi_city" ? ticket.sectors || [] : [];
  const priceBySector = showPrices ? sectors.map((sector) => {
    const rates = (sector.paxPricing || []).filter((row) => Number(row.count) > 0);
    if (!rates.length || rates.some((row) => !hasNumericValue(row.sellingPrice) || Number(row.sellingPrice) < 0)) return "";
    const amount = rates.reduce((sum, row) => sum + Number(row.count) * Number(row.sellingPrice), 0);
    return amount || Number(item?.sellingPrice) === 0 ? invoiceMoney(amount, item?.sellingCurrency || currency) : "";
  }) : [];
  const sectorAmount = priceBySector.some(Boolean);
  const rows = flightRows.map(([leg, airline, flight, from, to, departure, arrival, baggage, pnr]) => {
    const sector = /^Sector (\d+)$/.exec(leg);
    const name = !sector && / · (Outbound|Return)$/.test(leg) ? leg.replace(/ · (Outbound|Return)$/, "") : "";
    return [
      airline, [[from, to].filter(Boolean).join(" → "), voucher ? flight : "", name].filter(Boolean).join("\n"),
      departure, arrival, baggage || (sector ? ticket.baggage : ""), pnr || (sector ? ticket.pnr : ""),
      ...(sectorAmount ? [sector ? priceBySector[Number(sector[1]) - 1] : ""] : []),
    ];
  });
  const party = passengerCounts(item?.paxPricing) || (sectors.length
    ? sectors.map((sector) => passengerCounts(sector.paxPricing)).find((counts, _, all) => counts && all.every((other) => other === counts))
    : "");
  return [
    invoiceTable(title, [...flightColumns, ...(sectorAmount ? ["Amount"] : [])], rows),
    invoiceTable("Passenger Tickets", ["Passenger", "Type", "Passport", "Ticket No.", "PNR", "Baggage"], passengers),
    invoiceTable("", ["Ticket No.", "Booking PNR", "Baggage", "Class", "Passengers"], [[
      ticket.ticketNumber,
      flightRows.some((row) => row[8] === ticket.pnr) || ticket.journeyType === "multi_city" ? "" : ticket.pnr,
      flightRows.some((row) => row[7] === ticket.baggage) || ticket.journeyType === "multi_city" ? "" : ticket.baggage,
      flightRows.every((row) => !row[9] || row[9] === ticket.travelClass) ? ticket.travelClass : "",
      passengers.length ? "" : party,
    ]]),
  ];
}

function invoiceHotelSections(stay, currency, title = "Hotel Accommodation", showRates = false, servicePrice) {
  const savedRooms = stay.roomPricing?.length ? stay.roomPricing : stay.voucherRooms || [];
  const hotel = getDisplayName(stay.hotelId, stay.hotelName);
  const rows = (savedRooms.length ? savedRooms : [stay]).map((room, index) => {
    const count = Number(room.quantity || room.rooms) > 0 ? room.quantity || room.rooms : "";
    const sameAsService = savedRooms.length === 1 && Number(count) === 1 && amountsReconcile(room.sellingPrice, servicePrice);
    const rate = showRates && !sameAsService && Number(room.sellingPrice) > 0 ? invoiceMoney(room.sellingPrice, currency) : "";
    return [
      stay.city || stay.hotelId?.city,
      [hotel, !index && stay.confirmationNumber ? `Confirmation: ${stay.confirmationNumber}` : ""].filter(Boolean).join("\n"),
      formatDate(stay.checkIn), formatDate(stay.checkOut), Number(stay.nights) > 0 ? stay.nights : "",
      humanize(getRoomType(room)), count, Number(room.occupancy) > 0 ? room.occupancy : "", rate,
    ];
  });
  return [invoiceTable(title, ["City", "Hotel Name", "Check-in", "Check-out", "Nights", "Room Type", "Rooms", "Sharing", "Rate"], rows)];
}

const invoiceVisaSections = (visa, quantity) => [
  invoiceTable("Visa Services", ["Country", "Visa Type", "Qty", "Duration", "Expiry", "Visa No.", "Passport", "Reference"], [[
    visa.country, visa.visaType, quantity, visa.duration, formatDate(visa.visaExpiry), visa.visaNumber,
    visa.travelerId?.passportNumber || visa.passportNumber, visa.reference,
  ]]),
  invoiceTable("Passenger visas", ["Passenger", "Passport", "Visa Number", "Expiry", "Reference"],
    (visa.travelerVisas || []).map((row, index) => [
      cleanText(row.passengerName) || getDisplayName(row.travelerId) || `Passenger ${index + 1}`,
      row.travelerId?.passportNumber || row.passportNumber, row.visaNumber, formatDate(row.visaExpiry), row.reference,
    ]).filter((row) => row.slice(1).some(Boolean))),
];

const invoiceTransportSections = (transport) => [
  invoiceTable("Transport Services", ["Date", "Pickup", "Drop-off", "Vehicle"], [[
    formatDateTime(transport.dateTime), transport.pickup, transport.dropoff, transport.vehicleType,
  ]]),
];

function invoiceUmrahSections(item, currency, showBreakdown, voucher) {
  const umrah = item.umrahDetails || {};
  const custom = umrah.packageMode === "custom_component_package";
  const components = Array.isArray(umrah.components) ? umrah.components : [];
  const sections = [invoiceFacts("Package itinerary", [
    ["Package", umrah.packageName], ["Departure Date", formatDate(umrah.departureDate)],
    ["Return Date", formatDate(umrah.returnDate)], ["Group Code", umrah.groupCode],
    ["Group Leader", getDisplayName(umrah.groupLeaderId)],
  ])];
  if (!custom) {
    sections.push(...invoiceTicketSections(item.ticketDetails || {}, "Flight Details", true, item, false, currency, voucher), ...invoiceVisaSections(item.visaDetails || {}),
      ...invoiceTransportSections(item.transportDetails || {}));
  }
  if (!custom && umrah.hotelStays?.length) {
    umrah.hotelStays.forEach((stay, index) => {
      const legacy = getUmrahHotelComponent(components, cleanText(stay.city))?.hotelPricing;
      const sameDates = legacy && formatDate(legacy.checkIn) === formatDate(stay.checkIn) &&
        formatDate(legacy.checkOut) === formatDate(stay.checkOut) && stay.checkIn && stay.checkOut;
      const component = getUmrahHotelComponent(components, cleanText(stay.city));
      const sameHotel = stay.hotelId && component?.hotelId &&
        String(stay.hotelId._id || stay.hotelId) === String(component.hotelId._id || component.hotelId);
      sections.push(...invoiceHotelSections({ ...(sameDates && sameHotel ? legacy : {}), ...stay }, currency, `Hotel stay ${index + 1}`, false));
    });
  } else if (!custom || !components.some((component) => component.componentType === "hotel")) {
    const stays = ["makkah", "madinah"].map((city) => {
      const component = getUmrahHotelComponent(components, city);
      const pricing = component?.hotelPricing || {};
      const planner = getPlannerStay(umrah.plannerInfo, city);
      const stay = {
        ...pricing, city: humanize(city), hotelId: umrah[`${city}HotelId`] || component?.hotelId,
        checkIn: umrah[`${city}CheckIn`] || pricing.checkIn || planner?.isoCheckIn || planner?.checkIn,
        checkOut: umrah[`${city}CheckOut`] || pricing.checkOut || planner?.isoCheckOutDay || planner?.checkOut,
        nights: resolveUmrahCityNights(umrah, city), confirmationNumber: umrah[`${city}Confirmation`],
      };
      return stay;
    });
    if (stays.every((stay) => stay.checkIn) && new Date(stays[1].checkIn) < new Date(stays[0].checkIn)) stays.reverse();
    stays.filter((stay) => stay.hotelId || stay.checkIn || stay.checkOut || stay.nights || stay.confirmationNumber || stay.roomPricing?.length)
      .forEach((stay) => sections.push(...invoiceHotelSections(stay, currency, `${stay.city} hotel stay`, false)));
  }
  const included = [];
  components.forEach((component) => {
    const type = component.componentType;
    const operations = component.operations || {};
    const name = cleanText(component.label) || getDisplayName(component.serviceId) || humanize(type);
    const notes = voucher ? "" : sanitizeCustomerFacingDescription(component.notes);
    if (!custom) {
      if (type !== "hotel" || notes) included.push([name, notes]);
      return;
    }
    const start = sections.length;
    const componentCurrency = component.sellingCurrency || currency;
    if (type === "hotel") sections.push(...invoiceHotelSections({ ...component.hotelPricing, hotelId: component.hotelId, confirmationNumber: operations.confirmationNumber }, componentCurrency, name, showBreakdown, component.sellingPrice));
    else if (type === "air_ticket") sections.push(...invoiceTicketSections(operations, name, true, component, false, currency, voucher));
    else if (type === "visit_visa") sections.push(...invoiceVisaSections(operations));
    else if (type === "transport") sections.push(...invoiceTransportSections(operations));
    else sections.push(invoiceFacts(name, [["Date", formatDateTime(operations.dateTime)], ["Reference", operations.reference]]));
    if (showBreakdown) {
      const principal = sections.slice(start).find((section) => section.rows.some((row) => row.some(Boolean)));
      const amount = component.estimatedSellingBase ?? component.sellingPrice;
      if (principal && hasNumericValue(amount)) {
        addInvoicePrice(principal, invoiceMoney(amount, component.estimatedSellingBase != null ? currency : componentCurrency));
      }
    }
    const hasDetails = sections.slice(start).some((section) => section.rows.some((row) =>
      (section.columns[0] === "Leg" || section.columns[0] === "Detail" ? row.slice(1) : row).some(Boolean)));
    if (notes || !hasDetails) included.push([name, notes]);
  });
  if (voucher && umrah.voucherMovements?.length) {
    const existing = sections.filter((section) => section.title === "Transport Services").flatMap((section) => section.rows);
    const moves = umrah.voucherMovements.filter((move) => !move.suppressed).map((move) =>
      [formatDate(move.date), move.origin, move.destination, move.vehicle]);
    const distinctMoves = moves.filter(([date, origin, destination]) => !existing.some(([otherDate, pickup, dropoff]) =>
      otherDate?.startsWith(date) && normalizeDetail(origin) === normalizeDetail(pickup) &&
      normalizeDetail(destination) === normalizeDetail(dropoff)));
    sections.push(invoiceTable("Package Transfers", ["Date", "Pickup", "Drop-off", "Vehicle"], distinctMoves));
  }
  if (included.length) sections.push(invoiceTable(custom ? "Included components" : "Included services", ["Service", "Notes"], included));
  return sections;
}

const invoiceTitles = {
  air_ticket: "Flight Details", visit_visa: "Visa Services", hotel: "Hotel Accommodation",
  transport: "Transport Services", insurance: "Travel Insurance", appointment: "Appointment",
  token: "Token", umrah_package: "Umrah Package",
};

const addInvoicePrice = (section, amount) => {
  section.columns.push("Amount");
  section.rows = section.rows.map((row, index) => [...row, index === 0 ? amount : ""]);
};

function invoiceItemSections(booking, item, currency, packageMode, showPrices, voucher = false) {
  const itemCurrency = item.sellingCurrency || currency;
  const type = item.itemType;
  const title = invoiceTitles[type] || getDisplayName(item.serviceId) || cleanText(item.title) || humanize(type) || "Travel Service";
  const travelers = getItemTravelers(booking, item, buildTopTravelerIndex(booking), true);
  let sections;
  switch (type) {
    case "air_ticket": sections = invoiceTicketSections(item.ticketDetails || {}, title, false, item, showPrices, currency, voucher); break;
    case "hotel": sections = invoiceHotelSections(item.hotelDetails || {}, itemCurrency, title, showPrices, item.sellingPrice); break;
    case "visit_visa": sections = invoiceVisaSections(item.visaDetails || {},
      item.quantityPricing?.quantity || item.visaDetails?.travelerVisas?.length); break;
    case "transport": sections = invoiceTransportSections(item.transportDetails || {}); break;
    case "umrah_package": {
      const detailedPackage = showPrices && packageMode === "services" &&
        (item.umrahDetails?.packageMode !== "custom_component_package" || packageSaleLines(item, currency, packageMode).length > 0);
      sections = invoiceUmrahSections(item, itemCurrency, detailedPackage, voucher);
      break;
    }
    default: {
      const facts = getOtherInvoiceFields(item).filter(([label, value]) => value && (!voucher || label !== "Notes"));
      sections = facts.length ? [invoiceTable(title, facts.map(([label]) => label), [facts.map(([, value]) => value)])] : [];
    }
  }
  const principal = sections.find((section) => section.rows.some((row) => row.some(Boolean)));
  if (principal?.title === title) principal.title = "";
  const label = voucher ? "" : cleanText(item.title);
  const amount = showPrices && hasNumericValue(item.estimatedSellingBase ?? item.sellingPrice)
    ? invoiceMoney(item.estimatedSellingBase ?? item.sellingPrice, item.estimatedSellingBase != null ? currency : itemCurrency)
    : "";
  const hasSectorRates = type === "air_ticket" && principal?.columns.includes("Amount");
  const flightItinerary = type === "air_ticket" && principal?.columns[0] === "Airline";
  const inlineAmount = amount && principal && !hasSectorRates && type !== "umrah_package" &&
    (!flightItinerary || (item.ticketDetails?.journeyType !== "multi_city" && principal.rows.length === 1));
  if (inlineAmount) addInvoicePrice(principal, amount);
  const rate = showPrices && type === "umrah_package" && item.umrahDetails?.packageMode !== "custom_component_package"
    ? packageSaleLines(item, currency, packageMode).join("\n") : "";
  return {
    title, label: [title, humanize(type)].some((name) => name.toLowerCase() === label.toLowerCase()) ? "" : label,
    travelers, sections,
    amount: inlineAmount ? "" : amount,
    rate: inlineAmount ? "" : rate,
    notes: voucher ? "" : sanitizeCustomerFacingDescription(item.description),
  };
}

const getDocumentTravelers = (booking) => (booking.travelers || []).map((traveler) => ({
  name: getName(traveler), passportNumber: traveler.passportNumber || "", mobile: traveler.mobile || "",
}));

const buildGeneralVoucherSnapshot = (booking, branding) => ({
  documentTitle: "Travel Voucher",
  header: {
    companyName: branding.companyName, address: branding.address, phone: branding.phone, taxNumber: branding.taxNumber,
  },
  documentInfo: {
    bookingNumber: booking.bookingNumber || booking.invoiceNumber || "",
    date: formatDate(booking.invoiceDate || booking.createdAt),
  },
  travelers: getDocumentTravelers(booking),
  items: (booking.bookingItems || []).map((item) => {
    const { title, travelers, sections } = invoiceItemSections(booking, item, "", "total", false, true);
    return { title, travelers, sections };
  }),
  instructions: sanitizeCustomerFacingDescription(booking.notes),
});

const isCombinedTravelInvoice = (booking) => new Set((booking.bookingItems || []).map((item) => {
  const type = item.itemType || "service";
  return type === "service" ? `${type}:${item.serviceId?._id || item.serviceId || cleanText(item.title).toLowerCase()}` : type;
})).size > 1;

const buildTravelInvoicePrint = (booking, printSetting, priceMode) => {
  if (!printSetting?.travelInvoice) {
    throw new Error("Travel invoice print settings missing");
  }

  const doc = printSetting.travelInvoice;
  const settings = doc.settings || {};
  const headerSettings = doc.header || {};
  const layout = doc.layout || {};
  const currency = booking.baseCurrency || "PKR";
  const customer = booking.customer || booking.customerPartyId || booking.customerId;
  const actualPriceMode = ["total", "services"].includes(priceMode) ? priceMode : settings.invoicePriceMode || "total";
  const showServicePrices = actualPriceMode === "services";
  const combined = isCombinedTravelInvoice(booking);
  const customerPayments = Array.isArray(booking.customerPayments) ? booking.customerPayments : [{
    receivedAmount: booking.receivedAmount, paymentType: booking.paymentType, accountId: booking.accountId,
  }];

  return {
    combined,
    showServicePrices,
    packageServices: settings.packagePriceMode === "services" &&
      booking.bookingItems?.some(item => item.itemType === "umrah_package"),
    documentTitle: "Travel Invoice",
    header: buildTravelHeader(settings, headerSettings),
    documentInfo: {
      invoiceNumber: booking.invoiceNumber || booking.bookingNumber || "",
      bookingNumber: booking.bookingNumber || "",
      date: formatDate(booking.invoiceDate || booking.createdAt),
      status: humanize(booking.status),
      serviceType: humanize(booking.serviceType || "mixed"),
    },
    customer: {
      name: getName(customer, "Customer"),
      phone: customer?.phone || "",
      email: customer?.email || "",
    },
    travelers: getDocumentTravelers(booking),
    items: (booking.bookingItems || []).map((item, index) => {
      if (combined) return invoiceItemSections(booking, item, currency, settings.packagePriceMode, showServicePrices);
      const type = humanize(item.itemType || "service");
      const quantity = invoiceQuantityPrice(item.quantityPricing, item.sellingCurrency || currency);
      const rates = item.itemType === "umrah_package"
        ? packageSaleLines(item, currency, settings.packagePriceMode)
        : quantity ? [quantity] : buildPaxRateLines(item, currency);
      return {
        index: index + 1, type, title: item.title || getName(item.serviceId) || type,
        details: buildItemDetails(booking, item),
        paxRateLines: showServicePrices ? rates : [],
        amount: showServicePrices ? invoiceMoney(item.estimatedSellingBase ?? item.sellingPrice,
          item.estimatedSellingBase != null ? currency : item.sellingCurrency || currency) : "",
      };
    }),
    paymentDetails: settings.showPaid === false ? [] : customerPayments
      .filter((payment) => safeNumber(payment.receivedAmount) > 0)
      .map((payment) => ({
        account: getAccountLabel(payment.accountId), method: humanize(payment.paymentType),
        amount: invoiceMoney(payment.receivedAmount, currency),
      })),
    amountInWords: amountInWords(safeNumber(booking.netSale), currency),
    totals: {
      serviceSale: invoiceMoney(
        safeNumber(booking.serviceSellingTotal) > 0
          ? booking.serviceSellingTotal
          : Math.max(
              safeNumber(booking.sellingTotal) - safeNumber(booking.additionalCharges),
              0,
            ),
        currency,
      ),
      additionalCharges:
        safeNumber(booking.additionalCharges) > 0
          ? invoiceMoney(booking.additionalCharges, currency)
          : null,
      additionalChargesNotes:
        safeNumber(booking.additionalCharges) > 0
          ? String(booking.additionalChargesNotes || "").trim()
          : "",
      sale: invoiceMoney(booking.sellingTotal, currency),
      discount:
        safeNumber(booking.discountAmount) > 0
          ? invoiceMoney(booking.discountAmount, currency)
          : null,
      netSale: invoiceMoney(booking.netSale, currency),
      received: settings.showPaid === false || !safeNumber(booking.receivedAmount) ? null : invoiceMoney(booking.receivedAmount, currency),
      due: settings.showBalance === false ? null : invoiceMoney(booking.customerDue, currency),
      refunded:
        safeNumber(booking.customerRefundedAmount || booking.refundedAmount) > 0
          ? invoiceMoney(
              booking.customerRefundedAmount || booking.refundedAmount,
              currency,
            )
          : null,
    },
    notes: booking.notes || "",
    footer:
      settings.showFooter === false
        ? null
        : {
            message: headerSettings.footerMessage || "",
            showStamp: settings.showStamp !== false,
          },
    page: {
      pageWidth: layout.pageWidth || "standard",
    },
  };
};

const PAYMENT_ACCOUNT_CATEGORIES = new Set(["cash", "bank", "online", "cheque", "wallet"]);

const VOUCHER_LINE_LABELS = Object.freeze({
  receive_payment: "Customer Payment",
  pay_bill: "Vendor Payment",
  travel_receive_payment_adjustment: "Discount Allowed",
  receive_payment_discount: "Discount Allowed",
  travel_vendor_payment_adjustment: "Discount Received",
  travel_refund: "Customer Refund",
  refund_payment: "Customer Refund",
  travel_vendor_return: "Vendor Return",
  purchase_return_payment: "Vendor Refund",
});

const isPaymentAccount = (account) =>
  account?.type === "Asset" && PAYMENT_ACCOUNT_CATEGORIES.has(account.category);

// System account names are stored in lower case; names with any capital letter are left as they are.
const getAccountTitle = (account) => {
  const name = getDisplayName(account);

  return name && name === name.toLowerCase() ? humanize(name) : name;
};

const describeVoucherLine = (line, journal, adjustmentType) => {
  const { account } = line;

  if (isPaymentAccount(account)) {
    const isReceived = line.type === "debit";

    if (account.category === "cash") return isReceived ? "Cash Received" : "Cash Paid";
    if (line.paymentType === "cheque") return isReceived ? "Cheque Received" : "Cheque Payment";
    return isReceived ? "Bank Receipt" : "Bank Payment";
  }
  if (
    adjustmentType === "additional_charges" &&
    /_payment_adjustment$/.test(journal.sourceType || "")
  ) {
    return "Additional Charges";
  }
  if (account?.code === "TRAVEL_PENALTY_INCOME") return "Cancellation Penalty";

  return VOUCHER_LINE_LABELS[journal.sourceType] || "";
};

// Presents the saved journal lines as they are; nothing is added or netted here.
const buildVoucherAccounting = (journals, currency, adjustmentType = "none") => {
  const totals = { debit: 0, credit: 0 };
  const rows = (journals || []).filter(Boolean).flatMap((journal) =>
    (journal.lines || []).map((line) => {
      const amount = safeNumber(line.amount);

      totals[line.type] += amount;
      return {
        account: getAccountTitle(line.account) || "Account unavailable",
        description: describeVoucherLine(line, journal, adjustmentType),
        debit: line.type === "debit" ? formatMoney(amount, currency) : "",
        credit: line.type === "credit" ? formatMoney(amount, currency) : "",
      };
    }),
  );

  return rows.length
    ? {
        rows,
        totalDebit: formatMoney(roundMoney(totals.debit), currency),
        totalCredit: formatMoney(roundMoney(totals.credit), currency),
      }
    : null;
};

const buildVoucherAmount = (label, value, currency) => {
  const amount = roundMoney(value);

  return {
    label,
    value: `${String(currency).toUpperCase() === "PKR" ? "Rs. " : ""}${formatMoney(amount, currency)}`,
    words: amountInWords(amount, currency),
  };
};

const withValue = (rows) => rows.filter(({ value }) => cleanText(value));

const isSameReference = (left, right) =>
  cleanText(left).toLowerCase() === cleanText(right).toLowerCase();

const isInternalId = (value) => /^[a-f\d]{24}$/i.test(cleanText(value));

// A source saved on credit may have been settled later, so the settlement entries decide the method.
const getSettlementMethod = (journals, sourceType, savedMethod) => {
  const methods = new Set(
    (journals || [])
      .filter((journal) => journal.sourceType === sourceType)
      .flatMap((journal) => journal.lines || [])
      .map((line) => line.paymentType)
      .filter(Boolean),
  );

  return methods.size ? [...methods].map(humanize).join(", ") : humanize(savedMethod);
};

const buildTravelPaymentReceiptPrint = (payment, printSetting) => {
  const isVendor = payment.documentType === "vendor";
  const currency = payment.currency || "PKR";
  const receiptNumber = isInternalId(payment.receiptNumber) ? "" : payment.receiptNumber;
  const reference = [receiptNumber, payment.invoiceNo].some((number) =>
    isSameReference(number, payment.referenceNo),
  ) || isInternalId(payment.referenceNo)
    ? ""
    : payment.referenceNo;
  const adjustmentAmount = safeNumber(payment.adjustmentAmount);
  const isAdditional = payment.adjustmentType === "additional_charges";
  const accounting = buildVoucherAccounting(payment.journals, currency, payment.adjustmentType);
  const summary = [];

  if (adjustmentAmount > 0) {
    if (isAdditional && safeNumber(payment.principalAmount) > 0) {
      summary.push({
        label: "Payment Before Charges",
        value: formatMoney(payment.principalAmount, currency),
      });
    }
    summary.push({
      label: isAdditional
        ? "Additional Charges"
        : isVendor
          ? "Discount Received"
          : "Discount Allowed",
      value: formatMoney(adjustmentAmount, currency),
    });
    if (!isAdditional && safeNumber(payment.balanceAdjustmentAmount) > 0) {
      summary.push({
        label: "Total Balance Adjusted",
        value: formatMoney(payment.balanceAdjustmentAmount, currency),
      });
    }
  }

  return {
    ...buildSharedTravelPrintShell(printSetting),
    documentTitle: isVendor ? "PAYMENT VOUCHER" : "PAYMENT RECEIPT",
    leftInfo: withValue([
      {
        label: isVendor ? "Paid To" : "Received From",
        value: getDisplayName(payment.party, isVendor ? "Vendor" : "Customer"),
      },
      { label: "Phone", value: payment.party?.phone },
      { label: "Payment Method", value: humanize(payment.paymentMethod) },
      {
        label: "Payment Account",
        value: accounting ? "" : getAccountTitle(payment.paymentAccount),
      },
    ]),
    rightInfo: withValue([
      { label: "Receipt No", value: receiptNumber },
      { label: "Date", value: formatDate(payment.date) },
      { label: "Invoice No", value: payment.invoiceNo },
      { label: "Reference No", value: reference },
    ]),
    accounting,
    summary,
    amount: buildVoucherAmount(
      isVendor ? "Paid Amount" : "Received Amount",
      payment.actualCashAmount ?? payment.amount,
      currency,
    ),
    remarks: String(payment.notes || "").trim(),
    signatures: isVendor
      ? ["Paid By", "Receiver Signature"]
      : ["Received By", "Authorized Signature"],
  };
};

const buildTravelRefundPrint = (refund, printSetting, journals = []) => {
  const currency = refund.baseCurrency || refund.originalInvoiceId?.baseCurrency || "PKR";
  const customer = refund.customer || refund.customerPartyId || refund.customerId;
  const accounting = buildVoucherAccounting(journals, currency);
  const paidBack = safeNumber(refund.paidBackAmount);
  const customerRefund = safeNumber(refund.customerRefundAmount);
  const summary = [];

  if (safeNumber(refund.penaltyAmount) > 0) {
    summary.push(
      { label: "Gross Refund", value: formatMoney(refund.grossRefundAmount, currency) },
      { label: "Penalty", value: formatMoney(refund.penaltyAmount, currency) },
    );
  }
  if (paidBack > 0 && roundMoney(paidBack) !== roundMoney(customerRefund)) {
    summary.push({ label: "Customer Refund", value: formatMoney(customerRefund, currency) });
  }

  return {
    ...buildSharedTravelPrintShell(printSetting),
    documentTitle: "REFUND VOUCHER",
    leftInfo: withValue([
      { label: "Refund To", value: getDisplayName(customer, "Customer") },
      { label: "Phone", value: customer?.phone },
      {
        label: "Payment Method",
        value: getSettlementMethod(journals, "refund_payment", refund.paymentType),
      },
      { label: "Payment Account", value: accounting ? "" : getAccountTitle(refund.accountId) },
    ]),
    rightInfo: withValue([
      { label: "Refund No", value: refund.refundNumber },
      { label: "Date", value: formatDate(refund.refundDate) },
      {
        label: "Invoice No",
        value:
          refund.originalInvoiceNumber ||
          refund.originalInvoiceId?.invoiceNumber ||
          refund.originalInvoiceId?.bookingNumber,
      },
    ]),
    details: {
      columns: ["Service", "Original Amount", "Refund Amount"],
      rows: (refund.refundItems || []).map((item) => {
        const type = humanize(item.itemType || "service");
        const title = cleanText(item.title) || type;

        return [
          isSameReference(title, type) ? title : `${title} (${type})`,
          formatMoney(item.originalAmount, currency),
          formatMoney(item.refundAmount, currency),
        ];
      }),
    },
    accounting,
    summary,
    amount: paidBack > 0
      ? buildVoucherAmount("Amount Paid Back", paidBack, currency)
      : buildVoucherAmount("Refund Amount", customerRefund, currency),
    remarks: String(refund.notes || "").trim(),
    signatures: ["Authorized Signature", "Customer Signature"],
  };
};

const buildTravelVendorReturnPrint = (vendorReturn, printSetting, journals = []) => {
  const currency =
    vendorReturn.baseCurrency || vendorReturn.originalInvoiceId?.baseCurrency || "PKR";
  const vendor = vendorReturn.vendor || vendorReturn.vendorPartyId || vendorReturn.vendorId;
  const accounting = buildVoucherAccounting(journals, currency);
  const received = safeNumber(vendorReturn.amountReceivedNow);
  const detailColumns = [
    ["Service", cleanText(vendorReturn.serviceLabel) || "Travel service"],
    ...(safeNumber(vendorReturn.originalCost) > 0
      ? [["Original Cost", formatMoney(vendorReturn.originalCost, currency)]]
      : []),
    ...(safeNumber(vendorReturn.vendorPenaltyAmount) > 0
      ? [["Vendor Penalty", formatMoney(vendorReturn.vendorPenaltyAmount, currency)]]
      : []),
    ["Return Amount", formatMoney(vendorReturn.vendorReturnAmount, currency)],
  ];

  return {
    ...buildSharedTravelPrintShell(printSetting),
    documentTitle: "VENDOR RETURN VOUCHER",
    leftInfo: withValue([
      { label: "Vendor", value: getDisplayName(vendor, "Vendor") },
      { label: "Phone", value: vendor?.phone },
      {
        label: "Payment Method",
        value: getSettlementMethod(journals, "purchase_return_payment", vendorReturn.paymentType),
      },
      {
        label: "Payment Account",
        value: accounting ? "" : getAccountTitle(vendorReturn.accountId),
      },
    ]),
    rightInfo: withValue([
      { label: "Return No", value: vendorReturn.returnNumber },
      { label: "Date", value: formatDate(vendorReturn.returnDate) },
      {
        label: "Invoice No",
        value:
          vendorReturn.originalInvoiceNumber ||
          vendorReturn.originalInvoiceId?.invoiceNumber ||
          vendorReturn.originalInvoiceId?.bookingNumber,
      },
    ]),
    details: {
      columns: detailColumns.map(([label]) => label),
      rows: [detailColumns.map(([, value]) => value)],
    },
    accounting,
    summary: [],
    amount: received > 0
      ? buildVoucherAmount("Amount Received", received, currency)
      : buildVoucherAmount("Vendor Return Amount", vendorReturn.vendorReturnAmount, currency),
    remarks: String(vendorReturn.notes || "").trim(),
    signatures: ["Authorized Signature", "Vendor Signature"],
  };
};

module.exports = {
  isCombinedTravelInvoice,
  buildGeneralVoucherSnapshot: (...args) => formatReferencesForDisplay(buildGeneralVoucherSnapshot(...args)),
  buildTravelInvoicePrint: (...args) => formatReferencesForDisplay(buildTravelInvoicePrint(...args)),
  buildTravelPaymentReceiptPrint: (...args) => formatReferencesForDisplay(buildTravelPaymentReceiptPrint(...args)),
  buildTravelRefundPrint: (...args) => formatReferencesForDisplay(buildTravelRefundPrint(...args)),
  buildTravelVendorReturnPrint: (...args) => formatReferencesForDisplay(buildTravelVendorReturnPrint(...args)),
};
