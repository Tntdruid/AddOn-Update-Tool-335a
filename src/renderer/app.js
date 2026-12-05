'use strict';

/* global api */
const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = { settings: null, overview: null, tab: 'managed', filter: '', category: 'All', busy: new Set() };

const STATUS_LABEL = {
  ok: 'Up to date',
  update: 'Update available',
  error: 'Error',
  missing: 'Files missing',
  unknown: 'Not checked',
  'not-installed': 'Not installed',
};
const COMPAT_LABEL = { ok: '3.3.5a', newer: 'newer client', older: 'older client', unknown: '', 'missing-toc': 'no .toc' };

async function call(fn, ...args) {
  const r = await fn(...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

function toast(msg, isError) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast${isError ? ' error' : ''}`;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 4500);
}

async function withBusy(btn, fn) {
  if (btn) {
    btn.disabled = true;
    btn.classList.add('busy');
  }
  try {
    return await fn();
  } catch (err) {
    toast(err.message, true);
    return undefined;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.classList.remove('busy');
    }
  }
}

function relTime(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return 'just now';
  const units = [
    [60, 'minute'],
    [60, 'hour'],
    [24, 'day'],
    [30, 'month'],
    [12, 'year'],
  ];
  let v = s;
  let unit = 'second';
  for (const [n, u] of units) {
    if (v < n) break;
    v /= n;
    unit = u;
  }
  const n = Math.floor(v);
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

function shortList(items, max = 4) {
  if (!items.length) return '—';
  return items.length <= max ? items.join(', ') : `${items.slice(0, max).join(', ')} +${items.length - max} more`;
}

/* ---------- loading ---------- */

async function refresh() {
  state.settings = await call(api.settings);
  $('#repoLink').dataset.url = state.settings.repoUrl;
  $('#repoLink').textContent = `v${state.settings.version} · GitHub`;
  const hasWow = Boolean(state.settings.wowPath);
  $('#welcome').hidden = hasWow;
  $('#wowPath').textContent = hasWow ? state.settings.wowPath : 'No WoW folder selected';
  for (const id of ['#btnCheck', '#btnLaunch', '#btnAdd', '#btnImport']) $(id).disabled = !hasWow;
  if (!hasWow) {
    state.overview = null;
    render();
    return;
  }
  state.overview = await call(api.overview).catch((e) => {
    toast(e.message, true);
    return null;
  });
  render();
}

function render() {
  const ov = state.overview;
  const managed = ov ? ov.addons : [];
  const local = ov ? ov.unmanaged : [];
  $('#countManaged').textContent = managed.length;
  $('#countLocal').textContent = local.length;
  const updates = managed.filter((a) => a.status === 'update').length;
  const btn = $('#btnUpdateAll');
  btn.disabled = !updates;
  btn.textContent = updates ? `Update all (${updates})` : 'Update all';
  if (ov && ov.rateLimit) $('#rate').textContent = `GitHub API: ${ov.rateLimit.remaining}/${ov.rateLimit.limit}`;
  renderManaged(managed);
  renderLocal(local);
  renderCatalog();
  renderSettings();
}

function matches(...fields) {
  const f = state.filter.trim().toLowerCase();
  return !f || fields.some((x) => String(x || '').toLowerCase().includes(f));
}

/* ---------- managed ---------- */

function renderManaged(list) {
  const view = $('#view-managed');
  if (!list.length) {
    view.innerHTML = `<div class="empty">No managed addons yet.<br />Add one from a GitHub/GitLab URL, link an installed addon, or import your old config.<br />
      <button class="btn primary" data-act="add">+ Add from URL</button></div>`;
    return;
  }
  const rows = list
    .filter((a) => matches(a.title, a.id, a.folders.join(' ')))
    .sort((a, b) => (a.status === 'update' ? -1 : 0) - (b.status === 'update' ? -1 : 0) || a.title.localeCompare(b.title))
    .map((a) => {
      const sha = a.installedSha ? a.installedSha.slice(0, 7) : '—';
      const newSha = a.status === 'update' && a.remoteSha ? ` → ${a.remoteSha.slice(0, 7)}` : '';
      const err = a.lastError ? `<div class="error-text">${esc(a.lastError)}</div>` : '';
      const compat = a.compat && a.compat !== 'unknown' && a.compat !== 'ok' ? `<span class="compat ${a.compat}">${COMPAT_LABEL[a.compat]}</span>` : '';
      return `<tr data-id="${esc(a.id)}">
        <td><div class="name">${esc(a.title)}${compat}</div>
          <div class="sub" title="${esc(a.folders.join(', '))}">${esc(shortList(a.folders))}${a.missing.length ? ` · missing: ${esc(a.missing.join(', '))}` : ''}</div>
          ${depsHtml(a.missingDeps)}</td>
        <td><a data-act="open" data-url="${esc(a.url)}">${esc(a.id.replace(/^[^/]+\//, ''))}</a><div class="sub">${esc(a.provider)}</div></td>
        <td><button class="btn small ghost" data-act="branch" title="Change branch">${esc(a.branch)}</button></td>
        <td><span class="mono">${esc(sha)}${esc(newSha)}</span><div class="sub">${esc(a.version || '')}${a.version && a.commitDate ? ' · ' : ''}${esc(relTime(a.commitDate))}</div></td>
        <td><span class="badge ${a.ignored ? 'muted' : a.status}">${a.ignored ? 'Ignored' : STATUS_LABEL[a.status] || a.status}</span>${err}</td>
        <td class="actions">
          ${a.status === 'update' ? '<button class="btn small" data-act="changes" title="What changed since your version">Changes</button>' : ''}
          ${a.status === 'update' || a.status === 'missing' || a.status === 'error' || a.status === 'not-installed' ? `<button class="btn small primary" data-act="update">${a.status === 'update' ? 'Update' : 'Reinstall'}</button>` : ''}
          <button class="btn small ghost" data-act="open" data-url="${esc(a.url)}" title="Open the repository in your browser">Repo ↗</button>
          <button class="btn small" data-act="history" title="Backups / rollback">History</button>
          <button class="btn small ghost" data-act="more" title="More">⋯</button>
        </td></tr>`;
    })
    .join('');
  view.innerHTML = `<table><thead><tr><th>AddOn</th><th>Source</th><th>Branch</th><th>Installed</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Inline warning for missing required dependencies, with a one-click fix when the catalog knows them. */
function depsHtml(deps) {
  if (!deps || !deps.length) return '';
  return deps
    .map(
      (d) => `<div class="dep-warn">⚠ Requires <b>${esc(d.name)}</b>${d.neededBy.length > 1 ? ` (${d.neededBy.length} modules)` : ''}
        ${d.catalog ? `<button class="btn small" data-act="install-dep" data-dep="${esc(d.name)}">Install ${esc(d.catalog.name)}</button>` : `<button class="btn small ghost" data-act="find-dep" data-dep="${esc(d.name)}">Find…</button>`}</div>`,
    )
    .join('');
}

/* ---------- local ---------- */

function renderLocal(list) {
  const view = $('#view-local');
  if (!list.length) {
    view.innerHTML = `<div class="empty">Every installed addon is managed. Nice.</div>`;
    return;
  }
  const rows = list
    .filter((a) => matches(a.title, a.folder, a.modules.join(' ')))
    .map(
      (a) => `<tr data-folder="${esc(a.folder)}">
        <td><div class="name">${esc(a.title)}<span class="compat ${a.compat}">${esc(COMPAT_LABEL[a.compat] || '')}${a.interface && a.compat !== 'ok' ? ` (${a.interface})` : ''}</span></div>
          <div class="sub">${esc(shortList([a.folder, ...a.modules]))}</div>
          ${depsHtml(a.missingDeps)}</td>
        <td>${esc(a.version || '')}<div class="sub">${esc(a.author || '')}</div></td>
        <td>${a.catalog ? '<span class="badge ok">in catalog</span>' : a.hints.length ? '<span class="badge ok">repo in .toc</span>' : ''}</td>
        <td class="actions"><button class="btn small primary" data-act="link">Find repo…</button></td></tr>`,
    )
    .join('');
  view.innerHTML = `<p class="sub" style="margin:0 0 10px">These folders are in Interface/AddOns but aren't linked to a repository. Link them to keep them updated; the current files are backed up first.</p>
    <table><thead><tr><th>AddOn</th><th>Version</th><th></th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
}

/* ---------- settings ---------- */

function renderSettings() {
  const s = state.settings;
  if (!s) return;
  const has = (h) => s.tokenHosts.includes(h);
  $('#view-settings').innerHTML = `<div class="settings">
    <h3>About</h3>
    <p>AddOn Update Tool 3.3.5a · v${esc(s.version || '')} <span id="appUpdateStatus" class="sub">${esc(appUpdateStatusText())}</span></p>
    ${s.settingsFile ? `<p class="sub">Settings are saved in <code>${esc(s.settingsFile)}</code>${/AddonUpdateTool\.settings\.json$/i.test(s.settingsFile) ? ' (next to the app, so they move with it).' : ' (the app\'s own folder isn\'t writable, so they live in your user profile instead).'} Access tokens are kept in Windows Credential Manager.</p>` : ''}
    <div class="inline"><button class="btn" data-act="app-check">Check for updates</button>
      <button class="btn ghost" data-act="open" data-url="${esc(s.repoUrl)}">GitHub repository</button>
      <button class="btn ghost" data-act="open" data-url="${esc(s.repoUrl)}/releases">Releases</button>
      <button class="btn ghost" data-act="open" data-url="${esc(s.repoUrl)}/issues">Report a problem</button></div>
    <h3>WoW folder</h3>
    <p>${esc(s.wowPath || 'Not set')}</p>
    <div class="inline"><button class="btn" data-act="pick">Change…</button>
      <button class="btn ghost" data-act="folder" data-which="addons" ${s.wowPath ? '' : 'disabled'}>Open AddOns folder</button>
      <button class="btn ghost" data-act="folder" data-which="backups" ${s.wowPath ? '' : 'disabled'}>Open backups</button></div>
    ${s.recentWowPaths.length > 1 ? `<p style="margin-top:10px">Recent: ${s.recentWowPaths.map((p) => `<a data-act="usewow" data-path="${esc(p)}">${esc(p)}</a>`).join(' · ')}</p>` : ''}
    <h3>Behaviour</h3>
    <label class="check"><input type="checkbox" data-setting="autoCheck" ${s.autoCheck ? 'checked' : ''} /> Check for updates on start</label>
    <label class="check"><input type="checkbox" data-setting="closeOnLaunch" ${s.closeOnLaunch ? 'checked' : ''} /> Close this app when starting WoW</label>
    <label class="check"><input type="checkbox" data-setting="checkAppUpdates" ${s.checkAppUpdates ? 'checked' : ''} /> Check for new versions of this app on start</label>
    <h3>Access tokens</h3>
    <p>Optional. Without a token GitHub allows 60 API requests/hour (update checks are cached, so this is usually enough). A token with no scopes raises it to 5000 and allows private repos. Tokens are stored in Windows Credential Manager, not in the settings file.</p>
    ${['github.com', 'gitlab.com', 'codeberg.org']
      .map(
        (h) => `<div class="field"><label>${h}${has(h) ? ' · saved ✓' : ''}</label>
        <div class="inline"><input type="password" id="tok-${h}" placeholder="${has(h) ? '••••••••' : 'Paste token'}" />
        <button class="btn" data-act="token" data-host="${h}">Save</button>${has(h) ? `<button class="btn ghost danger" data-act="token-clear" data-host="${h}">Remove</button>` : ''}</div></div>`,
      )
      .join('')}
  </div>`;
}

/* ---------- modals ---------- */

function modal(title, html) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = html;
  $('#modal').hidden = false;
  const first = $('#modalBody input, #modalBody select');
  if (first) first.focus();
  return $('#modalBody');
}
const closeModal = () => ($('#modal').hidden = true);

function addDialog(prefill = '', adopt = null) {
  const body = modal(
    adopt ? `Link “${adopt.title}”` : 'Add addon from URL',
    `<div class="field"><label>Repository URL</label><input id="addUrl" value="${esc(prefill)}" placeholder="https://github.com/owner/repo" />
      <div class="hint">GitHub, GitLab and Gitea/Codeberg. Leave branch empty to auto-pick a 3.3.5a/WotLK branch when one exists.</div></div>
     <div class="field"><label>Branch (optional)</label><input id="addBranch" placeholder="auto" /></div>
     ${adopt ? `<div class="hint" style="margin-bottom:12px">The existing folders (${esc([adopt.folder, ...adopt.modules].join(', '))}) are backed up and replaced by the repository version.</div>` : ''}
     <div class="row-end"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="addGo">Install</button></div>`,
  );
  const go = async () => {
    const url = $('#addUrl').value.trim();
    if (!url) return;
    await withBusy($('#addGo'), async () => {
      const opts = { branch: $('#addBranch').value.trim() || undefined };
      if (adopt) opts.adoptFolders = [adopt.folder, ...adopt.modules];
      const r = await call(api.add, url, opts);
      closeModal();
      toast(`Installed ${r.installed.join(', ')} (${r.addon.branch})${r.warnings.length ? ` — ${r.warnings[0]}` : ''}`, r.warnings.length > 0);
      await refresh();
      depsDialog(r.missingDeps);
    });
  };
  $('#addGo').onclick = go;
  body.onkeydown = (e) => {
    if (e.key === 'Enter') go();
  };
}

async function linkDialog(folder) {
  const a = state.overview.unmanaged.find((x) => x.folder === folder);
  return searchDialog(a.folder, a.title, a.hints, a);
}

/** Search for a repository by addon name; `adopt` links existing local folders. */
async function searchDialog(folder, title, hints, adopt) {
  const body = modal(`Find repository for “${title}”`, `<p class="sub">Searching…</p>`);
  let cands = [];
  try {
    cands = await call(api.suggest, folder, title, hints);
  } catch (e) {
    body.innerHTML = `<p class="error-text">${esc(e.message)}</p>`;
  }
  if ($('#modal').hidden) return;
  body.innerHTML = `${
    cands.length
      ? `<div class="list">${cands
          .map(
            (c, i) => `<div class="cand"><div class="grow"><div><a data-act="open" data-url="${esc(c.url)}">${esc(c.name)}</a>
          ${/3\.?3\.?5|wotlk|wrath/i.test(`${c.name} ${c.description}`) ? '<span class="tag335">3.3.5a</span>' : ''}
          ${c.source === 'toc' ? '<span class="tag335">from .toc</span>' : ''}${c.source === 'catalog' ? '<span class="tag335">catalog</span>' : ''}</div>
          <div class="desc">${esc(c.description || '')}${c.stars != null ? ` · ★ ${c.stars}` : ''}${c.updated ? ` · ${esc(relTime(c.updated))}` : ''}</div></div>
          <button class="btn small primary" data-pick="${i}">Use</button></div>`,
          )
          .join('')}</div>`
      : '<p class="sub">No candidates found. Paste the URL instead.</p>'
  }
  <div class="row-end"><button class="btn" id="manual">Enter URL manually…</button></div>`;
  body.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => addDialog(cands[Number(b.dataset.pick)].url, adopt)));
  $('#manual').onclick = () => addDialog('', adopt);
}

async function changesDialog(id) {
  const a = state.overview.addons.find((x) => x.id === id);
  const body = modal(`What's new in ${a.title}`, '<p class="sub">Loading commits…</p>');
  let r;
  try {
    r = await call(api.changes, id);
  } catch (e) {
    body.innerHTML = `<p class="error-text">${esc(e.message)}</p>`;
    return;
  }
  const more = r.total > r.commits.length ? `<p class="sub">Showing ${r.commits.length} of ${r.total} commits.</p>` : '';
  body.innerHTML = `${
    r.unavailable
      ? `<p class="sub">${esc(r.unavailable)}</p>`
      : `<p class="sub">${r.total} new commit${r.total === 1 ? '' : 's'} on <b>${esc(a.branch)}</b> since your version (${esc((a.installedSha || '').slice(0, 7))}).</p>
    <div class="list changes">${r.commits
      .map(
        (c) => `<div class="commit"><div><a data-act="open" data-url="${esc(c.url)}" class="mono">${esc(c.sha.slice(0, 7))}</a> ${esc(c.title)}</div>
          ${c.body ? `<div class="desc wrap">${esc(c.body.slice(0, 400))}</div>` : ''}
          <div class="desc">${esc(c.author || '')}${c.author && c.date ? ' · ' : ''}${esc(relTime(c.date))}</div></div>`,
      )
      .join('')}</div>${more}`
  }
  <div class="row-end"><button class="btn" data-act="close">Close</button><button class="btn primary" id="changesUpdate">Update now</button></div>`;
  $('#changesUpdate').onclick = async (e) => {
    await updateIds([id], e.currentTarget);
    closeModal();
  };
}

/** After an install: offer the missing dependencies in one dialog. */
function depsDialog(deps) {
  if (!deps || !deps.length) return;
  const body = modal('Missing dependencies', `<p class="sub">The addon you installed needs these, but they aren't in your AddOns folder:</p>
    <div class="list">${deps
      .map(
        (d) => `<div class="cand"><div class="grow"><div><b>${esc(d.name)}</b></div><div class="desc">Needed by ${esc(shortList(d.neededBy, 3))}${d.catalog ? ` · from ${esc(d.catalog.url.replace('https://', ''))}` : ''}</div></div>
        ${d.catalog ? `<button class="btn small primary" data-act="install-dep" data-dep="${esc(d.name)}">Install</button>` : `<button class="btn small" data-act="find-dep" data-dep="${esc(d.name)}">Find…</button>`}</div>`,
      )
      .join('')}</div><div class="row-end"><button class="btn" data-act="close">Later</button></div>`);
  return body;
}

/* ---------- import ---------- */

function importDialog() {
  const body = modal(
    'Import addons from a config',
    `<p class="sub">Reads <code>config.yaml</code> / <code>config.json</code> in the AddOns-Update-Tool format, including shared lists where entries are commented out with <code>#</code>. You choose what to install.</p>
     <div class="field"><label>From a link</label>
       <div class="inline"><input id="importUrl" placeholder="https://github.com/…/config.yaml" /><button class="btn primary" id="importLoadUrl">Load</button></div></div>
     <div class="field"><label>From a file on this PC</label><button class="btn" id="importPick">Choose file…</button></div>`,
  );
  const load = (btn, url) =>
    withBusy(btn, async () => {
      const r = await call(api.importRead, url || null);
      if (r) importChecklist(r);
    });
  $('#importLoadUrl').onclick = (e) => {
    const url = $('#importUrl').value.trim();
    if (url) load(e.currentTarget, url);
  };
  $('#importPick').onclick = (e) => load(e.currentTarget, null);
  body.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.id === 'importUrl') $('#importLoadUrl').click();
  };
}

function importChecklist({ label, entries }) {
  const sectionName = (s) => (s || 'Other').replace(/\s*\(https?:[^)]*\)/g, '').replace(/\s+AddOns$/i, '').trim() || 'Other';
  const groups = new Map();
  entries.forEach((e, i) => {
    const key = sectionName(e.section);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...e, i });
  });
  const checked = new Set(entries.map((e, i) => (e.enabled && e.valid && !e.managed ? i : -1)).filter((i) => i >= 0));

  const body = modal(
    `Import from ${label.length > 48 ? `…${label.slice(-46)}` : label}`,
    `<div class="import-tools"><input id="importFilter" type="search" placeholder="Filter ${entries.length} addons…" />
       <button class="btn small ghost" data-sel="all">All</button>
       <button class="btn small ghost" data-sel="catalog" title="Only addons verified in the catalog">Catalog only</button>
       <button class="btn small ghost" data-sel="none">None</button></div>
     <div class="import-list">${[...groups]
       .map(
         ([name, items]) => `<div class="import-group" data-group><div class="import-head">${esc(name)}</div>${items
           .map(
             (e) => `<label class="import-row${e.valid && !e.managed ? '' : ' disabled'}" data-text="${esc(`${e.name} ${e.url} ${e.note || ''} ${name}`.toLowerCase())}">
               <input type="checkbox" data-i="${e.i}" ${checked.has(e.i) ? 'checked' : ''} ${e.valid && !e.managed ? '' : 'disabled'} />
               <span class="grow"><span class="name">${esc(e.name)}</span> <span class="sub">${esc(e.owner || '')}${e.branch ? ` · ${esc(e.branch)}` : ''}</span>
               ${e.note ? `<span class="desc">${esc(e.note)}</span>` : ''}</span>
               ${e.managed ? '<span class="badge ok">Installed</span>' : e.inCatalog ? '<span class="badge muted" title="Verified 3.3.5a addon in the catalog">catalog ✓</span>' : ''}
               ${e.valid ? '' : '<span class="badge error">bad URL</span>'}</label>`,
           )
           .join('')}</div>`,
       )
       .join('')}</div>
     <div class="row-end"><span class="sub" id="importCount" style="margin-right:auto"></span>
       <button class="btn" data-act="close">Cancel</button><button class="btn primary" id="importGo">Install selected</button></div>`,
  );

  const boxes = () => [...body.querySelectorAll('input[data-i]')];
  const update = () => {
    const n = boxes().filter((b) => b.checked).length;
    $('#importCount').textContent = `${n} selected`;
    $('#importGo').disabled = !n;
    $('#importGo').textContent = n ? `Install ${n} selected` : 'Install selected';
  };
  body.addEventListener('change', update);
  body.querySelectorAll('[data-sel]').forEach(
    (b) =>
      (b.onclick = () => {
        const mode = b.dataset.sel;
        for (const box of boxes()) {
          if (box.disabled || box.closest('.import-row').hidden) continue;
          box.checked = mode === 'all' || (mode === 'catalog' && entries[Number(box.dataset.i)].inCatalog);
        }
        update();
      }),
  );
  $('#importFilter').oninput = (e) => {
    const f = e.target.value.trim().toLowerCase();
    body.querySelectorAll('.import-row').forEach((row) => (row.hidden = Boolean(f) && !row.dataset.text.includes(f)));
    body.querySelectorAll('[data-group]').forEach((g) => (g.hidden = ![...g.querySelectorAll('.import-row')].some((r) => !r.hidden)));
  };
  $('#importGo').onclick = (e) =>
    withBusy(e.currentTarget, async () => {
      const chosen = boxes()
        .filter((b) => b.checked)
        .map((b) => entries[Number(b.dataset.i)])
        .map(({ url, branch }) => ({ url, branch }));
      state.importing = { done: 0, total: chosen.length };
      body.querySelectorAll('input').forEach((i) => (i.disabled = true));
      try {
        const r = await call(api.importRun, chosen);
        const failed = r.filter((x) => !x.ok);
        const installed = r.filter((x) => x.ok && !x.skipped).length;
        closeModal();
        toast(failed.length ? `Installed ${installed}, ${failed.length} failed (see log)` : `Installed ${installed} addon${installed === 1 ? '' : 's'}`, failed.length > 0);
        if (failed.length) $('#log').hidden = false;
        await refresh();
      } finally {
        state.importing = null;
      }
    });
  update();
}

