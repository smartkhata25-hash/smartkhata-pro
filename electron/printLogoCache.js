// Company logo for offline documents. The logo is downloaded at most once per logo address (only while the computer is
// online), validated as a small PNG/JPEG/WebP image and kept as a data URL beside the other local files, so previews,
// printing and PDFs never request it again and keep working offline. Nothing is fetched while offline.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const types = { "image/png": (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  "image/jpeg": (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" };
const maximumBytes = 180000; // the print template accepts data URLs up to 250,000 characters
const retryAfter = 10 * 60 * 1000;

// Only public https addresses are fetched: no credentials, ports, local names or IP literals.
function publicAddress(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !url.hostname.includes(".") ||
        url.hostname.startsWith("[") || /^\d+(\.\d+){3}$/.test(url.hostname) || /(^|\.)(localhost|local|internal)$/i.test(url.hostname)) return null;
    return url.href;
  } catch { return null; }
}

function createPrintLogoCache({ directory, fetcher = globalThis.fetch, isOnline = () => true, clock = Date.now }) {
  const failed = new Map();
  return {
    async logo(address) {
      const href = publicAddress(address);
      if (!href) return "";
      const file = path.join(directory, createHash("sha256").update(href).digest("hex") + ".json");
      try {
        const cached = JSON.parse(fs.readFileSync(file, "utf8"));
        if (typeof cached.data === "string") return cached.data;
      } catch { /* not cached yet */ }
      if (!fetcher || !isOnline() || clock() - (failed.get(href) ?? -Infinity) < retryAfter) return "";
      try {
        const response = await fetcher(href, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(8000) });
        const type = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const bytes = Buffer.from(await response.arrayBuffer());
        if (!response.ok || !types[type] || !bytes.length || bytes.length > maximumBytes || !types[type](bytes)) throw new Error("Unusable logo.");
        const data = `data:${type};base64,${bytes.toString("base64")}`;
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ data }));
        return data;
      } catch {
        failed.set(href, clock());
        return "";
      }
    },
  };
}

module.exports = { createPrintLogoCache, publicAddress };
