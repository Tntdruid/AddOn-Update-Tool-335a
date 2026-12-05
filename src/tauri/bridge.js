'use strict';

/**
 * Tauri shell: runs the shared backend inside the webview and exposes the same
 * `window.api` as Electron's preload, so the renderer (app.js) is unchanged.
 * Files go through Tauri's fs plugin (via the node:fs shim), HTTP through the
 * http plugin (no CORS limits), and a few native bits through Rust commands
 * (src-tauri/src/main.rs).
 */

const { invoke } = require('@tauri-apps/api/core');
const { appDataDir } = require('@tauri-apps/api/path');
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

async function start() {
  const backend = createBackend({
    version: APP_VERSION,
    dataDir: await appDataDir(),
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
    candidateDirs: async () => [await invoke('exe_dir')],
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
