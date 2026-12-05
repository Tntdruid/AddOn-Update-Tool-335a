'use strict';

/**
 * The renderer's `api` object: method name -> backend channel.
 * Electron's preload exposes the same names (a test keeps them in sync);
 * the Tauri bridge builds `window.api` from this table.
 */
const API_CHANNELS = {
  settings: 'settings:get',
  saveSettings: 'settings:set',
  setToken: 'settings:token',
  pickWow: 'wow:pick',
  useWow: 'wow:use',
  overview: 'addons:overview',
  check: 'addons:check',
  update: 'addons:update',
  add: 'addons:add',
  remove: 'addons:remove',
  ignore: 'addons:ignore',
  backups: 'addons:backups',
  rollback: 'addons:rollback',
  branches: 'addons:branches',
  changeBranch: 'addons:changeBranch',
  changes: 'addons:changes',
  repair: 'addons:repair',
  checkAppUpdate: 'app:checkUpdate',
  skipVersion: 'app:skipVersion',
  installDep: 'addons:installDep',
  refreshCatalog: 'catalog:refresh',
  suggest: 'addons:suggest',
  importRead: 'import:read',
  importRun: 'import:run',
  launch: 'wow:launch',
  openFolder: 'shell:folder',
  openUrl: 'shell:url',
};

module.exports = { API_CHANNELS };
