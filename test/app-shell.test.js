'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { API_CHANNELS } = require('../src/app/channels');
const { createBackend } = require('../src/app/backend');
const { makeWow } = require('./helpers');

test('the renderer only calls API methods the bridge provides', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  const used = new Set([...app.matchAll(/\bapi\.(\w+)/g)].map((m) => m[1]));
  const missing = [...used].filter((n) => !(n in API_CHANNELS) && n !== 'onLog');
  assert.deepEqual(missing, []);
});

test('every API channel has a backend handler', () => {
  const b = createBackend({ version: '0.0.0', settingsFiles: [path.join(os.tmpdir(), 'x.json')], emitLog: () => {} });
  for (const channel of Object.values(API_CHANNELS)) assert.equal(typeof b.handlers[channel], 'function', channel);
});

/** A host that records what the backend asks the shell to do. */
async function host(extra = {}) {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'aut-host-'));
  const calls = [];
  const logs = [];
  return {
    calls,
    logs,
    host: {
      version: '9.9.9',
      dataDir,
      settingsFiles: [path.join(dataDir, 'app', 'AddonUpdateTool.settings.json'), path.join(dataDir, 'roaming', 'settings.json')],
      emitLog: (e) => logs.push(e),
      pickFile: async (o) => (calls.push(['pickFile', o.title]), extra.picked || null),
      openPath: async (p) => calls.push(['openPath', p]),
      openExternal: async (u) => calls.push(['openExternal', u]),
      launch: async (exe, cwd) => calls.push(['launch', exe, cwd]),
      candidateDirs: async () => extra.candidates || [],
      quit: () => calls.push(['quit']),
      ...extra.host,
    },
  };
}

test('backend: finds a WoW folder next to the app, launches Wow.exe, guards links', async () => {
  const wow = await makeWow();
  const h = await host({ candidates: [os.tmpdir(), wow] });
  const b = createBackend(h.host);
  await b.init();
  const s = await b.invoke('settings:get');
  assert.equal(s.ok, true);
  assert.equal(s.value.wowPath, wow);
  assert.equal(s.value.version, '9.9.9');
  assert.equal((await b.invoke('wow:launch')).ok, true);
  assert.deepEqual(h.calls.find((c) => c[0] === 'launch').slice(1), [path.join(wow, 'Wow.exe'), wow]);
  const bad = await b.invoke('shell:url', 'file:///C:/Windows');
  assert.equal(bad.ok, false);
  assert.match(bad.error, /https/);
  assert.equal(h.logs.at(-1).level, 'error');
  await b.invoke('shell:folder', 'backups');
  assert.deepEqual(h.calls.at(-1), ['openPath', path.join(wow, 'Interface', 'AddOns.backups')]);
  assert.deepEqual(await b.invoke('nope:nope'), { ok: false, error: 'Unknown channel nope:nope' });
});

test('backend: tokens go to the secret store when there is one, never to the settings file', async () => {
  const store = new Map();
  const secretStore = { get: async (k) => store.get(k) || null, set: async (k, v) => void store.set(k, v), delete: async (k) => void store.delete(k) };
  const h = await host({ host: { secretStore } });
  const b = createBackend(h.host);
  await b.init();
  await b.invoke('settings:token', 'github.com', 'ghp_secret');
  const file = await fsp.readFile(h.host.settingsFiles[0], 'utf8');
  assert.doesNotMatch(file, /ghp_secret/);
  assert.equal(store.get('github.com'), 'ghp_secret');
  // A fresh start reads it back from the store.
  const b2 = createBackend(h.host);
  await b2.init();
  assert.deepEqual(b2.settings.tokens(), { 'github.com': 'ghp_secret' });
  assert.deepEqual((await b2.invoke('settings:get')).value.tokenHosts, ['github.com']);
  await b2.invoke('settings:token', 'github.com', '');
  assert.equal(store.has('github.com'), false);
});

test('the Tauri bridge never replaces the global fetch (regression: Tauri IPC uses it and deadlocked)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'tauri', 'bridge.js'), 'utf8');
  assert.doesNotMatch(src, /(globalThis|window|self)\.fetch\s*=/);
  assert.match(src, /fetch: tauriFetch/);
});

