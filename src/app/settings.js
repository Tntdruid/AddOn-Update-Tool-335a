'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

/** Settings worth carrying over from an older settings file. */
const CARRY = ['wowPath', 'recentWowPaths', 'autoCheck', 'closeOnLaunch', 'checkAppUpdates', 'skipVersion'];

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Can we create files in this folder? (Program Files, read-only drives: no.) */
async function writableDir(dir) {
  const probe = path.join(dir, `.aut-write-test-${Date.now()}`);
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(probe, 'ok');
    await fs.rm(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Pick where settings live: the first candidate, in order of preference, that
 * either has a file already or sits in a writable folder. So settings move next to
 * the exe as soon as that is possible, and only fall back (e.g. to app data) when
 * the exe's folder is read-only.
 * @param {string[]} candidates settings file paths, preferred first
 * @returns {Promise<{file:string, existed:boolean}>}
 */
async function chooseSettingsFile(candidates) {
  for (const file of candidates) {
    if (await exists(file)) return { file, existed: true };
    if (await writableDir(path.dirname(file))) return { file, existed: false };
  }
  return { file: candidates[candidates.length - 1], existed: false };
}

/**
 * App-wide settings in a JSON file (next to the exe when possible).
 * Tokens never go into the file when a secretStore is available (Windows
 * Credential Manager): the file only records which hosts have one.
 */
class Settings {
  /**
   * @param {string} file settings file path
   * @param {{get:(host:string)=>Promise<string|null>, set:(host:string, token:string)=>Promise<void>, delete:(host:string)=>Promise<void>}} [secretStore]
   */
  constructor(file, secretStore) {
    this.file = file;
    this.store = secretStore || null;
    this.cache = {};
    this.migratedFrom = null;
    this.data = { wowPath: null, recentWowPaths: [], tokens: {}, autoCheck: true, closeOnLaunch: false, checkAppUpdates: true, skipVersion: null };
  }

  async load() {
    try {
      Object.assign(this.data, JSON.parse(await fs.readFile(this.file, 'utf8')));
    } catch {
      /* first run */
    }
    if (this.store) {
      for (const [host, value] of Object.entries(this.data.tokens || {})) {
        if (!value || !value.store) continue;
        try {
          const token = await this.store.get(host);
          if (token) this.cache[host] = token;
        } catch {
          /* not available on this machine */
        }
      }
    }
    return this;
  }

  /**
   * Carry settings over from an older file (an earlier version kept them elsewhere).
   * Tokens already in the secret store come along; tokens that were encrypted by the
   * Electron version can't be read and are reported so the user can save them again.
   * @returns {Promise<{from:string, lostTokens:string[]}|null>}
   */
  async migrateFrom(legacyFiles) {
    for (const file of legacyFiles) {
      if (!file || file === this.file) continue;
      let old;
      try {
        old = JSON.parse(await fs.readFile(file, 'utf8'));
      } catch {
        continue;
      }
      for (const k of CARRY) if (old[k] !== undefined && old[k] !== null) this.data[k] = old[k];
      const lostTokens = [];
      for (const [host, value] of Object.entries(old.tokens || {})) {
        if (value && value.store && this.store) {
          this.data.tokens[host] = { store: true };
          const token = await this.store.get(host).catch(() => null);
          if (token) this.cache[host] = token;
        } else if (value && value.plain) await this.setToken(host, value.plain);
        else lostTokens.push(host);
      }
      this.migratedFrom = file;
      await this.save();
      return { from: file, lostTokens };
    }
    return null;
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(this.data, null, 2));
  }

  tokens() {
    const out = {};
    for (const [host, value] of Object.entries(this.data.tokens || {})) {
      if (value && value.store && this.cache[host]) out[host] = this.cache[host];
      else if (value && value.plain) out[host] = value.plain;
    }
    return out;
  }

  async setToken(host, token) {
    this.data.tokens = this.data.tokens || {};
    if (!token) {
      if (this.store && this.data.tokens[host] && this.data.tokens[host].store) await this.store.delete(host);
      delete this.data.tokens[host];
      delete this.cache[host];
    } else if (this.store) {
      await this.store.set(host, token);
      this.cache[host] = token;
      this.data.tokens[host] = { store: true };
    } else this.data.tokens[host] = { plain: token };
  }

  /** Public view without secrets. */
  view() {
    return {
      wowPath: this.data.wowPath,
      recentWowPaths: this.data.recentWowPaths || [],
      autoCheck: this.data.autoCheck !== false,
      closeOnLaunch: Boolean(this.data.closeOnLaunch),
      checkAppUpdates: this.data.checkAppUpdates !== false,
      skipVersion: this.data.skipVersion || null,
      tokenHosts: Object.keys(this.data.tokens || {}),
      settingsFile: this.file,
    };
  }
}

module.exports = { Settings, chooseSettingsFile, writableDir };
