const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");

const archive = process.env.SMARTKHATA_SMOKE_ASAR;
const skip = process.platform !== "win32" || !archive ? "Requires the synthetic Windows verification archive" : false;

async function closeReceiverDuringSmoke(t, port) {
  const environment = { ...process.env, SMARTKHATA_SMOKE_API_PORT: String(port) };
  delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [path.join(__dirname, "runtimeSmoke.js")], {
    env: environment, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  const closed = once(child, "close");
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let diagnostics = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { diagnostics += chunk; });
  await once(child, "spawn");
  child.stdout.destroy();
  const [status, signal] = await closed;
  assert.equal(signal, null, diagnostics);
  assert.match(diagnostics, /output receiver closed \(EPIPE\)/);
  assert.doesNotMatch(diagnostics, /Uncaught Exception|JavaScript error occurred in the main process/);
  return { status, diagnostics };
}

test("Windows desktop smoke completes and exits cleanly after stdout receiver closes", { skip, timeout: 70000 }, async (t) => {
  const { status, diagnostics } = await closeReceiverDuringSmoke(t, 5000);
  assert.equal(status, 0, diagnostics);
  assert.match(diagnostics, /Desktop smoke: 3 passed, 0 failed/);
});

test("Windows desktop smoke reports a genuine runtime failure when stdout receiver closes", { skip, timeout: 70000 }, async (t) => {
  const occupied = http.createServer();
  occupied.listen(0, "localhost");
  t.after(() => occupied.close());
  await once(occupied, "listening");
  const { status, diagnostics } = await closeReceiverDuringSmoke(t, occupied.address().port);
  assert.equal(status, 1, diagnostics);
  assert.match(diagnostics, /EADDRINUSE/);
  assert.doesNotMatch(diagnostics, /Desktop smoke: 3 passed/);
});
