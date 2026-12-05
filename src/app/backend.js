'use strict';

/**
 * Everything the app does behind the UI, independent of the desktop shell.
 * The Tauri shell (src/tauri/bridge.js) creates a backend and plugs in a small
 * "host" for the native bits (dialogs, links, starting Wow.exe, tokens); tests use
 * a fake host.
 *
 * @typedef {object} Host
 * @property {string} version              app version
 * @property {string[]} settingsFiles      where settings may live, preferred first (next to the exe, then app data)
 * @property {string[]} [legacySettingsFiles] settings files of earlier versions, moved over on first run
 * @property {object} [secretStore]        async token store (Windows Credential Manager)
 * @property {(opts:{title:string, filters:Array<{name:string, extensions:string[]}>})=>Promise<string|null>} pickFile
 * @property {(path:string)=>Promise<any>} openPath
 * @property {(url:string)=>Promise<any>} openExternal
 * @property {(exe:string, cwd:string)=>Promise<any>} launch
 * @property {()=>Promise<string[]>} candidateDirs   folders that may contain Wow.exe (next to the app)
 * @property {()=>void} quit
 * @property {(entry:{message:string, level:string, time:number})=>void} emitLog
 * @property {typeof fetch} [fetch]        HTTP client; defaults to the global fetch
 */

const path = require('node:path');
const fs = require('node:fs/promises');
const { Settings, chooseSettingsFile } = require('./settings');
const { Updater, wowDirFrom } = require('../core/updater');
const { parseConfigEntries, configRawUrl } = require('../core/state');
const { HttpClient } = require('../core/http');
const { loadCatalog } = require('../core/catalog');
const { checkAppUpdate } = require('../core/appupdate');
const bundledCatalog = require('../catalog/addons.json');

const REPO_URL = 'https://github.com/Tntdruid/AddOn-Update-Tool-335a';

async function isWowDir(dir) {
  try {
    const files = await fs.readdir(dir);
    const hasExe = files.some((f) => f.toLowerCase() === 'wow.exe');
    const hasInterface = files.some((f) => f.toLowerCase() === 'interface' || f.toLowerCase() === 'data');
    return hasExe && hasInterface;
  } catch {
    return false;
  }
}

