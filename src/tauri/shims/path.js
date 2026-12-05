'use strict';

/**
 * The parts of node:path the app uses, with Windows rules, for the Tauri build
 * (the webview has no node:path). Accepts "/" and "\" and always returns "\".
 */

const sep = '\\';

function split(p) {
  return String(p).replace(/\//g, sep).split(sep);
}

function normalize(p) {
  const s = String(p).replace(/\//g, sep);
  const unc = s.startsWith('\\\\');
  const drive = /^[A-Za-z]:/.exec(s);
  const prefix = unc ? '\\\\' : drive ? drive[0] : '';
  const rest = s.slice(prefix.length);
  const absolute = unc || rest.startsWith(sep);
  const out = [];
  for (const part of rest.split(sep)) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (!absolute) out.push('..');
    } else out.push(part);
  }
  const body = out.join(sep);
  if (unc) return prefix + body;
  return prefix + (absolute ? sep : '') + body || '.';
}

function join(...parts) {
  const filtered = parts.filter((p) => p !== '' && p != null);
  return filtered.length ? normalize(filtered.join(sep)) : '.';
}

function dirname(p) {
  const n = normalize(p);
  const i = n.lastIndexOf(sep);
  if (i < 0) return /^[A-Za-z]:$/.test(n) ? n : '.';
  if (i === 2 && /^[A-Za-z]:\\/.test(n)) return n.slice(0, 3); // "C:\file" -> "C:\"
  return i === 0 ? sep : n.slice(0, i);
}

function basename(p, ext) {
  const parts = split(p).filter(Boolean);
  let b = parts.length ? parts[parts.length - 1] : '';
  if (ext && b.toLowerCase().endsWith(ext.toLowerCase()) && b.length > ext.length) b = b.slice(0, -ext.length);
  return b;
}

/** Relative path from `from` to `to` (case-insensitive, like Windows). */
function relative(from, to) {
  const a = normalize(from).split(sep).filter(Boolean);
  const b = normalize(to).split(sep).filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join(sep);
}

module.exports = { sep, join, dirname, basename, relative, normalize };
