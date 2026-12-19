const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPrintLogoCache, publicAddress } = require("./printLogoCache");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const reply = (bytes, type = "image/png", ok = true) => ({ ok, headers: { get: () => type }, arrayBuffer: async () => bytes });

test("a logo is downloaded once, then served offline from the local copy", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "logo-cache-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let requests = 0;
  let online = true;
  const cache = createPrintLogoCache({ directory, isOnline: () => online, fetcher: async () => { requests += 1; return reply(png); } });
  const address = "https://files.example.com/logos/company.png";
  const first = await cache.logo(address);
  assert.match(first, /^data:image\/png;base64,/);
  online = false;
  assert.equal(await cache.logo(address), first);
  // A new process (fresh cache object) still finds the stored copy without any request.
  const reopened = createPrintLogoCache({ directory, isOnline: () => false, fetcher: async () => { throw new Error("offline"); } });
  assert.equal(await reopened.logo(address), first);
  assert.equal(requests, 1);
});

test("nothing is requested while offline, and a failed download is not retried at once", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "logo-cache-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let requests = 0;
  let now = 1000;
  let online = false;
  const cache = createPrintLogoCache({ directory, clock: () => now, isOnline: () => online,
    fetcher: async () => { requests += 1; throw new Error("down"); } });
  const address = "https://files.example.com/logos/other.png";
  assert.equal(await cache.logo(address), "");
  assert.equal(requests, 0);
  online = true;
  assert.equal(await cache.logo(address), "");
  assert.equal(await cache.logo(address), "");
  assert.equal(requests, 1);
  now += 11 * 60 * 1000;
  assert.equal(await cache.logo(address), "");
  assert.equal(requests, 2);
});

test("only small genuine images from public https addresses are kept", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "logo-cache-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const bad of ["http://files.example.com/a.png", "https://localhost/a.png", "https://127.0.0.1/a.png", "https://user:pw@files.example.com/a.png",
    "https://files.example.com:8443/a.png", "file:///C:/a.png", "not a url", 42]) assert.equal(publicAddress(bad), null);
  const cases = [[Buffer.from("<svg/>"), "image/svg+xml"], [Buffer.from("not an image"), "image/png"], [Buffer.alloc(200000, 1), "image/png"],
    [png, "text/html"]];
  for (const [index, [bytes, type]] of cases.entries()) {
    const cache = createPrintLogoCache({ directory, fetcher: async () => reply(bytes, type) });
    assert.equal(await cache.logo(`https://files.example.com/bad-${index}.png`), "");
  }
  assert.deepEqual(fs.existsSync(directory) ? fs.readdirSync(directory) : [], []);
  const rejectedStatus = createPrintLogoCache({ directory, fetcher: async () => reply(png, "image/png", false) });
  assert.equal(await rejectedStatus.logo("https://files.example.com/missing.png"), "");
});
