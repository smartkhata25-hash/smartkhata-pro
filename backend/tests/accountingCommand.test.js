const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const {
  versions, bindCommand, canonicalJson, hashPayload, createExecutionContext, requireRuleVersion,
  committedResult, failedResult, CommandError,
} = require("../services/accountingCommand");
const { catalogue, hasCapability, createOfflinePolicy } = require("../services/offlineCapabilities");
const { roundMoney } = require("../utils/money");
const fixtures = require("./purchaseParityFixtures");

const context = (overrides = {}) => createExecutionContext({
  tenantId: "owner-1", actorId: "staff-2", accountingDomainId: "financial",
  environment: "cloud", ...overrides,
});
const draft = (overrides = {}) => ({
  ...versions, ruleVersion: "purchase-v1", commandId: "cmd-1", documentId: "doc-1",
  idempotencyKey: "existing-purchase:key-1", module: "trading", type: "purchase.create",
  businessDate: "2028-02-29", payload: { grandTotal: "50.04" }, ...overrides,
});

test("binds a versioned command and accepts the Phase 1A request key format", () => {
  const input = draft({
    expectedVersions: [{ recordId: "supplier-1", version: 0 }], dependencies: ["cmd-0"],
    numberAllocation: { seriesId: "purchase", allocationId: "allocation-3", number: "00015" },
  });
  const command = bindCommand(input, context());
  assert.equal(command.commandId, "cmd-1");
  assert.equal(command.documentId, "doc-1");
  assert.equal(command.idempotencyKey, input.idempotencyKey);
  assert.equal(command.payloadHash, hashPayload(input.payload));
  assert.equal(command.numberAllocation.number, "00015");
  assert.equal(command.tenantId, "owner-1");
  assert.equal(command.actorId, "staff-2");
  assert.equal(command.accountingDomainId, "financial");
  assert.equal(command.clientDeviceId, null);
  assert.equal(command.authorityHolderId, null);
  input.expectedVersions[0].version = 9;
  assert.equal(command.expectedVersions[0].version, 0);
  assert.ok(Object.isFrozen(command.payload));
  assert.ok(Object.isFrozen(command.expectedVersions[0]));
});

test("rejects wire identity overrides and an untrusted serialized context", () => {
  for (const field of ["tenantId", "actorId", "clientDeviceId", "accountingDomainId",
    "authorityHolderId", "authorityEpoch", "environment", "mode"]) {
    assert.throws(() => bindCommand(draft({ [field]: "forged" }), context()), { code: "INVALID_COMMAND" });
  }
  assert.throws(() => bindCommand(draft(), { ...context() }), { code: "INVALID_CONTEXT" });
  assert.throws(() => context({ authorityEpoch: 2 }), { code: "INVALID_CONTEXT" });
  assert.throws(() => context({ mode: "offline", authorityHolderId: "host", authorityEpoch: 2 }),
    { code: "INVALID_CONTEXT" });
});

test("LAN context keeps actor, device and writer separate; permits multiple clients on one authority", () => {
  const host = {
    environment: "lan", mode: "offline", authorityHolderId: "lan-host", authorityEpoch: 9,
  };
  for (const clientDeviceId of ["desk-1", "phone-2"]) {
    const endpoint = context({ ...host, clientDeviceId });
    const command = bindCommand(draft({ localSequence: 1 }), endpoint);
    assert.equal(command.clientDeviceId, clientDeviceId);
    assert.equal(command.authorityHolderId, "lan-host");
    assert.equal(command.authorityEpoch, 9);
    assert.equal(command.actorId, "staff-2");
    assert.throws(() => bindCommand(draft(), endpoint), { code: "INVALID_COMMAND" });
  }
});

test("canonical hash uses ordered object keys, UTF-8 JSON and stable array order", () => {
  const original = { "2": "two", "10": "ten", total: "50.04", lines: [{ q: "0.675", p: "40.04" }] };
  const reordered = { total: "50.04", "10": "ten", lines: [{ p: "40.04", q: "0.675" }], "2": "two" };
  const encoded = '{"10":"ten","2":"two","lines":[{"p":"40.04","q":"0.675"}],"total":"50.04"}';
  const expected = "sha256:" + createHash("sha256").update(encoded, "utf8").digest("hex");
  assert.equal(canonicalJson(original), encoded);
  assert.equal(hashPayload(original), expected);
  assert.equal(hashPayload(reordered), expected);
  assert.notEqual(hashPayload([1, 2]), hashPayload([2, 1]));
  assert.notEqual(hashPayload({ x: "50.04" }), hashPayload({ x: 50.04 }));
  assert.throws(() => bindCommand(draft({ payloadHash: expected }), context()), { code: "PAYLOAD_HASH_MISMATCH" });
  assert.equal(bindCommand(draft({ payload: reordered, payloadHash: expected }), context()).payloadHash, expected);
});

