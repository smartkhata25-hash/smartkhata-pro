const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const express = require("express");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Notebook = require("../models/PersonalNotebook");
const routes = require("../routes/personalNotebookRoutes");
const { isolatedMongo } = require("./isolatedReplica");

const binary = process.env.SMARTKHATA_TEST_MONGOD;
const noteId = "1234567890abcdef1234567890abcdef";
const newOperation = () => randomBytes(16).toString("hex");

test("personal notebook isolates actors, acknowledges retries, and omits unchanged notes", { skip: !binary }, async (t) => {
  await isolatedMongo(t, binary, "notebook");
  const secret = randomBytes(32).toString("hex");
  process.env.JWT_SECRET = secret;
  const owner = await User.create({ name: "Test Owner", email: "owner@notebook.example", password: "fixture-password" });
  const staff = await User.create({ name: "Test Staff", email: "staff@notebook.example", password: "fixture-password", accountRole: "staff", staffStatus: "active", businessOwnerId: owner._id });
  const app = express();
  app.use(express.json());
  app.use("/api/personal-notebook", routes);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/personal-notebook`;
  async function request(path = "", { actor = owner, method = "GET", data, status = 200 } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: { ...(actor ? { authorization: "Bearer " + jwt.sign({ id: actor.id }, secret) } : {}), "content-type": "application/json" },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control"), /private, no-store/);
    return response.json();
  }
  await request("", { actor: null, status: 401 });
  assert.deepEqual(await request(), { version: 0, notes: [] });
  assert.equal(await Notebook.countDocuments(), 0);
  const initial = await request("/open", { method: "POST" });
  assert.deepEqual(initial.notes, []);
  assert.ok(initial.deviceKey);
  const path = "/" + noteId;
  const data = { operation: newOperation(), revision: 0, deleted: false, title: "Test note", text: "Private synthetic text" };
  const saved = await request(path, { method: "PUT", data });
  assert.equal(saved.version, 1);
  assert.equal((await request(path, { method: "PUT", data })).revision, 1);
  assert.deepEqual(await request("?version=1"), { version: 1 });
  assert.deepEqual(await request("", { actor: staff }), { version: 0, notes: [] });
  const staffNotebook = await request("/open", { actor: staff, method: "POST" });
  assert.notEqual(staffNotebook.deviceKey, initial.deviceKey);
  const collision = await request(path, { method: "PUT", data: { ...data, operation: newOperation() }, status: 409 });
  assert.equal(collision.current.text, data.text);
  const removed = await request(path, { method: "PUT", data: { deleted: true, revision: 1, operation: newOperation() } });
  assert.equal(removed.version, 2);
  const updated = await request("?version=1");
  assert.equal(updated.notes[0].deleted, true);
  assert.equal(updated.notes[0].text, "");
  assert.equal(updated.deviceKey, undefined);
});
