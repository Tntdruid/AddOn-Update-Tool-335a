<p align="center"><img src="assets/logo.png" width="72" alt="" /></p>

<h1 align="center">Changelog</h1>

<p align="center">All notable changes to AddOn Update Tool 3.3.5a.<br />
Downloads are on the <a href="https://github.com/Tntdruid/AddOn-Update-Tool-335a/releases">Releases</a> page.</p>

---

## [Unreleased]

---

## [0.6.0] — 2026-12-05

> **Lighter, faster, portable.** The app is now a single ~7 MB exe that starts quickly and keeps its settings next to itself. It used to be a ~110 MB Electron app. It looks and works the same, and anyone can now suggest addons for the catalog.

### ✨ New
- **A much smaller, faster app.** It is built with Tauri on the WebView2 that comes with Windows 10 and 11, instead of Electron. The download drops from ~110 MB to ~7 MB, and it starts quickly because it no longer unpacks itself on every start. The look and every feature are unchanged.
- **Portable settings.** Settings are saved in `AddonUpdateTool.settings.json` next to the exe, so the folder carries them. If the exe sits in a folder that isn't writable, they go to `%APPDATA%` instead. *Settings → About* shows where they are.
- **Your settings come along.** The first time you start it, your WoW folder and preferences are moved over from the previous version.
- **Access tokens in Windows Credential Manager**, never in a file.
- **Suggest an addon.** Anyone can open a "Suggest an addon" issue with a GitHub link. A bot checks it with the app's own install logic, replies with the result, and opens a pull request that adds it to the catalog. Merged additions show up under *Browse* without an app update.

### ⚠️ Good to know
- Tokens saved in version 0.5 or older can't be moved (the old app encrypted them with its own key). The app says which ones; save them again under *Settings*.
- If Windows reports that WebView2 is missing (rare on Windows 10/11), install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) from Microsoft.

### 🧰 For contributors
- Electron and electron-builder are gone: the project went from 287 to 11 npm packages, with 0 known vulnerabilities. The app logic lives in `src/app/backend.js`. A small Tauri bridge runs it in the webview with shims for `node:fs`/`node:path`, and `src-tauri/` holds a minimal Rust shell. The core's install and update test suites also run through those shims.
- Releases are built by GitHub Actions on Windows with Rust. Pull requests get the exe as an artifact to try.
- `tools/build-catalog.js --add <link>` verifies and adds a single addon. A weekly GitHub Actions job rebuilds the whole catalog and opens a pull request with what was added, removed or changed. Repos that fail to load during a rebuild keep their previous entry instead of dropping out.
- Dependabot fixes for the old Electron build tools (`tar`, `cross-spawn`, `minimatch`) landed before Electron was removed. They never affected the app itself.

---

## [0.5.2] — 2026-12-02

> **QuestieAzeroth gets a folder of its own.**

### 🔄 Changed
- **QuestieAzeroth** installs into its own folder, `QuestieAzeroth`, instead of `Questie-335`, so it is no longer confused with other Questie-335 versions.

---

## [0.5.1] — 2026-11-30

> **QuestieAzeroth joins the catalog.** Addons that ship a fallback TOC install under the right name.

### ✨ New
- New in the catalog: **QuestieAzeroth**, Questie-335 for AzerothCore with mod-individual-progression, made to work with AzerothQuest (289 → 290 addons).

### 🐛 Fixed
- **Addons with a fallback TOC could not be installed.** A `.toc` with `## Interface: 00000` is never loaded by the game; QuestieAzeroth ships one (`Questie.toc`) that only tells you to rename the folder. Next to `Questie-335.toc` it left the app unable to name the folder. Such fallback TOCs are now ignored when the folder has a real one, so QuestieAzeroth installs as `Questie-335`.

---

## [0.5.0] — 2026-11-29

> **Keeps itself in shape.** The app tells you when a new version is out, and quietly restores files that older versions left out of your addons.

### ✨ New
- **App update notice.** At startup the app checks GitHub Releases for a newer version of itself. If there is one, a banner shows it with *What's new* (the release notes), *Download* (fetches the new portable exe) and *Skip this version*. *Settings → About* has a *Check for updates* button, and *Settings → Behaviour* can turn the check off.
- **Automatic repair of older installs.** At startup the app checks, once, the addons installed by earlier versions. It compares them with the same commit, so nothing is upgraded silently, and restores files they are missing, such as the textures and fonts in `Images/` or `Media/` that versions before 0.4.1 left out. Only incomplete addons are reinstalled (with a backup), and a message lists them. Later starts skip the check. If you're offline, it is retried next time.

---

## [0.4.1] — 2026-11-29

> **Nothing left behind.** Addons keep their textures, fonts and sounds from `Images/` and `Media/` folders, and AzerothQuest joins the catalog.

### ✨ New
- New in the catalog: **AzerothQuest**, a quest guide for 3.3.5a and AzerothCore, and Questie Auto TomTom (287 → 289 addons).

### 🐛 Fixed
- **Textures, fonts and sounds in `Images/` or `Media/` folders were left out** for addons that sit at the root of their repository. For example, AzerothQuest's arrow, and the graphics or fonts of Afflicted3, ElvUI Extras, Enemy Cooldowns, Equipence, Gladdy, Johnny's Professions, Johnny's Raid Comp, MinimapButtonButton, PlatesClasses and RatingBuster. Such folders are now kept whenever they hold files the game can load, while `tests/`, `docs/` and `screenshots/` are still skipped. Click *Reinstall* (⋯ menu) on affected addons, or wait for their next update.

---

## [0.4.0] — 2026-11-28

