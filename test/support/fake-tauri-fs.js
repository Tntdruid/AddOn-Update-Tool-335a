'use strict';

/**
 * A stand-in for @tauri-apps/plugin-fs backed by Node's fs, behaving like the
 * real plugin where it matters: errors are plain Errors without Node's `code`,
 * readFile returns a Uint8Array, readDir returns {name, isDirectory, isFile, isSymlink}.
 */

const fs = require('node:fs/promises');

const plain = async (fn) => {
  try {
    return await fn();
  } catch (err) {
    throw new Error(String(err && err.message ? err.message : err)); // no .code, like the plugin
  }
};

module.exports = {
  readFile: (p) => plain(async () => new Uint8Array(await fs.readFile(p))),
  readTextFile: (p) => plain(() => fs.readFile(p, 'utf8')),
  writeFile: (p, data) => plain(() => fs.writeFile(p, data)),
  writeTextFile: (p, text) => plain(() => fs.writeFile(p, text)),
  readDir: (p) =>
    plain(async () =>
      (await fs.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, isDirectory: d.isDirectory(), isFile: d.isFile(), isSymlink: d.isSymbolicLink() })),
    ),
  mkdir: (p, o = {}) => plain(() => fs.mkdir(p, { recursive: Boolean(o.recursive) })),
  // Like the plugin (Rust remove_dir / remove_dir_all / remove_file): an empty folder
  // can be removed without `recursive`.
  remove: (p, o = {}) =>
    plain(async () => {
      const st = await fs.stat(p);
      if (st.isDirectory() && !o.recursive) return fs.rmdir(p);
      return fs.rm(p, { recursive: Boolean(o.recursive) });
    }),
  rename: (a, b) => plain(() => fs.rename(a, b)),
  copyFile: (a, b) => plain(() => fs.copyFile(a, b)),
  exists: async (p) => {
    try {
      await fs.access(p);
      return true;
    } catch {
      return false;
    }
  },
};
