const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

function transform(input, method) {
  if (process.platform !== "win32") throw new Error("Windows fixture recovery requires DPAPI.");
  const command = `Add-Type -AssemblyName System.Security; ` +
    `$inputBytes = [Convert]::FromBase64String([Console]::In.ReadToEnd()); ` +
    `$result = [System.Security.Cryptography.ProtectedData]::${method}($inputBytes, $null, ` +
    `[System.Security.Cryptography.DataProtectionScope]::CurrentUser); ` +
    `[Console]::Write([Convert]::ToBase64String($result))`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    windowsHide: true, input: input.toString("base64"), maxBuffer: 65536, timeout: 20000,
  });
  if (result.status !== 0 || !result.stdout?.length) throw new Error("DPAPI fixture recovery protection failed.");
  try { return Buffer.from(result.stdout.toString(), "base64"); }
  finally { result.stdout.fill(0); }
}

function recoveryFile(directory) {
  const root = fs.realpathSync(directory);
  if (path.dirname(root).toLowerCase() !== fs.realpathSync(os.tmpdir()).toLowerCase() ||
      !/^smartkhata-sync-test-[\w-]+$/.test(path.basename(root))) throw new Error("An isolated fixture directory is required.");
  return path.join(root, "fixture-recovery.dpapi");
}

function protectFixtureRecovery(directory, payload) {
  const bytes = Buffer.from(JSON.stringify(payload));
  try { fs.writeFileSync(recoveryFile(directory), transform(bytes, "Protect"), { flag: "wx", mode: 0o600, flush: true }); }
  finally { bytes.fill(0); }
}

function readFixtureRecovery(directory) {
  const file = recoveryFile(directory);
  if (!fs.lstatSync(file).isFile()) throw new Error("The protected recovery record is unavailable.");
  const bytes = transform(fs.readFileSync(file), "Unprotect");
  try { return JSON.parse(bytes); }
  finally { bytes.fill(0); }
}

module.exports = { protectFixtureRecovery, readFixtureRecovery };
