# Job Application Tracker

A local-first tracker for government and private job applications. It runs on your own machine, keeps your data in an encrypted file you control, and works fully without AI. Optional AI (a local Ollama model or your own API key) adds skill reading and fit scores for private jobs.

It is built for one person. There are no accounts and no hosting: you run your own copy.

> **Status:** Phase 1 (the core tracker) is built. Phase 2 is in progress: the Backlog, where found jobs wait for your review, and a first version of the browser clipper that feeds it are built, but the clipper has not been tried on real job sites and has no install guide yet. Scrapers and learning tools are planned (see `docs/PHASE-2-PLAN.md` and `docs/PHASE-3-PLAN.md`). A Docker image and a public demo are not available yet.

## What it does

- **Tracks every application** through Discovered, Applied, Assessment, Interview, Offer and Rejected, with a history of each change, recruiter details, follow-up reminders, and a "re-apply" chain for roles you try again.
- **Checks government eligibility by rules, never by AI.** You enter each notification's age, qualification, domicile and category criteria once. The app compares them with your profile and explains each verdict. Missing data shows as "needs info", never as a pass. You can override a verdict with a written reason.
- **Scores private jobs for fit (optional).** With AI on, it reads skills from a job description and ranks jobs against your profile. With AI off, none of this appears.
- **Shows a dashboard**: what needs attention, what closes next, where things stand, and the best match.
- **Backs up and restores** everything as one encrypted file.

## Requirements

