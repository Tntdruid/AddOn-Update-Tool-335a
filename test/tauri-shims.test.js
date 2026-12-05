'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fsp = require('node:fs/promises');
const os = require('node:os');
const winPath = require('../src/tauri/shims/path');
const { createFs } = require('../src/tauri/shims/fs');
const fakeTauriFs = require('./support/fake-tauri-fs');

test('path shim follows Windows rules', () => {
  assert.equal(winPath.join('C:\\Games\\WoW', 'Interface', 'AddOns'), 'C:\\Games\\WoW\\Interface\\AddOns');
  assert.equal(winPath.join('C:/Games/WoW/', '/Interface//AddOns/'), 'C:\\Games\\WoW\\Interface\\AddOns');
  assert.equal(winPath.join('C:\\a\\b', '..', 'c'), 'C:\\a\\c');
  assert.equal(winPath.dirname('C:\\Games\\WoW\\Wow.exe'), 'C:\\Games\\WoW');
  assert.equal(winPath.dirname('C:\\Wow.exe'), 'C:\\');
  assert.equal(winPath.basename('C:\\Games\\config.yaml'), 'config.yaml');
  assert.equal(winPath.basename('C:\\Games\\config.yaml', '.yaml'), 'config');
  assert.equal(winPath.relative('C:\\backup\\Foo', 'c:\\Backup\\Foo\\Libs\\x.lua'), 'Libs\\x.lua');
  assert.equal(winPath.join('\\\\server\\share', 'WoW'), '\\\\server\\share\\WoW');
  assert.equal(winPath.sep, '\\');
});

test('fs shim: ENOENT, readdir with types, mkdir, recursive cp and rm', async () => {
  const fs = createFs(fakeTauriFs, { join: path.join });
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'aut-shim-'));
  const missing = path.join(dir, 'nope.json');
  await assert.rejects(fs.readFile(missing, 'utf8'), (e) => e.code === 'ENOENT');
  await assert.rejects(fs.access(missing), (e) => e.code === 'ENOENT');
  await fs.rm(missing, { force: true }); // no error
  await fs.mkdir(path.join(dir, 'a', 'b'), { recursive: true });
  await fs.mkdir(path.join(dir, 'a', 'b'), { recursive: true }); // exists: fine
  await fs.writeFile(path.join(dir, 'a', 'b', 'x.txt'), 'hello');
  await fs.writeFile(path.join(dir, 'a', 'bin'), new Uint8Array([1, 2, 3]));
  assert.equal(await fs.readFile(path.join(dir, 'a', 'b', 'x.txt'), 'utf8'), 'hello');
  assert.deepEqual([...(await fs.readFile(path.join(dir, 'a', 'bin')))], [1, 2, 3]);
  const entries = await fs.readdir(path.join(dir, 'a'), { withFileTypes: true });
  assert.deepEqual(entries.map((e) => [e.name, e.isDirectory()]).sort(), [['b', true], ['bin', false]]);
  await fs.cp(path.join(dir, 'a'), path.join(dir, 'copy'), { recursive: true });
  assert.equal(await fs.readFile(path.join(dir, 'copy', 'b', 'x.txt'), 'utf8'), 'hello');
  await fs.rm(path.join(dir, 'a'), { recursive: true, force: true });
  assert.deepEqual((await fs.readdir(dir)).sort(), ['copy']);
});

// The real proof: run the installer, repair and updater suites with the app's
// modules going through the Tauri shims (and a plugin stand-in that behaves like
// Tauri's: no Node error codes, Uint8Array reads).
test('the install, repair and updater test suites pass on the Tauri shims', () => {
  const root = path.join(__dirname, '..');
  const suites = ['archive-install', 'repair', 'updater', 'features', 'import'].map((n) => path.join('test', `${n}.test.js`));
  // A nested `node --test` inherits NODE_TEST_CONTEXT and switches to a machine format: drop it.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--require', path.join(__dirname, 'support', 'tauri-shim-hook.js'), '--test', '--test-reporter=spec', ...suites], {
    cwd: root,
    encoding: 'utf8',
    env,
  });
  const summary = (r.stdout.match(/^ℹ (tests|pass|fail) \d+$/gm) || []).join(', ');
  assert.equal(r.status, 0, `${summary}\n${r.stdout.split('\n').filter((l) => /✖|Error|expected|actual/.test(l)).slice(0, 20).join('\n')}`);
  assert.match(summary, /fail 0/);
});
