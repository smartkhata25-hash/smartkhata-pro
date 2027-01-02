const { sendLedger } = require("../services/tradingLedgerTransport");
const { atSnapshot, withCounterpartySnapshot } = require("../services/tradingLedgerVerification");
const mongoose = require("mongoose");
const Party = require("../models/Party");
const JournalEntry = require("../models/JournalEntry");
const {
  MODULE_SCOPES,
  applyModuleScopeFilter,
  getRequestedModuleScope,
  normalizeModuleScope,
} = require("../utils/moduleScope");
const {
  TRAVEL_PARTY_OPENING_ORIGIN,
} = require("../services/travel/travelCounterpartyService");
const {
  TRAVEL_PARTY_BALANCE_ORIGINS,
  getTravelPartyEffectiveJournalFilter,
} = require("../services/travel/travelAccountingMetricsService");
const {
  buildBusinessDateRange,
  startOfBusinessDay,
} = require("../utils/businessDate");

const {
  requirePartyLedgerScope: getLedgerModuleScope,
  applyPartyLedgerJournalScope,
} = require("../utils/partyLedgerScope");

const getPartyLedger = async (req, res) => {
  try {
    const userId = new mongoose.Types.ObjectId(req.user?.id || req.userId);
    const { partyId } = req.params;
    const moduleScope = getLedgerModuleScope(req.query);
    const compact = req.query.compact === "1" && moduleScope === MODULE_SCOPES.TRADING;
    const { startDate, endDate } = compact ? {} : req.query;

    if (!mongoose.Types.ObjectId.isValid(partyId)) {
      return res.status(400).json({ message: "Invalid party ID" });
    }

    const read = async (proof) => {
      const party = await atSnapshot(Party.findOne(
        applyModuleScopeFilter(
          {
            _id: partyId,
            userId,
            isDeleted: false,
          },
          moduleScope,
        ),
      ).populate("account"), proof);

      if (!party || !party.account) {
        return res.status(404).json({ message: "Party not found" });
      }

      const accountId = party.account._id || party.account;
      const accountObjectId = new mongoose.Types.ObjectId(accountId);

      const matchFilter = applyPartyLedgerJournalScope(
        {
          createdBy: userId,
          isDeleted: false,
          sourceType: { $ne: "reversal" },
          "lines.account": accountObjectId,
        },
        moduleScope,
      );

      const ledgerDateRange = buildBusinessDateRange({
        startDate,
        endDate,
      }).date;

      if (ledgerDateRange) {
        matchFilter.date = ledgerDateRange;
      }

      let openingBalance = 0;

      if (startDate) {
        const start = startOfBusinessDay(startDate);

        const result = await JournalEntry.aggregate([
          {
            $match: applyPartyLedgerJournalScope(
              {
                createdBy: userId,
                isDeleted: false,
                sourceType: { $ne: "reversal" },
                "lines.account": accountObjectId,
                date: { $lt: start },
              },
              moduleScope,
            ),
          },
          { $unwind: "$lines" },
          {
            $match: {
              "lines.account": accountObjectId,
            },
          },
          {
            $group: {
              _id: null,
              balance: {
                $sum: {
                  $cond: [
                    { $eq: ["$lines.type", "debit"] },
                    "$lines.amount",
                    { $multiply: ["$lines.amount", -1] },
                  ],
                },
              },
            },
          },
        ]);

        openingBalance = result[0]?.balance || 0;
      }

      const entries = await atSnapshot(JournalEntry.find(matchFilter)
        .select(
          "date time billNo description sourceType originModule moduleScope lines.account lines.amount lines.type lines.paymentType paymentType attachmentUrl attachmentType invoiceId invoiceModel isReversed isReversal referenceId partyId customerId supplierId",
        )
        .sort({ date: 1, time: 1, createdAt: 1, ...(moduleScope === MODULE_SCOPES.TRADING ? { _id: 1 } : {}) })
        .lean(), proof);

      let balance = openingBalance;
      let totalDebit = 0;
      let totalCredit = 0;

      const ledger = [];

      for (const entry of entries) {
        for (const line of entry.lines || []) {
          if (line.account?.toString() !== accountId.toString()) continue;

          const debit = line.type === "debit" ? Number(line.amount || 0) : 0;
          const credit = line.type === "credit" ? Number(line.amount || 0) : 0;

          balance += debit - credit;
          totalDebit += debit;
          totalCredit += credit;

          ledger.push({
            _id: entry._id,
            date: entry.date,
            time: entry.time || "",
            billNo: entry.billNo || "",
            description: entry.description || "",
            sourceType: entry.sourceType || "",
            originModule: entry.originModule || "",
            sourceLabel: getPartySourceLabel(entry),
            debit,
            credit,
            balance: Number(balance.toFixed(2)),
            runningBalance: Number(balance.toFixed(2)),
            paymentType: line.paymentType || entry.paymentType || "-",
            attachmentUrl: entry.attachmentUrl || "",
            attachmentType: entry.attachmentType || "",
            invoiceId: entry.invoiceId || null,
            invoiceModel: entry.invoiceModel || null,
            ...(entry.isReversed || entry.isReversal || (entry.moduleScope && entry.moduleScope !== "trading") ? { refundBlocked: true } : {}),
            referenceId: entry.referenceId || null,
            moduleScope: entry.moduleScope || moduleScope,
            partyId: entry.partyId || party._id,
            customerId: entry.customerId || null,
            supplierId: entry.supplierId || null,
          });
        }
      }

      if (compact) return await sendLedger(req, res, "party", ledger, proof);
      return res.json({
        partyId: party._id,
        partyName: party.name,
        partyPhone: party.phone || "",
        role: party.role,
        moduleScope,

        isActive: party.isActive,
        isDeleted: party.isDeleted,
        hiddenReason: party.hiddenReason || null,

        accountId,
        openingBalance: Number(openingBalance.toFixed(2)),
        totalDebit: Number(totalDebit.toFixed(2)),
        totalCredit: Number(totalCredit.toFixed(2)),
        closingBalance: Number(balance.toFixed(2)),
        ledger,
      });
    };
    return compact ? await withCounterpartySnapshot(req, res, "party", [Party], read) : await read();
  } catch (err) {
    console.error("❌ Party Ledger Error:", err);
    if (err.status) return res.status(err.status).json({ message: err.message });
    return res.status(500).json({
      message: "Party ledger fetch failed",
      error: err.message,
    });
  }
};

