const STATUS_CHANNEL = "smart-khata:runtime-status";
const APP_URL = "app://smart-khata/index.html";

function isRuntimeSender(event, window) {
  const contents = window?.webContents;
  return Boolean(contents && event.sender === contents && event.senderFrame &&
    event.senderFrame === contents.mainFrame && event.senderFrame.url.split("#", 1)[0] === APP_URL);
}

function registerRuntimeStatus(ipcMain, getWindow, getStatus) {
  ipcMain.handle(STATUS_CHANNEL, (event, ...args) => {
    if (args.length || !isRuntimeSender(event, getWindow())) {
      throw new Error("Unauthorized runtime status request.");
    }
    const { state, shellAvailable, keyProtected, lowSpace } = getStatus();
    return {
      state, shellAvailable, keyProtected, lowSpace,
      sensitiveDataAllowed: false, offlinePostingEnabled: false,
    };
  });
}

module.exports = { APP_URL, registerRuntimeStatus, isRuntimeSender };