/* ---------- catalog ---------- */

function renderCatalog() {
  const view = $('#view-catalog');
  const ov = state.overview;
  const list = ov ? ov.catalog : [];
  $('#countCatalog').textContent = list.length;
  if (!list.length) {
    view.innerHTML = `<div class="empty">The catalog couldn't be loaded.<br /><button class="btn" data-act="catalog-refresh">Try again</button></div>`;
    return;
  }
  const localFolders = new Set((ov.unmanaged || []).flatMap((u) => [u.folder, ...u.modules]).map((f) => f.toLowerCase()));
  const cats = [...new Set(list.map((c) => c.category))].sort();
  const shown = list
    .filter((c) => (state.category === 'All' || c.category === state.category) && matches(c.name, c.description, c.author, c.folders.join(' ')))
    .sort((a, b) => (b.stars || 0) - (a.stars || 0) || a.name.localeCompare(b.name));
  view.innerHTML = `<div class="chips">${['All', ...cats]
    .map((c) => `<button class="chip${state.category === c ? ' active' : ''}" data-act="category" data-cat="${esc(c)}">${esc(c)}</button>`)
    .join('')}<button class="btn small ghost" data-act="catalog-refresh" title="Fetch the latest catalog" style="margin-left:auto">↻ Refresh</button></div>
    <div class="grid">${shown
      .map((c) => {
        const local = !c.installed && c.folders.some((f) => localFolders.has(f.toLowerCase()));
        const btn = c.installed
          ? '<span class="badge ok">Installed</span>'
          : local
            ? `<button class="btn small" data-act="cat-link" data-cat-id="${esc(c.id)}" title="You have this addon; link it so it stays updated">Link installed</button>`
            : `<button class="btn small primary" data-act="cat-install" data-cat-id="${esc(c.id)}">Install</button>`;
        return `<div class="card"><div class="card-head"><div class="grow"><div class="name">${esc(c.name)}</div>
          <div class="sub"><a data-act="open" data-url="${esc(c.url)}">${esc(c.author || '')}</a>${c.stars != null ? ` · ★ ${c.stars}` : ''} · ${esc(c.category)}</div></div>${btn}</div>
          <div class="desc wrap">${esc(c.description || '')}</div>
          ${c.folders.length > 1 ? `<div class="sub" title="${esc(c.folders.join(', '))}">${esc(shortList(c.folders, 3))}</div>` : ''}</div>`;
      })
      .join('')}</div>
    ${shown.length ? '' : '<div class="empty">No addons match.</div>'}`;
}

