'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Updater, INSTALLER_REV } = require('../src/core/updater');
const installer = require('../src/core/installer');
const { makeZip, toc, makeWow, response, fakeFetch } = require('./helpers');

/** A repo whose root addon keeps a texture in Images/, at two commits. */
function repo() {
  const zips = {
    old: makeZip({ 'AQ-old/AQ.toc': toc('AQ'), 'AQ-old/Core.lua': 'old', 'AQ-old/Images/Arrow.blp': 'blp' }),
    new: makeZip({ 'AQ-new/AQ.toc': toc('AQ'), 'AQ-new/Core.lua': 'new', 'AQ-new/Images/Arrow.blp': 'blp' }),
  };
  const fetch = fakeFetch([
    [/commits\/main$/, () => response(200, { sha: 'new', commit: {} })],
    [/codeload.*\/zip\/(old|new)$/, (url) => response(200, zips[url.split('/').pop()])],
  ]);
  return fetch;
}

/** Simulate an install made by v0.4.0 and earlier: no Images/, no installerRev. */
async function oldInstall(extraFiles = {}) {
  const wow = await makeWow({ AQ: { 'AQ.toc': toc('AQ'), 'Core.lua': 'old', ...extraFiles } });
  const fetch = repo();
  const u = await new Updater(wow, { fetch }).load();
  u.state.addons.push({ id: 'github.com/o/aq', url: 'https://github.com/o/AQ', provider: 'github', branch: 'main', folders: ['AQ'], installedSha: 'old', remoteSha: 'old' });
  await u.save();
  return { wow, u, fetch, aq: path.join(wow, 'Interface', 'AddOns', 'AQ') };
}

test('repair restores files an older install left out, at the installed commit (no silent upgrade)', async () => {
  const { u, fetch, aq } = await oldInstall();
  const r = await u.repair();
  assert.deepEqual(r, [{ id: 'github.com/o/aq', repaired: true, missing: 1 }]);
  assert.equal(await fs.readFile(path.join(aq, 'Images', 'Arrow.blp'), 'utf8'), 'blp');
  assert.equal(await fs.readFile(path.join(aq, 'Core.lua'), 'utf8'), 'old'); // same version
  assert.ok(fetch.calls.some((c) => c.url.endsWith('/zip/old')));
  assert.ok(!fetch.calls.some((c) => c.url.endsWith('/zip/new')));
  const a = u.find('github.com/o/aq');
  assert.equal(a.installedSha, 'old');
  assert.equal(a.installerRev, INSTALLER_REV);
  assert.equal((await installer.listBackups(u.wowDir, a.id)).length, 1); // backed up first
});

test('repair runs only once, and leaves complete installs untouched', async () => {
  const { u, fetch } = await oldInstall({ 'Images/Arrow.blp': 'blp' });
  const first = await u.repair();
  assert.deepEqual(first, [{ id: 'github.com/o/aq', repaired: false, missing: 0 }]);
  assert.equal((await installer.listBackups(u.wowDir, 'github.com/o/aq')).length, 0);
  const calls = fetch.calls.length;
  assert.deepEqual(await u.repair(), []);
  assert.equal(fetch.calls.length, calls); // no downloads the second time
});

test('new installs are stamped and never need repair', async () => {
  const wow = await makeWow();
  const u = await new Updater(wow, { fetch: repo() }).load();
  const { addon } = await u.add('https://github.com/o/AQ', { branch: 'main' });
  assert.equal(addon.installerRev, INSTALLER_REV);
  assert.deepEqual(await u.repair(), []);
});

test('a failed repair (e.g. offline) is retried next time', async () => {
  const { u } = await oldInstall();
  u.http.fetch = async () => {
    throw new Error('offline');
  };
  const r = await u.repair();
  assert.equal(r[0].repaired, false);
  assert.match(r[0].error, /offline/);
  assert.equal(u.find('github.com/o/aq').installerRev, undefined);
});

test('rolling back to an older backup makes repair check the addon again', async () => {
  const wow = await makeWow();
  const fetch = repo();
  const u = await new Updater(wow, { fetch }).load();
  const { addon } = await u.add('https://github.com/o/AQ', { branch: 'main' });
  await u.update([addon.id]); // creates a backup
  const [b] = await u.backups(addon.id);
  await u.rollback(addon.id, b.id);
  assert.equal(u.find(addon.id).installerRev, undefined);
  assert.equal((await u.repair()).length, 1);
});
