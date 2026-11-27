const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const Party = require("../models/Party");
const JournalEntry = require("../models/JournalEntry");
const { getPartyLedger } = require("../controllers/partyLedgerController");
const {
  TRAVEL_PARTY_OPENING_ORIGIN,
} = require("../services/travel/travelCounterpartyService");

test("Travel Party ledger resolves an opening-balance label without a ReferenceError", async () => {
  const originalPartyFindOne = Party.findOne;
  const originalJournalFind = JournalEntry.find;
  const userId = new mongoose.Types.ObjectId();
  const partyId = new mongoose.Types.ObjectId();
  const accountId = new mongoose.Types.ObjectId();

  Party.findOne = () => ({
    populate: async () => ({
      _id: partyId,
      name: "Opening Balance Party",
      phone: "",
      role: "both",
      isActive: true,
      isDeleted: false,
      account: { _id: accountId },
    }),
  });

  JournalEntry.find = (match) => {
    assert.equal(match.isDeleted, false);
    assert.deepEqual(match.isReversed, { $ne: true });
    assert.deepEqual(match.isReversal, { $ne: true });
    assert.ok(match.originModule.$in.includes(TRAVEL_PARTY_OPENING_ORIGIN));

    return {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      async lean() {
        return [
          {
            _id: new mongoose.Types.ObjectId(),
            date: new Date("2026-01-01T00:00:00.000Z"),
            time: "09:00",
            billNo: "OPEN-1",
            description: "Travel opening balance",
            sourceType: "travel_adjustment",
            originModule: TRAVEL_PARTY_OPENING_ORIGIN,
            moduleScope: "travel",
            lines: [{ account: accountId, type: "debit", amount: 1250 }],
          },
        ];
      },
    };
  };

  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return payload;
    },
  };

  try {
    await getPartyLedger(
      {
        user: { id: userId.toString() },
        params: { partyId: partyId.toString() },
        query: { moduleScope: "travel" },
      },
      response,
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.ledger.length, 1);
    assert.equal(response.body.ledger[0].sourceLabel, "Travel Opening Balance");
    assert.equal(response.body.closingBalance, 1250);
  } finally {
    Party.findOne = originalPartyFindOne;
    JournalEntry.find = originalJournalFind;
  }
});
