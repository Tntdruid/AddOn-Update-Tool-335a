<p align="center"><img src="assets/logo.png" width="128" alt="logo" /></p>

# AddOn Update Tool 3.3.5a

A desktop app that keeps World of Warcraft **3.3.5a (WotLK Azerothcore)** addons up to date from GitHub, GitLab and Gitea/Codeberg. It is a modern take on [alchem1ster/AddOns-Update-Tool](https://github.com/alchem1ster/AddOns-Update-Tool).

<p align="center"><img src="assets/screenshots/managed.png" alt="Managed addons with available updates" width="900" /></p>

<table>
<tr>
<td width="50%"><img src="assets/screenshots/browse.png" alt="Browse the catalog of 3.3.5a addons" /><br /><b>Browse</b>: 280+ verified 3.3.5a addons, one-click install</td>
<td width="50%"><img src="assets/screenshots/changes.png" alt="Changes since your version" /><br /><b>Changes</b>: see what's new before you update</td>
</tr>
<tr>
<td width="50%"><img src="assets/screenshots/dependencies.png" alt="Unlinked addons and missing dependencies" /><br /><b>Installed, not linked</b>: link addons you already have, and fix missing dependencies</td>
<td width="50%"><img src="assets/screenshots/import.png" alt="Import checklist" /><br /><b>Import</b>: load a shared list (file or link) and pick what to install</td>
</tr>
</table>

## What it does better

| | Original | This tool |
|---|---|---|
| Interface | Console | Desktop GUI: one ~7 MB exe (Tauri on the WebView2 built into Windows) |
| Setup | Hand-written `config.yaml` | Paste a URL, link addons you already have, or import a config (file or link) and tick what you want, including shared lists where every line is commented out |
| Download | Full `git clone` | Downloads only the archive for the newest commit |
| Update check | Clones each time | One cached API call per addon (ETag). A 304 response does not count against GitHub's rate limit |
| Branch | You choose it | Picks a `wotlk`/`3.3.5` branch automatically when one exists, skipping Wrath *Classic* branches. If a config names a branch that no longer exists, the best existing one is used |
| Compatibility | — | Reads `## Interface` and warns about addons built for newer clients |
| Folder names | — | Fixes `Repo-master` folders, finds addons nested deep in the repo, and keeps embedded libs inside their addon |
| Collection repos | — | Linking one folder to a repo with many addons installs only that folder |
| Safety | Backup | Writes to staging first, then swaps folders in. If an install fails, the previous version is restored |
| Rollback | Manual | Keeps the last 5 versions per addon. Restore with one click, and a restore can itself be undone |
| Finding addons | Know the URL | **Browse** tab: a catalog of 280+ verified 3.3.5a addons (every entry has an `Interface: 30300` .toc), with categories and one-click install |
| Before updating | — | **Changes** shows the commits between your version and the new one |
| Dependencies | — | Warns when a required dependency (`## Dependencies`) is missing and installs it from the catalog with one click |
| Unknown addons | — | Lists installed addons that aren't linked to a repo and suggests repos from the `.toc` file and a GitHub search |
| Tokens | — | Optional tokens per host, kept in Windows Credential Manager |

## Download

Get `AddonUpdateTool-x.y.z-portable.exe` from [Releases](https://github.com/Tntdruid/AddOn-Update-Tool-335a/releases/latest). No installation is needed. It uses WebView2, which comes with Windows 10 and 11. If it's missing, install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) from Microsoft. Releases are built automatically by GitHub Actions when a `v*` tag is pushed.

The app is portable: its settings are saved in `AddonUpdateTool.settings.json` next to the exe. Put it in your WoW folder and everything stays together. If that folder isn't writable, the settings go to `%APPDATA%dk.addonupdatetool.wotlk` instead. Access tokens are kept in Windows Credential Manager, never in the file. Coming from version 0.5 or older? Your settings are moved over the first time you start it, but saved tokens have to be entered again.

## Usage

1. Start the app and select `Wow.exe`. If the exe sits in the WoW folder, it finds the folder on its own.
2. **+ Add from URL**: paste e.g. `https://github.com/Zidras/DBM-Warmane`.
3. **Installed, not linked**: use **Find repo…** to link addons you already have.
4. **Check for updates**, then **Update all**, then **▶ Play**.

The tool stores its state in `AddonUpdateTool.json` next to `Wow.exe` and its backups in `Interface/AddOns.backups`. SavedVariables (`WTF/`) are never touched.

## Suggest an addon

Missing an addon under **Browse**? [Open a "Suggest an addon" issue](https://github.com/Tntdruid/AddOn-Update-Tool-335a/issues/new?template=suggest-addon.yml) with its GitHub link. A bot checks it within a couple of minutes: the addon needs a `.toc` with `## Interface: 30300`. If it passes, the bot opens a pull request, and once that is merged the addon appears in the app without an update. If it doesn't pass, the bot replies with the reason.

## Development

```powershell
npm install
npm start        # run the app
npm test         # node:test suite
npm run dist     # build the exe (needs Rust, see below)
```

Structure:

- `src/core/`: platform-independent logic (TOC parser, providers, archive analysis, installer, updater), fully covered by tests
- `src/app/`: the backend behind the UI (settings, tokens, every action the UI can call). The shell only supplies a small "host" (dialogs, links, starting Wow.exe, token store), so the backend is tested on Node with a fake one
- `src/tauri/` and `src-tauri/`: Tauri shell. The backend runs in the system's WebView2, with `node:fs`/`node:path` replaced by small shims over Tauri's fs plugin, and a few Rust commands (start Wow.exe, tokens in Windows Credential Manager)
- `src/renderer/`: UI in plain HTML/CSS/JS, with no framework
- `src/catalog/addons.json`: the addon catalog. The app fetches the latest copy from this repo, so catalog updates need no new release

### Building the exe

GitHub Actions builds the exe on Windows: for every pull request (`.github/workflows/tauri.yml`, which uploads it as an artifact) and for every release tag (`build.yml`). To build locally you need [Rust](https://rustup.rs) and the Visual Studio C++ Build Tools:

```powershell
npm run build:web     # bundle the web part into dist-web/
npm run dist          # src-tauri/target/release/AddonUpdateTool.exe
```

`npm test` also runs the core's install and update test suites through the Tauri shims (`test/tauri-shims.test.js`).

### Updating the catalog

```powershell
$env:GITHUB_TOKEN = gh auth token; node tools/build-catalog.js
```

The script searches GitHub for 3.3.5a addons and keeps only repos whose main addon has `## Interface: 30300`. It uses the same folder detection as the app. To force-include or exclude repos, or to override names and categories, edit `tools/catalog-config.json`.

GitHub Actions keeps the catalog up to date in two ways:

- **Catalog request** (`.github/workflows/catalog-request.yml`): on a "Suggest an addon" issue, it runs `node tools/build-catalog.js --add <link>`, comments the result, and opens a pull request that closes the issue.
- **Catalog refresh** (`.github/workflows/catalog-refresh.yml`): every Monday, and on demand from the Actions tab, it rebuilds the whole catalog. It opens a pull request only when addons were added, removed or changed. Star counts and descriptions alone don't count.

Nothing reaches `main` until a maintainer merges the pull request.
