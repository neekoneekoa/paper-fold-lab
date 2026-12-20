const { app, BrowserWindow } = require('electron');
const path = require('node:path');
app.whenReady().then(() => {
  const window = new BrowserWindow({
    title: '* (未保存) - 纸折 · Paper Fold',
    icon: path.join(__dirname, 'dist/paperfold.png'), width: 1440, height: 900, minWidth: 980, minHeight: 650,
    backgroundColor: '#171c1b',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.setMenuBarVisibility(false);
  window.webContents.on('page-title-updated', event => event.preventDefault());
  window.loadFile(path.join(__dirname, 'dist/index.html'));
});
app.on('window-all-closed', () => app.quit());
