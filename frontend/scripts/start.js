const fs = require('fs');

// Match the real path used by CRA so ESLint resolves plugins with identical casing.
const directory = fs.realpathSync.native('.');
if (directory === process.cwd()) {
  require('react-scripts/scripts/start');
} else {
  // A fresh process also resets Node's cached module search paths.
  const { spawnSync } = require('child_process');
  const result = spawnSync(process.execPath, ['node_modules/react-scripts/scripts/start.js', ...process.argv.slice(2)], {
    cwd: directory,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
