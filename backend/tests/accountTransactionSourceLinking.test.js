const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, file), "utf8");

test("account transaction serialization separates journal ID from authoritative source ID", () => {
  const source = read("../controllers/accountController.js");
  assert.match(source, /journalId: entry\._id/);
  assert.match(source, /entry\.referenceId \|\| entry\.invoiceId \|\| null/);
  assert.doesNotMatch(source, /entry\.referenceId \|\| entry\.invoiceId \|\| entry\._id/);
  assert.match(source, /paymentComponentId: entry\.paymentComponentId \|\| null/);
});

test("manual get and update APIs enforce requested module scope", () => {
  const source = read("../controllers/accountController.js");
  assert.match(source, /This transaction belongs to another business module/);
  assert.ok((source.match(/assertRequestedJournalScope\(req, journal\.moduleScope\)/g) || []).length >= 6);
});

test("Travel payment edit APIs return populated historical counterparties and accounts", () => {
  const source = read("../controllers/travel/travelPaymentController.js");
  assert.match(source, /populate\("customer"/);
  assert.match(source, /populate\("supplier"/);
  assert.match(source, /populate\("partyId"/);
  assert.match(source, /populate\("account"/);
});
