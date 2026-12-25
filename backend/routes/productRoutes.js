const express = require("express");
const router = express.Router();

const productController = require("../controllers/productController");

const authMiddleware = require("../middleware/authMiddleware");
const upload = require("../middleware/upload");

const { requirePermission, ownerOnly } = require("../middleware/permissionMiddleware");

const itemCodes = require('../services/itemCodeService');
router.get('/sync', authMiddleware, requirePermission(
  'products.view', 'inventory.view', 'inventory.adjust', 'inventory.view_history',
), require('../services/inventorySync').syncInventory);

router.get('/item-code-settings', authMiddleware, requirePermission('products.view', 'inventory.view', 'products.create', 'products.edit', 'products.bulk_create'), async (req, res) => {
  try { res.json(await itemCodes.settings(req.user.id)); } catch (error) { res.status(500).json({ message: error.message }); }
});
router.put('/item-code-settings', authMiddleware, requirePermission('products.view'), ownerOnly, async (req, res) => {
  try { res.json(await itemCodes.configure(req.user.id, req.body)); } catch (error) { res.status(400).json({ message: error.message }); }
});
// Get All Products
router.get(
  "/",
  authMiddleware,
  requirePermission(
    "products.view",
    "inventory.view",
    "inventory.adjust",
    "inventory.view_history",
  ),
  productController.getProducts,
);

router.get(
  "/deleted",
  authMiddleware,
  requirePermission("products.delete"),
  productController.getDeletedProducts,
);

// Create Multiple Products
router.post(
  "/bulk",
  authMiddleware,
  requirePermission("products.bulk_create"),
  productController.bulkCreateProducts,
);

// Create Single Product
router.post(
  "/",
  authMiddleware,
  requirePermission("products.create"),
  upload.single("image"),
  productController.createProduct,
);

router.put(
  "/stock",
  authMiddleware,
  requirePermission("products.edit"),
  productController.updateStock,
);

// Update Product
router.put(
  "/:id",
  authMiddleware,
  requirePermission("products.edit"),
  upload.single("image"),
  productController.updateProduct,
);

router.patch(
  "/:id/restore",
  authMiddleware,
  requirePermission("products.delete"),
  productController.restoreProduct,
);

// Delete Product
router.delete(
  "/:id",
  authMiddleware,
  requirePermission("products.delete"),
  productController.deleteProduct,
);

module.exports = router;