// SOURCE LABEL HELPER

const getPartySourceLabel = (entry) => {
  const type = entry.sourceType || "";

  if (type === "opening_balance") return "Opening Balance";
  if (entry.originModule === TRAVEL_PARTY_OPENING_ORIGIN) {
    return "Travel Opening Balance";
  }

  if (type === "sale_invoice") return "Sale Invoice";
  if (type === "opening_sale_invoice") return "Opening Sale Invoice";

  if (type === "refund_invoice") return "Sale Return";
  if (type === "opening_refund_invoice") return "Opening Balance";

  if (type === "purchase_invoice") return "Purchase Invoice";
  if (type === "opening_purchase_invoice") return "Opening Balance";

  if (type === "purchase_return") return "Purchase Return";
  if (type === "opening_purchase_return") return "Opening Balance";

  if (type === "receive_payment") return "Receive Payment";
  if (type === "travel_booking") return "Travel Invoice";
  if (type === "travel_vendor_cost") return "Travel Vendor Cost";
  if (type === "travel_refund") return "Travel Refund";
  if (type === "travel_vendor_return") return "Travel Vendor Return";
  if (type === "receive_payment_discount") return "Receive Payment Discount";

  if (type === "pay_bill") return "Pay Bill";
  if (type === "purchase_payment") return "Purchase Payment";
  if (type === "purchase_return_payment") return "Purchase Return Payment";

  if (type === "refund_payment") return "Refund Payment";
  if (type === "sale_discount") return "Sale Discount";
  if (type === "purchase_discount") return "Purchase Discount";

  if (type === "manual") return "Manual Entry";
  if (type === "adjustment") return "Adjustment";
  if (type === "expense") return "Expense";

  return type || "-";
};

const getPartyBalance = async (req, res) => {
  try {
    const userId = new mongoose.Types.ObjectId(req.user?.id || req.userId);
    const { partyId } = req.params;
    const moduleScope = getLedgerModuleScope(req.query);

    if (!mongoose.Types.ObjectId.isValid(partyId)) {
      return res.status(400).json({
        message: "Invalid party ID",
      });
    }

    const party = await Party.findOne(
      applyModuleScopeFilter(
        {
          _id: partyId,
          userId,
          isDeleted: false,
        },
        moduleScope,
      ),
    )
      .select("_id account")
      .lean();

    if (!party?.account) {
      return res.status(404).json({
        message: "Party not found",
      });
    }

    const accountObjectId = new mongoose.Types.ObjectId(party.account);

    const result = await JournalEntry.aggregate([
      {
        $match: {
          ...applyPartyLedgerJournalScope(
            {
              createdBy: userId,
              isDeleted: false,
              sourceType: { $ne: "reversal" },
              "lines.account": accountObjectId,
            },
            moduleScope,
          ),
        },
      },
      {
        $unwind: "$lines",
      },
      {
        $match: {
          "lines.account": accountObjectId,
        },
      },
      {
        $group: {
          _id: null,
          balance: {
            $sum: {
              $cond: [
                { $eq: ["$lines.type", "debit"] },
                "$lines.amount",
                { $multiply: ["$lines.amount", -1] },
              ],
            },
          },
        },
      },
    ]);

    const balance = Number(result[0]?.balance || 0);

    return res.json({
      partyId: party._id,
      accountId: party.account,
      moduleScope,
      balance,
    });
  } catch (err) {
    console.error("Party balance fetch error:", err);

    if (err.status) return res.status(err.status).json({ message: err.message });
    return res.status(500).json({
      message: "Failed to fetch party balance",
      error: err.message,
    });
  }
};

module.exports = {
  getPartyLedger,
  getPartyBalance,
};
