const { app, BrowserWindow, shell } = require("electron");
const APP_URL = "https://mathieu1245.github.io/catalogue-bd/index.html";

function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    title: "Ma Collection",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true }
  });
  win.webContents.session.clearCache().finally(() => win.loadURL(APP_URL));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.includes("mathieu1245")) { shell.openExternal(url); return { action: "deny" }; }
    return { action: "allow" };
  });
}
app.whenReady().then(createWindow);
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
