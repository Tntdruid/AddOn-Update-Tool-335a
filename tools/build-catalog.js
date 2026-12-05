#!/usr/bin/env node
'use strict';

/**
 * Build src/catalog/addons.json from GitHub.
 *
 * Finds candidate 3.3.5a addon repositories with GitHub search, then verifies
 * each one: it must contain an addon whose .toc says "## Interface: 30300" on the
 * branch the app would pick. Folder names are computed with the same logic the
 * app uses when installing, so catalog folders match what ends up in AddOns.
 *
 *   GITHUB_TOKEN=... node tools/build-catalog.js [--min-stars 3] [--dry-run]
 *
 * Add or refresh a single addon (used by the "Suggest an addon" issue workflow):
 *
 *   GITHUB_TOKEN=... node tools/build-catalog.js --add <repo link> [--category "Quests & leveling"] [--name X] [--dry-run]
 *
 * tools/catalog-config.json can force-include or exclude repositories and
 * override names/categories.
 */

const fs = require('node:fs');
const path = require('node:path');
const { findAddons } = require('../src/core/archive');
const { parseRepoUrl, pickBranch, sourceId, splitRefPath } = require('../src/core/source');
const { mapLimit } = require('../src/core/http');
const { parseConfigEntries, configRawUrl } = require('../src/core/state');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'src', 'catalog', 'addons.json');
const CONFIG = path.join(__dirname, 'catalog-config.json');
const args = process.argv.slice(2);
const MIN_STARS = Number(args.includes('--min-stars') && args[args.indexOf('--min-stars') + 1]) || 3;
const DRY = args.includes('--dry-run');
const MAX_TOCS = 60; // bigger repos are addon packs, not single addons
const MAX_FOLDERS = 40;

const QUERIES = [
  'topic:wotlk language:Lua',
  'topic:3-3-5a',
  'topic:335a',
  'topic:3-3-5',
  'topic:wotlk-addon',
  'topic:wow-addon wotlk',
  'topic:wow-addon 3.3.5',
  '3.3.5a in:name,description language:Lua',
  '3.3.5 addon in:name,description language:Lua',
  'wotlk addon in:name,description language:Lua',
  'warmane in:name,description language:Lua',
  'backport 3.3.5 in:description language:Lua',
];

// First match wins, so specific categories come before broad ones.
// Only the start of words is anchored, so "auction" also matches "Auctionator".
const CATEGORIES = [
  ['Unit frames', /\b(unit ?frame|ouf|raid ?frame|party ?frame|nameplate|plates|grid|healbot|vuhdo|cell\b|x-?perl|pitbull|shadowed)/],
  ['Action bars', /\b(action ?bar|actionbar|bartender|dominos|keybind|macaroon|console ?port)/],
  ['Bags & inventory', /\b(bag|inventory|bank|bagnon|arkinventory|adibags|loot)/],
  ['Boss mods & raiding', /\b(boss|dbm|bigwigs|deadly boss|encounter|raid ?tool|raid ?browser|dungeon|dungeon ?map|instance)/],
  ['Combat & DPS', /\b(dps|damage|meter|recount|skada|details|threat|omen|weakaura|aura|cooldown|sct|combat text|buffs?|debuffs?)/],
  ['Professions & economy', /\b(auction|profession|tradeskill|gold|crafting|ah\b|economy|mail)/],
  ['Quests & leveling', /\b(quest|leveling|levelling|guide|questie|zygor|restedxp|storyline|immersion)/],
  ['PvP', /\b(pvp|arena|battleground|gladius)/],
  ['Class & rotation', /\b(rotation|druid|paladin|pally|warrior|rogue|hunter|mage|priest|shaman|warlock|death ?knight|totem|gse|sequence)/],
  ['Transmog & cosmetics', /\b(transmog|mogit|dress|wardrobe|appearance|morph)/],
  ['Maps & navigation', /\b(map|minimap|carbonite|coordinates|tomtom|navigation|gps)/],
  ['Interface & UI', /\b(ui\b|interface|chat|tooltip|skin|elvui|tukui|frame|hud|retail ?ui|dragon ?ui|pretty)/],
];

/** Repos that ship Blizzard's own UI code rather than an addon. */
const NOT_ADDON = /^(FrameXML|GlueXML|Blizzard_|SharedXML)/i;

