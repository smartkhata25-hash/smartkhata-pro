const express = require("express");
const router = express.Router();

const upload = require("../middleware/uploadMiddleware");

const {
  getSaleRefundSource,
  createRefundInvoice,
  getRefundById,
  updateRefundInvoice,
  getAllRefunds,
  deleteRefundInvoice,
} = require("../controllers/refundInvoiceController");

const { protect } = require("../middleware/authMiddleware");

const { requirePermission } = require("../middleware/permissionMiddleware");

const checkSale = requirePermission("sales.view");
function linkedSaleAccess(req, res, next) {
  return req.body?.originalInvoiceId ? checkSale(req, res, next) : next();
}

// ✅ Create Refund
router.post(
  "/",
  protect,
  requirePermission("refunds.create"),
  upload.array("attachments", 3),
  linkedSaleAccess,
  createRefundInvoice,
);

// ✅ Get All Refunds
router.get("/", protect, requirePermission("refunds.view"), getAllRefunds);

// ✅ Get Refund by ID
router.get("/source/:invoiceId", protect, requirePermission("refunds.create"),
  requirePermission("sales.view"), getSaleRefundSource);

router.get("/:id", protect, requirePermission("refunds.view"), getRefundById);

// ✅ Update Refund
router.put(
  "/:id",
  protect,
  requirePermission("refunds.edit"),
  upload.array("attachments", 3),
  linkedSaleAccess,
  updateRefundInvoice,
);

// ✅ Delete Refund
router.delete(
  "/:id",
  protect,
  requirePermission("refunds.delete"),
  deleteRefundInvoice,
);

module.exports = router;