test('backend sends HTTP through the host fetch when the host has one', async () => {
  const seen = [];
  const h = await host({
    host: {
      fetch: async (url) => {
        seen.push(String(url));
        return { ok: true, status: 200, headers: { get: () => null }, text: async () => 'https://github.com/o/r : main\n', json: async () => ({ addons: [] }) };
      },
    },
  });
  const wow = await makeWow();
  const b = createBackend(h.host);
  await b.init();
  await b.invoke('wow:use', wow);
  const r = await b.invoke('import:read', 'https://example.com/config.yaml');
  assert.equal(r.ok, true, r.error);
  assert.ok(seen.includes('https://example.com/config.yaml'));
  assert.ok(seen.some((u) => u.includes('raw.githubusercontent.com')), 'catalog fetched through the host too');
});

/* ---------- where settings live (portable) ---------- */

const { chooseSettingsFile } = require('../src/app/settings');

test('settings live next to the app when that folder is writable, else in the fallback', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'aut-loc-'));
  const exeFile = path.join(root, 'app', 'AddonUpdateTool.settings.json');
  const roaming = path.join(root, 'roaming', 'settings.json');
  assert.deepEqual(await chooseSettingsFile([exeFile, roaming]), { file: exeFile, existed: false });
  // An existing fallback file doesn't win over a writable app folder (settings move next to the exe).
  await fsp.mkdir(path.dirname(roaming), { recursive: true });
  await fsp.writeFile(roaming, '{}');
  assert.deepEqual(await chooseSettingsFile([exeFile, roaming]), { file: exeFile, existed: false });
  // Not writable (a path under a file can't be created): use the fallback.
  const blocked = path.join(roaming, 'cannot', 'AddonUpdateTool.settings.json');
  assert.deepEqual(await chooseSettingsFile([blocked, roaming]), { file: roaming, existed: true });
});

test('first start moves settings from the Electron version, and says which tokens must be saved again', async () => {
  const h = await host();
  const electron = path.join(h.host.dataDir, 'electron', 'settings.json');
  await fsp.mkdir(path.dirname(electron), { recursive: true });
  const wow = await makeWow();
  await fsp.writeFile(electron, JSON.stringify({ wowPath: wow, recentWowPaths: [wow], autoCheck: false, closeOnLaunch: true, tokens: { 'github.com': { enc: 'AAAA' } } }));
  h.host.legacySettingsFiles = [path.join(h.host.dataDir, 'missing.json'), electron];
  const b = createBackend(h.host);
  await b.init();
  const s = (await b.invoke('settings:get')).value;
  assert.equal(s.wowPath, wow);
  assert.equal(s.autoCheck, false);
  assert.equal(s.closeOnLaunch, true);
  assert.deepEqual(s.tokenHosts, []); // the encrypted token couldn't come along
  assert.equal(s.settingsFile, h.host.settingsFiles[0]);
  assert.ok(fs.existsSync(h.host.settingsFiles[0]));
  assert.match(h.logs.map((l) => l.message).join('\n'), /Moved your settings from .*electron/);
  assert.match(h.logs.find((l) => l.level === 'warn').message, /github\.com.*save them again/);
  // Second start: the new file exists, nothing is moved again.
  const logs2 = [];
  const b2 = createBackend({ ...h.host, emitLog: (e) => logs2.push(e) });
  await b2.init();
  assert.equal(logs2.length, 0);
});

test('tokens already in Credential Manager come along from the Tauri preview', async () => {
  const store = new Map([['github.com', 'ghp_x']]);
  const secretStore = { get: async (k) => store.get(k) || null, set: async (k, v) => void store.set(k, v), delete: async (k) => void store.delete(k) };
  const h = await host({ host: { secretStore } });
  const preview = path.join(h.host.dataDir, 'preview', 'settings.json');
  await fsp.mkdir(path.dirname(preview), { recursive: true });
  await fsp.writeFile(preview, JSON.stringify({ tokens: { 'github.com': { store: true } }, checkAppUpdates: false }));
  h.host.legacySettingsFiles = [preview];
  const b = createBackend(h.host);
  await b.init();
  assert.deepEqual(b.settings.tokens(), { 'github.com': 'ghp_x' });
  assert.equal((await b.invoke('settings:get')).value.checkAppUpdates, false);
  assert.equal(h.logs.filter((l) => l.level === 'warn').length, 0);
});
