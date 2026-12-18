const User = require("../models/User");
const PrintSetting = require("../models/PrintSetting");
const { defaultSettings } = require("./printSettingController");
const { logActivity } = require("../utils/activityLogger");
const { normalizeModuleConfig } = require("../utils/moduleConfig");
const { getEffectivePermissions, getPermissionModules } = require("../utils/permissionList");
const { MODULE_SCOPES } = require("../utils/moduleScope");
const createBaseAccountsForUser = require("../utils/createBaseAccounts");
const createDefaultExpenseTitlesForUser = require("../utils/createDefaultExpenseTitles");
const { withConnectedFinancialExclusion } = require("../services/financialFence");

const ownerOnlyCheck = (req, res) => {
  if (req.user?.accountRole !== "owner") {
    res.status(403).json({
      msg: "Only business owner can update this information",
    });

    return false;
  }

  return true;
};

const getOrCreatePrintSetting = async (ownerId) => {
  let printSetting = await PrintSetting.findOne({
    userId: ownerId,
  });

  if (!printSetting) {
    const defaults = await defaultSettings(ownerId);
    return PrintSetting.create(defaults);
  }

  if (!printSetting.sales?.header) {
    const defaults = await defaultSettings(ownerId);

    if (!printSetting.sales) {
      printSetting.sales = defaults.sales;
    } else {
      printSetting.sales.header = defaults.sales.header;
    }
  }

  return printSetting;
};

/* Personal Info */

const savePersonalInfo = async (req, res) => {
  try {
    if (!ownerOnlyCheck(req, res)) return;

    const ownerId = req.userId;
    const { fullName, cnic, mobile, address } = req.body;

    const user = await User.findById(ownerId);

    if (!user) {
      return res.status(404).json({
        msg: "User not found",
      });
    }

    const before = {
      fullName: user.fullName || "",
      cnic: user.cnic || "",
      mobile: user.mobile || "",
      address: user.address || "",
    };
    user.fullName = String(fullName || "").trim();
    user.cnic = String(cnic || "").trim();
    user.mobile = String(mobile || "").trim();
    user.address = String(address || "").trim();

    await user.save();

    if (user.enabledModules?.weaving === true) {
      try {
        await withConnectedFinancialExclusion(ownerId, async () => {
          await createBaseAccountsForUser(ownerId, { includeWeaving: true });
          await createDefaultExpenseTitlesForUser(ownerId, { moduleScope: MODULE_SCOPES.WEAVING });
        });
      } catch (error) {
        if (error.code !== "AUTHORITY_CONFLICT") throw error;
      }
    }

    const printSetting = await getOrCreatePrintSetting(ownerId);

    printSetting.sales.header.address = user.address;
    printSetting.sales.header.phone = user.mobile;

    await printSetting.save();

    await logActivity({
      req,
      action: "update",
      module: "settings",
      entityType: "User",
      entityId: user._id,
      title: "Personal Information",
      description: "Business owner updated personal information",
      before,
      after: {
        fullName: user.fullName,
        cnic: user.cnic,
        mobile: user.mobile,
        address: user.address,
      },
    });

    return res.json({
      msg: "Personal Info saved successfully",
    });
  } catch (err) {
    console.error("Personal Info Save Error:", err);

    return res.status(500).json({
      msg: "Server error",
    });
  }
};

/* Business Info */

