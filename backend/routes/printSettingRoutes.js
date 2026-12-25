const express = require("express");
const router = express.Router();
const {
  getPrintSetting,
  updatePrintSetting,
  resetPrintSetting,
  uploadPrintLogo,
  removePrintLogo,
} = require("../controllers/printSettingController");

const authMiddleware = require("../middleware/authMiddleware");
const upload = require("../middleware/uploadMiddleware");

const User = require("../models/User");
router.get("/bill-book", authMiddleware, (req, res) => {
  res.set("Cache-Control", "private, no-store").json({ enabled: Boolean(req.user.billBookEnabled) });
});
router.put("/sales/bill-book", authMiddleware, async (req, res, next) => {
  if (req.user.accountRole !== "owner" || !req.user.enabledModules?.trading) return res.sendStatus(403);
  if (typeof req.body?.enabled !== "boolean") return res.sendStatus(400);
  try {
    const owner = await User.updateOne({
      _id: req.user.id, accountRole: { $ne: "staff" }, isDeleted: { $ne: true },
    }, { $set: { billBookEnabled: req.body.enabled } });
    if (!owner.matchedCount) return res.sendStatus(403);
    res.json({ enabled: req.body.enabled });
  } catch (error) {
    next(error);
  }
});

// Get settings
router.get("/", authMiddleware, getPrintSetting);

// ✅ Update Settings
router.put("/:type", authMiddleware, updatePrintSetting);

// ✅ Reset Settings (NEW)
router.put("/reset/:type", authMiddleware, resetPrintSetting);

router.post("/:type/logo", authMiddleware, upload.single("logo"), uploadPrintLogo);
router.delete("/:type/logo", authMiddleware, removePrintLogo);

module.exports = router;
