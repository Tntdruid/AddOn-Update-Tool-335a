'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compareVersions, checkAppUpdate } = require('../src/core/appupdate');

test('compareVersions compares numerically, not as text', () => {
  assert.ok(compareVersions('0.10.0', '0.9.9') > 0);
  assert.ok(compareVersions('v0.4.2', '0.4.1') > 0);
  assert.ok(compareVersions('0.4.1', '0.4.1') === 0);
  assert.ok(compareVersions('1.0', '1.0.0') === 0);
  assert.ok(compareVersions('0.4.0', '0.4.1') < 0);
  assert.ok(compareVersions('1.0.0-beta', '1.0.0') < 0);
  assert.ok(compareVersions('1.0.0', '1.0.0-beta') > 0);
  assert.equal(compareVersions('garbage', '1.0.0'), 0); // unknown never claims an update
});

const release = (tag, assets = [{ name: `AddonUpdateTool-${tag.replace('v', '')}-portable.exe`, browser_download_url: `https://github.com/o/r/releases/download/${tag}/x.exe`, size: 123 }]) => ({
  json: async (url) => {
    assert.match(url, /\/repos\/Tntdruid\/AddOn-Update-Tool-335a\/releases\/latest$/);
    return { tag_name: tag, html_url: `https://github.com/o/r/releases/tag/${tag}`, body: '> **New.** Stuff', published_at: '2026-12-01T00:00:00Z', assets };
  },
});

test('checkAppUpdate reports a newer release with its exe and notes', async () => {
  const r = await checkAppUpdate(release('v0.5.0'), '0.4.1');
  assert.equal(r.available, true);
  assert.equal(r.latest, '0.5.0');
  assert.equal(r.current, '0.4.1');
  assert.equal(r.download.name, 'AddonUpdateTool-0.5.0-portable.exe');
  assert.match(r.download.url, /^https:\/\/github\.com\/.+\.exe$/);
  assert.equal(r.notes, '> **New.** Stuff');
});

test('checkAppUpdate says up to date for the same or an older release', async () => {
  assert.equal((await checkAppUpdate(release('v0.4.1'), '0.4.1')).available, false);
  assert.equal((await checkAppUpdate(release('v0.4.0'), '0.4.1')).available, false);
});

test('checkAppUpdate falls back to the release page when there is no exe', async () => {
  const r = await checkAppUpdate(release('v0.5.0', []), '0.4.1');
  assert.equal(r.download, null);
  assert.match(r.url, /releases\/tag\/v0\.5\.0$/);
});

test('checkAppUpdate fails loudly on a release without a tag', async () => {
  await assert.rejects(checkAppUpdate({ json: async () => ({}) }, '0.4.1'), /no version tag/);
});
