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

test('Electron preload exposes exactly the API that the Tauri bridge builds', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
  const preload = Object.fromEntries([...src.matchAll(/^\s*(\w+): call\('([^']+)'\)/gm)].map((m) => [m[1], m[2]]));
  assert.deepEqual(preload, API_CHANNELS);
  assert.match(src, /onLog:/);
});

test('every API channel has a backend handler', () => {
  const b = createBackend({ version: '0.0.0', dataDir: os.tmpdir(), emitLog: () => {} });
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
  const file = await fsp.readFile(path.join(h.host.dataDir, 'settings.json'), 'utf8');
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
