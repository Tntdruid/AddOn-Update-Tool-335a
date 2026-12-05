'use strict';

// Electron shell: windows, dialogs and IPC. The app logic lives in src/app/backend.js,
// shared with the Tauri build.

const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createBackend } = require('../app/backend');

// Read from package.json: app.getVersion() reports Electron's version when started via a custom entry.
const APP_VERSION = require('../../package.json').version;

let win;

function createHost() {
  return {
    version: APP_VERSION,
    dataDir: app.getPath('userData'),
    safeStorage,
    emitLog: (entry) => {
      if (win && !win.isDestroyed()) win.webContents.send('log', entry);
    },
    pickFile: async ({ title, filters }) => {
      const r = await dialog.showOpenDialog(win, { title, filters, properties: ['openFile'] });
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
    openPath: (p) => shell.openPath(p),
    openExternal: (url) => shell.openExternal(url),
    launch: async (exe, cwd) => {
      spawn(exe, [], { cwd, detached: true, stdio: 'ignore' }).unref();
    },
    candidateDirs: async () => [process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(process.execPath), process.cwd()],
    quit: () => app.quit(),
  };
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 820,
    minHeight: 520,
    backgroundColor: '#14161b',
    title: 'AddOn Update Tool 3.3.5a',
    autoHideMenuBar: true,
    ...(app.isPackaged ? {} : { icon: path.join(__dirname, '..', '..', 'build', 'icon.png') }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(async () => {
  const backend = createBackend(createHost());
  await backend.init();
  for (const channel of Object.keys(backend.handlers)) {
    ipcMain.handle(channel, (_e, ...args) => backend.invoke(channel, ...args));
  }
  await createWindow();
});

app.on('window-all-closed', () => app.quit());
