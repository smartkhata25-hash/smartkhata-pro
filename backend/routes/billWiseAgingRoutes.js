const express = require("express");

const {
  getCustomerBillWiseAging,
  getPartyBillWiseAging,
} = require("../controllers/billWiseAgingController");
const {
  generateCustomerBillWiseAgingPdf,
  generatePartyBillWiseAgingPdf,
  getCustomerBillWiseAgingHtml,
  getPartyBillWiseAgingHtml,
} = require("../controllers/billWiseAgingPrintController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();
const { requirePermission } = require("../middleware/permissionMiddleware");

router.get("/customer/:customerId", protect, requirePermission("customers.view_ledger"), getCustomerBillWiseAging);
router.get("/customer/:customerId/html", protect, requirePermission("customers.view_ledger"), getCustomerBillWiseAgingHtml);
router.get("/customer/:customerId/pdf", protect, requirePermission("customers.view_ledger"), generateCustomerBillWiseAgingPdf);

router.get("/party/:partyId", protect, requirePermission("parties.view_ledger"), getPartyBillWiseAging);
router.get("/party/:partyId/html", protect, requirePermission("parties.view_ledger"), getPartyBillWiseAgingHtml);
router.get("/party/:partyId/pdf", protect, requirePermission("parties.view_ledger"), generatePartyBillWiseAgingPdf);

module.exports = router;