async function catalogInstall(catId, btn, linkLocal) {
  const c = state.overview.catalog.find((x) => x.id === catId);
  await withBusy(btn, async () => {
    const opts = { branch: c.branch || undefined };
    if (linkLocal) {
      const all = new Set(state.overview.unmanaged.flatMap((u) => [u.folder, ...u.modules]).map((f) => f.toLowerCase()));
      opts.adoptFolders = c.folders.filter((f) => all.has(f.toLowerCase()));
      opts.include = null; // the catalog knows the full folder list, so install all of it
    }
    const r = await call(api.add, c.url, opts);
    toast(`Installed ${c.name}`);
    await refresh();
    depsDialog(r.missingDeps);
  });
}

async function historyDialog(id) {
  const body = modal('Backups', '<p class="sub">Loading…</p>');
  const list = await call(api.backups, id).catch((e) => (toast(e.message, true), []));
  body.innerHTML = list.length
    ? `<p class="sub">The last 5 versions are kept. Restoring backs up the current version first, so it can be undone.</p><div class="list">${list
        .map(
          (b) => `<div class="cand"><div class="grow"><div>${esc(b.id.replace(/T(\d\d)-(\d\d)-(\d\d).*/, ' $1:$2:$3'))}
          ${b.meta && b.meta.sha ? `<span class="mono"> · ${esc(b.meta.sha.slice(0, 7))}</span>` : ''}${b.meta && b.meta.uninstalled ? ' · uninstalled' : ''}</div>
          <div class="desc">${esc(b.folders.join(', '))}</div></div>
          <button class="btn small" data-restore="${esc(b.id)}">Restore</button></div>`,
        )
        .join('')}</div>`
    : '<p class="sub">No backups yet. One is made automatically before every update.</p>';
  body.querySelectorAll('[data-restore]').forEach(
    (b) =>
      (b.onclick = () =>
        withBusy(b, async () => {
          await call(api.rollback, id, b.dataset.restore);
          closeModal();
          toast('Restored');
          await refresh();
        })),
  );
}