test("hashing rejects unsupported types, non-finite values, sparse arrays and accessors", () => {
  const cyclic = {};
  cyclic.self = cyclic;
  for (const value of [undefined, NaN, Infinity, 2 ** 53, new Date(), [, 1], cyclic,
    { get unsafe() { assert.fail("accessor evaluated"); } }]) {
    assert.throws(() => hashPayload({ value }), { code: "INVALID_COMMAND" });
  }
});

test("unsupported versions, commands and invalid state references fail closed", () => {
  for (const version of [{ protocolVersion: 2 }, { schemaVersion: 0 }]) {
    assert.throws(() => bindCommand(draft(version), context()), { code: "UNSUPPORTED_VERSION" });
  }
  for (const operation of [{ module: "travel" }, { type: "unknown" }, { module: ["trading"] }]) {
    assert.throws(() => bindCommand(draft(operation), context()), { code: "UNSUPPORTED_OPERATION" });
  }
  for (const fields of [
    { businessDate: "2026-02-29" }, { localSequence: 0 }, { dependencies: ["cmd-1"] },
    { dependencies: ["cmd-0", "cmd-0"] }, { expectedVersions: [{ recordId: "x", version: -1 }] },
    { expectedVersions: [{ recordId: "x", version: 0 }, { recordId: "x", version: 1 }] },
    { numberAllocation: { seriesId: "purchase", number: "123" } },
  ]) assert.throws(() => bindCommand(draft(fields), context()), { code: "INVALID_COMMAND" });
  const command = bindCommand(draft(), context());
  assert.doesNotThrow(() => requireRuleVersion(command, new Set(["purchase-v1"])));
  assert.throws(() => requireRuleVersion(command, new Set(["purchase-v2"])), { code: "UNSUPPORTED_VERSION" });
});

test("catalogue covers all modules and tenant configuration never enables posting", () => {
  const operations = {
    trading: "purchase.create", travel: "booking.issue", weaving: "folding.post", installments: "collection.post",
  };
  assert.deepEqual(Object.keys(catalogue), Object.keys(operations));
  const defaults = createOfflinePolicy();
  for (const [module, operation] of Object.entries(operations)) {
    assert.ok(hasCapability(module, operation));
    assert.equal(defaults.assess(context(), module, operation).code, "OFFLINE_DISABLED");
  }
  const grant = { tenantId: "owner-1", module: "trading", operation: "purchase.create" };
  const configured = createOfflinePolicy({ enabled: true, grants: [null, grant] });
  grant.tenantId = "owner-2";
  assert.deepEqual(configured.assess(context(), "trading", "purchase.create"),
    { allowed: false, configured: true, code: "OFFLINE_NOT_READY" });
  assert.equal(configured.assess(context({ tenantId: "owner-2" }), "trading", "purchase.create").code, "OFFLINE_DISABLED");
  assert.equal(configured.assess(context(), "trading", "sale.create").code, "OFFLINE_DISABLED");
  assert.equal(configured.assess(context(), "trading", "invalid.create").code, "UNSUPPORTED_OPERATION");
  assert.equal(createOfflinePolicy({ enabled: "true", grants: [grant] })
    .assess(context({ tenantId: "owner-2" }), "trading", "purchase.create").code, "OFFLINE_DISABLED");
});

test("result distinguishes replay, rejection, retry and unknown commit", () => {
  const command = bindCommand(draft(), context());
  assert.deepEqual(committedResult(command, { totals: "50.04" }, { replayed: true }), {
    status: "replayed", commandId: "cmd-1", documentId: "doc-1", value: { totals: "50.04" },
  });
  assert.equal(committedResult(command, {}).status, "committed");
  for (const [code, status, retryable] of [
    ["RULE_VIOLATION", "rejected", false], ["RETRYABLE", "retryable", true],
    ["COMMIT_UNRESOLVED", "unresolved", true],
  ]) assert.deepEqual(failedResult(new CommandError(code, "test")), { code, status, retryable, message: "test" });
  assert.throws(() => failedResult(new Error("internal")));
});

test("purchase fixtures pin line rounding, gross/net and corrected discount accounting", () => {
  for (const fixture of fixtures) {
    for (const line of fixture.lines) {
      assert.equal(roundMoney(Number(line.quantity) * Number(line.price)).toFixed(2), line.total);
    }
    if (fixture.lines.length) {
      assert.equal(roundMoney(fixture.lines.reduce((sum, line) => sum + Number(line.total), 0)).toFixed(2), fixture.gross);
    }
    const effectiveDiscount = fixture.discountPercent
      ? roundMoney(Number(fixture.gross) * Number(fixture.discountPercent) / 100)
      : Number(fixture.discount);
    assert.equal(roundMoney(Number(fixture.gross) - effectiveDiscount).toFixed(2), fixture.net);
  }
  const discounted = fixtures.find(({ discount }) => Number(discount) > 0);
  assert.equal(discounted.net, "50.04");
  assert.equal(discounted.balances.SUP, "50.04");
});
