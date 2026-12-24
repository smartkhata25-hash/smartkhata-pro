const express = require("express");
const router = express.Router();

const printController = require("../controllers/printController");
const {
  getInventoryReportHtml,
  generateInventoryReportPdf,
  getProductLedgerHtml,
  generateProductLedgerPdf,
} = require("../controllers/inventoryPrintController");
const {
  getPurchasePreviewHtml,
  generatePurchasePreviewPdf,
  getPurchaseInvoiceHtml,
  generateSavedPurchasePdf,
} = require("../controllers/purchasePrintController");

const {
  getSupplierLedgerHtml,
  generateSupplierLedgerPdf,
} = require("../controllers/supplierLedgerPrintController");

const {
  getSupplierDetailLedgerHtml,
  generateSupplierDetailLedgerPdf,
} = require("../controllers/supplierDetailLedgerPrintController");

const {
  getAgingReportHtml,
  generateAgingReportPdf,
} = require("../controllers/agingPrintController");

const {
  getReceivePaymentHtml,
  generateReceivePaymentPdf,
  previewReceivePaymentHtml,
  previewReceivePaymentPdf,
} = require("../controllers/receivePaymentPrintController");

const authMiddleware = require("../middleware/authMiddleware");
const { requirePermission } = require("../middleware/permissionMiddleware");
const { PERMISSIONS } = require("../utils/permissionList");
const quotationPrintController = require("../controllers/quotationPrintController");

router.get(
  "/quotation-html/:id",
  authMiddleware,
  requirePermission(PERMISSIONS.SALES.PRINT),
  quotationPrintController.getQuotationHtml,
);
router.get(
  "/quotation-pdf/:id",
  authMiddleware,
  requirePermission(PERMISSIONS.SALES.PRINT),
  quotationPrintController.generateQuotationPdf,
);

router.get("/sale/:id", authMiddleware, printController.getSaleInvoicePrint);

router.get(
  "/sale-return/:id",
  authMiddleware,
  printController.getSaleReturnPrint,
);

router.post("/sale-preview", authMiddleware, printController.salePreview);

router.post(
  "/sale-return-preview",
  authMiddleware,
  printController.saleReturnPreview,
);

router.post("/purchase-preview", authMiddleware, getPurchasePreviewHtml);

router.post("/sale-pdf", authMiddleware, printController.generateSalePdf);

router.post(
  "/sale-return-pdf",
  authMiddleware,
  printController.generateSaleReturnPdf,
);

router.post("/purchase-pdf", authMiddleware, generatePurchasePreviewPdf);

router.post("/sale-pdf", authMiddleware, printController.generateSalePdf);

router.get(
  "/sale-pdf/:id",
  authMiddleware,
  printController.generateSavedSalePdf,
);

router.get(
  "/sale-html/:id",
  authMiddleware,
  printController.getSaleInvoiceHtml,
);

router.get(
  "/sale-return-html/:id",
  authMiddleware,
  printController.getSaleReturnHtml,
);

router.get(
  "/sale-return-pdf/:id",
  authMiddleware,
  printController.generateSavedSaleReturnPdf,
);

router.get("/purchase-html/:id", authMiddleware, getPurchaseInvoiceHtml);

router.get("/purchase-pdf/:id", authMiddleware, generateSavedPurchasePdf);

router.get("/products/html", authMiddleware, getInventoryReportHtml);

router.get("/products/pdf", authMiddleware, generateInventoryReportPdf);

router.get(
  "/product-ledger/:productId/html",
  authMiddleware,
  getProductLedgerHtml,
);

router.get(
  "/product-ledger/:productId/pdf",
  authMiddleware,
  generateProductLedgerPdf,
);

router.post(
  "/preview-settings-html",
  authMiddleware,
  printController.generatePreviewSettingsHtml,
);

router.get(
  "/supplier-ledger/:supplierId/html",
  authMiddleware,
  getSupplierLedgerHtml,
);

router.get(
  "/supplier-ledger/:supplierId/pdf",
  authMiddleware,
  generateSupplierLedgerPdf,
);

router.get(
  "/supplier-detail-ledger/:supplierId/html",
  authMiddleware,
  getSupplierDetailLedgerHtml,
);

router.get(
  "/supplier-detail-ledger/:supplierId/pdf",
  authMiddleware,
  generateSupplierDetailLedgerPdf,
);

router.get("/aging-report/html", authMiddleware, require("../middleware/permissionMiddleware").requirePermission("reports.aging"), getAgingReportHtml);

router.get("/aging-report/pdf", authMiddleware, require("../middleware/permissionMiddleware").requirePermission("reports.aging"), generateAgingReportPdf);

router.get("/receive-payment/preview/html", previewReceivePaymentHtml);

router.get("/receive-payment/preview/pdf", previewReceivePaymentPdf);

router.get("/receive-payment/:id/html", authMiddleware, getReceivePaymentHtml);

router.get(
  "/receive-payment/:id/pdf",
  authMiddleware,
  generateReceivePaymentPdf,
);

module.exports = router;