async function branchDialog(id) {
  const a = state.overview.addons.find((x) => x.id === id);
  const body = modal(`Branch for ${a.title}`, '<p class="sub">Loading branches…</p>');
  const branches = await call(api.branches, id).catch((e) => (toast(e.message, true), [a.branch]));
  body.innerHTML = `<div class="field"><label>Branch</label><select id="branchSel">${branches
    .map((b) => `<option ${b === a.branch ? 'selected' : ''}>${esc(b)}</option>`)
    .join('')}</select></div>
    <div class="row-end"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="branchGo">Switch & install</button></div>`;
  $('#branchGo').onclick = () =>
    withBusy($('#branchGo'), async () => {
      const r = await call(api.changeBranch, id, $('#branchSel').value);
      closeModal();
      toast(r.warnings.length ? r.warnings[0] : 'Branch switched', r.warnings.length > 0);
      await refresh();
    });
}

function moreDialog(id) {
  const a = state.overview.addons.find((x) => x.id === id);
  const body = modal(a.title, `<div class="list">
    <button class="btn" data-m="reinstall">Reinstall current version</button>
    <button class="btn" data-m="ignore">${a.ignored ? 'Stop ignoring updates' : 'Ignore updates (pin this version)'}</button>
    <button class="btn" data-m="unlink">Stop managing (keep files)</button>
    <button class="btn danger" data-m="delete">Uninstall (move files to backups)</button></div>`);
  body.querySelectorAll('[data-m]').forEach(
    (b) =>
      (b.onclick = () =>
        withBusy(b, async () => {
          const m = b.dataset.m;
          if (m === 'reinstall') await call(api.update, [id]);
          if (m === 'ignore') await call(api.ignore, id, !a.ignored);
          if (m === 'unlink') await call(api.remove, id, { deleteFiles: false });
          if (m === 'delete') await call(api.remove, id, { deleteFiles: true });
          closeModal();
          await refresh();
        })),
  );
}