/** GitHub API getter that waits out rate limits. */
function makeApi(token) {
  const api = async (url) => {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'aut-catalog' },
    });
    if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
      const wait = Math.max(5000, reset - Date.now() + 1000);
      console.error(`rate limited, waiting ${Math.round(wait / 1000)}s`);
      await new Promise((r) => setTimeout(r, Math.min(wait, 70000)));
      return api(url);
    }
    if (!res.ok) {
      const err = new Error(`${res.status} ${url}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  };
  return api;
}

const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);
const writeJson = (file, data) => fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

/** Categories a request may choose (the automatic ones plus manual-only ones). */
const CATEGORY_NAMES = [...CATEGORIES.map(([n]) => n), 'Libraries', 'Other'];

/**
 * Verify one repository and merge it into the catalog (used for addon requests).
 * The repo is also added to the config's include list, so later full rebuilds keep it.
 * @param {{api:Function, catalog:object, config:object, url:string, category?:string, name?:string}} p
 * @returns {Promise<{ok:false, reason:string} | {ok:true, entry:object, replaced:object[], updated:boolean, catalog:object, config:object}>}
 */
async function addToCatalog({ api, catalog, config, url, category, name }) {
  let s;
  try {
    s = parseRepoUrl(url);
  } catch {
    return { ok: false, reason: `\`${url}\` is not a repository link.` };
  }
  if (s.provider !== 'github') return { ok: false, reason: 'Only GitHub repositories can be added to the catalog for now.' };
  let meta;
  try {
    meta = await api(`https://api.github.com/repos/${s.path}`);
  } catch (err) {
    if (err.status === 404) return { ok: false, reason: `\`${s.path}\` was not found. Is the repository public?` };
    throw err;
  }
  if (meta.private) return { ok: false, reason: 'The repository is private.' };
  const overrides = { ...(config.overrides || {}) };
  const o = { ...(overrides[meta.full_name] || {}) };
  if (category) {
    if (!CATEGORY_NAMES.includes(category)) return { ok: false, reason: `Unknown category \`${category}\`.` };
    o.category = category;
  }
  if (name) o.name = String(name).trim().slice(0, 60);
  // A link to a branch ("/tree/wotlk" or "/tree/main/addon/Foo") pins that branch.
  if (s.branch) {
    const branches = (await api(`https://api.github.com/repos/${meta.full_name}/branches?per_page=100`)).map((b) => b.name);
    const { ref } = splitRefPath(s.branch, branches);
    if (ref && branches.includes(ref) && ref !== meta.default_branch) o.branch = ref;
  }
  overrides[meta.full_name] = o;
  const v = await verifyRepo(api, meta, overrides);
  if (!v.ok) return v;

  const id = sourceId(parseRepoUrl(v.entry.url));
  const main = v.entry.folders[0].toLowerCase();
  const old = (catalog.addons || []).filter((e) => {
    try {
      return sourceId(parseRepoUrl(e.url)) === id || (e.folders[0] || '').toLowerCase() === main;
    } catch {
      return false;
    }
  });
  const updated = old.some((e) => sourceId(parseRepoUrl(e.url)) === id);
  const replaced = old.filter((e) => sourceId(parseRepoUrl(e.url)) !== id);
  const addons = [...(catalog.addons || []).filter((e) => !old.includes(e)), v.entry].sort(byName);
  const repoUrl = `https://github.com/${meta.full_name}`;
  const include = config.include || [];
  const newConfig = {
    ...config,
    include: include.some((u) => sourceId(parseRepoUrl(u)) === id) ? include : [...include, repoUrl],
    overrides: Object.keys(o).length ? overrides : config.overrides || {},
  };
  if (!Object.keys(o).length) delete newConfig.overrides[meta.full_name];
  return {
    ok: true,
    entry: v.entry,
    replaced,
    updated,
    catalog: { ...catalog, generated: new Date().toISOString(), addons },
    config: newConfig,
  };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('Set GITHUB_TOKEN (e.g. GITHUB_TOKEN=$(gh auth token))');
  const api = makeApi(token);

  if (args.includes('--add')) {
    const opt = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
    const r = await addToCatalog({
      api,
      catalog: readJson(OUT, { addons: [] }),
      config: readJson(CONFIG, {}),
      url: opt('--add'),
      category: opt('--category'),
      name: opt('--name'),
    });
    if (r.ok && !DRY) {
      writeJson(OUT, r.catalog);
      writeJson(CONFIG, r.config);
    }
    const { catalog: _c, config: _cfg, ...summary } = r;
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const config = readJson(CONFIG, {});
  const exclude = new Set((config.exclude || []).map((u) => sourceId(parseRepoUrl(u))));
  const overrides = config.overrides || {};

  // 1. Candidates
  const repos = new Map();
  for (const q of QUERIES) {
    for (let page = 1; page <= 3; page++) {
      const json = await api(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&per_page=100&page=${page}`);
      for (const r of json.items || []) if (!repos.has(r.full_name.toLowerCase())) repos.set(r.full_name.toLowerCase(), r);
      if (!json.items || json.items.length < 100) break;
      await new Promise((r) => setTimeout(r, 2500)); // search API: 30 req/min
    }
  }
  // Curated lists (AddOns-Update-Tool configs) are trusted sources: their entries skip
  // the star threshold but still have to pass the Interface 30300 check below.
  const forced = new Set();
  const seeds = [...(config.include || []).map((url) => ({ url, branch: null }))];
  for (const cfgUrl of config.seedConfigs || []) {
    const res = await fetch(configRawUrl(cfgUrl));
    if (!res.ok) throw new Error(`seed config ${cfgUrl}: HTTP ${res.status}`);
    const entries = parseConfigEntries(await res.text());
    const other = entries.filter((e) => !/github\.com/i.test(e.url)).length;
    console.error(`seed ${cfgUrl}: ${entries.length} entries${other ? ` (${other} not on GitHub, skipped)` : ''}`);
    seeds.push(...entries.filter((e) => /github\.com/i.test(e.url)));
  }
  await mapLimit(seeds, 8, async (e) => {
    let s;
    try {
      s = parseRepoUrl(e.url);
    } catch {
      return;
    }
    const key = s.path.toLowerCase();
    try {
      const meta = repos.get(key) || (await api(`https://api.github.com/repos/${s.path}`));
      repos.set(meta.full_name.toLowerCase(), meta);
      forced.add(meta.full_name.toLowerCase());
      const branch = e.branch || s.branch;
      if (branch && !(overrides[meta.full_name] && overrides[meta.full_name].branch)) {
        overrides[meta.full_name] = { ...(overrides[meta.full_name] || {}), branch };
      }
    } catch (err) {
      console.error(`seed ${e.url}: ${err.message}`);
    }
  });
  const candidates = [...repos.values()].filter((r) => {
    if (exclude.has(`github.com/${r.full_name}`.toLowerCase())) return false;
    if (forced.has(r.full_name.toLowerCase())) return true;
    if (exclude.has(`github.com/${r.full_name}`.toLowerCase())) return false;
    if (r.archived || r.disabled) return false;
    return r.stargazers_count >= MIN_STARS;
  });
  console.error(`${repos.size} repos found, ${candidates.length} candidates`);

  // 2. Verify
  const results = await mapLimit(candidates, 8, async (r) => {
    const v = await verifyRepo(api, r, overrides);
    return v.ok ? { ...v.entry, forced: forced.has(r.full_name.toLowerCase()) } : null;
  });

  // 3. Keep one repo per main folder (forks of the same addon): a hand-picked
  //    (included) repo wins, then the one with the most stars.
  const byFolder = new Map();
  // A repo that could not be loaded this time (API error, timeout) keeps its previous
  // entry, so a bad network day never drops addons from the catalog.
  const previous = new Map(readJson(OUT, { addons: [] }).addons.map((e) => [e.url.toLowerCase(), e]));
  let failed = 0;
  let kept = 0;
  for (const [i, res] of results.entries()) {
    let e = res.ok ? res.value : null;
    if (!res.ok) {
      failed++;
      if (process.env.VERBOSE) console.error(`fail ${candidates[i].full_name}: ${res.error.message}`);
      const prev = previous.get(candidates[i].html_url.toLowerCase());
      if (!prev) continue;
      e = { ...prev, forced: forced.has(candidates[i].full_name.toLowerCase()) };
      kept++;
    }
    if (!e) continue;
    const key = e.folders[0].toLowerCase();
    const prev = byFolder.get(key);
    if (!prev || better(e, prev)) byFolder.set(key, e);
  }
  const entries = [...byFolder.values()].map(({ forced: _f, ...e }) => e).sort(byName);
  console.error(`${entries.length} verified 3.3.5a addons (${failed} repos failed to load${kept ? `, ${kept} kept from the previous catalog` : ''})`);
  const out = { generated: new Date().toISOString(), interface: 30300, addons: entries };
  if (DRY) console.log(JSON.stringify(out, null, 2));
  else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
    console.error(`wrote ${path.relative(ROOT, OUT)}`);
  }
}

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const better = (a, b) => (a.forced !== b.forced ? a.forced : a.stars > b.stars);

