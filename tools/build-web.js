#!/usr/bin/env node
'use strict';

/**
 * Build the web assets for the Tauri app into dist-web/:
 *  - bridge.js: src/tauri/bridge.js + the shared backend and core, bundled for the
 *    webview, with node:fs/promises and node:path replaced by the Tauri shims;
 *  - the renderer (index.html, app.js, styles.css, logo.svg) as-is, except that
 *    index.html loads bridge.js before app.js and leaves the CSP to Tauri.
 *
 *   node tools/build-web.js
 */

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist-web');
const RENDERER = path.join(ROOT, 'src', 'renderer');
const SHIMS = path.join(ROOT, 'src', 'tauri', 'shims');

const nodeShims = {
  name: 'node-shims',
  setup(build) {
    build.onResolve({ filter: /^(node:)?(fs\/promises|path)$/ }, (args) => ({
      path: path.join(SHIMS, /path$/.test(args.path) ? 'path.js' : 'fs-instance.js'),
    }));
    // Anything else from Node must not sneak into the webview bundle.
    build.onResolve({ filter: /^node:/ }, (args) => ({ errors: [{ text: `${args.path} is not available in the Tauri webview` }] }));
  },
};

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'tauri', 'bridge.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    outfile: path.join(OUT, 'bridge.js'),
    plugins: [nodeShims],
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
  });

  for (const f of ['app.js', 'styles.css', 'logo.svg']) fs.copyFileSync(path.join(RENDERER, f), path.join(OUT, f));

  let html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
  const before = html;
  html = html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, ''); // Tauri sets the CSP (tauri.conf.json)
  html = html.replace('<script src="app.js"></script>', '<script src="bridge.js"></script>\n  <script src="app.js"></script>');
  if (html === before || !html.includes('bridge.js')) throw new Error('index.html did not have the expected CSP meta tag and app.js script');
  fs.writeFileSync(path.join(OUT, 'index.html'), html);

  const size = fs.statSync(path.join(OUT, 'bridge.js')).size;
  console.log(`dist-web ready (bridge.js ${(size / 1024).toFixed(0)} KB)`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
