const express = require("express");
const router = express.Router();

// 🔐 Auth Middleware
const { protect } = require("../middleware/authMiddleware");
const { requirePartyLedgerAccess } = require("../middleware/partyLedgerAccess");

// 📄 Customer Ledger Controllers
const {
  getCustomerLedgerHtml,
  generateCustomerLedgerPdf,
} = require("../controllers/ledgerPrintController");

// 📄 Customer Detail Ledger Controllers
const {
  getCustomerDetailLedgerHtml,
  generateCustomerDetailLedgerPdf,
} = require("../controllers/detailLedgerPrintController");

// 📄 Party Ledger Controllers
const {
  getPartyLedgerHtml,
  generatePartyLedgerPdf,
} = require("../controllers/partyLedgerPrintController");

// 📄 Party Detail Ledger Controllers
const {
  getPartyDetailLedgerHtml,
  generatePartyDetailLedgerPdf,
} = require("../controllers/partyDetailLedgerPrintController");

/* =========================================================
   CUSTOMER LEDGER PRINT ROUTES
========================================================= */

// 🔹 HTML Preview
const customerLedgerDays = require("../middleware/permissionMiddleware").requirePermission("customers.view_ledger");
function checkDaysAccess(req, res, next) {
  if (req.query.days === "1" && (!req.query.moduleScope || req.query.moduleScope === "trading")) {
    return customerLedgerDays(req, res, next);
  }
  return next();
}
router.get("/customer-ledger/:customerId/html", protect, checkDaysAccess, getCustomerLedgerHtml);

// 🔹 PDF Download
router.get(
  "/customer-ledger/:customerId/pdf",
  protect,
  checkDaysAccess,
  generateCustomerLedgerPdf,
);

/* =========================================================
   CUSTOMER DETAILED LEDGER PRINT ROUTES
========================================================= */

// 🔹 HTML Preview
router.get(
  "/customer-detail-ledger/:customerId/html",
  protect,
  getCustomerDetailLedgerHtml,
);

// 🔹 PDF Download
router.get(
  "/customer-detail-ledger/:customerId/pdf",
  protect,
  generateCustomerDetailLedgerPdf,
);

/* =========================================================
   PARTY LEDGER PRINT ROUTES
========================================================= */

// 🔹 HTML Preview
router.get("/party-ledger/:partyId/html", protect, requirePartyLedgerAccess, getPartyLedgerHtml);

// 🔹 PDF Download
router.get("/party-ledger/:partyId/pdf", protect, requirePartyLedgerAccess, generatePartyLedgerPdf);

/* =========================================================
   PARTY DETAILED LEDGER PRINT ROUTES
========================================================= */

// 🔹 HTML Preview
router.get(
  "/party-detail-ledger/:partyId/html",
  protect,
  requirePartyLedgerAccess,
  getPartyDetailLedgerHtml,
);

// 🔹 PDF Download
router.get(
  "/party-detail-ledger/:partyId/pdf",
  protect,
  requirePartyLedgerAccess,
  generatePartyDetailLedgerPdf,
);

module.exports = router;
