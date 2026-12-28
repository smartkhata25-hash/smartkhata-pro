const test = require("node:test");
const assert = require("node:assert/strict");
const { readBookNumber, printReferences } = require("../services/billBook");
const { ledgerPayload } = require("../services/tradingLedgerTransport");
const { addLedgerDays } = require("../services/tradingLedgerDays");

test("off, omitted and legacy writes preserve the saved reference", () => {
  const invoice = { billNo: "1001", billBookNo: "00125" };
  Object.assign(invoice, readBookNumber({ user: {}, body: { billBookNo: "" } }));
  Object.assign(invoice, readBookNumber({ user: { billBookEnabled: true }, body: {} }));
  assert.deepEqual(invoice, { billNo: "1001", billBookNo: "00125" });
  const write = billBookNo => readBookNumber({ user: { billBookEnabled: true }, body: { billBookNo, billNo: "5" } });
  for (const ref of ["00125", "2026/125", "A-125"]) {
    Object.assign(invoice, write(" " + ref + " "));
    assert.deepEqual(invoice, { billNo: "1001", billBookNo: ref });
  }
  assert.equal(write("x".repeat(41)), null);
  assert.equal(write(125), null);
  assert.equal(write("<script>"), null);
  assert.deepEqual(write(" "), { billBookNo: undefined });
});

test("print number modes retain the original identifier and fall back safely", () => {
  const sale = { billNo: "42", billBookNo: "00125" };
  for (const mode of ["system", "both", "book"]) {
    assert.deepEqual(printReferences(sale, mode, false), {});
    assert.deepEqual(printReferences({billNo:"42"}, mode, true), {});
  }
  assert.deepEqual(printReferences(sale, "system", true), {});
  assert.equal(printReferences(sale, "both", true).bookOnly, false);
  assert.deepEqual(printReferences(sale, "book", true), {bookOnly:true,bookReference:"00125"});
  assert.deepEqual(printReferences({...sale,offlineNumberAllocation:true}, "book", true), {});
  assert.equal(sale.billNo, "42");
});

test("one tenant-filtered read, compact revision and print column", async t => {
  const Invoice = require("../models/Invoice");
  const id = "a".repeat(24);
  const rows = [{ invoiceId: id, sourceType: "sale_invoice", billNo:"32" }, { sourceType: "receive_payment" }];
  const find = t.mock.method(Invoice, "find", filter => {
    assert.equal(filter.createdBy, "owner");
    assert.deepEqual(filter._id.$in, [id]);
    return { select: () => ({ lean: async () => [{ _id: id, billBookNo:"00125" }] }) };
  });
  const req = { user: {id:"owner"}, query: {book:"1"} };
  const doc = { rows: [{}, {}] };
  await addLedgerDays(req,"customer",rows,doc);
  assert.equal(find.mock.callCount(),0);
  req.user.billBookEnabled = true;
  req.query.book = "0";
  await addLedgerDays(req,"party",rows,doc);
  assert.equal(find.mock.callCount(),0);
  req.query.book = "1";
  await addLedgerDays(req,"party",rows,doc);
  assert.equal(find.mock.callCount(),1);
  assert.equal(doc.showBook,true);
  assert.equal(doc.rows[1].billBookNo,undefined);
  const old = ledgerPayload(rows,"owner");
  rows[0].billBookNo = doc.rows[0].billBookNo;
  const next = ledgerPayload(rows,"owner",old.revision);
  assert.equal(next.rows[0][20],"00125");
  assert.notEqual(next.revision,old.revision);
  assert.deepEqual(ledgerPayload(rows,"owner",next.revision),{revision:next.revision});
});

test("only the authenticated Trading owner can change the flag", async t => {
  const User = require("../models/User");
  const router = require("../routes/printSettingRoutes");
  const route = router.stack.find(layer => layer.route?.path === "/sales/bill-book");
  const handle = route.route.stack.at(-1).handle;
  const write = t.mock.method(User, "updateOne", async () => ({ matchedCount: 1 }));
  const res = { sendStatus: status => status, json: data => { res.response = data; } };
  const user = { id: "tenantA", enabledModules: { trading: true }, accountRole: "staff" };
  const req = { user, body: { enabled: true, userId: "tenantB" } };
  assert.equal(await handle(req,res),403);
  user.accountRole = "owner";
  user.enabledModules.trading = false;
  assert.equal(await handle(req,res),403);
  assert.equal(write.mock.callCount(),0);
  user.enabledModules.trading = true;
  for (const enabled of [true,false,true]) {
    req.body.enabled = enabled;
    await handle(req,res);
    assert.deepEqual(res.response,{enabled});
    assert.equal(write.mock.calls.at(-1).arguments[0]._id,"tenantA");
  }
});

test("saved print template shows separate translated numbers without changing document identity", () => {
  const { buildSaleInvoicePrint } = require("../services/printBuilder");
  const html = require("../templates/saleInvoiceTemplate");
  const settings = { sales: { settings: {billNumberMode:"both"}, header:{},layout:{} } };
  const invoice = { billNo:"109", billBookNo:"00125", invoiceDate:new Date(),items:[],totalAmount:0 };
  const built = buildSaleInvoicePrint(invoice,settings,true);
  const english = html({...built, lang:"en"});
  const urdu = html({...built, lang:"ur"});
  assert.match(english, /Bill No:<\/strong> <bdi dir="ltr">00125/);
  assert.match(english, /Ref No:<\/strong> <bdi dir="ltr">109/);
  assert.match(urdu, /حوالہ نمبر:<\/strong> <bdi dir="ltr">109/);
  assert.equal(built.documentInfo.billNo,"109");
});

test("search includes duplicate references only when enabled, using authenticated tenant", async t => {
  const Invoice = require("../models/Invoice");
  const { searchInvoices } = require("../controllers/invoiceController");
  const matches = [{_id:"one",billNo:"101",billBookNo:"00125"},{_id:"two",billNo:"102",billBookNo:"00125"}];
  let filters;
  let fields;
  const query = {
    select(columns) { fields = columns; return this; },
    sort() { return this; },
    limit() { return this; },
    lean: async () => matches,
  };
  t.mock.method(Invoice,"find",where => { filters = where; return query; });
  const res = { json: value => value };
  const req = { user: { id:"tenantA" }, query:{ q:"billNo:00125", userId:"tenantB" } };
  await searchInvoices(req,res);
  assert.equal(filters.createdBy,"tenantA");
  assert.equal(filters.billNo,"00125");
  assert.doesNotMatch(fields,/billBookNo/);
  req.user.billBookEnabled = true;
  assert.deepEqual(await searchInvoices(req,res),matches);
  assert.equal(filters.createdBy,"tenantA");
  assert.deepEqual(filters.$or,[{billNo:"00125"},{billBookNo:"00125"}]);
  assert.match(fields,/billBookNo/);
});
