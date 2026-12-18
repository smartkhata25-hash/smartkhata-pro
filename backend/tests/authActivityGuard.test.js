const assert = require("node:assert/strict");
const { test } = require("node:test");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { isolatedMongo } = require("./isolatedReplica");
const User = require("../models/User");
const protect = require("../middleware/authMiddleware");

const binary = process.env.PURCHASE_TEST_MONGOD;
test("read-only requests skip the active-operation guard; changing requests keep it; blocked accounts stay refused", {
  skip: !binary && "Set PURCHASE_TEST_MONGOD to the bundled test executable",
}, async (t) => {
  await isolatedMongo(t, binary, "activity");
  const secret = process.env.JWT_SECRET = randomUUID();
  const make = (attrs = {}) => User.create({ name: "Activity fixture", email: `${randomUUID()}@example.test`, password: "x", ...attrs });
  const owner = await make();
  const staff = await make({ accountRole: "staff", businessOwnerId: owner._id });
  const blocked = await make({ adminBlocked: true });
  const deleting = await make({ deletionPending: true });
  const app = express();
  const active = async (id) => (await User.findById(id).select("+activeOperations").lean()).activeOperations?.length ?? 0;
  app.all("/probe", protect, async (req, res) => res.json({ owner: await active(owner._id), staff: await active(staff._id) }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = async (user, method) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/probe`, { method,
      headers: { Authorization: `Bearer ${jwt.sign({ id: String(user._id) }, secret)}` } });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const settle = async () => { for (let i = 0; i < 50 && (await active(owner._id) || await active(staff._id)); i++) await new Promise((r) => setTimeout(r, 20)); };

  // A read-only request neither writes nor holds a guard (owner and staff alike).
  for (const user of [owner, staff]) {
    const read = await call(user, "GET");
    assert.deepEqual([read.status, read.body], [200, { owner: 0, staff: 0 }]);
  }
  // A changing request holds the guard on the actor and the business owner while it runs, and releases it afterwards.
  const write = await call(staff, "POST");
  assert.deepEqual([write.status, write.body], [200, { owner: 1, staff: 1 }]);
  await settle();
  assert.equal(await active(owner._id), 0);
  assert.equal(await active(staff._id), 0);
  // Blocked and deleting accounts are refused for both kinds of request, as before.
  for (const user of [blocked, deleting]) for (const method of ["GET", "POST"]) assert.equal((await call(user, method)).status, 403);
  // A staff member of a blocked business is refused as well.
  await User.updateOne({ _id: owner._id }, { adminBlocked: true });
  assert.equal((await call(staff, "GET")).status, 403);
  assert.equal((await call(staff, "POST")).status, 403);
  await mongoose.disconnect();
});
