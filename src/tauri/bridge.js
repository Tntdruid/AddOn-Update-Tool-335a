'use strict';

/**
 * Tauri shell: runs the backend inside the webview and exposes it as
 * `window.api` for the renderer (app.js).
 * Files go through Tauri's fs plugin (via the node:fs shim), HTTP through the
 * http plugin (no CORS limits), and a few native bits through Rust commands
 * (src-tauri/src/main.rs).
 */

const { invoke } = require('@tauri-apps/api/core');
const { appDataDir, dataDir } = require('@tauri-apps/api/path');
const path = require('node:path'); // the Windows path shim in the bundle
const { open } = require('@tauri-apps/plugin-dialog');
const { openUrl, openPath } = require('@tauri-apps/plugin-opener');
const { fetch: tauriFetch } = require('@tauri-apps/plugin-http');

const { createBackend } = require('../app/backend');
const { API_CHANNELS } = require('../app/channels');
const APP_VERSION = require('../../package.json').version;

const listeners = [];

const secretStore = {
  get: (host) => invoke('secret_get', { host }),
  set: (host, token) => invoke('secret_set', { host, token }),
  delete: (host) => invoke('secret_delete', { host }),
};

/** Name of the settings file next to the exe (portable: the folder carries the settings). */
const PORTABLE_SETTINGS = 'AddonUpdateTool.settings.json';
/** The Electron versions (up to 0.5.x) kept settings here, under the product name. */
const ELECTRON_DIR = 'AddOn Update Tool 3.3.5a';

async function start() {
  const exeDir = await invoke('exe_dir');
  const appData = await appDataDir();
  const backend = createBackend({
    version: APP_VERSION,
    // Next to the exe when that folder is writable, else in %APPDATA%.
    settingsFiles: [...(exeDir ? [path.join(exeDir, PORTABLE_SETTINGS)] : []), path.join(appData, 'settings.json')],
    // Earlier versions: the Tauri preview (app data) and the Electron app.
    legacySettingsFiles: [path.join(appData, 'settings.json'), path.join(await dataDir(), ELECTRON_DIR, 'settings.json')],
    secretStore,
    // HTTP via Rust (no CORS limits). Passed explicitly: overriding the global fetch
    // would break Tauri's own IPC, which uses it on Windows.
    fetch: tauriFetch,
    emitLog: (entry) => listeners.forEach((fn) => fn(entry)),
    pickFile: async ({ title, filters }) => {
      const r = await open({ title, filters, multiple: false, directory: false });
      return typeof r === 'string' ? r : null;
    },
    openPath: (p) => openPath(p),
    openExternal: (url) => openUrl(url),
    launch: (exe, cwd) => invoke('launch_wow', { exe, cwd }),
    candidateDirs: async () => [exeDir],
    quit: () => invoke('quit_app'),
  });
  await backend.init();
  return backend;
}

const ready = start();
ready.catch((err) => listeners.forEach((fn) => fn({ message: `Startup failed: ${err && err.message ? err.message : err}`, level: 'error', time: Date.now() })));

const api = {};
for (const [name, channel] of Object.entries(API_CHANNELS)) {
  api[name] = async (...args) => {
    try {
      return await (await ready).invoke(channel, ...args);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  };
}
api.onLog = (fn) => listeners.push(fn);
window.api = api;
