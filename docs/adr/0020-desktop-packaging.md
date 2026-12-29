# 20. Desktop Packaging for Non-Developers

Date: 2026-12-27

## Status

Proposed (2026-12-27). Nothing is built. It does not change ADR 0002: the product stays local-first and single-user.

## Context

ADR 0002 names it as a cost that real users are mostly developers. Installing today needs git, Node.js, pnpm, a terminal and a generated key, and stopping the app means Ctrl-C. The wish is for non-developers with a laptop to use it.

## Decision

1. **Ship a download with Node.js and the built app inside,** plus a shortcut that starts it and opens it in the browser.
2. **Windows:** an `.exe` installer. **Linux:** a `.deb`. **macOS:** a `.dmg`, only when someone asks, since opening without security warnings needs Apple's paid developer program.
3. **Windows first,** on the assumption (not checked) that most non-developer laptop users are on it. If no Windows machine is available, the `.deb` is built first to prove the packaging, which says nothing about Windows.
4. **The app inside is the same on every system.** Only the wrapper, the folders and process handling differ.

## Work needed

- **Recovery key:** created on first launch and shown on the welcome screen to be saved. ADR 0009 says the app never writes env files, so it needs an amendment.
- **Folders:** data and the key go in per-user folders that survive an update or reinstall, with the key still outside the data folder.
- **Worker:** it runs through `tsx`, a development dependency, so it must be compiled for the package.
- **Stopping:** a visible Quit, and a second click on the shortcut reopens the running app.
- **Windows process handling:** `scripts/launcher.ts` stops its processes by process group, which is POSIX only. From reading the code (untested), stopping and the restart after a restore would fail on Windows.

## Order

Each step needs its own approval.

1. **Trial on the first system:** the encrypted database opens, and start, stop, backup and restore work. Stop here if they do not.
2. **Package:** installer, per-user folders, automatic key, shortcut.
3. **First run:** simpler wording and setup steps, AI left off.
4. **Clipper:** publish it to the Chrome Web Store, since "Load unpacked" is too much to ask.

## Alternatives Considered

| Option | Why not |
|:---|:---|
| Hosted web app (multi-device, phone) | Discussed 2026-12-27 and set aside: it means holding other people's dates of birth, categories, salaries and resumes, and running a service. |
| Docker image | A non-developer will not install Docker. |
| Electron or Tauri shell | The app already runs in a browser, so a native window adds size and upkeep for little gain. |
| Snap | Updates itself, but needs store publishing and its sandbox changes where data lives. Revisit if Linux users matter. |
| AppImage | Must be marked executable, and some distributions need an extra library. |

## Consequences

- An unsigned Windows installer will probably trigger a security warning, and signing costs money.
- Updating means installing a new version; there is no automatic update.
- AI still needs Ollama or an API key. Everything else works without it.
- Each system added needs its own build and testing.
