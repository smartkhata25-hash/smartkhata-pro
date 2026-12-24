const test = require("node:test");
const assert = require("node:assert/strict");
const { gzipSync, gunzipSync } = require("node:zlib");
const { sendLedger, sendCompact } = require("../services/tradingLedgerTransport");
const { allocateTradingAging } = require("../services/tradingAgingAllocation");

function fixture(i) {
  return {
    _id: i.toString(16).padStart(24, "0"), date: new Date(Date.UTC(2025, 0, 1 + Math.floor(i / 12))),
    time: "10:00", billNo: "SI-" + i, description: "Sale invoice " + i, sourceType: "sale_invoice",
    originModule: "sale_invoice", sourceLabel: "Sale Invoice", debit: 200 + i % 300, credit: 0,
    paymentType: "cash", attachmentUrl: "", attachmentType: "", invoiceId: (100000 + i).toString(16).padStart(24, "0"),
    invoiceModel: "Invoice", moduleScope: "trading", referenceId: (100000 + i).toString(16).padStart(24, "0"),
  };
}

const req = { user: { id: "business" }, actorId: "staff", headers: { authorization: "test" },
  query: {}, acceptsEncodings: () => "gzip" };
const response = () => ({
  set(name, value) { this[name] = value; return this; },
  vary() {}, type() { return this; },
  send(body) {
    const text = this["Content-Encoding"] === "gzip" ? gunzipSync(body).toString() : body;
    assert.equal(this["Cache-Control"], "private, no-store");
    return { raw: Buffer.byteLength(text), bytes: Buffer.byteLength(body), data: JSON.parse(text) };
  },
});

for (const count of [20, 3000]) {
  test("revision transport for " + count + " rows", async () => {
    let balance = 0;
    const ledger = Array.from({ length: count }, (_, index) => {
      const row = fixture(index);
      balance += row.debit;
      return { ...row, balance, runningBalance: balance };
    });
    const legacy = JSON.stringify({ customerId: "fixture", customerName: "Customer", openingBalance: 0, ledger });
    const send = (rows, revision, actorId = req.actorId) => sendLedger({ ...req, actorId, query: { revision } },
      response(), "customer", { _id: "fixture", account: "account" }, rows);
    const initial = await send(ledger);
    const { revision, rows } = initial.data;
    assert.equal(rows.length, count);
    const same = await send(ledger, revision);
    assert.deepEqual(same.data, { revision });
    assert.equal((await send(ledger, revision, "other")).data.rows.length, count);
    const appended = await send([...ledger, fixture(count)], revision);
    assert.equal(appended.data.rows.length, 1);
    assert.equal(appended.data.prefix, count);
    const edit = ledger.slice();
    edit[1] = { ...edit[1], debit: 999 };
    const edited = await send(edit, revision);
    assert.equal(edited.data.rows.length, 1);
    assert.equal(edited.data.suffix, count - 2);
    const deleted = await send(ledger.slice(1), revision);
    assert.deepEqual(deleted.data.rows, []);
    assert.equal(deleted.data.suffix, count - 1);
    const moved = await send([...ledger.slice(1), ledger[0]], revision);
    assert.notEqual(moved.data.revision, revision);
    const dates = ledger.map(row => [row._id, row.date.toISOString().slice(0, 10)]);
    const ages = await sendCompact(req, response(), { revision, dates, asOfDate: "2026-12-24" });
    const sizes = ({ raw, bytes }) => [raw, bytes];
    console.log({ count, legacy: [Buffer.byteLength(legacy), gzipSync(legacy, { level: 4 }).length],
      initial: sizes(initial), same: sizes(same), append: sizes(appended), edit: sizes(edited),
      deletion: sizes(deleted), days: sizes(ages) });
  });
}

test("Days use the allocator for partial bills and recorded opening dates and exclude other debits", async t => {
  const asOfDate = "2026-12-24";
  const entries = [365, 200, 114, 100, 0].map((days, index) => ({
    _id: String(index), date: new Date(Date.parse(asOfDate) - days * 86400000), net: 100,
    sourceType: index ? "sale_invoice" : "opening_balance",
  }));
  entries.push({ _id: "receipt", date: asOfDate, net: -50, sourceType: "receive_payment" },
    { _id: "other", date: asOfDate, net: 50, sourceType: "manual" });
  const data = allocateTradingAging({ entries, asOfDate });
  const aging = require("../services/billWiseAgingService");
  const allocation = t.mock.method(aging, "getBillWiseReceivableAging", async () => data);
  const { outstandingDates, addLedgerDays } = require("../services/tradingLedgerDays");
  assert.equal(outstandingDates(data).length, 5);
  for (const type of ["party", "customer"]) {
    const ledger = entries.map(entry => ({ ...entry, debit: Math.max(0, entry.net), credit: Math.max(0, -entry.net) }));
    const build = require("../services/" + (type === "party" ? "partyLedgerPrintBuilder" : "ledgerPrintBuilder"));
    const template = require("../templates/" + type + "LedgerTemplate");
    const built = build({ ledger, customerName: "Customer", partyName: "Party", header: {} });
    const request = { user: { id: "owner" }, params: { [type + "Id"]: "entity" }, query: { endDate: asOfDate } };
    const before = allocation.mock.callCount();
    await addLedgerDays(request, type, ledger, built);
    assert.equal(allocation.mock.callCount(), before);
    assert.doesNotMatch(template({ ...built, lang: "en" }), />Days</);
    request.query.days = "1";
    await addLedgerDays(request, type, ledger, built);
    assert.equal(allocation.mock.callCount(), before + 1);
    assert.deepEqual(built.rows.map(row => row.days), [365, 200, 114, 100, 0, undefined, undefined]);
    for (const size of ["A4", "A5"]) {
      for (const lang of ["ur", "en"]) {
        const html = template({ ...built, lang }, size);
        assert.ok(html.includes(lang === "ur" ? "\u062f\u0646" : "Days"));
        assert.ok(html.includes('dir="ltr">0</td>'));
        assert.equal((html.match(/<td dir="ltr">/g) || []).length, entries.length);
      }
    }
  }
});
