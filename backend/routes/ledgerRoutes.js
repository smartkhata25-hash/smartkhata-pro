const express = require("express");

const router = express.Router();

const {
  getCustomerLedger,
  getCustomerBalance,
} = require("../controllers/ledgerController");

const { protect } = require("../middleware/authMiddleware");

router.get("/balance/:accountId", protect, getCustomerBalance);

const checkTradingLedger = require("../middleware/permissionMiddleware").requirePermission("customers.view_ledger");
router.get("/:customerId", protect, (req, res, next) =>
  req.query.compact === "1" && !req.query.moduleScope ? checkTradingLedger(req, res, next) : next(),
  getCustomerLedger);

module.exports = router;
