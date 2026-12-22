const express = require("express");

const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");

const { requirePermission } = require("../middleware/permissionMiddleware");

const { PERMISSIONS } = require("../utils/permissionList");

const controller = require("../controllers/businessAssetController");

// Default Asset Titles
router.get(
  "/titles",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.VIEW),
  controller.getAssetTitles,
);

router.get(
  "/options",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.VIEW),
  controller.getAssetOptions,
);

// All Assets
router.get(
  "/",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.VIEW),
  controller.getAssets,
);

router.get('/transaction-source/:journalId', authMiddleware, requirePermission(PERMISSIONS.BUSINESS_ASSETS.VIEW), controller.getTravelAssetTransactionSource);

// Single Asset
router.get(
  "/:id",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.VIEW),
  controller.getAssetById,
);

// Create Asset
router.post(
  "/",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.CREATE),
  controller.createAsset,
);

router.post(
  "/:id/sales",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.EDIT),
  controller.sellAsset,
);

router.get(
  "/:id/history",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.VIEW),
  controller.getAssetHistory,
);

router.delete(
  "/:id/sales/:transactionId",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.DELETE),
  controller.reverseSale,
);

// Update Asset
router.put(
  "/:id",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.EDIT),
  controller.updateAsset,
);

// Restore Asset
router.patch(
  "/:id/restore",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.DELETE),
  controller.restoreAsset,
);

// Delete Asset
router.delete(
  "/:id",
  authMiddleware,
  requirePermission(PERMISSIONS.BUSINESS_ASSETS.DELETE),
  controller.deleteAsset,
);

module.exports = router;
