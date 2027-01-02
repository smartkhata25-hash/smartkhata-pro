const express = require("express");
const { randomBytes, createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const mongoose = require("mongoose");
const protect = require("../middleware/authMiddleware");
const { requireModule } = require("../middleware/moduleMiddleware");
const { requirePermission } = require("../middleware/permissionMiddleware");
const { hasPermission, isPermissionAvailable } = require("../utils/permissionList");
const { MODULE_KEYS } = require("../utils/moduleConfig");
const { MODULE_SCOPES, applySupplierModuleScopeFilter } = require("../utils/moduleScope");
const TravelBooking = require("../models/TravelBooking");
const Supplier = require("../models/Supplier");
const Voucher = require("../models/UmrahVoucher");
const GeneralTravelVoucher = require("../models/GeneralTravelVoucher");
const { buildGeneralVoucherSnapshot } = require("../services/travel/travelPrintBuilder");
const { renderTravelInvoiceHtml } = require("../templates/travelInvoiceTemplate");
const Profiles = require("../models/UmrahVoucherProfile");
const { populateBooking, getUserId } = require("../services/travel/travelBookingService");
const { resolveTravelBranding, resolvePremiumTravelBranding, OUTPUT_TYPES } = require("../services/travel/travelBrandingService");
const { normalizeVoucherSettings, objectId, badRequest } = require("../services/travel/umrahVoucherFields");
const { buildVoucherSnapshot, renderVoucher, escape } = require("../services/travel/umrahVoucherDocument");
const { refreshVoucherMovements } = require("../services/travel/umrahVoucherTransport");
const { generatePdfFromHtml } = require("../services/pdfService");
const { parseBusinessDateTime } = require("../utils/businessDate");

const router = express.Router();
let qrEncoder;
try { qrEncoder = require("qrcode"); } catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
}

const digest = (token) => createHash("sha256").update(token).digest("hex");
const documentTypes = new Set(["preview", "print", "pdf"]);
const eligibleStatuses = new Set(["confirmed", "processing", "completed"]);
const missing = () => Object.assign(new Error("Voucher or booking not found"), { statusCode: 404 });
const conflict = (message) => Object.assign(new Error(message), { statusCode: 409 });
const handle = (work) => async (req, res) => {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  try { await work(req, res); } catch (error) {
    const label = req.query.kind === "general" ? "Travel voucher" : "Umrah voucher";
    if (!error.statusCode) console.error(`${label} request failed:`, error.name, error.code);
    res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : `${label} request failed.` });
  }
};

const projection = "number revision issuedAt revokedAt";
const voucherModel = (req) => req.query.kind === "general" ? GeneralTravelVoucher : Voucher;
const latestVoucher = (bookingId, userId, model = Voucher) => model.findOne({ bookingId, userId }).sort({ revision: -1 });
const bookingDisabled = (booking) => !booking || booking.isDeleted || booking.isActive === false ||
  booking.isVoided || booking.status === "cancelled";
const voucherStatus = (voucher, latest, booking) => {
  if (bookingDisabled(booking)) return "Cancelled";
  if (voucher.revokedAt) return "Revoked";
  if (voucher.revision !== latest?.revision) return "Superseded";
  return eligibleStatuses.has(booking.status) ? "Issued" : "Inactive";
};
const qrUrl = (token) => {
  if (!qrEncoder || !process.env.UMRAH_VOUCHER_PUBLIC_BASE_URL) return "";
  try {
    const base = new URL(process.env.UMRAH_VOUCHER_PUBLIC_BASE_URL);
    if (base.protocol !== "https:" || base.username || base.password || base.pathname !== "/" || base.search || base.hash) return "";
    return new URL(`/api/travel/umrah-vouchers/verify/${token}`, base).href;
  } catch { return ""; }
};