/**
 * Check one repository the way the app would install it.
 * @param {(url:string)=>Promise<any>} api GitHub API getter
 * @param {object} r repository metadata from the GitHub API
 * @param {Record<string, {name?:string, category?:string, description?:string, branch?:string}>} overrides
 * @returns {Promise<{ok:true, entry:object, found:object[]} | {ok:false, reason:string}>}
 */
async function verifyRepo(api, r, overrides = {}) {
  const branches = (await api(`https://api.github.com/repos/${r.full_name}/branches?per_page=100`)).map((b) => b.name);
  // Use a configured branch only if it exists (seed configs can be out of date).
  const wantedBranch = overrides[r.full_name] && overrides[r.full_name].branch;
  const branch = pickBranch(branches, r.default_branch, branches.includes(wantedBranch) ? wantedBranch : null);
  const tree = await api(`https://api.github.com/repos/${r.full_name}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  const blobs = (tree.tree || []).filter((t) => t.type === 'blob').map((t) => t.path);
  const tocs = blobs.filter((p) => /\.toc$/i.test(p));
  if (!tocs.length) return { ok: false, reason: `No \`.toc\` file on branch \`${branch}\`, so there is no addon to install.` };
  if (tocs.length > MAX_TOCS) return { ok: false, reason: `${tocs.length} \`.toc\` files: this looks like an addon pack, not a single addon.` };
  const files = {};
  for (const p of blobs) files[p] = new Uint8Array(0);
  await Promise.all(
    tocs.map(async (p) => {
      const res = await fetch(`https://raw.githubusercontent.com/${r.full_name}/${encodeURIComponent(branch)}/${p.split('/').map(encodeURIComponent).join('/')}`);
      files[p] = new Uint8Array(await res.arrayBuffer());
    }),
  );
  const found = findAddons(files, { repoName: r.name });
  if (!found.length) return { ok: false, reason: 'No addon folder found: a `.toc` file must be named like its folder (e.g. `MyAddon/MyAddon.toc`).' };
  if (found.length > MAX_FOLDERS) return { ok: false, reason: `${found.length} addon folders: this looks like an addon pack, not a single addon.` };
  if (found[0].interface !== 30300) {
    return { ok: false, reason: `\`${found[0].name}\` has \`## Interface: ${found[0].interface ?? 'missing'}\`, but the catalog only lists addons made for 3.3.5a (\`30300\`).` };
  }
  if (NOT_ADDON.test(found[0].name)) return { ok: false, reason: `\`${found[0].name}\` is Blizzard UI code, not an addon.` };
  const text = `${r.name} ${r.description || ''} ${(r.topics || []).join(' ')} ${found.map((f) => f.title || '').join(' ')}`.toLowerCase();
  const o = overrides[r.full_name] || {};
  const entry = {
    name: o.name || displayName(found[0], r.name),
    url: r.html_url,
    ...(branch !== r.default_branch ? { branch } : {}),
    folders: found.map((f) => f.name),
    category: o.category || (CATEGORIES.find(([, re]) => re.test(text)) || ['Other'])[0],
    description: o.description || (r.description || '').trim().slice(0, 200),
    author: r.owner.login,
    stars: r.stargazers_count,
  };
  return { ok: true, entry, found };
}

function cleanName(title) {
  return String(title)
    .replace(/<([^>]*)>/g, ' $1 ') // "<DBM> Core" -> "DBM Core"
    .replace(/\s*[-–|:(]\s*(3\.3\.5a?|wotlk|wrath|backport)[^)]*\)?\s*$/i, '')
    .replace(/^[^\p{L}\p{N}!]+/u, '') // leading "*", "-", "["...
    .replace(/\s+/g, ' ')
    .trim();
}

/** Generic module names ("Core", "Main") say less than the repo name. */
const GENERIC = /^(core|main|base|addon|lib|libs|ui|options?|config)$/i;

function displayName(addon, repoName) {
  const fromToc = cleanName(addon.title || '');
  const fromFolder = cleanName(addon.name.replace(/[-_](core|main)$/i, ''));
  const fromRepo = cleanName(repoName.replace(/[-_.]?(3\.?3\.?5a?|wotlk|wrath|backport)$/i, '').replace(/[-_]+/g, ' '));
  return [fromToc, fromFolder, fromRepo].find((c) => c.length >= 3 && !GENERIC.test(c)) || addon.name;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { verifyRepo, addToCatalog, makeApi, displayName, CATEGORY_NAMES };
