// Refuses sign-in and offline calls from an outdated Smart Khata Windows app (for example after an old installer
// was run over a newer one). Browsers and other clients are unaffected. Disabled unless SMARTKHATA_WINDOWS_MIN_VERSION is set.
// Electron's default user agent carries the app name (package name or product name) and version before Electron/<version>.
const appVersion = (userAgent) => /(?:smartkhata-desktop|Smart Khata[\w ]*?)\/(\d+)\.(\d+)\.(\d+)\b.*\bElectron\//i
  .exec(userAgent || "")?.slice(1).map(Number) ?? null;

const older = (version, minimum) => {
  for (let i = 0; i < 3; i += 1) if (version[i] !== minimum[i]) return version[i] < minimum[i];
  return false;
};

function requireCurrentWindowsApp(minimumText = process.env.SMARTKHATA_WINDOWS_MIN_VERSION) {
  const minimum = /^\d+\.\d+\.\d+$/.test(minimumText || "") ? minimumText.split(".").map(Number) : null;
  return (req, res, next) => {
    const version = minimum && appVersion(req.headers["user-agent"]);
    if (!version || !older(version, minimum)) return next();
    return res.status(426).json({ code: "WINDOWS_UPDATE_REQUIRED", minimumVersion: minimumText,
      message: `This Smart Khata Windows version is outdated. Install version ${minimumText} or newer from the website. Your saved offline data is kept.` });
  };
}

module.exports = { requireCurrentWindowsApp, appVersion, older };