> **Modules and libraries.** Install the client addon that sits inside a server module straight from its folder link, and fix a missing Ace3 with one click. The catalog grows to 287 addons.

### ✨ New
- **Links to a folder inside a repo.** Paste a link such as `…/tree/main/addon/PocketVendor`, and only that folder is installed and updated. This suits AzerothCore modules that ship a client addon next to the server code.
- **Ace3 in the catalog.** It comes from [Tntdruid/Ace3](https://github.com/Tntdruid/Ace3), the official Release-r960 (the last Ace3 release for WotLK), so a missing Ace3 dependency installs with one click.
- New in the catalog: MobLootTracker, MyAutoVendor, PocketVendor and PocketStorage. **The catalog grows from 279 to 287 addons.**

### 🐛 Fixed
- A folder link was read as a branch name, which caused a misleading "branch does not exist" warning.
- The missing-dependency warning after an install named another addon that also lacked the dependency, instead of the one just installed.

### 🧰 For contributors
- The build tools no longer pull in a vulnerable `minimatch` (CVE-2026-118764). An npm override lifts only the affected versions to 11.0.1 or newer. It only touched the tooling that builds the exe; the app itself was never affected.

---

## [0.3.0] — 2026-11-21

> **Bring your list.** Import shared addon lists, such as the one from [WoW-3.3.5a-Addons](https://github.com/NoM0Re/WoW-3.3.5a-Addons), and pick what to install from a checklist. The catalog grows to 279 verified addons.

<img src="assets/screenshots/import.png" alt="Import checklist" width="720" />

### ✨ New
- **Import checklist.** *Import config* now reads a file **or a link**, including shared lists where every entry is commented out with `#`. You get a checklist grouped by the list's own sections, with notes, "Installed" and "catalog ✓" badges, a filter, and *All / Catalog only / None* buttons. Progress shows while the addons install.
- **Smarter branches.** If a config names a branch that no longer exists (e.g. `main` when the repo uses `master`), the best existing branch is used and you get a warning, instead of the install failing.

### ⚡ Improved
- **Catalog: 225 → 279 addons.** It now also includes the curated WoW-3.3.5a-Addons list; each addon is still checked for `Interface: 30300`.
- The app uses whichever catalog copy is newer, the bundled one or the online one.
- Searching in the import list also matches repository names.

### 🐛 Fixed
- **You couldn't type in the *Add from URL* dialog**, and checkboxes inside dialogs couldn't be ticked. A keyboard and click handler cancelled the events. A new test guards against this.
- Commit hashes ("old → new") in the *Installed* column no longer wrap onto two lines.

### 🧰 For contributors
- `tools/build-catalog.js` accepts `seedConfigs` (links to AddOns-Update-Tool configs) as trusted sources.

---

## [0.2.0] — 2026-11-21

> **Find, inspect and fix.** Browse a catalog of 225 verified 3.3.5a addons, see what an update changes before you install it, and fix missing dependencies with one click.

<img src="assets/screenshots/browse.png" alt="Browse tab" width="720" />

### ✨ New
- **Browse tab.** A catalog of **225 verified 3.3.5a addons**, including ElvUI, DBM, WeakAuras, Skada, Details, Auctionator and Bagnon. It has categories and search and is sorted by popularity. Click *Install* to add one, or *Link installed* for addons you already have.
- **See what's new.** The *Changes* button lists the commits between your version and the latest, with author, date and link, before you update.
- **Missing dependencies.** If an addon needs something you don't have (e.g. `DBM-Core`), you get a warning and an *Install* button that fetches it from the catalog. This also happens right after an install.
- **Repo links.** Each addon has a *Repo ↗* button, the status bar shows the version and links to GitHub, and *Settings → About* links to releases and issues.

### ⚡ Improved
- The catalog is fetched from this repository, so it grows without a new app release. Offline, the bundled copy is used.
- *Find repo…* suggests the catalog match first.

### 🐛 Fixed
- The version shown in the app was Electron's version in some cases.

### 🧰 For contributors
- `tools/build-catalog.js` builds the catalog from GitHub and keeps only addons whose `.toc` says `Interface: 30300`. `tools/catalog-config.json` holds overrides.

---

## [0.1.0] — 2026-11-21

> **First release.** A modern, GUI-based take on [AddOns-Update-Tool](https://github.com/alchem1ster/AddOns-Update-Tool): pick your Wow.exe, paste a URL, and stay up to date.

<img src="assets/screenshots/managed.png" alt="Managed addons" width="720" />

### ✨ New
- **Desktop app** for updating addons from **GitHub, GitLab and Codeberg/Gitea**.
- **Smart branch picking.** A `wotlk` or `3.3.5` branch is chosen automatically when one exists. Wrath *Classic* branches are skipped.
- **Cheap update checks.** Responses are cached with ETags, so checks barely touch GitHub's 60-requests-per-hour limit.
- **Compatibility warnings** for addons built for newer clients than 3.3.5a.
- **Smart folder detection.** Fixes `Repo-master` folder names, finds nested addons, keeps embedded libs, and handles multi-module repos such as DBM.
- **Safe installs with one-click rollback.** Files are staged first, and the last 5 versions of each addon are kept.
- **Installed, not linked.** Finds a repository for addons you already have.
- **Import** of `config.yaml` / `config.json` from the original tool.
- **Optional access tokens**, encrypted with Windows DPAPI, and a **▶ Play** button.

### 🧰 For contributors
- GitHub Actions run the tests on every push and build a portable `.exe` release for every `v*` tag.

[Unreleased]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Tntdruid/AddOn-Update-Tool-335a/releases/tag/v0.1.0
