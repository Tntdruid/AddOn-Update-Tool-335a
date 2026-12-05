'use strict';

/**
 * node:fs/promises, as far as the app uses it, on top of Tauri's fs plugin.
 * createFs() takes the plugin module so tests can run it against a fake.
 *
 * Error codes follow Node where the app checks them (ENOENT), so code like
 * "settings file missing = first run" works unchanged.
 */

function enoent(p) {
  const err = new Error(`ENOENT: no such file or directory, '${p}'`);
  err.code = 'ENOENT';
  return err;
}

/**
 * @param {typeof import('@tauri-apps/plugin-fs')} tfs
 * @param {{join?:(a:string, b:string)=>string}} [opts] path join (Windows by default)
 */
function createFs(tfs, opts = {}) {
  const join = opts.join || ((a, b) => `${String(a).replace(/[\\/]+$/, '')}\\${b}`);

  /** Re-throw plugin errors as ENOENT when the path doesn't exist. */
  async function guard(p, fn) {
    try {
      return await fn();
    } catch (err) {
      if (err && err.code) throw err;
      let missing = false;
      try {
        missing = !(await tfs.exists(p));
      } catch {
        /* keep the original error */
      }
      if (missing) throw enoent(p);
      throw err instanceof Error ? err : new Error(String(err));
    }
  }

  const api = {
    async readFile(p, opts) {
      const enc = typeof opts === 'string' ? opts : opts && opts.encoding;
      return guard(p, () => (enc ? tfs.readTextFile(p) : tfs.readFile(p)));
    },

    async writeFile(p, data) {
      if (typeof data === 'string') return tfs.writeTextFile(p, data);
      return tfs.writeFile(p, data instanceof Uint8Array ? data : new Uint8Array(data));
    },

    async readdir(p, opts) {
      const entries = await guard(p, () => tfs.readDir(p));
      if (!(opts && opts.withFileTypes)) return entries.map((e) => e.name);
      return entries.map((e) => ({
        name: e.name,
        isDirectory: () => Boolean(e.isDirectory),
        isFile: () => Boolean(e.isFile),
        isSymbolicLink: () => Boolean(e.isSymlink),
      }));
    },

    async mkdir(p, opts) {
      if (await tfs.exists(p)) {
        if (opts && opts.recursive) return undefined;
        const err = new Error(`EEXIST: file already exists, mkdir '${p}'`);
        err.code = 'EEXIST';
        throw err;
      }
      return tfs.mkdir(p, { recursive: Boolean(opts && opts.recursive) });
    },

    async rm(p, opts) {
      if (!(await tfs.exists(p))) {
        if (opts && opts.force) return;
        throw enoent(p);
      }
      await tfs.remove(p, { recursive: Boolean(opts && opts.recursive) });
    },

    async rmdir(p) {
      await guard(p, () => tfs.remove(p));
    },

    async rename(from, to) {
      await guard(from, () => tfs.rename(from, to));
    },

    async access(p) {
      if (!(await tfs.exists(p))) throw enoent(p);
    },

    /** Recursive copy of a file or folder (the plugin only copies single files). */
    async cp(from, to, opts) {
      if (!(await tfs.exists(from))) throw enoent(from);
      let entries = null;
      try {
        entries = await tfs.readDir(from);
      } catch {
        entries = null; // a file
      }
      if (!entries) return tfs.copyFile(from, to);
      if (!(opts && opts.recursive)) throw new Error(`EISDIR: ${from} is a directory`);
      await api.mkdir(to, { recursive: true });
      for (const e of entries) {
        if (e.isDirectory) await api.cp(join(from, e.name), join(to, e.name), opts);
        else await tfs.copyFile(join(from, e.name), join(to, e.name));
      }
      return undefined;
    },
  };
  return api;
}

module.exports = { createFs, enoent };
