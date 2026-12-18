const { randomBytes, createHash } = require("node:crypto");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const UserDeletion = require("../models/UserDeletion");
const deletion = require("../services/permanentDeletion");

const digest = (value) => createHash("sha256").update(value).digest("hex");

const systemAdminOnly = (req, res, next) => {
  if (req.user?.role !== "admin" || req.user.accountRole !== "owner" ||
      String(req.user.id) !== String(req.actorId)) {
    return res.status(403).json({ message: "System Administrator access required." });
  }
  return next();
};

const handle = (action, successStatus = 200) => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    return res.status(successStatus).json(await action(req));
  } catch (error) {
    if (error.code === 20 || error.code === 303) {
      return res.status(409).json({ message: "Permanent deletion requires a MongoDB deployment that supports transactions." });
    }
    if (!error.status) console.error("Permanent deletion request failed:", error.name, error.code);
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "Deletion request failed. Check deletion history for its status.",
    });
  }
};

const preview = handle((req) => deletion.preview(req.params.id, req.actorId));

const reauthenticate = handle(async (req) => {
  const { password } = req.body;
  if (!mongoose.isObjectIdOrHexString(req.params.id) || typeof password !== "string" ||
      !password.length || Buffer.byteLength(password) > 72) {
    throw deletion.refusal("Enter your administrator password.", 400);
  }
  const now = new Date();
  const admin = await User.findOneAndUpdate({
    _id: req.actorId, role: "admin", isDeleted: { $ne: true },
    $or: [{ deletionAuthAfter: { $exists: false } }, { deletionAuthAfter: { $lte: now } }],
  }, {
    $set: { deletionAuthAfter: new Date(now.getTime() + 3000) },
  }, { timestamps: false }).select("password").lean();
  if (!admin) throw deletion.refusal("Wait a few seconds before trying again.", 429);
  if (!(await bcrypt.compare(password, admin.password))) {
    throw deletion.refusal("Administrator password is incorrect.", 401);
  }

  const proof = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + 5 * 60 * 1000);
  await User.updateOne({ _id: req.actorId, password: admin.password, role: "admin" }, {
    $set: {
      deletionProof: digest(proof), deletionProofTarget: req.params.id,
      deletionProofUntil: expires, deletionProofPassword: digest(admin.password),
    },
  }, { timestamps: false });
  return { proof, expires };
});

const remove = handle(async (req) => {
  const { email, tenantId, confirmed, proof } = req.body;
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !mongoose.isObjectIdOrHexString(tenantId) ||
      typeof email !== "string" || !email.length || confirmed !== true ||
      typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof)) {
    throw deletion.refusal("Confirm the exact email and re-authenticate before deletion.", 400);
  }

  const admin = await User.findById(req.actorId).select("password").lean();
  if (!admin) throw deletion.refusal("Administrator account unavailable.", 403);
  const consumed = await User.updateOne({
    _id: req.actorId, role: "admin", password: admin.password,
    deletionProof: digest(proof), deletionProofTarget: req.params.id,
    deletionProofUntil: { $gt: new Date() }, deletionProofPassword: digest(admin.password),
  }, {
    $unset: { deletionProof: 1, deletionProofTarget: 1, deletionProofUntil: 1, deletionProofPassword: 1 },
  }, { timestamps: false });
  if (!consumed.matchedCount) throw deletion.refusal("Administrator verification expired or was already used.", 403);
  return deletion.execute({ targetId: req.params.id, adminId: req.actorId, email, tenantId, background: true });
}, 202);

const status = handle(async (req) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) throw deletion.refusal("Invalid user ID.", 400);
  const item = await UserDeletion.findById(req.params.id)
    .select("-lease -finishedCollections -__v").lean();
  if (!item) throw deletion.refusal("Deletion request not found.", 404);
  const { leaseUntil, ...audit } = item;
  return { ...audit, retryable: item.status === "deleting" && Boolean(leaseUntil && leaseUntil <= new Date()) };
});

const history = handle(() => UserDeletion.find()
  .select("-lease -leaseUntil -finishedCollections -__v")
  .sort({ createdAt: -1 })
  .limit(50)
  .lean());

module.exports = { systemAdminOnly, preview, reauthenticate, remove, history, status };
