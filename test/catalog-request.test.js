'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseIssue, messages } = require('../tools/catalog-request');
const { addToCatalog, verifyRepo } = require('../tools/build-catalog');
const { diffCatalogs, toMarkdown } = require('../tools/catalog-diff');
const { toc } = require('./helpers');

/* ---------- issue form ---------- */

const FORM = (url, category = 'Let the bot decide', notes = '_No response_') =>
  `### Repository link\n\n${url}\n\n### Category\n\n${category}\n\n### Anything else?\n\n${notes}`;

test('parseIssue reads the issue form fields', () => {
  assert.deepEqual(parseIssue(FORM('https://github.com/o/MyAddon', 'Quests & leveling', 'For Warmane.')), {
    url: 'https://github.com/o/MyAddon',
    category: 'Quests & leveling',
    notes: 'For Warmane.',
  });
  // "Let the bot decide", unknown categories and "_No response_" become null.
  assert.deepEqual(parseIssue(FORM('https://github.com/o/MyAddon.')), { url: 'https://github.com/o/MyAddon', category: null, notes: null });
  assert.equal(parseIssue(FORM('https://github.com/o/x', 'Hacking')).category, null);
  // Free-form issues still work if they contain a link.
  assert.equal(parseIssue('please add https://github.com/o/Thing/tree/main/addon/Thing thanks').url, 'https://github.com/o/Thing/tree/main/addon/Thing');
  assert.equal(parseIssue('no link here').url, null);
});

/* ---------- fake GitHub ---------- */

function fakeGitHub(repos) {
  const api = async (url) => {
    const m = /api\.github\.com\/repos\/([^/]+\/[^/?]+)(\/.*)?$/.exec(url);
    const r = m && repos[m[1]];
    if (!r) {
      const err = new Error(`404 ${url}`);
      err.status = 404;
      throw err;
    }
    const rest = m[2] || '';
    if (!rest) return r.meta;
    if (rest.startsWith('/branches')) return r.branches.map((name) => ({ name }));
    if (rest.startsWith('/git/trees/')) return { tree: Object.keys(r.files).map((p) => ({ type: 'blob', path: p })) };
    throw new Error(`unexpected ${url}`);
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const m = /raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/[^/]+\/(.+)$/.exec(url);
    const body = m && repos[m[1]] && repos[m[1]].files[decodeURIComponent(m[2])];
    return { ok: body != null, arrayBuffer: async () => new TextEncoder().encode(body || '').buffer };
  };
  return { api, restore: () => (globalThis.fetch = realFetch) };
}

const repo = (full, files, extra = {}) => ({
  meta: { full_name: full, name: full.split('/')[1], html_url: `https://github.com/${full}`, default_branch: 'main', stargazers_count: 2, owner: { login: full.split('/')[0] }, description: 'A quest helper', topics: [], private: false, ...extra },
  branches: ['main'],
  files,
});

test('verifyRepo explains why an addon is rejected', async () => {
  const gh = fakeGitHub({
    'o/Retail': repo('o/Retail', { 'Retail.toc': toc('Retail', 110000) }),
    'o/Empty': repo('o/Empty', { 'README.md': 'x' }),
    // Two unrelated .toc files and neither matches the folder: nothing installable.
    'o/Wrong': repo('o/Wrong', { 'sub/One.toc': toc('One'), 'sub/Two.toc': toc('Two') }),
  });
  try {
    assert.match((await verifyRepo(gh.api, repo('o/Retail', {}).meta)).reason, /Interface: 110000.*30300/);
    assert.match((await verifyRepo(gh.api, repo('o/Empty', {}).meta)).reason, /No `\.toc`/);
    assert.match((await verifyRepo(gh.api, repo('o/Wrong', {}).meta)).reason, /named like its folder/);
  } finally {
    gh.restore();
  }
});

test('addToCatalog adds a verified addon, records it in the config and keeps the list sorted', async () => {
  const gh = fakeGitHub({ 'o/Zeta': repo('o/Zeta', { 'Zeta.toc': toc('Zeta Quests'), 'Core.lua': '' }) });
  try {
    const catalog = { generated: '2026-01-01T00:00:00Z', addons: [{ name: 'Alpha', url: 'https://github.com/a/Alpha', folders: ['Alpha'], category: 'Other' }] };
    const r = await addToCatalog({ api: gh.api, catalog, config: { include: [], overrides: {} }, url: 'https://github.com/o/Zeta', category: 'Quests & leveling' });
    assert.equal(r.ok, true);
    assert.equal(r.updated, false);
    assert.deepEqual(r.catalog.addons.map((e) => e.name), ['Alpha', 'Zeta Quests']);
    assert.equal(r.entry.category, 'Quests & leveling');
    assert.ok(r.catalog.generated > catalog.generated); // the app prefers the newer copy
    assert.deepEqual(r.config.include, ['https://github.com/o/Zeta']);
    assert.equal(r.config.overrides['o/Zeta'].category, 'Quests & leveling');
  } finally {
    gh.restore();
  }
});

