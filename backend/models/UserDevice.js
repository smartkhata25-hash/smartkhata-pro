const mongoose = require("mongoose");

const userDeviceSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    deviceId: {
      type: String,
      required: true,
    },
    deviceName: {
      type: String,
      default: "Unknown Device",
    },
    lastLogin: {
      type: Date,
      default: Date.now,
    },
    offlineRead: {
      type: new mongoose.Schema({
        tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
        loginInstallation: { type: mongoose.Schema.Types.ObjectId, required: true },
        installationId: { type: String, required: true },
        publicKey: { type: String, required: true },
        platform: { type: String, enum: ["windows", "browser"], required: true },
        status: { type: String, enum: ["pending", "approved", "revoked"], default: "pending" },
        generation: { type: Number, default: 1 },
        number: { type: Number, min: 1 },
        lastSeen: Date,
        days: { type: Number, min: 1, max: 7, default: 1 },
        features: [String],
        challenge: String,
        permissionRevision: String,
        lastSuccessfulSync: Date,
      }, { _id: false }),
      default: undefined,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("UserDevice", userDeviceSchema);
