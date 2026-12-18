const express = require("express");

const router = express.Router();

const { protect } = require("../middleware/authMiddleware");
const { requirePartyLedgerAccess } = require("../middleware/partyLedgerAccess");

const {
  getPartyLedger,
  getPartyBalance,
} = require("../controllers/partyLedgerController");

const {
  getPartyDetailedLedgerJson,
} = require("../controllers/partyDetailLedgerPrintController");

router.use(protect);

// Same scope resolver and permissions as the Party ledger print routes.
router.use(requirePartyLedgerAccess);

router.get("/balance/:partyId", getPartyBalance);

router.get("/:partyId/detailed-ledger", getPartyDetailedLedgerJson);

router.get("/:partyId", getPartyLedger);

module.exports = router;
