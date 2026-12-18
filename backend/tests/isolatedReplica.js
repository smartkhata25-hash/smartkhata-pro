const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");

async function isolatedMongo(t, binary, label = "offline", { replicaName = `${label}Test`, authenticated = false, ...options } = {}) {
  assert.match(label, /^[a-z]+$/);
  const prefix = `smartkhata-${label}-test-`;
  assert.match(replicaName, /^[a-zA-Z]+$/);
  const replica = replicaName;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const keyFile = path.join(dir, "replica.key");
  if (authenticated) await fs.writeFile(keyFile, randomBytes(64).toString("base64"), { mode: 0o600 });
  const socket = net.createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  const mongod = spawn(binary, ["--dbpath", dir, "--port", String(port), "--bind_ip", "127.0.0.1", "--replSet", replica,
    "--logpath", path.join(dir, "mongod.log"), ...(authenticated ? ["--keyFile", keyFile] : [])], { windowsHide: true, stdio: "ignore" });
  const stopped = new Promise((resolve) => {
    mongod.once("error", resolve);
    mongod.once("close", (code) => resolve(new Error(`mongod stopped (${code}).`)));
  });
  let earlyExit;
  stopped.then((error) => { earlyExit = error; });
  t.after(async () => {
    await mongoose.disconnect();
    mongod.kill();
    await stopped;
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith(prefix));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const uri = `mongodb://127.0.0.1:${port}/smartkhata_${label}_test?directConnection=true`;
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 500 });
  const databaseName = `smartkhata_${label}_test`;
  let authenticatedUri;
  try {
    for (let attempt = 0;; attempt++) {
      if (earlyExit) throw earlyExit;
      try { await client.connect(); break; } catch (cause) { if (attempt === 40) throw cause; await delay(200); }
    }
    await client.db("admin").command({ replSetInitiate: { _id: replica, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
    for (let attempt = 0;; attempt++) {
      if ((await client.db("admin").command({ hello: 1 })).isWritablePrimary) break;
      if (attempt === 60) throw new Error("Test replica could not elect a primary.");
      await delay(200);
    }
    if (authenticated) {
      const adminPassword = randomBytes(18).toString("hex");
      await client.db("admin").command({ createUser: "syntheticFixtureAdmin", pwd: adminPassword, roles: ["root"] });
      const adminUri = uri.replace("mongodb://", `mongodb://syntheticFixtureAdmin:${adminPassword}@`) + "&authSource=admin";
      const admin = new mongoose.mongo.MongoClient(adminUri, { serverSelectionTimeoutMS: 3000 });
      try {
        await admin.connect();
        const password = randomBytes(18).toString("hex");
        await admin.db(databaseName).command({ createUser: "syntheticFixtureApp", pwd: password, roles: ["dbOwner"] });
        authenticatedUri = uri.replace("mongodb://", `mongodb://syntheticFixtureApp:${password}@`) + `&authSource=${databaseName}`;
      } finally { await admin.close(); }
    }
  } finally { await client.close(); }
  const replicaUri = (authenticatedUri ?? uri) + `&replicaSet=${replica}`;
  await mongoose.connect(replicaUri, { serverSelectionTimeoutMS: 3000, ...options });
  return replicaUri;
}

module.exports = { isolatedMongo };