const saveBusinessInfo = async (req, res) => {
  try {
    if (!ownerOnlyCheck(req, res)) return;

    const ownerId = req.userId;
    const {
      businessName,
      businessType,
      currency,
      taxNumber,
      enabledModules,
      defaultModule,
    } = req.body;

    const user = await User.findById(ownerId);

    if (!user) {
      return res.status(404).json({
        msg: "User not found",
      });
    }

    const before = {
      businessName: user.businessName || "",
      businessType: user.businessType || "",
      currency: user.currency || "",
      taxNumber: user.taxNumber || "",
      ...normalizeModuleConfig(user),
    };
    const previousModuleConfig = normalizeModuleConfig(user);

    user.businessName = String(businessName || "").trim();
    user.businessType = String(businessType || "").trim();
    user.currency = String(currency || "").trim();
    user.taxNumber = String(taxNumber || "").trim();

    const moduleConfigurationSubmitted =
      enabledModules !== undefined || defaultModule !== undefined;

    if (moduleConfigurationSubmitted) {
      const moduleConfig = normalizeModuleConfig({
        enabledModules:
          enabledModules !== undefined ? enabledModules : user.enabledModules,
        defaultModule: defaultModule !== undefined ? defaultModule : user.defaultModule,
      });

      user.enabledModules = moduleConfig.enabledModules;
      user.defaultModule = moduleConfig.defaultModule;
    }

    await user.save();

    const nextModuleConfig = normalizeModuleConfig(user);
    const disabledModules = Object.keys(nextModuleConfig.enabledModules).filter(
      (moduleKey) => !nextModuleConfig.enabledModules[moduleKey],
    );

    if (moduleConfigurationSubmitted) {
      const staffUsers = await User.find({
        businessOwnerId: ownerId,
        accountRole: "staff",
        isDeleted: { $ne: true },
      }).select("permissions permissionModules");

      await Promise.all(
        staffUsers.map((staffUser) => {
          const reviewedModules = Array.isArray(staffUser.permissionModules)
            ? staffUser.permissionModules
            : getPermissionModules(staffUser.permissions || []).filter(
                (moduleKey) => previousModuleConfig.enabledModules[moduleKey],
              );
          staffUser.permissionModules = reviewedModules.filter(
            (moduleKey) => !disabledModules.includes(moduleKey),
          );
          return staffUser.save();
        }),
      );
    }

    const printSetting = await getOrCreatePrintSetting(ownerId);

    printSetting.sales.header.companyName = user.businessName;
    printSetting.sales.header.taxNumber = user.taxNumber;

    await printSetting.save();

    await logActivity({
      req,
      action: "update",
      module: "settings",
      entityType: "User",
      entityId: user._id,
      title: "Business Information",
      description: "Business owner updated business information",
      before,
      after: {
        businessName: user.businessName,
        businessType: user.businessType,
        currency: user.currency,
        taxNumber: user.taxNumber,
        ...normalizeModuleConfig(user),
      },
    });

    return res.json({
      msg: "Business Info saved successfully",
      businessName: user.businessName,
      businessType: user.businessType,
      currency: user.currency,
      taxNumber: user.taxNumber,
      ...normalizeModuleConfig(user),
    });
  } catch (err) {
    console.error("Business Info Save Error:", err);

    return res.status(500).json({
      msg: "Server error",
    });
  }
};

/* Profile */

const getProfile = async (req, res) => {
  try {
    const ownerId = req.userId;
    const actorId = req.actorId || ownerId;

    const [owner, loggedInUser] = await Promise.all([
      User.findById(ownerId).select(
        "name fullName email cnic mobile address businessName businessType currency taxNumber enabledModules defaultModule",
      ),

      User.findById(actorId).select(
        "name fullName email mobile accountRole permissions permissionModules staffStatus mustChangePassword",
      ),
    ]);

    if (!owner || !loggedInUser) {
      return res.status(404).json({
        msg: "User not found",
      });
    }

    return res.json({
      fullName: owner.fullName || "",
      cnic: owner.cnic || "",
      mobile: owner.mobile || "",
      address: owner.address || "",

      businessName: owner.businessName || "",
      businessType: owner.businessType || "",
      currency: owner.currency || "",
      taxNumber: owner.taxNumber || "",
      ...normalizeModuleConfig(owner),

      loggedInUser: {
        _id: loggedInUser._id,
        name: loggedInUser.name || "",
        fullName: loggedInUser.fullName || "",
        email: loggedInUser.email || "",
        mobile: loggedInUser.mobile || "",
        accountRole: loggedInUser.accountRole || "owner",
        permissions:
          (loggedInUser.accountRole || "owner") === "staff"
            ? getEffectivePermissions(
                loggedInUser.permissions || [],
                normalizeModuleConfig(owner),
                loggedInUser.permissionModules,
              )
            : loggedInUser.permissions || [],
        staffStatus: loggedInUser.staffStatus || "active",
        mustChangePassword: Boolean(loggedInUser.mustChangePassword),
      },
    });
  } catch (err) {
    console.error("Profile Fetch Error:", err);

    return res.status(500).json({
      msg: "Server error",
    });
  }
};

module.exports = {
  savePersonalInfo,
  saveBusinessInfo,
  getProfile,
};
