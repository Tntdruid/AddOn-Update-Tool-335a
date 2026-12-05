#!/usr/bin/env node
'use strict';

/**
 * Handle a "Suggest an addon" issue: read the issue form, verify the addon and,
 * when it passes, write it into the catalog files so the workflow can open a PR.
 *
 * Input comes from environment variables, never from the command line, because the
 * issue text is untrusted: ISSUE_BODY, ISSUE_NUMBER, GITHUB_TOKEN, and GITHUB_OUTPUT
 * (set by Actions). Writes:
 *   $RUNNER_TEMP/catalog-comment.md   comment for the issue
 *   $RUNNER_TEMP/catalog-pr.md        pull request body (only when ok)
 * and the step outputs ok, name, title.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { addToCatalog, makeApi, CATEGORY_NAMES } = require('./build-catalog');

const ROOT = path.join(__dirname, '..');
const CATALOG = path.join(ROOT, 'src', 'catalog', 'addons.json');
const CONFIG = path.join(__dirname, 'catalog-config.json');

/**
 * Read the fields of a GitHub issue form ("### Label\n\nvalue" sections).
 * @returns {{url:string|null, category:string|null, notes:string|null}}
 */
function parseIssue(body) {
  const sections = {};
  const parts = String(body || '').replace(/\r\n/g, '\n').split(/^###\s+/m);
  for (const part of parts.slice(1)) {
    const [label, ...rest] = part.split('\n');
    const value = rest.join('\n').trim();
    sections[label.trim().toLowerCase()] = value && value !== '_No response_' ? value : null;
  }
  const link = sections['repository link'] || String(body || '');
  const url = (/https:\/\/github\.com\/[^\s)<>"'`]+/.exec(link) || /https?:\/\/[^\s)<>"'`]+/.exec(link) || [null])[0];
  const category = sections.category && CATEGORY_NAMES.includes(sections.category) ? sections.category : null;
  return { url: url ? url.replace(/[.,;]+$/, '') : null, category, notes: sections['anything else?'] || null };
}

/** Markdown for the issue comment and PR body. */
function messages(issueNumber, req, r) {
  if (!req.url) {
    return {
      comment: [
        '🤖 I couldn\'t find a repository link in this issue.',
        '',
        'Please edit the issue and put the GitHub link of the addon under **Repository link**, e.g. `https://github.com/owner/MyAddon`. I\'ll check it again automatically.',
      ].join('\n'),
    };
  }
  if (r.ok && r.unchanged) {
    return {
      comment: [
        `🤖 Good news: **${r.entry.name}** is already in the catalog, and nothing about it has changed, so there's nothing to add.`,
        '',
        'In the app, open **Browse** and search for it. If you don\'t see it, click **↻ Refresh** there or restart the app. Closing this issue.',
      ].join('\n'),
    };
  }
  if (!r.ok) {
    return {
      comment: [
        `🤖 I checked ${req.url}, but it can't be added to the catalog:`,
        '',
        `> ${r.reason}`,
        '',
        'The catalog only lists addons for World of Warcraft **3.3.5a** that the app can install from a public GitHub repository. If something above is wrong, fix the repository (or edit this issue) and I\'ll check again.',
      ].join('\n'),
    };
  }
  const e = r.entry;
  const table = [
    '| | |',
    '|---|---|',
    `| **Name** | ${e.name} |`,
    `| **Repository** | ${e.url} |`,
    `| **Branch** | ${e.branch ? `\`${e.branch}\`` : 'default'} |`,
    `| **Folders** | ${e.folders.map((f) => `\`${f}\``).join(', ')} |`,
    `| **Category** | ${e.category} |`,
    `| **Description** | ${e.description || '—'} |`,
  ].join('\n');
  const replaced = r.replaced.length
    ? `\n⚠️ It provides the same main folder as ${r.replaced.map((x) => `[${x.name}](${x.url})`).join(', ')}, which it replaces in the catalog.\n`
    : '';
  return {
    comment: [
      `🤖 ${e.name} passed the checks: it has a \`.toc\` with \`## Interface: 30300\` and installs as ${e.folders.map((f) => `\`${f}\``).join(', ')}.`,
      '',
      table,
      replaced,
      'A pull request is ready for the maintainer. Once it is merged, the addon shows up under **Browse** in the app; no app update is needed.',
    ].join('\n'),
    pr: [
      `${r.updated ? 'Updates' : 'Adds'} **${e.name}** ${r.updated ? 'in' : 'to'} the addon catalog, as suggested in #${issueNumber}.`,
      '',
      table,
      replaced,
      req.notes ? `**Notes from the issue:**\n\n${req.notes.split('\n').map((l) => `> ${l}`).join('\n')}\n` : '',
      'Checked automatically by `tools/build-catalog.js --add`: the branch the app would pick has an addon whose `.toc` says `## Interface: 30300`. Please give the repository a quick look before merging.',
      '',
      `Closes #${issueNumber}`,
    ].join('\n'),
  };
}

/**
 * True when the addon is already listed the same way: same name, folders, branch
 * and category, and the config already includes it. Star counts and descriptions
 * don't count, so a repeat suggestion doesn't open an empty pull request.
 */
function isUnchanged(catalog, config, r) {
  const url = r.entry.url.toLowerCase();
  const old = (catalog.addons || []).find((e) => String(e.url).toLowerCase() === url);
  if (!old || r.replaced.length) return false;
  const same = ['name', 'folders', 'branch', 'category'].every((k) => JSON.stringify(old[k] ?? null) === JSON.stringify(r.entry[k] ?? null));
  return same && JSON.stringify(config.include || []) === JSON.stringify(r.config.include || []) && JSON.stringify(config.overrides || {}) === JSON.stringify(r.config.overrides || {});
}

async function run(env = process.env) {
  const req = parseIssue(env.ISSUE_BODY);
  let r = { ok: false, reason: 'No repository link.' };
  if (req.url) {
    const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
    const config = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    r = await addToCatalog({ api: makeApi(env.GITHUB_TOKEN), catalog, config, url: req.url, category: req.category || undefined });
    r.unchanged = r.ok && isUnchanged(catalog, config, r);
  }
  if (r.ok && !r.unchanged) {
    fs.writeFileSync(CATALOG, `${JSON.stringify(r.catalog, null, 2)}\n`);
    fs.writeFileSync(CONFIG, `${JSON.stringify(r.config, null, 2)}\n`);
  }
  const m = messages(env.ISSUE_NUMBER, req, r);
  const tmp = env.RUNNER_TEMP || os.tmpdir();
  fs.writeFileSync(path.join(tmp, 'catalog-comment.md'), m.comment);
  if (m.pr) fs.writeFileSync(path.join(tmp, 'catalog-pr.md'), m.pr);
  const pr = r.ok && !r.unchanged;
  const out = {
    ok: String(pr),
    already: String(Boolean(r.ok && r.unchanged)),
    name: r.ok ? r.entry.name : '',
    title: pr ? `Catalog: ${r.updated ? 'update' : 'add'} ${r.entry.name}` : '',
  };
  if (env.GITHUB_OUTPUT) {
    // Names come from untrusted repos: strip newlines so they can't inject extra outputs.
    fs.appendFileSync(env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]+/g, ' ')}`).join('\n') + '\n');
  }
  console.log(JSON.stringify({ ...out, reason: r.ok ? undefined : r.reason }));
  return { req, r, m };
}

if (require.main === module) {
  run().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { parseIssue, messages, run, isUnchanged };