- **Node.js 22.12 or newer** (24 LTS is preferred; `.nvmrc` pins it).
- **pnpm 10** (`corepack enable` gives you the pinned version).
- **Ollama**, only if you want local AI. See [Optional AI](#optional-ai).

## Quick start

```bash
git clone https://github.com/ajaysajikumar8/Job-Tracker.git
cd Job-Tracker
pnpm install
pnpm keygen        # creates your recovery key in .env.local. Save it now (see below).
pnpm build
pnpm start         # then open http://127.0.0.1:4817
```

The first screen asks you to confirm you have saved the recovery key. After that you can fill in your profile and add jobs. `pnpm dev` runs the same thing in development mode (use it if you are changing the code).

`pnpm start` runs three things together: a start-up step (migrations and lookup data), the web app, and a background worker. Stop them all with Ctrl-C.

## Your data and the recovery key

Everything lives in the `data/` folder at the repo root (it is git-ignored):

| Path | What |
|:---|:---|
| `data/app.db` | Your database, encrypted at rest |
| `data/backups/` | Backups you make, plus automatic safety copies |
| `data/restore/` | Temporary space while a restore runs |

The **recovery key** (`RECOVERY_KEY` in `.env.local` at the repo root, 64 hex characters) encrypts the database and every backup.

- **Keep a copy outside this computer**, in a password manager. If you lose the key, your data and all backups are gone and nobody can recover them.
- The key is deliberately **not** inside `data/`, so you can copy or sync `data/` without carrying the key with it.
- A wrong key stops the app with a clear message. It never creates a new empty database over an existing one.
- The app never writes your env file. `pnpm keygen` only fills in a missing key, and never replaces an existing one.
- To change the key: make a backup, set a new key on a fresh install, and restore the backup there.

To use another folder or port, set `DATA_DIR` and `WEB_PORT` in `.env.local`. See `.env.example` for every setting.

## Backups and restore

Open **Settings → Data and privacy**.

- **Back up now** writes an encrypted `.zip` to `data/backups/` that you can download. It is encrypted with your recovery key (AES-256-GCM). Your API key (if any) and the AI vectors are left out. After a restore the vectors are rebuilt: automatically with Ollama, and only after you confirm with a cloud provider (it can cost money).
- **Restore** takes a backup file and asks for the recovery key that made it. Your current data is backed up first (`pre-restore-*.zip`, the latest three are kept), then the app restarts to swap the data in. You can also restore from the first-run screen on a fresh install.
- Backups in `data/backups/` sit next to your key, so they are no safer than the live database. **Copy a backup somewhere else regularly.** The dashboard reminds you when it has been a while.

### Rolling back an upgrade by hand

Before any database migration the app copies your database to `data/backups/pre-migrate-<timestamp>.db` (the latest three are kept). If an upgrade goes wrong:

1. Stop the app (Ctrl-C).
2. Check out the version of the code you were running before the upgrade. Newer code would simply migrate the old copy again.
3. Move `data/app.db`, `data/app.db-wal` and `data/app.db-shm` somewhere safe.
4. Copy the newest `pre-migrate-*.db` to `data/app.db`.
5. Start the app again.

## Privacy and security

- The web app listens on `127.0.0.1` only, and rejects any request whose `Host` header is not `localhost`, `127.0.0.1` or `[::1]` (this blocks DNS-rebinding attacks from web pages).
- **There is no login or passcode yet.** Do not put the app behind a reverse proxy, a tunnel or a LAN address: anyone who can reach it can read and change your data. A passcode is designed but not built (ADR 0003).
- **Disk encryption caveat.** The key sits in `.env.local` on the same machine. Database encryption protects copies of `data/` that leave the machine (a backup drive, a sync folder), not a machine someone else controls. Turn on full-disk encryption for that.
- AI is off by default. With a local model, nothing leaves your machine. With your own API key, text goes to that provider, and personal data (your profile, resume text) goes only if you switch on the consent option in Settings.

## Optional AI

Settings → **AI (optional)** has three modes: **Off** (default), **Ollama** (a model on your computer) and **Your own provider** (any OpenAI-compatible endpoint with your key). Every field is set there (there are no AI environment variables) and has a **Reset to default**. **Test connection** checks the setup in plain words.

### With Ollama

1. Install [Ollama](https://ollama.com) and start it.
2. Pull the two default models:
   ```bash
   ollama pull nomic-embed-text   # matching jobs to your profile
   ollama pull qwen2.5:3b         # reading skills from text
   ```
3. In Settings → AI, choose **Ollama** and press **Test connection**.

The matching model is pinned: changing it re-processes every job and the app asks you to confirm first. Fit scores rank jobs against each other; they are not percentages, and a small model can misread skills, so the app says which model produced each result.

### With your own provider

Enter the endpoint address, a model and your key in Settings → AI. The key is write-only (the page only ever shows "set" or "not set"), is stored in the database, and is not included in backups, so enter it again after a restore. Sending personal data to a cloud provider is a separate consent switch, off by default.

## Public demo mode

`DEMO_MODE=1` runs a read-only copy with invented data and no AI. It needs `TURSO_DATABASE_URL` (a `libsql:` address, or a `file:` path to try it locally). Build the sample database from `apps/web`:

```bash
pnpm exec tsx scripts/make-demo-db.ts            # writes data/demo/demo.db
```

then start with `DEMO_MODE=1 TURSO_DATABASE_URL=file:/full/path/to/demo.db pnpm start`. A hosted demo is planned but not published yet.

## Troubleshooting

| You see | What to do |
|:---|:---|
| `RECOVERY_KEY: missing` | Run `pnpm keygen`, or set the key in `.env.local`. |
| `RECOVERY_KEY does not match this database` | The key in `.env.local` is not the one that made `data/app.db`. Use the original key; do not delete the database. |
| Port 4817 is already in use | Set `WEB_PORT` in `.env.local`. |
| "Forbidden" (403) in the browser | Open the app at `http://127.0.0.1:4817` or `http://localhost:4817`, not another host name. |
| "Background worker isn't running" banner | The worker stopped. Restart with Ctrl-C then `pnpm start`. After adding a new task type in development, restart `pnpm dev` too: the worker does not hot-reload. |
| AI results stay "queued" | Ollama is not running, or the model is missing. Open Settings → AI and press Test connection. Nothing is lost: the task waits and runs when AI is reachable. |

## Developing

```bash
pnpm dev          # web + worker with hot reload for the web app
pnpm lint         # Biome
pnpm typecheck
pnpm test         # Vitest
pnpm build && pnpm e2e   # browser smoke tests of the demo (needs Google Chrome)
```

The code is a pnpm workspace: `apps/web` (Next.js 16, React, TypeScript, Tailwind, Drizzle on libSQL), `apps/extension` (the browser clipper, Manifest V3 and Vite) and `packages/shared` (what the two agree on). Where to look:

| Document | What it covers |
|:---|:---|
| `PRD.md` | What the product is and the phased scope |
| `docs/STACK.md` | Every tool in use, with the reason |
| `docs/adr/` | Why each major technical choice was made |
| `docs/DESIGN.md` | The visual design |
| `docs/PHASE-1-PLAN.md` | The Phase 1 task list (done) |
| `docs/PHASE-2-PLAN.md`, `docs/PHASE-3-PLAN.md` | The next phases: the clipper and scrapers; learning tools |
| `MEMORY.md` | Current state of the project |

Eligibility rules are plain code in `apps/web/src/eligibility/` and must never import anything from the AI layer (a test enforces it).

## Licence

MIT. See `LICENSE`.
