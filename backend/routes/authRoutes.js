const express = require("express");

// ✅ controllers
const {
  registerUser,
  loginUser,
  forgotPassword,
  verifyOtp,
  resetPassword,
  checkDeviceAuth,
  deactivateDevice,
  activateDevice,
  getAllUsers,
} = require("../controllers/authController");

// ✅ middleware (🔥 اوپر لے آئے)
const authMiddleware = require("../middleware/authMiddleware");
const { requireCurrentWindowsApp } = require("../middleware/windowsAppVersion");
const deletion = require("../controllers/userDeletionController");
const { getOfflinePackage, saveOfflinePackage, getOfflineAdministrationSummary, listOfflineEntitlements,
  setOfflineEntitlement, migrateLegacyOfflinePackages } = require("../services/offlinePackage");

const router = express.Router();

// ================= AUTH =================
router.post("/register", registerUser);
router.post("/login", requireCurrentWindowsApp(), loginUser);

// ================= FORGOT PASSWORD =================
router.post("/forgot-password", forgotPassword);
router.post("/verify-otp", verifyOtp);
router.post("/reset-password", resetPassword);

// ================= DEVICE =================
router.get("/check-device", checkDeviceAuth);

// ✅ admin protected routes
router.post("/deactivate-device", authMiddleware, deactivateDevice);
router.post("/activate-device", authMiddleware, activateDevice);

// ================= ADMIN =================
router.get("/admin/users", authMiddleware, getAllUsers);
const packageRequest = (handler) => async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { return res.json(await handler(req)); }
  catch (error) { return res.status(error.status ?? error.statusCode ?? 503).json({
    message: error.status ?? error.statusCode ? error.message : "Offline package management is unavailable." }); }
};
router.get("/admin/users/:id/offline-package", authMiddleware, deletion.systemAdminOnly,
  packageRequest((req) => getOfflinePackage(req.params.id)));
router.put("/admin/users/:id/offline-package", authMiddleware, deletion.systemAdminOnly,
  packageRequest((req) => saveOfflinePackage(req.params.id, req.actorId, req.body)));
router.get("/admin/offline-summary", authMiddleware, deletion.systemAdminOnly, packageRequest(() => getOfflineAdministrationSummary()));
router.get("/admin/offline-entitlements", authMiddleware, deletion.systemAdminOnly, packageRequest((req) => listOfflineEntitlements(req.query)));
router.put("/admin/users/:id/offline-entitlement", authMiddleware, deletion.systemAdminOnly,
  packageRequest((req) => setOfflineEntitlement(req.params.id, req.actorId, req.body)));
// Idempotent and conservative: only a currently active paid package becomes On. History is kept.
router.post("/admin/offline-entitlements/migrate", authMiddleware, deletion.systemAdminOnly,
  packageRequest(async (req) => ({ migrated: await migrateLegacyOfflinePackages(String(req.actorId)) })));
router.get("/admin/deletions", authMiddleware, deletion.systemAdminOnly, deletion.history);
router.get("/admin/deletions/:id", authMiddleware, deletion.systemAdminOnly, deletion.status);
router.get("/admin/users/:id/deletion", authMiddleware, deletion.systemAdminOnly, deletion.preview);
router.post("/admin/users/:id/deletion/reauthenticate", authMiddleware, deletion.systemAdminOnly, deletion.reauthenticate);
router.delete("/admin/users/:id/deletion", authMiddleware, deletion.systemAdminOnly, deletion.remove);

module.exports = router;