test('addToCatalog replaces an addon with the same main folder and reports it', async () => {
  const gh = fakeGitHub({ 'new/Foo': repo('new/Foo', { 'Foo.toc': toc('Foo') }) });
  try {
    const catalog = { addons: [{ name: 'Old Foo', url: 'https://github.com/old/Foo', folders: ['Foo'], category: 'Other' }] };
    const r = await addToCatalog({ api: gh.api, catalog, config: {}, url: 'https://github.com/new/Foo' });
    assert.deepEqual(r.catalog.addons.map((e) => e.url), ['https://github.com/new/Foo']);
    assert.deepEqual(r.replaced.map((e) => e.name), ['Old Foo']);
  } finally {
    gh.restore();
  }
});

test('addToCatalog pins the branch from a /tree/ link and rejects what it cannot use', async () => {
  const wotlk = repo('o/Bar', {});
  wotlk.branches = ['main', 'wotlk'];
  wotlk.files = { 'Bar.toc': toc('Bar') };
  const gh = fakeGitHub({ 'o/Bar': wotlk });
  try {
    const r = await addToCatalog({ api: gh.api, catalog: { addons: [] }, config: {}, url: 'https://github.com/o/Bar/tree/wotlk' });
    assert.equal(r.entry.branch, 'wotlk');
    assert.equal(r.config.overrides['o/Bar'].branch, 'wotlk');
    assert.match((await addToCatalog({ api: gh.api, catalog: { addons: [] }, config: {}, url: 'https://github.com/o/Missing' })).reason, /not found/);
    assert.match((await addToCatalog({ api: gh.api, catalog: { addons: [] }, config: {}, url: 'https://gitlab.com/g/r' })).reason, /Only GitHub/);
    assert.match((await addToCatalog({ api: gh.api, catalog: { addons: [] }, config: {}, url: 'https://github.com/o/Bar', category: 'Nope' })).reason, /Unknown category/);
  } finally {
    gh.restore();
  }
});

test('messages: PR body closes the issue; failures explain the reason', () => {
  const entry = { name: 'Zeta', url: 'https://github.com/o/Zeta', folders: ['Zeta'], category: 'Other', description: 'd' };
  const ok = messages(7, { url: entry.url, notes: 'for Warmane' }, { ok: true, entry, replaced: [], updated: false });
  assert.match(ok.pr, /Closes #7/);
  assert.match(ok.pr, /> for Warmane/);
  assert.match(ok.comment, /passed the checks/);
  const bad = messages(7, { url: entry.url }, { ok: false, reason: 'No `.toc` file.' });
  assert.equal(bad.pr, undefined);
  assert.match(bad.comment, /> No `\.toc` file\./);
  assert.match(messages(7, { url: null }, { ok: false }).comment, /couldn't find a repository link/);
});

/* ---------- weekly refresh diff ---------- */

test('diffCatalogs ignores stars, descriptions and timestamps', () => {
  const a = { generated: '1', addons: [{ name: 'A', url: 'https://github.com/o/A', folders: ['A'], category: 'Other', stars: 1, description: 'x' }] };
  const b = { generated: '2', addons: [{ name: 'A', url: 'https://github.com/o/A', folders: ['A'], category: 'Other', stars: 9, description: 'y' }] };
  const d = diffCatalogs(a, b);
  assert.equal(d.added.length + d.removed.length + d.changed.length, 0);
});

test('diffCatalogs lists added, removed and changed addons', () => {
  const a = {
    addons: [
      { name: 'Keep', url: 'https://github.com/o/Keep', folders: ['Keep'], category: 'Other' },
      { name: 'Gone', url: 'https://github.com/o/Gone', folders: ['Gone'], category: 'Other' },
    ],
  };
  const b = {
    addons: [
      { name: 'Keep', url: 'https://github.com/o/Keep', folders: ['Keep', 'Keep_Options'], category: 'PvP' },
      { name: 'New', url: 'https://github.com/o/New', folders: ['New'], category: 'Other' },
    ],
  };
  const d = diffCatalogs(a, b);
  assert.deepEqual([d.added.map((e) => e.name), d.removed.map((e) => e.name)], [['New'], ['Gone']]);
  assert.deepEqual(d.changed[0].fields, ['folders', 'category']);
  const md = toMarkdown(d);
  assert.match(md, /2 → 2 addons/);
  assert.match(md, /Added \(1\)[\s\S]*New/);
  assert.match(md, /category `Other` → `PvP`/);
});

test('a repeat suggestion of an unchanged addon opens no pull request (regression)', () => {
  const { isUnchanged } = require('../tools/catalog-request');
  const entry = { name: 'Zeta', url: 'https://github.com/o/Zeta', folders: ['Zeta'], category: 'Other', stars: 5, description: 'new text' };
  const catalog = { addons: [{ ...entry, stars: 2, description: 'old text' }] };
  const config = { include: ['https://github.com/o/Zeta'], overrides: {} };
  const same = { ok: true, entry, replaced: [], updated: true, config };
  assert.equal(isUnchanged(catalog, config, same), true); // stars/description don't count
  assert.equal(isUnchanged(catalog, config, { ...same, entry: { ...entry, category: 'PvP' } }), false);
  assert.equal(isUnchanged(catalog, config, { ...same, config: { include: [], overrides: {} } }), false);
  assert.equal(isUnchanged({ addons: [] }, config, same), false);
  const m = messages(9, { url: entry.url }, { ...same, unchanged: true });
  assert.equal(m.pr, undefined);
  assert.match(m.comment, /already in the catalog/);
});
