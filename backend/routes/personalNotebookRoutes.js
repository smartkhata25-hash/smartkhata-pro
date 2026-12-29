const express = require("express");
const { randomBytes } = require("node:crypto");
const protect = require("../middleware/authMiddleware");
const Notebook = require("../models/PersonalNotebook");

const router = express.Router();
const noteId = /^[a-f0-9]{32}$/;
const scope = (req) => ({
  _id: `${req.user.id}:${req.user.actorId}`,
  tenantId: req.user.id,
  userId: req.user.actorId,
});
const publicNote = ({ id, title, text, revision, deleted }) => ({ id, title, text, revision, deleted });
const handle = (work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (error) {
    console.error("Personal notebook request failed", error.name, error.code);
    res.status(503).json({ code: "NOTEBOOK_UNAVAILABLE" });
  }
};

router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
}, protect);

router.get("/", handle(async (req, res) => {
  const owner = scope(req);
  const knownVersion = /^\d+$/.test(String(req.query.version)) ? Number(req.query.version) : null;
  if (Number.isSafeInteger(knownVersion)) {
    const version = await Notebook.findOne(owner).select("version").lean();
    if (version && (version.version ?? 0) === knownVersion) return res.json({ version: knownVersion });
  }
  const book = await Notebook.findOne(owner).select("version notes").lean();
  return res.json({ version: book?.version ?? 0, notes: (book?.notes || []).map(publicNote) });
}));

router.post("/open", handle(async (req, res) => {
  const owner = scope(req);
  let book = await Notebook.findOne(owner).select("+deviceKey").lean();
  if (!book) {
    try {
      book = await Notebook.create({ ...owner, deviceKey: randomBytes(32).toString("base64url") });
    } catch (error) {
      if (error.code !== 11000) throw error;
      book = await Notebook.findOne(owner).select("+deviceKey").lean();
    }
  }
  res.json({ deviceKey: book.deviceKey, version: book.version ?? 0, notes: book.notes.map(publicNote) });
}));

router.put("/:id", handle(async (req, res) => {
  const { id } = req.params;
  const { operation, revision, deleted, title, text } = req.body || {};
  if (!noteId.test(id) || typeof operation !== "string" || !noteId.test(operation) ||
    !Number.isSafeInteger(revision) || revision < 0 || typeof deleted !== "boolean" ||
    (!deleted && (typeof title !== "string" || title.length > 120 ||
      typeof text !== "string" || text.length > 30000))) {
    return res.status(400).json({ code: "NOTE_INVALID" });
  }
  const owner = scope(req);
  const next = { id, title: deleted ? "" : title, text: deleted ? "" : text,
    revision: revision + 1, deleted, lastOperation: operation };
  const filter = revision === 0
    ? { ...owner, "notes.id": { $ne: id } }
    : { ...owner, notes: { $elemMatch: { id, revision, deleted: false } } };
  const update = revision === 0 ? { $push: { notes: next } } : { $set: { "notes.$": next } };
  update.$inc = { version: 1 };
  const result = await Notebook.findOneAndUpdate(filter, update, { new: true, projection: { version: 1 } }).lean();
  if (result) return res.json({ ...publicNote(next), version: result.version });
  const book = await Notebook.findOne(owner, { notes: { $elemMatch: { id } } }).lean();
  const current = book?.notes?.[0];
  if (current?.lastOperation === operation) return res.json(publicNote(current));
  return res.status(409).json({ current: current ? publicNote(current) : null });
}));

module.exports = router;
