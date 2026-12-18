// Trading Parties isolation on a real isolated MongoDB replica: tenant boundaries, staff permissions, module scope,
// the canonical writer and the offline snapshot. Synthetic records only (SMARTKHATA_TEST_MONGOD points at a local mongod).
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const User = require("../models/User");
const Account = require("../models/Account");
const Party = require("../models/Party");
const Journal = require("../models/JournalEntry");
const { createTradingMongoPosting } = require("../services/tradingMongoPosting");
const { tradingOfflineSnapshot } = require("../services/tradingOfflineSnapshot");
const { expectedVersions } = require("../services/tradingProvisionalEffects");
const { operations, provisionalCommand } = require("../services/tradingProvisionalProtocol");
const { effectiveReadPolicy } = require("../services/offlineReadPolicy");

test("Trading Parties stay inside their business, module and permissions", { timeout: 300000 }, async (t) => {
  await isolatedMongo(t, process.env.SMARTKHATA_TEST_MONGOD || path.resolve(__dirname, "../../resources/mongodb/mongod.exe"), "authority",
    { replicaName: "smartkhataOfflineUat", authenticated: true });
  const password = randomBytes(18).toString("hex");
  const hash = await bcrypt.hash(password, 4);
  const person = (email, extra) => User.create({ name: "Fixture", fullName: "Fixture", email, password: hash, cnic: "0000000000000",
    address: "Synthetic fixture", mobile: "03000000000", businessName: "Fixture", businessType: "Retail", currency: "PKR", ...extra });
  const ownerA = await person("parties-a@example.test");
  const ownerB = await person("parties-b@example.test");
  const staff = (email, permissions) => person(email, { accountRole: "staff", businessOwnerId: ownerA._id, staffStatus: "active", permissions });
  await staff("staff-none@example.test", ["sales.view"]);
  await staff("staff-view@example.test", ["parties.view"]);
  await staff("staff-ledger@example.test", ["parties.view", "parties.view_ledger"]);
  const account = (owner, name, extra) => Account.create({ userId: owner._id, name, code: "FX-" + randomBytes(4).toString("hex"),
    type: "Asset", normalBalance: "debit", category: "party", moduleScope: "trading", ...extra });
  const cashA = await account(ownerA, "Cash A", { category: "cash" });
  const party = async (owner, name, extra = {}) => Party.create({ userId: owner._id, name, role: "both",
    account: (await account(owner, "Party: " + name, extra.moduleScope === "travel" ? { moduleScope: "travel" } : {}))._id, ...extra });
  const partyA = await party(ownerA, "A Trading Party");
  const travelA = await party(ownerA, "A Travel Party", { moduleScope: "travel" });
  const partyB = await party(ownerB, "B Trading Party");
  const journal = (owner, target, type, amount, extra = {}) => Journal.create({ createdBy: owner._id, date: new Date(Date.now() - 3600000),
    billNo: "FX-" + amount, sourceType: "receive_payment", moduleScope: "trading", isDeleted: false, partyId: target._id, ...extra,
    lines: [{ account: target.account, type, amount }, { account: cashA._id, type: type === "debit" ? "credit" : "debit", amount }] });
  // Party A: debit 50 (sale on credit), credit 20 (receipt) -> balance +30. Party B has its own 999 that must never appear.
  await journal(ownerA, partyA, "debit", 50, { sourceType: "sale_invoice" });
  await journal(ownerA, partyA, "credit", 20);
  await journal(ownerB, partyB, "debit", 999, { sourceType: "sale_invoice" });
  await journal(ownerA, travelA, "credit", 77, { moduleScope: "travel", originModule: "travel" });

  Object.assign(process.env, { JWT_SECRET: randomBytes(36).toString("hex"), RESEND_API_KEY: "re_isolated_fixture" });
  const server = require("../app").listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  t.after(() => require("../services/pdfService").closeBrowser());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = async (route, token, method = "GET", body) => {
    const reply = await fetch(origin + route, { method, signal: AbortSignal.timeout(45000), headers: { "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
    return { status: reply.status, body: await reply.json().catch(() => null) };
  };
  const login = async (email) => {
    const reply = await call("/api/auth/login", null, "POST", { email, password });
    assert.equal(reply.status, 200, `login ${email}: ${JSON.stringify(reply.body)}`);
    return reply.body.token;
  };
  const [a, b, none, viewOnly, ledger] = await Promise.all(["parties-a", "parties-b", "staff-none", "staff-view", "staff-ledger"]
    .map((name) => login(name + "@example.test")));
  const list = (reply) => JSON.stringify(reply.body);

  // Owner A sees and reads its own Trading Party (control).
  const ownList = await call("/api/parties", a);
  assert.equal(ownList.status, 200);
  assert.ok(list(ownList).includes(String(partyA._id)) && !list(ownList).includes(String(partyB._id)));
  assert.equal((await call(`/api/party-ledger/${partyA._id}`, a)).status, 200);

  // Business B cannot list, open or read the ledger or balance of A's Party.
  const other = await call("/api/parties", b);
  assert.equal(other.status, 200);
  assert.ok(!list(other).includes(String(partyA._id)) && list(other).includes(String(partyB._id)));
  // Every Party ledger view: JSON, balance, detailed JSON, and the HTML/PDF print routes of both ledgers.
  const views = (id, query = "") => [`/api/party-ledger/${id}${query}`, `/api/party-ledger/balance/${id}${query}`,
    `/api/party-ledger/${id}/detailed-ledger${query}`, `/api/print/party-ledger/${id}/html${query}`,
    `/api/print/party-ledger/${id}/pdf${query}`, `/api/print/party-detail-ledger/${id}/html${query}`,
    `/api/print/party-detail-ledger/${id}/pdf${query}`];
  const statusOf = async (route, token) => (await call(route, token)).status;
  assert.equal((await call(`/api/parties/${partyA._id}`, b)).status, 404);
  for (const route of views(partyA._id)) {
    const reply = await call(route, b);
    assert.equal(reply.status, 404, `${route} for business B answered ${reply.status}`);
    assert.ok(!list(reply).includes("A Trading Party"), `${route} leaked A's party to business B`);
  }
  // A Trading view never resolves a Travel-only Party (all seven views), and a malformed id is a 400.
  for (const route of views(travelA._id)) assert.equal(await statusOf(route, a), 404, route);
  for (const route of views("not-an-id")) assert.equal(await statusOf(route, a), 400, route);  // B cannot edit or delete A's Party either.
  assert.ok([403, 404].includes((await call(`/api/parties/${partyA._id}`, b, "PUT", { name: "Taken" })).status));
  assert.ok([403, 404].includes((await call(`/api/parties/${partyA._id}`, b, "DELETE")).status));
  assert.equal((await Party.findById(partyA._id).lean()).name, "A Trading Party");

  // Restricted staff of A: no parties.view -> no list; view without view_ledger -> no ledger or balance; with both -> allowed.
  assert.equal((await call("/api/parties", none)).status, 403);
  for (const token of [none, viewOnly]) {
    for (const route of views(partyA._id)) assert.equal(await statusOf(route, token), 403, route);
    // "all" is not a Party ledger scope: refused as invalid (400) before any data or permission is considered.
    for (const route of views(partyA._id, "?moduleScope=all")) assert.equal(await statusOf(route, token), 400, route);
  }
  // Owner and ledger staff can open all seven views of their own Party (PDF included).
  for (const token of [a, ledger]) {
    for (const route of views(partyA._id)) assert.equal(await statusOf(route, token), 200, route);
  }
  const pdf = await fetch(origin + `/api/print/party-ledger/${partyA._id}/pdf`, { headers: { Authorization: `Bearer ${ledger}` } });
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  // Unsupported scopes cannot reach another module's data with the Trading permission.
  for (const scope of ["weaving", "installments", "shared"]) {
    for (const route of views(partyA._id, `?moduleScope=${scope}`)) assert.equal(await statusOf(route, a), 400, route);
  }
  // Travel scope needs the Travel permission, and the combined scope needs both.
  for (const query of ["?moduleScope=travel", "?forTravel=true", "?moduleScope=both"]) {
    for (const route of views(travelA._id, query)) assert.equal(await statusOf(route, ledger), 403, route);
  }  assert.equal((await call("/api/parties", viewOnly)).status, 200);
  assert.ok([403, 404].includes((await call(`/api/parties/${partyA._id}`, viewOnly, "PUT", { name: "Changed" })).status));

  // Shared Party with Trading and Travel entries: each module's ledger shows only its own entries, opening and
  // running balances included, and staff of one module can never read the other module's entries.
  const modules = { enabledModules: { trading: true, travel: true } };
  const ownerC = await person("parties-c@example.test", modules);
  const staffC = (email, permissions) => person(email, { ...modules, accountRole: "staff", businessOwnerId: ownerC._id, staffStatus: "active", permissions });
  await staffC("staff-trading@example.test", ["parties.view", "parties.view_ledger"]);
  await staffC("staff-travel@example.test", ["travel.parties.view"]);
  await staffC("staff-both@example.test", ["parties.view", "parties.view_ledger", "travel.parties.view"]);
  const cashC = await account(ownerC, "Cash C", { category: "cash" });
  const shared = await Party.create({ userId: ownerC._id, name: "C Shared Party", role: "both", moduleScope: "both",
    account: (await account(ownerC, "Party: C Shared"))._id });
  const day = 86400000;
  const entry = (type, amount, ageDays, extra = {}) => Journal.create({ createdBy: ownerC._id, date: new Date(Date.now() - ageDays * day),
    billNo: "SH-" + amount, sourceType: "receive_payment", moduleScope: "trading", isDeleted: false, partyId: shared._id, ...extra,
    lines: [{ account: shared.account, type, amount }, { account: cashC._id, type: type === "debit" ? "credit" : "debit", amount }] });
  const travelEntry = { moduleScope: "travel", sourceType: "travel_booking", originModule: "travel_invoice" };
  await entry("debit", 7, 10, { sourceType: "sale_invoice" });            // Trading, before the period
  await entry("debit", 1000, 10, travelEntry);                            // Travel, before the period
  await entry("debit", 40, 2, { sourceType: "sale_invoice" });            // Trading
  await entry("credit", 15, 1);                                           // Trading receipt
  await entry("debit", 300, 2, travelEntry);                              // Travel invoice
  await entry("credit", 120, 1, { moduleScope: "travel", sourceType: "receive_payment", originModule: "travel_receive_payment" });
  const [c, cTrading, cTravel, cBoth] = await Promise.all(["parties-c", "staff-trading", "staff-travel", "staff-both"]
    .map((name) => login(name + "@example.test")));
  const startDate = new Date(Date.now() - 5 * day).toISOString().slice(0, 10);
  const expected = { trading: { opening: 7, debit: 40, credit: 15, closing: 32 }, travel: { opening: 1000, debit: 300, credit: 120, closing: 1180 } };
  const travelAmounts = /\b(?:1,?000|1,?180|1,?300|300|120)(?:\.00)?\b/;
  for (const [scope, query, tokens] of [["trading", "", [c, cTrading, cBoth]], ["travel", "&moduleScope=travel", [c, cTravel, cBoth]],
    ["travel", "&forTravel=true", [cTravel]]]) {
    const want = expected[scope];
    for (const token of tokens) {
      for (const route of [`/api/party-ledger/${shared._id}?startDate=${startDate}${query}`, `/api/party-ledger/${shared._id}/detailed-ledger?startDate=${startDate}${query}`]) {
        const { status, body } = await call(route, token);
        assert.equal(status, 200, route);
        assert.deepEqual([body.openingBalance, body.totalDebit, body.totalCredit, body.closingBalance],
          [want.opening, want.debit, want.credit, want.closing], `${scope} totals ${route}`);
        const running = body.ledger.map((row) => row.runningBalance ?? row.balance);
        assert.deepEqual(running, [want.opening + want.debit, want.closing], `${scope} running ${route}`);
      }
      const balance = await call(`/api/party-ledger/balance/${shared._id}?x=1${query}`, token);
      assert.equal(balance.status, 200);
      assert.equal(balance.body.balance, scope === "trading" ? 32 : 1180, `${scope} balance`);
    }
    for (const kind of ["party-ledger", "party-detail-ledger"]) {
      const html = await fetch(`${origin}/api/print/${kind}/${shared._id}/html?startDate=${startDate}${query}`, { headers: { Authorization: `Bearer ${tokens[0]}` } });
      assert.equal(html.status, 200, kind);
      const page = await html.text();
      if (scope === "trading") assert.ok(!travelAmounts.test(page.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ")), `${kind} HTML shows Travel amounts in Trading`);
      else assert.ok(/1,?180/.test(page), `${kind} HTML missing Travel closing`);
      const pdfReply = await fetch(`${origin}/api/print/${kind}/${shared._id}/pdf?startDate=${startDate}${query}`, { headers: { Authorization: `Bearer ${tokens[0]}` } });
      assert.equal(pdfReply.status, 200, `${kind} PDF`);
      assert.equal(pdfReply.headers.get("content-type"), "application/pdf");
      assert.ok((await pdfReply.arrayBuffer()).byteLength > 1000);
    }
  }
  // Trading-only staff cannot reach Travel entries by any parameter, Travel-only staff cannot reach Trading ones,
  // and invalid explicit scopes are refused instead of silently becoming Trading.
  for (const query of ["?moduleScope=travel", "?forTravel=true", "?travel=true", "?scope=travel", "?module=travel", "?moduleScope=both"]) {
    for (const route of views(shared._id, query)) assert.equal(await statusOf(route, cTrading), 403, `trading staff ${route}`);
  }
  for (const query of ["", "?moduleScope=trading", "?scope=trading", "?moduleScope=both"]) {
    for (const route of views(shared._id, query)) assert.equal(await statusOf(route, cTravel), 403, `travel staff ${route}`);
  }
  for (const query of ["?moduleScope=all", "?moduleScope=nonsense", "?scope=all", "?module=xyz", "?moduleScope=weaving", "?moduleScope=",
    "?moduleScope=travel&moduleScope=trading"]) {
    for (const token of [c, cTrading, cTravel, cBoth]) {
      for (const route of views(shared._id, query)) {
        const status = await statusOf(route, token);
        // An empty value is the legitimate default (Trading); everything else explicit and unsupported is a 400.
        if (query === "?moduleScope=") assert.equal(status, token === cTravel ? 403 : 200, `${query} ${route}`);
        else assert.equal(status, 400, `${query} ${route}`);
      }
    }
  }
  // The combined scope keeps its existing standard-ledger meaning for users holding both permissions (Travel-origin
  // journals stay excluded from it), and it is never available with only one of the two permissions.
  for (const token of [c, cBoth]) {
    for (const route of views(shared._id, "?moduleScope=both")) assert.equal(await statusOf(route, token), 200, `both ${route}`);
    const both = await call(`/api/party-ledger/${shared._id}/detailed-ledger?moduleScope=both`, token);
    assert.equal(both.body.closingBalance, 32);
  }

  // Canonical writer: a receipt for a Party is posted only for its own business and only for a Trading Party.
  const posting = createTradingMongoPosting();
  const receipt = (tenant, target) => {
    const who = { tenantId: String(tenant._id), actorId: String(tenant._id), deviceId: String(new mongoose.Types.ObjectId()),
      installationId: "0f0e0d0c-0b0a-4908-8706-050403020100", generation: 1, clientDeviceId: String(new mongoose.Types.ObjectId()),
      batchId: "1f0e0d0c-0b0a-4908-8706-050403020100", epoch: 1 };
    const current = { parties: [{ id: String(target._id), kind: "party", role: "both", account: String(target.account) }],
      accounts: { [String(cashA._id)]: { id: String(cashA._id), version: 0 }, [String(target.account)]: { id: String(target.account), version: 0 } },
      products: {}, system: {}, lockedPeriods: [], originals: [] };
    const base = { commandId: "2f0e0d0c-0b0a-4908-8706-050403020100", documentId: String(new mongoose.Types.ObjectId()),
      businessDate: new Date().toISOString().slice(0, 10), type: "receipt.create", module: "trading", protocolVersion: 1, schemaVersion: 1,
      idempotencyKey: "2f0e0d0c-0b0a-4908-8706-050403020100", ruleVersion: operations["receipt.create"], localSequence: 1,
      payload: { partyId: String(target._id), entries: [{ accountId: String(cashA._id), amount: 5, tender: "cash" }] } };
    return provisionalCommand({ ...base, expectedVersions: expectedVersions(base, current) }, who, 1);
  };
  const attempt = async (tenant, target) => {
    const session = await mongoose.startSession();
    try {
      let effects;
      await session.withTransaction(async () => {
        effects = await posting.calculate({ command: receipt(tenant, target), number: "RCV-FX", session,
          who: { tenantId: String(tenant._id), actorId: String(tenant._id), mayPostTrading: true, allows: () => true } });
      });
      return effects;
    } finally { await session.endSession(); }
  };
  const allowed = await attempt(ownerA, partyA);
  assert.ok(JSON.stringify(allowed).includes(String(partyA.account)), "control receipt posts to A's own Party account");
  await assert.rejects(attempt(ownerB, partyA), { code: "FINANCIAL_STATE_UNAVAILABLE" });
  await assert.rejects(attempt(ownerA, travelA), { code: "FINANCIAL_STATE_UNAVAILABLE" });
  await assert.rejects(attempt(ownerA, partyB), { code: "FINANCIAL_STATE_UNAVAILABLE" });

  // Offline snapshot: Party data only with the Party features, only A's Trading Parties, debit minus credit.
  const snapshot = async (tenant, scope) => {
    const session = await mongoose.startSession();
    try {
      let value;
      await session.withTransaction(async () => { value = await tradingOfflineSnapshot(String(tenant._id), scope, Date.now(), session); });
      return value;
    } finally { await session.endSession(); }
  };
  const bare = JSON.stringify((await snapshot(ownerA, ["catalog", "stock", "receivables", "payables", "customers", "suppliers"])).projections);
  assert.ok(!bare.includes("A Trading Party") && !/"party(?:Balances|Ledger|Contacts)"|"parties"/.test(bare));
  const full = (await snapshot(ownerA, ["parties", "partyContacts", "partyLedger", "partyBalances", "receipts", "receivables", "payables"])).projections;
  const text = JSON.stringify(full);
  assert.ok(!text.includes("B Trading Party") && !text.includes("A Travel Party") && !text.includes("999") && !text.includes(":77"));
  assert.deepEqual(full.partyBalances.map(({ name, role, balance }) => ({ name, role, balance })),
    [{ name: "A Trading Party", role: "both", balance: 30 }]);
  assert.equal(full.partyLedger[0].rows.length, 2);
  assert.ok(full.receipts.some(({ name, amount }) => name === "A Trading Party" && amount === 20));
  // Parties never enter customers' receivables or suppliers' payables (no double count).
  assert.ok(!JSON.stringify(full.receivables ?? []).includes("A Trading Party") && !JSON.stringify(full.payables ?? []).includes("A Trading Party"));

  // Policy: a staff member without parties.view_ledger is never granted Party ledgers or balances on a device.
  const device = { status: "approved", features: ["parties", "partyLedger", "partyBalances"], platform: "windows", days: 7, generation: 1 };
  const grant = (permissions) => JSON.stringify(effectiveReadPolicy({ accountRole: "staff", enabledModules: { trading: true }, permissions }, device));
  assert.ok(!/partyLedger|partyBalances/.test(grant(["parties.view"])) && /parties/.test(grant(["parties.view"])));
  assert.ok(/partyLedger/.test(grant(["parties.view", "parties.view_ledger"])));
  assert.ok(!/part/.test(grant(["sales.view"])));
});