/** @param {Host} host */
function createBackend(host) {
  let settings;
  let updater = null;
  let catalog = { entries: [], source: 'none' };
  let catalogLoad = null;

  const log = (message, level = 'info') => host.emitLog({ message, level, time: Date.now() });
  // HTTP goes through the host's fetch when it has one (Tauri: the http plugin, which
  // has no CORS limits). The global fetch must stay untouched under Tauri: its IPC uses it.
  const doFetch = (...args) => (host.fetch || globalThis.fetch)(...args);

  /** Load the addon catalog once (remote copy if newer, else the bundled one). */
  function ensureCatalog(force = false) {
    if (!catalogLoad || force) {
      const client = new HttpClient({ fetch: doFetch, tokens: settings.tokens() });
      catalogLoad = loadCatalog(client, bundledCatalog).then((c) => {
        catalog = c;
        if (updater) updater.setCatalog(c.entries);
        return c;
      });
    }
    return catalogLoad;
  }

  async function getUpdater() {
    const dir = settings.data.wowPath;
    if (!dir) throw new Error('Choose your WoW 3.3.5a folder first');
    await ensureCatalog();
    if (updater && updater.wowDir === dir) return updater;
    const http = new HttpClient({ fetch: doFetch, tokens: settings.tokens() });
    updater = await new Updater(dir, { http, log, catalog: catalog.entries }).load();
    return updater;
  }

  async function useWow(dir) {
    dir = wowDirFrom(dir);
    if (!(await isWowDir(dir))) throw new Error('That folder does not contain Wow.exe and an Interface/Data folder');
    await fs.mkdir(path.join(dir, 'Interface', 'AddOns'), { recursive: true });
    settings.data.wowPath = dir;
    settings.data.recentWowPaths = [dir, ...(settings.data.recentWowPaths || []).filter((p) => p !== dir)].slice(0, 5);
    await settings.save();
    updater = null;
    return settings.view();
  }

  /** Look for Wow.exe next to the app (the original tool lived in the WoW folder). */
  async function detectWowDir() {
    for (const c of (await host.candidateDirs()).filter(Boolean)) if (await isWowDir(c)) return c;
    return null;
  }

  const handlers = {
    'settings:get': async () => ({ ...settings.view(), version: host.version, repoUrl: REPO_URL }),
    'settings:set': async (patch) => {
      for (const k of ['autoCheck', 'closeOnLaunch', 'checkAppUpdates']) if (k in patch) settings.data[k] = Boolean(patch[k]);
      await settings.save();
      return settings.view();
    },
    'settings:token': async (tokenHost, token) => {
      await settings.setToken(tokenHost, String(token || '').trim());
      await settings.save();
      updater = null;
      return settings.view();
    },
    'wow:pick': async () => {
      const file = await host.pickFile({ title: 'Select Wow.exe (3.3.5a)', filters: [{ name: 'Wow.exe', extensions: ['exe'] }] });
      return file ? useWow(file) : null;
    },
    'wow:use': useWow,
    'wow:launch': async () => {
      const dir = settings.data.wowPath;
      const exe = (await fs.readdir(dir)).find((f) => f.toLowerCase() === 'wow.exe');
      if (!exe) throw new Error('Wow.exe was not found in the WoW folder');
      await host.launch(path.join(dir, exe), dir);
      log('Starting World of Warcraft…');
      if (settings.data.closeOnLaunch) setTimeout(() => host.quit(), 1500);
      return true;
    },

    'addons:overview': async () => (await getUpdater()).overview(),
    'addons:check': async () => {
      const u = await getUpdater();
      log('Checking for updates…');
      const r = await u.checkAll();
      const failed = r.filter((x) => !x.ok);
      log(failed.length ? `Check finished, ${failed.length} failed` : 'Check finished', failed.length ? 'warn' : 'info');
      return r;
    },
    'addons:update': async (ids) => {
      const u = await getUpdater();
      const r = await u.update(ids || null);
      for (const x of r) {
        if (x.ok) log(`Updated ${x.id}`);
        else log(`${x.id}: ${x.error}`, 'error');
        for (const w of x.warnings) log(w, 'warn');
      }
      return r;
    },
    'addons:add': async (url, opts) => {
      const u = await getUpdater();
      const r = await u.add(url, opts || {});
      log(`Installed ${r.installed.join(', ')} from ${r.addon.id} (${r.addon.branch})`);
      for (const w of r.warnings) log(w, 'warn');
      return r;
    },
    'addons:remove': async (id, opts) => (await getUpdater()).remove(id, opts),
    'addons:ignore': async (id, v) => (await getUpdater()).setIgnored(id, v),
    'addons:backups': async (id) => (await getUpdater()).backups(id),
    'addons:rollback': async (id, backupId) => {
      const r = await (await getUpdater()).rollback(id, backupId);
      log(`Restored ${r.restored.join(', ')}`);
      return r;
    },
    'addons:branches': async (id) => (await getUpdater()).branches(id),
    'addons:changes': async (id) => (await getUpdater()).changes(id),
    // App updates: ask GitHub Releases whether a newer version of this app exists.
    'app:checkUpdate': async (manual) => {
      if (!manual && settings.data.checkAppUpdates === false) return null;
      const r = await checkAppUpdate(new HttpClient({ fetch: doFetch, tokens: settings.tokens() }), host.version);
      const skipped = !manual && r.available && settings.data.skipVersion === r.latest;
      if (r.available) log(`AddOn Update Tool v${r.latest} is available (you have v${host.version})`);
      else if (manual) log(`AddOn Update Tool v${host.version} is the latest version`);
      return { ...r, skipped };
    },
    'app:skipVersion': async (version) => {
      settings.data.skipVersion = version ? String(version) : null;
      await settings.save();
      return settings.view();
    },
    'addons:repair': async () => {
      const u = await getUpdater();
      return u.repair((done, total, r) => {
        if (r.error) log(`Could not check ${r.id}: ${r.error}`, 'warn');
        else if (!r.repaired) log(`[${done}/${total}] ${r.id} is complete`);
      });
    },
    'addons:installDep': async (name) => {
      const r = await (await getUpdater()).installDependency(name);
      log(`Installed dependency ${name}`);
      return r;
    },
    'catalog:refresh': async () => {
      const c = await ensureCatalog(true);
      log(`Catalog: ${c.entries.length} addons (${c.source})`);
      return { count: c.entries.length, source: c.source };
    },
    'addons:changeBranch': async (id, b) => (await getUpdater()).changeBranch(id, b),
    'addons:suggest': async (folder, title, hints) => (await getUpdater()).suggest(folder, title, hints),
    // Step 1: read a config (file dialog, or an https URL) and preview its entries.
    'import:read': async (url) => {
      let text;
      let label;
      if (url) {
        const res = await doFetch(configRawUrl(url), { headers: { 'User-Agent': 'AddonUpdateTool-335a' } });
        if (!res.ok) throw new Error(`Could not download the config (HTTP ${res.status})`);
        text = await res.text();
        if (text.length > 1024 * 1024) throw new Error('That file is too large to be a config');
        label = url;
      } else {
        const file = await host.pickFile({
          title: 'Import config (AddOns-Update-Tool format)',
          filters: [{ name: 'Config', extensions: ['yaml', 'yml', 'json', 'txt'] }],
        });
        if (!file) return null;
        text = await fs.readFile(file, 'utf8');
        label = path.basename(file);
      }
      const entries = parseConfigEntries(text);
      if (!entries.length) throw new Error('No repository URLs found in that file');
      return { label, entries: (await getUpdater()).importPreview(entries) };
    },
    // Step 2: install the chosen entries, reporting progress to the log.
    'import:run': async (entries) => {
      const u = await getUpdater();
      return u.importMany(entries, (done, total, r) => {
        log(`[${done}/${total}] ${r.ok ? `Installed ${r.id}` : `${r.url}: ${r.error}`}`, r.ok ? 'info' : 'warn');
      });
    },
    'shell:folder': async (which) => {
      const dir = settings.data.wowPath;
      const target = which === 'backups' ? path.join(dir, 'Interface', 'AddOns.backups') : path.join(dir, 'Interface', 'AddOns');
      await fs.mkdir(target, { recursive: true });
      return host.openPath(target);
    },
    'shell:url': async (url) => {
      if (!/^https:\/\//i.test(url)) throw new Error('Only https links can be opened');
      return host.openExternal(url);
    },
  };

  /** Call a handler the way the renderer expects: {ok, value} or {ok:false, error}. */
  async function invoke(channel, ...args) {
    const fn = handlers[channel];
    if (!fn) return { ok: false, error: `Unknown channel ${channel}` };
    try {
      return { ok: true, value: await fn(...args) };
    } catch (err) {
      log(err.message, 'error');
      return { ok: false, error: err.message };
    }
  }

  async function init() {
    const { file, existed } = await chooseSettingsFile(host.settingsFiles);
    settings = await new Settings(file, host.secretStore).load();
    if (!existed) {
      const moved = await settings.migrateFrom(host.legacySettingsFiles || []);
      if (moved) {
        log(`Moved your settings from ${moved.from}`);
        if (moved.lostTokens.length) {
          log(`Saved tokens for ${moved.lostTokens.join(', ')} couldn't be moved from the previous version. Please save them again under Settings.`, 'warn');
        }
      }
    }
    if (!settings.data.wowPath) {
      const found = await detectWowDir();
      if (found) await useWow(found).catch(() => {});
    }
  }

  return { init, invoke, handlers, log, get settings() { return settings; } };
}

module.exports = { createBackend, isWowDir, REPO_URL };