/* ---------- actions ---------- */

async function checkAll() {
  await withBusy($('#btnCheck'), async () => {
    const r = await call(api.check);
    await refresh();
    const n = state.overview.addons.filter((a) => a.status === 'update').length;
    const failed = r.filter((x) => !x.ok).length;
    toast(`${n ? `${n} update${n > 1 ? 's' : ''} available` : 'Everything is up to date'}${failed ? ` · ${failed} failed` : ''}`, failed > 0);
  });
}

async function updateIds(ids, btn) {
  await withBusy(btn, async () => {
    const r = await call(api.update, ids);
    const failed = r.filter((x) => !x.ok);
    const warn = r.flatMap((x) => x.warnings);
    toast(failed.length ? `${failed.length} failed: ${failed[0].error}` : warn.length ? warn[0] : `Updated ${r.length} addon${r.length === 1 ? '' : 's'}`, failed.length > 0);
    await refresh();
  });
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const row = el.closest('tr');
  const id = row && row.dataset.id;
  if (act === 'add') addDialog();
  else if (act === 'close') closeModal();
  else if (act === 'open') api.openUrl(el.dataset.url);
  else if (act === 'update') updateIds([id], el);
  else if (act === 'history') historyDialog(id);
  else if (act === 'branch') branchDialog(id);
  else if (act === 'more') moreDialog(id);
  else if (act === 'link') linkDialog(row.dataset.folder);
  else if (act === 'changes') changesDialog(id);
  else if (act === 'category') {
    state.category = el.dataset.cat;
    renderCatalog();
  } else if (act === 'catalog-refresh')
    withBusy(el, async () => {
      const r = await call(api.refreshCatalog);
      toast(`Catalog: ${r.count} addons`);
      await refresh();
    });
  else if (act === 'cat-install') catalogInstall(el.dataset.catId, el, false);
  else if (act === 'cat-link') catalogInstall(el.dataset.catId, el, true);
  else if (act === 'find-dep') searchDialog(el.dataset.dep, el.dataset.dep, [], null);
  else if (act === 'install-dep')
    withBusy(el, async () => {
      const r = await call(api.installDep, el.dataset.dep);
      toast(`Installed ${el.dataset.dep}`);
      await refresh();
      if (!$('#modal').hidden) closeModal();
      if (r && r.missingDeps && r.missingDeps.length) depsDialog(r.missingDeps);
    });
  else if (act === 'pick') withBusy(el, async () => (await call(api.pickWow)) && refresh());
  else if (act === 'usewow') withBusy(null, async () => (await call(api.useWow, el.dataset.path), refresh()));
  else if (act === 'folder') api.openFolder(el.dataset.which);
  else if (act === 'token' || act === 'token-clear') {
    const host = el.dataset.host;
    const value = act === 'token' ? document.getElementById(`tok-${host}`).value : '';
    if (act === 'token' && !value.trim()) return;
    await withBusy(el, async () => {
      state.settings = await call(api.setToken, host, value);
      toast(value ? `Token for ${host} saved` : `Token for ${host} removed`);
      renderSettings();
    });
  }
});

