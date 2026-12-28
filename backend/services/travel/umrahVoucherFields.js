const mongoose = require("mongoose");

const text = (value, size = 120) => typeof value === "string" ? value.trim().slice(0, size) : "";
const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });
const objectId = (value, label) => {
  if (!value) return null;
  if (!mongoose.isObjectIdOrHexString(value)) throw badRequest(`Invalid ${label}`);
  return String(value);
};

const logo = (value) => {
  if (!value) return "";
  const image = typeof value === "string" && /^data:image\/(png|jpeg);base64,([a-z\d+/]+={0,2})$/i.exec(value);
  if (!image || image[2].length > 160000) throw badRequest("Use a PNG or JPEG provider logo under 120 KB");
  const buffer = Buffer.from(image[2], "base64");
  const valid = image[1] === "png" ? buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
    : buffer.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"));
  if (!valid) throw badRequest("Invalid provider logo image");
  return value;
};

const phones = (values) => [...new Set((Array.isArray(values) ? values : String(values || "").split(/[\n,]+/))
  .map((value) => text(value, 40)).filter(Boolean))].slice(0, 12);

const normalizeVoucherSettings = (data = {}) => ({
  providerName: text(data.providerName),
  vendorId: objectId(data.vendorId, "Shirka vendor ID"),
  profileId: objectId(data.profileId, "voucher profile ID"),
  logo: logo(data.logo),
  companyCode: text(data.companyCode),
  shirkaCode: text(data.shirkaCode),
  makkahContact: text(data.makkahContact),
  makkahPhones: phones(data.makkahPhones),
  madinahContact: text(data.madinahContact),
  madinahPhones: phones(data.madinahPhones),
  instructions: text(data.instructions, 1500),
  remarks: text(data.remarks, 1500),
});

const ROOM_TYPES = new Set(["sharing", "single", "double", "twin", "triple", "quad", "quint", "sextuple",
  "queen", "king", "family", "suite", "custom"]);
const normalizeVoucherRooms = (rows) => (Array.isArray(rows) ? rows : []).map((row) => {
  if (!ROOM_TYPES.has(row?.roomType)) throw badRequest("Invalid voucher room type");
  const quantity = row.rooms == null || row.rooms === "" ? null : Number(row.rooms);
  if (row.roomType !== "sharing" && quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 1)) {
    throw badRequest("Voucher rooms must be a positive whole number");
  }
  return {
    roomType: row.roomType,
    ...(row.roomType === "custom" && { customRoomType: text(row.customRoomType) }),
    ...(row.roomType !== "sharing" && quantity !== null && { rooms: quantity }),
  };
});

const normalizeVoucherMovements = (rows) => (Array.isArray(rows) ? rows : []).map((row = {}) => {
  const date = text(row.date, 10);
  if (date) {
    const parsed = new Date(date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.valueOf()) ||
        parsed.toISOString().slice(0, 10) !== date) throw badRequest("Invalid voucher movement date");
  }
  const sourceKey = text(row.sourceKey, 250);
  return {
    movementId: text(row.movementId, 255), sourceKey, kind: text(row.kind, 20),
    routeType: text(row.routeType, 20), vehiclePreset: text(row.vehiclePreset, 20),
    suppressed: Boolean(sourceKey && row.suppressed === true),
    overrides: Array.isArray(row.overrides) ? row.overrides.filter((field) => ["date", "route", "vehicle", "remarks"].includes(field)) : [],
    date, origin: text(row.origin), destination: text(row.destination), vehicle: text(row.vehicle), remarks: text(row.remarks, 500),
  };
}).filter(({ suppressed, sourceKey, date, origin, destination, remarks }) => suppressed || sourceKey || date || origin || destination || remarks);

module.exports = { text, badRequest, objectId, normalizeVoucherSettings, normalizeVoucherRooms, normalizeVoucherMovements };
