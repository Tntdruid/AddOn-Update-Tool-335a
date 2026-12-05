'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

/**
 * App-wide settings stored in the app's data folder.
 * Tokens are kept out of the file where possible: under Electron they are
 * encrypted with safeStorage (DPAPI on Windows); under Tauri they live in a
 * secretStore (Windows Credential Manager) and the file only records the host.
 */
class Settings {
  /**
   * @param {string} dir
   * @param {object} [safeStorage] Electron's safeStorage
   * @param {{get:(host:string)=>Promise<string|null>, set:(host:string, token:string)=>Promise<void>, delete:(host:string)=>Promise<void>}} [secretStore]
   */
  constructor(dir, safeStorage, secretStore) {
    this.file = path.join(dir, 'settings.json');
    this.safe = safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null;
    this.store = secretStore || null;
    this.cache = {};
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

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(this.data, null, 2));
  }

  tokens() {
    const out = {};
    for (const [host, value] of Object.entries(this.data.tokens || {})) {
      try {
        if (value.store) out[host] = this.cache[host];
        else out[host] = value.enc && this.safe ? this.safe.decryptString(Buffer.from(value.enc, 'base64')) : value.plain;
      } catch {
        /* unreadable on this machine */
      }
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
    } else if (this.safe) this.data.tokens[host] = { enc: this.safe.encryptString(token).toString('base64') };
    else this.data.tokens[host] = { plain: token };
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
    };
  }
}

module.exports = { Settings };
