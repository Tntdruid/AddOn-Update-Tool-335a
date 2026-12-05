'use strict';

// node:fs/promises for the Tauri bundle (build-web maps the import here).
module.exports = require('./fs').createFs(require('@tauri-apps/plugin-fs'));