document.addEventListener('change', async (e) => {
  const key = e.target.dataset && e.target.dataset.setting;
  if (key) state.settings = await call(api.saveSettings, { [key]: e.target.checked });
});

document.querySelectorAll('.tab').forEach(
  (t) =>
    (t.onclick = () => {
      state.tab = t.dataset.tab;
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${state.tab}`));
    }),
);

$('#filter').oninput = (e) => {
  state.filter = e.target.value;
  render();
};
$('#btnCheck').onclick = checkAll;
$('#btnUpdateAll').onclick = (e) => updateIds(null, e.currentTarget);
$('#btnLaunch').onclick = (e) => withBusy(e.currentTarget, () => call(api.launch));
$('#btnAdd').onclick = () => addDialog();
$('#btnImport').onclick = () => importDialog();
$('#wowPath').onclick = $('#btnPickWelcome').onclick = (e) => {
  withBusy(e.currentTarget, async () => {
    if (await call(api.pickWow)) await refresh();
  });
};
$('#modalClose').onclick = closeModal;
// Note: on* handler properties must not return false (that cancels the event),
// so these use block bodies. See test/renderer-handlers.test.js.
$('#modal').onclick = (e) => {
  if (e.target.id === 'modal') closeModal();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});
$('#logToggle').onclick = () => {
  $('#log').hidden = !$('#log').hidden;
};

api.onLog((entry) => {
  const line = document.createElement('div');
  line.className = entry.level;
  line.innerHTML = `<time>${new Date(entry.time).toLocaleTimeString()}</time>${esc(entry.message)}`;
  const log = $('#log');
  log.appendChild(line);
  while (log.children.length > 300) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
  $('#logLast').textContent = entry.message;
  const progress = /^\[(\d+)\/(\d+)\]/.exec(entry.message);
  if (state.importing && progress && $('#importCount')) $('#importCount').textContent = `Installing ${progress[1]} of ${progress[2]}…`;
});

/**
 * After an app update that fixes the install logic, quietly check addons
 * installed by the older logic and restore any files they are missing.
 * It is a no-op once everything has been checked.
 */
async function repairOldInstalls() {
  try {
    const r = await call(api.repair);
    const fixed = r.filter((x) => x.repaired);
    if (fixed.length) {
      toast(`Restored missing files in ${fixed.length} addon${fixed.length === 1 ? '' : 's'}: ${fixed.map((x) => x.id.split('/').pop()).join(', ')}`);
      await refresh();
    }
  } catch {
    /* offline: retried on next start */
  }
}

/* ---------- app updates ---------- */

function appUpdateStatusText() {
  const u = state.appUpdate;
  if (!u) return '';
  if (u.error) return `· couldn't check: ${u.error}`;
  return u.available ? `· v${u.latest} is available` : '· up to date';
}

/** Minimal, safe Markdown → HTML for release notes (escapes first, then formats). */
function notesHtml(md) {
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, (m, t, u) => `<a data-act="open" data-url="${u}">${t}</a>`)
      .replace(/(^|\s)\*([^*]+)\*(?=\s|[.,;:!?)]|$)/g, '$1<i>$2</i>');
  const out = [];
  let list = false;
  for (const raw of String(md).replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.replace(/<img\b[^>]*>/gi, '').replace(/<[^>]+>/g, '').trimEnd();
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (!item && list) {
      out.push('</ul>');
      list = false;
    }
    if (item) {
      if (!list) out.push('<ul>');
      list = true;
      out.push(`<li>${inline(item[1])}</li>`);
    } else if (/^#{1,6}\s/.test(line)) out.push(`<h4>${inline(line.replace(/^#+\s*/, ''))}</h4>`);
    else if (/^>\s?/.test(line)) out.push(`<p class="notes-lead">${inline(line.replace(/^>\s?/, ''))}</p>`);
    else if (/^-{3,}$/.test(line.trim())) out.push('<hr />');
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}

function renderAppUpdate() {
  const el = $('#appUpdate');
  const u = state.appUpdate;
  const show = u && u.available && !u.skipped && !state.appUpdateDismissed;
  el.hidden = !show;
  if (show) {
    el.innerHTML = `<span class="app-update-text">✨ <b>Version ${esc(u.latest)}</b> of AddOn Update Tool is available. You have v${esc(u.current)}.</span>
      <button class="btn small" data-act="app-notes">What's new</button>
      <button class="btn small primary" data-act="app-download">Download</button>
      <button class="btn small ghost" data-act="app-skip" title="Don't show this version again">Skip this version</button>
      <button class="icon" data-act="app-dismiss" aria-label="Hide until next start">✕</button>`;
  }
  const status = $('#appUpdateStatus');
  if (status) status.textContent = appUpdateStatusText();
}

async function checkAppUpdate(manual, btn) {
  try {
    if (btn) btn.disabled = true;
    const r = await call(api.checkAppUpdate, manual);
    if (!r) return;
    state.appUpdate = r;
    if (manual) {
      state.appUpdateDismissed = false;
      toast(r.available ? `Version ${r.latest} is available` : `You have the latest version (v${r.current})`);
      if (r.available) r.skipped = false;
    }
  } catch (e) {
    state.appUpdate = { error: e.message };
    if (manual) toast(`Couldn't check for updates: ${e.message}`, true);
  } finally {
    if (btn) btn.disabled = false;
    renderAppUpdate();
  }
}

function appNotesDialog() {
  const u = state.appUpdate;
  // Drop the GitHub-only footer ("Download … below", compare link); the buttons here cover it.
  const notes = String(u.notes || '').split(/\r?\n-{3,}\s*\r?\n\s*\*\*Download:/)[0];
  const body = modal(`What's new in v${u.latest}`, `<div class="notes">${notesHtml(notes) || '<p class="sub">No release notes.</p>'}</div>
    <div class="row-end"><button class="btn ghost" data-act="open" data-url="${esc(u.url)}">Open on GitHub</button>
      <button class="btn primary" data-act="app-download">Download v${esc(u.latest)}</button></div>`);
  body.scrollTop = 0;
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act^="app-"]');
  if (!el) return;
  const act = el.dataset.act;
  const u = state.appUpdate;
  if (act === 'app-check') checkAppUpdate(true, el);
  else if (act === 'app-notes') appNotesDialog();
  else if (act === 'app-download') {
    api.openUrl(u.download ? u.download.url : u.url);
    toast(u.download ? `Downloading ${u.download.name}. Run it from your Downloads folder.` : 'Opening the release page…');
  } else if (act === 'app-skip') {
    state.settings = await call(api.skipVersion, u.latest);
    u.skipped = true;
    renderAppUpdate();
  } else if (act === 'app-dismiss') {
    state.appUpdateDismissed = true;
    renderAppUpdate();
  }
});

(async () => {
  await refresh();
  checkAppUpdate(false);
  if (!(state.settings && state.settings.wowPath && state.overview && state.overview.addons.length)) return;
  await repairOldInstalls();
  if (state.settings.autoCheck) checkAll();
})();