router.get("/verify/:token", handle(async (req, res) => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(req.params.token)) throw missing();
  const voucher = await Voucher.findOne({ tokenDigest: digest(req.params.token) })
    .select(`${projection} bookingId userId snapshot.agencyName`).lean();
  if (!voucher) throw missing();
  const [booking, latest] = await Promise.all([
    TravelBooking.findOne({ _id: voucher.bookingId, userId: voucher.userId })
      .select("status isDeleted isActive isVoided").lean(),
    latestVoucher(voucher.bookingId, voucher.userId).select("revision").lean(),
  ]);
  const fields = [
    ["Voucher Number", voucher.number], ["Agency", voucher.snapshot.agencyName],
    ["Issue Date", voucher.issuedAt.toISOString().slice(0, 10)],
    ["Voucher Status", voucherStatus(voucher, latest, booking)],
  ];
  res.type("html").send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex,nofollow"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>Travel voucher status</title><style>body{font:16px system-ui;color:#142b43;margin:24px auto;max-width:34rem;padding:0 1rem}main{border-top:4px solid #087f82;background:#f5f8fa;padding:1rem}dd{margin:0 0 .75rem;font-weight:700}</style>
    <main><h1>Travel voucher status</h1><dl>${fields.map(([label, value]) => `<dt>${label}</dt><dd>${escape(value)}</dd>`).join("")}</dl></main></html>`);
}));

router.use(protect, requireModule(MODULE_KEYS.TRAVEL));
router.get("/profiles", requirePermission("travel.bookings.view", "travel.bookings.create", "travel.bookings.edit", "travel.settings"),
  handle(async (req, res) => {
    const settings = await Profiles.findById(getUserId(req)).lean();
    res.json({ profiles: settings?.profiles || [], defaultProfileId: settings?.defaultProfileId || null });
  }));

router.put("/profiles", requirePermission("travel.settings"), handle(async (req, res) => {
  const userId = getUserId(req);
  const settings = normalizeVoucherSettings(req.body?.settings || {});
  const existingId = objectId(req.body?.profileId, "voucher profile ID");
  const profileId = existingId || String(new mongoose.Types.ObjectId());
  if (settings.vendorId) {
    const vendor = await Supplier.findOne(applySupplierModuleScopeFilter(
      { _id: settings.vendorId, userId, isDeleted: false }, MODULE_SCOPES.TRAVEL,
    )).select("name").lean();
    if (!vendor) throw badRequest("Select a vendor from this business");
    settings.providerName ||= vendor.name;
  }
  if (!settings.providerName) throw badRequest("Enter a provider name");
  const profile = { ...settings, profileId };
  if (existingId) {
    const update = { "profiles.$": profile };
    if (req.body.makeDefault === true) update.defaultProfileId = profileId;
    const saved = await Profiles.updateOne({ _id: userId, "profiles.profileId": profileId }, { $set: update });
    if (!saved.matchedCount) throw missing();
    if (req.body.makeDefault === false) {
      await Profiles.updateOne({ _id: userId, defaultProfileId: profileId }, { $unset: { defaultProfileId: 1 } });
    }
  } else {
    await Profiles.updateOne(
      { _id: userId },
      { $push: { profiles: profile }, ...(req.body.makeDefault === true && { $set: { defaultProfileId: profileId } }) },
      { upsert: true, setDefaultsOnInsert: false },
    );
  }
  res.json(profile);
}));

const flightPaths = ["bookingItems.ticketDetails", "bookingItems.ticketDetails.sectors",
  "bookingItems.ticketDetails.passengerTickets", "bookingItems.umrahDetails.components.operations"];
const flightAirportPaths = flightPaths.flatMap((prefix) => ["originAirportId", "destinationAirportId",
  "returnOriginAirportId", "returnDestinationAirportId"]
  .filter((field) => !prefix.endsWith(".sectors") || !field.startsWith("return"))
  .map((field) => prefix + "." + field));

const voucherDisplayPaths = {
  travelers: "fullName passportNumber mobile",
  "bookingItems.travelerIds": "fullName passportNumber",
  "bookingItems.umrahDetails.groupLeaderId": "fullName",
  "bookingItems.umrahDetails.hotelStays.hotelId": "name city",
  "bookingItems.umrahDetails.components.hotelId": "name city",
};
const generalDisplayPaths = {
  "bookingItems.hotelDetails.hotelId": "name city",
  "bookingItems.umrahDetails.makkahHotelId": "name city",
  "bookingItems.umrahDetails.madinahHotelId": "name city",
  "bookingItems.umrahDetails.components.serviceId": "name",
  "bookingItems.ticketDetails.passengerTickets.travelerId": "fullName passportNumber",
  "bookingItems.visaDetails.travelerId": "fullName passportNumber",
  "bookingItems.visaDetails.travelerVisas.travelerId": "fullName passportNumber",
  "bookingItems.serviceId": "name",
};
const voucherDisplayPopulate = (userId, general) => {
  const paths = { ...voucherDisplayPaths, ...(general ? generalDisplayPaths : {}) };
  for (const path of flightAirportPaths) paths[path] = "name iataCode icaoCode city country countryCode";
  for (const prefix of flightPaths) {
    paths[prefix + ".airlineId"] = "name iataCode";
    if (!prefix.endsWith(".sectors")) paths[prefix + ".returnAirlineId"] = "name iataCode";
  }
  return Object.entries(paths).map(([path, select]) => ({
    path, select, match: { userId, isDeleted: { $ne: true } }, strictPopulate: false,
  }));
};

const readBooking = async (req, populated = false) => {
  const bookingId = objectId(req.params.id, "booking ID");
  const userId = getUserId(req);
  const model = voucherModel(req);
  const query = TravelBooking.findOne({ _id: bookingId, userId, ...(model === GeneralTravelVoucher
    ? { "bookingItems.0": { $exists: true } }
    : { "bookingItems.itemType": "umrah_package" }) });
  if (!populated) query.select("status isDeleted isActive isVoided");
  else if (model === GeneralTravelVoucher) query.populate(voucherDisplayPopulate(userId, true));
  else populateBooking(query).populate(flightAirportPaths.map((path) => ({
    path, select: "name iataCode icaoCode city country countryCode", match: { userId },
  })));
  const booking = await query.lean();
  if (!booking) throw missing();
  return { booking, bookingId, userId, model };
};

const bookingView = requirePermission("travel.bookings.view");
const bookingEdit = requirePermission("travel.bookings.edit");
const canCreateRevision = (user) => isPermissionAvailable("travel.bookings.edit", user) &&
  (user.accountRole === "owner" || (user.accountRole === "staff" &&
    hasPermission(user.permissions || [], "travel.bookings.edit")));
const draftPreview = requirePermission("travel.bookings.create", "travel.bookings.edit");
const voucherDefaults = (profiles) => (details, item, custom) => {
  if (details.voucherSettings) return details.voucherSettings;
  const options = profiles?.profiles || [];
  const defaultProfile = options.find((profile) => profile.profileId === String(profiles?.defaultProfileId || ""));
  const vendorId = !custom && item.vendorId ? String(item.vendorId._id || item.vendorId) : "";
  return (vendorId && options.find((profile) => profile.vendorId === vendorId)) ||
    (defaultProfile && (!defaultProfile.vendorId || defaultProfile.vendorId === vendorId) ? defaultProfile : {});
};
const voucherPresentation = (userId) => Promise.all([
  resolveTravelBranding({ userId, outputType: OUTPUT_TYPES.PREVIEW, requireLogo: false }), Profiles.findById(userId).lean(),
]);
const generalBranding = (userId, documentType) => resolvePremiumTravelBranding({
  userId, voucher: true, outputType: documentType === "pdf" ? OUTPUT_TYPES.PDF
    : documentType === "print" ? OUTPUT_TYPES.PRINT : OUTPUT_TYPES.PREVIEW,
});

const renderGeneralVoucher = (voucher, status, branding) => renderTravelInvoiceHtml({
  ...voucher.snapshot,
  header: { ...voucher.snapshot.header, logoUrl: branding.logoUrl },
  documentInfo: { ...voucher.snapshot.documentInfo, issuedAt: voucher.issuedAt, status },
}, { voucher: true });

const sendPreview = async (res, booking, userId, model) => {
  if (model === GeneralTravelVoucher) {
    const { branding } = await generalBranding(userId, "preview");
    return res.type("html").send(renderGeneralVoucher({ snapshot: buildGeneralVoucherSnapshot(booking, branding) }, "Preview", branding));
  }
  const [{ branding }, profiles] = await voucherPresentation(userId);
  res.type("html").send(renderVoucher({
    snapshot: buildVoucherSnapshot(booking, branding, voucherDefaults(profiles)),
  }, "Preview", ""));
};

router.post("/preview", draftPreview, handle(async (req, res) => {
  const userId = getUserId(req);
  const input = req.body;
  const model = voucherModel(req);
  const general = model === GeneralTravelVoucher;
  if (!Array.isArray(input?.bookingItems) || !input.bookingItems.some((item) => general ? item?.itemType : item?.itemType === "umrah_package")) {
    throw badRequest(general ? "Add a service before previewing the Travel Voucher." : "Add an Umrah package before previewing its voucher.");
  }
  // Draft datetime fields are local business times. Preserve the time shown on the form.
  const timeFields = ["departureDateTime", "arrivalDateTime", "returnDateTime", "returnArrivalDateTime"];
  const applyBusinessTimes = (record, fields) => {
    for (const field of fields) {
      const local = typeof record[field] === "string" && /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?$/.exec(record[field]);
      if (local) record[field] = parseBusinessDateTime(local[1], local[2]);
    }
  };
  for (const item of input.bookingItems.filter((entry) => general ? entry?.itemType : entry?.itemType === "umrah_package")) {
    const ticket = item.ticketDetails || {};
    const components = Array.isArray(item.umrahDetails?.components) ? item.umrahDetails.components : [];
    const flights = [ticket, ...(Array.isArray(ticket.sectors) ? ticket.sectors : []),
      ...(Array.isArray(ticket.passengerTickets) ? ticket.passengerTickets : []),
      ...components.filter((row) => row?.componentType === "air_ticket").map((row) => row.operations)];
    for (const flight of flights.filter(Boolean)) applyBusinessTimes(flight, timeFields);
    if (general) {
      for (const record of [item.transportDetails, item.appointmentDetails,
        ...components.filter((row) => row && row.componentType !== "air_ticket").map((row) => row.operations)].filter(Boolean)) {
        applyBusinessTimes(record, ["dateTime"]);
      }
    }
  }
  // Cast references from the draft, then load only tenant-owned voucher display fields.
  const booking = new TravelBooking({
    travelers: input.travelers, bookingItems: input.bookingItems,
    ...(general ? { invoiceDate: input.invoiceDate } : {}),
  });
  await booking.populate(voucherDisplayPopulate(userId, general));
  const preview = booking.toObject();
  if (general && typeof input.notes === "string") preview.notes = input.notes;
  await sendPreview(res, preview, userId, model);
}));

router.get("/bookings/:id", bookingView, handle(async (req, res) => {
  const { booking, bookingId, userId, model } = await readBooking(req);
  const revisions = await model.find({ bookingId, userId }).sort({ revision: -1 }).select(projection).lean();
  res.json({ canIssue: !bookingDisabled(booking) && eligibleStatuses.has(booking.status),
    qrAvailable: model === Voucher && Boolean(qrUrl("preview")), revisions: revisions.map((voucher) => ({
      number: voucher.number, revision: voucher.revision, issuedAt: voucher.issuedAt,
      status: voucherStatus(voucher, revisions[0], booking),
    })) });
}));

const requireEligible = (booking, model) => {
  if (bookingDisabled(booking) || !eligibleStatuses.has(booking.status)) {
    throw badRequest(model === GeneralTravelVoucher
      ? "Only confirmed, processing or completed bookings can issue a Travel Voucher."
      : "Only confirmed, processing or completed Umrah bookings can issue a voucher.");
  }
};

const currentSnapshot = async (booking, userId, model, generalOutputBranding) => {
  if (model === GeneralTravelVoucher) {
    const identity = generalOutputBranding || (await generalBranding(userId, "preview")).branding;
    return JSON.parse(JSON.stringify(buildGeneralVoucherSnapshot(booking, identity)));
  }
  const [[{ branding }, profiles]] = await Promise.all([
    voucherPresentation(userId), refreshVoucherMovements(booking, userId),
  ]);
  return JSON.parse(JSON.stringify(buildVoucherSnapshot(booking, branding, voucherDefaults(profiles))));
};

const createRevision = (bookingId, userId, latest, snapshot, model) => {
  const issuedAt = new Date();
  const prefix = model === GeneralTravelVoucher ? "TRV" : "UMR";
  const number = latest?.number || `${prefix}-${issuedAt.getUTCFullYear()}-${randomBytes(8).toString("hex").toUpperCase()}`;
  const revision = (latest?.revision || 0) + 1;
  const token = randomBytes(32).toString("base64url");
  return model.create({
    _id: `${bookingId}:${revision}`, bookingId, userId, number, revision, issuedAt, token, tokenDigest: digest(token), snapshot,
  });
};

router.post("/bookings/:id", bookingEdit, handle(async (req, res) => {
  const { booking, bookingId, userId, model } = await readBooking(req, true);
  requireEligible(booking, model);
  const latest = await latestVoucher(bookingId, userId, model).select(projection).lean();
  if (latest && req.body?.expectedRevision === undefined) {
    return res.json({ number: latest.number, revision: latest.revision });
  }
  if (req.body?.expectedRevision !== undefined && req.body.expectedRevision !== (latest?.revision || 0)) {
    throw Object.assign(new Error("Voucher has changed. Refresh before issuing a revision."), { statusCode: 409 });
  }
  const snapshot = await currentSnapshot(booking, userId, model);
  try {
    const { number, revision } = await createRevision(bookingId, userId, latest, snapshot, model);
    res.status(201).json({ number, revision });
  } catch (error) {
    if (error.code === 11000) throw Object.assign(new Error("A voucher revision was issued concurrently. Refresh the voucher list."), { statusCode: 409 });
    throw error;
  }
}));

router.post("/bookings/:id/revoke", bookingEdit, handle(async (req, res) => {
  const { bookingId, userId, model } = await readBooking(req);
  const latest = await latestVoucher(bookingId, userId, model).select(projection).lean();
  if (!latest || latest.revision !== req.body?.revision) throw missing();
  await model.updateOne({ _id: latest._id, bookingId, userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  res.json({ status: "Revoked" });
}));

const sendDocument = async (res, documentType, voucher, status, branding) => {
  const html = branding ? renderGeneralVoucher(voucher, status, branding) : renderVoucher(voucher, status);
  if (documentType !== "pdf") return res.type("html").send(html);
  let pdf;
  try {
    pdf = Buffer.from(await generatePdfFromHtml(html, {
      waitForImages: true, allowBrokenImages: true, formatReferences: false, mediaType: "print",
    }));
    if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new Error("Voucher renderer did not return PDF bytes");
  } catch (error) {
    console.error("Travel voucher PDF generation failed:", error.name, error.code);
    throw Object.assign(new Error("The voucher PDF could not be generated. Try again or use Print Voucher."), { statusCode: 502 });
  }
  const filename = `${branding ? "Travel" : "Umrah"}-Voucher-${String(voucher.number).replace(/[^a-z0-9._-]/gi, "-")}.pdf`;
  return res.set({
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Access-Control-Expose-Headers": "Content-Disposition",
    "Content-Type": "application/pdf",
  }).send(pdf);
};

router.post("/bookings/:id/:documentType", bookingView, handle(async (req, res) => {
  const { documentType } = req.params;
  if (!["pdf", "print"].includes(documentType)) throw missing();
  const { booking, bookingId, userId, model } = await readBooking(req, true);
  requireEligible(booking, model);
  const latest = await latestVoucher(bookingId, userId, model).select("+token").lean();
  if (latest?.revokedAt) throw conflict("This voucher was revoked. Ask an authorized administrator to reissue it.");
  const branding = model === GeneralTravelVoucher ? (await generalBranding(userId, documentType)).branding : null;
  const snapshot = await currentSnapshot(booking, userId, model, branding);
  const matches = (voucher) => voucher && !voucher.revokedAt &&
    isDeepStrictEqual(JSON.parse(JSON.stringify(voucher.snapshot)), snapshot);
  if (matches(latest)) return sendDocument(res, documentType, latest, "Issued", branding);
  if (!canCreateRevision(req.user)) {
    throw Object.assign(new Error("Ask someone with invoice editing permission to prepare the current voucher."), { statusCode: 403 });
  }
  let voucher;
  try {
    voucher = await createRevision(bookingId, userId, latest, snapshot, model);
  } catch (error) {
    if (error.code !== 11000) throw error;
    voucher = await latestVoucher(bookingId, userId, model).select("+token").lean();
    if (!matches(voucher)) throw conflict("The voucher changed. Retry from the current saved invoice.");
  }
  return sendDocument(res, documentType, voucher, "Issued", branding);
}));

router.get("/bookings/:id/:documentType", bookingView, handle(async (req, res) => {
  const { documentType } = req.params;
  if (!documentTypes.has(documentType)) throw missing();
  if (documentType === "preview" && req.query.live === "1") {
    const { booking, userId, model } = await readBooking(req, true);
    return sendPreview(res, model === Voucher ? await refreshVoucherMovements(booking, userId) : booking, userId, model);
  }
  const { booking, bookingId, userId, model } = await readBooking(req);
  const latest = await latestVoucher(bookingId, userId, model).select(projection).lean();
  const revision = req.query.revision === undefined ? latest?.revision : Number(req.query.revision);
  if (!Number.isSafeInteger(revision) || revision < 1) throw missing();
  const voucher = await model.findOne({ bookingId, userId, revision }).select("+token").lean();
  if (!voucher) throw missing();
  const branding = model === GeneralTravelVoucher ? (await generalBranding(userId, documentType)).branding : null;
  return sendDocument(res, documentType, voucher, voucherStatus(voucher, latest, booking), branding);
}));

module.exports = router;
