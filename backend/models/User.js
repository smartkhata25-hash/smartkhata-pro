const mongoose = require("mongoose");
const {
  DEFAULT_ENABLED_MODULES,
  DEFAULT_MODULE,
  MODULE_KEYS,
} = require("../utils/moduleConfig");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },

    password: {
      type: String,
      required: true,
    },

    role: {
      type: String,
      enum: ["admin", "staff"],
      default: "staff",
    },

    billBookEnabled: { type: Boolean, default: false },
    accountRole: {
      type: String,
      enum: ["owner", "staff"],
      default: "owner",
    },

    businessOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },

    permissions: {
      type: [String],
      default: [],
    },

    // Undefined means a legacy staff record. Once present, module access has
    // been explicitly reviewed by the owner. Disabled modules are removed from
    // this list while their permission selections remain stored.
    permissionModules: {
      type: [String],
      enum: Object.values(MODULE_KEYS),
      default: undefined,
    },

    staffStatus: {
      type: String,
      enum: ["active", "blocked"],
      default: "active",
    },

    isDeleted: {
      type: Boolean,
      default: false,
    },

    adminBlocked: Boolean,
    offlineReadUntil: Date,
    deletionPending: Boolean,
    deletionHold: Boolean,
    deletionFence: Number,
    activeOperations: { type: [String], default: undefined, select: false },
    deletionAuthAfter: { type: Date, select: false },
    deletionProof: { type: String, select: false },
    deletionProofTarget: { type: mongoose.Schema.Types.ObjectId, select: false },
    deletionProofUntil: { type: Date, select: false },
    deletionProofPassword: { type: String, select: false },

    mustChangePassword: {
      type: Boolean,
      default: false,
    },

    createdByOwner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    fullName: {
      type: String,
      default: "",
    },

    cnic: {
      type: String,
      default: "",
    },

    mobile: {
      type: String,
      default: "",
    },

    address: {
      type: String,
      default: "",
    },

    businessName: {
      type: String,
      default: "",
    },

    businessType: {
      type: String,
      default: "",
    },

    enabledModules: {
      trading: {
        type: Boolean,
        default: DEFAULT_ENABLED_MODULES.trading,
      },
      travel: {
        type: Boolean,
        default: DEFAULT_ENABLED_MODULES.travel,
      },
      weaving: {
        type: Boolean,
        default: DEFAULT_ENABLED_MODULES.weaving,
      },
      installments: {
        type: Boolean,
        default: DEFAULT_ENABLED_MODULES.installments,
      },
    },

    defaultModule: {
      type: String,
      enum: Object.values(MODULE_KEYS),
      default: DEFAULT_MODULE,
    },

    currency: {
      type: String,
      default: "",
    },

    taxNumber: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  },
);

userSchema.index({
  businessOwnerId: 1,
  accountRole: 1,
  staffStatus: 1,
});

userSchema.index({
  businessOwnerId: 1,
  email: 1,
});

userSchema.add({ preferredOfflineDevice: { type: mongoose.Schema.Types.ObjectId, default: undefined } });

module.exports = mongoose.model("User", userSchema);
