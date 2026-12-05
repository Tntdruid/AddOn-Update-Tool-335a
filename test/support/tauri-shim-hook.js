'use strict';

/**
 * Preload (node --require) that makes the app's own modules (src/) use the Tauri
 * shims instead of Node's fs and path, the way the Tauri bundle does. Test files
 * and helpers keep the real modules. On Windows the path shim is used too; on
 * other systems the real node:path stays, since the shim only knows Windows paths.
 */

const Module = require('node:module');
const path = require('node:path');

const SRC = path.join(__dirname, '..', '..', 'src') + path.sep;
const fsShim = require('../../src/tauri/shims/fs').createFs(require('./fake-tauri-fs'), { join: path.join });
const pathShim = require('../../src/tauri/shims/path');

const original = Module._load;
Module._load = function load(request, parent, ...rest) {
  const fromApp = parent && parent.filename && parent.filename.startsWith(SRC) && !parent.filename.includes(`${path.sep}tauri${path.sep}`);
  if (fromApp && (request === 'node:fs/promises' || request === 'fs/promises')) return fsShim;
  if (fromApp && process.platform === 'win32' && (request === 'node:path' || request === 'path')) return pathShim;
  return original.call(this, request, parent, ...rest);
};
