# Job Application Tracker

**[See how it works and try the live demo](https://open-job-tracker.vercel.app)** · [Contributing](CONTRIBUTING.md)

A local-first tracker for government and private job applications. It runs on your own machine, keeps your data in an encrypted file you control, and works fully without AI. Optional AI (a local Ollama model or your own API key) adds skill reading and fit scores for private jobs.

It is built for one person. There are no accounts and no hosting: you run your own copy.

> **Status:** The core tracker (Phase 1) and job discovery (Phase 2: Backlog, clipper, scraper) are built. Phase 3 is in progress: the [study plan](#study-plan), vacancies by category and the preparedness score are built (what is left is in `docs/PHASE-3-PLAN.md`). A Docker image is not available yet.

## What it does

- **Tracks every application** through Discovered, Applied, Assessment, Interview, Offer and Rejected, with a history of each change, recruiter details, follow-up reminders, and a "re-apply" chain for roles you try again.
- **Checks government eligibility by rules, never by AI.** You enter each notification's age, qualification, domicile and category criteria once. The app compares them with your profile and explains each verdict. Missing data shows as "needs info", never as a pass. You can override a verdict with a written reason.
- **Scores private jobs for fit (optional).** With AI on, it reads skills from a job description and ranks jobs against your profile. With AI off, none of this appears.
- **Shows seats by category** for a government job. You copy the rows from the notification; the app says when they do not add up to the total, and shows the seats for the category in your profile.
- **Keeps a [study plan](#study-plan)**: subjects and topics you tick off and revise, with reminders when a revision is due.
- **Shows a dashboard**: what needs attention, what closes next, where things stand, and the best match.
- **Suggests the next skill to learn**: the focus skills you pick after a rejection, then what your open private jobs ask for that your profile lacks (the second list needs AI on).
- **Clips jobs from web pages (optional, Chrome).** The [browser clipper](#browser-clipper) reads the page you are on and sends it to a Backlog, where you accept or reject it.
- **Looks for openings (optional).** The [job scraper](#job-scraper) checks FreeJobAlert, and Himalayas, Technopark and GovtJobsAlert if you choose them, once a day.
- **Flags likely duplicates** in the Backlog, without AI: compare them side by side, reject one, keep both, or copy a later last date to a job you already track. An item with no organisation is not checked.
- **Backs up and restores** everything as one encrypted file.

## Browser version

The hosted site also has a smaller tracker at [/app](https://open-job-tracker.vercel.app/app) to use without installing anything: applications, last dates, follow-ups and stages. No eligibility checks, scraper, clipper or AI. It saves in your browser only, works offline and can be added to a phone's Home Screen. There is no sync between devices.

It is not encrypted on the device, and clearing browser data deletes it. Export makes an encrypted file that needs its recovery key; a lost key cannot be recovered. It shares no data with a self-hosted install ([ADR 0021](docs/adr/0021-browser-edition.md)).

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

## Browser clipper

A first version, for Chrome only. Check every field it fills in before you send it.

### Install

1. Build it. `pnpm build` in the quick start already does; to build only the extension, run `pnpm --filter extension build`.
2. Open `chrome://extensions`, switch on **Developer mode**, choose **Load unpacked** and pick `apps/extension/dist`.
3. Pin **Job Tracker Clipper** from the puzzle-piece menu.

After you update the code, build again and press the reload button on the extension's card.

### Pair it with the app

1. In the app, open **Settings → Browser clipper**, press **Create pairing code** and **Copy**. The code is shown only once.
2. Click the extension, then **Settings**. Enter the app address (`http://127.0.0.1:4817`; change the port if you set `WEB_PORT`) and paste the code.
3. Press **Save and test**. It should say "Connected. The pairing code works."

### Clip a job

1. Open a job posting and click the extension.
2. Check and correct the fields. Closing the popup keeps your edits; **Read page again** starts over.
3. Press **Send to Backlog**, then accept or reject the item on the app's Backlog page.

If the app is off, the clip waits under **Not sent yet**. While Chrome is running it is retried after 30 seconds, then less and less often, down to every 30 minutes; **Retry now** sends it at once. A clip marked **Needs attention** is not retried by itself: fix the cause and press **Try again**, or **Edit** or **Discard** it.

Clipping a page again updates a pending item. A job you accepted gets only a new last date, time or vacancy count that the page itself changed. A job you typed by hand is never changed, and an item you rejected comes back.

### What it reads

- Structured job data when the page has it; otherwise the title, the visible text and an English application deadline that is stated once.
- On LinkedIn it reads the job's title, company, "About the job" text and work model (from the On-site, Hybrid or Remote label, not the text), in English, and sets the sector to Private. If LinkedIn changes its layout, a field it cannot find stays empty.
- On Naukri it reads the structured data, plus the full job description section (the role details and the key skills, which come after the description as `Key Skills: …`), the work model (Remote, Hybrid or Work from office; an in-office job shows no label, so it stays empty) and the number of openings from the job header. It sets the sector to Private and ignores Naukri's "valid through" date, which is an automatic expiry, not a closing date. The organisation is the one in the structured data, which for a recruiter's post is the recruiter.
- Without structured data the organisation, reference and vacancy count stay empty. Elsewhere the sector is left for you.
- Numeric dates are read day first: `03/05/2027` becomes 3 May. Check dates on sites that write the month first.
- Where Chrome does not let it read a page (for example the PDF viewer or the web store), it takes only the address and title. Browser pages and local files cannot be clipped.

### What it can access

It reads a page only when you click it. The pairing code can only add to the Backlog, not read your data, and stays in the extension's local storage on this computer. **Settings → Browser clipper** replaces or revokes it. Use it with an app on this computer (`127.0.0.1` or `localhost`); Firefox is not supported yet.

## Job scraper

Off until you turn it on in **Settings → Job scraper**, choose where to look and give it keywords (GovtJobsAlert needs none). Once a day, while the app runs, or when you choose **Check now**, your computer looks in each place you chose. **FreeJobAlert** (Indian government jobs, on by default) is read through its list of new posts, and only the openings whose titles hold a keyword are opened. **[Himalayas](https://himalayas.app)** (remote jobs open to people in India, off until you choose it) is searched once for each keyword, and the 20 newest results are read. **[Technopark](https://technopark.in/job-search)** (on-site jobs at companies in Technopark, Thiruvananthapuram, off until you choose it) is read page by page, about 16 requests. **[GovtJobsAlert](https://govtjobsalert.in)** (Indian government jobs, off until you choose it) brings every job still open, several hundred the first time (about 25 requests), and then only what changed. Its items hold the title, last date, vacancies, Central or State, state and qualification; the employer is read from the heading, so it often includes part of the post name or is blank: check it before you accept. Each lands in the Backlog with the employer, post, last date and the page's short summary, for you to accept or reject. Check the details against the official notice.

- **FreeJobAlert: titles only, whole words.** `Nurse` does not match `Nurses`, and a place named only inside an article is not seen. Technopark: a whole word in the title or company name. Himalayas matches a keyword on its own site, in a job's text as well as its title.
- **Run the app about every two days.** The list reaches back roughly that far; older posts are missed.
- **Later changes are not followed**, such as an extended last date.
- **Waiting items clear themselves.** One the scraper found is rejected once its last date passes, or after 60 days if it has none; its details are dropped and only the address is kept, so it is not suggested again. Items you clipped, or clip afterwards, are left alone. Rejected records are deleted after 180 days.
- A run can take ten minutes, and other background work (backups, restores, AI) waits for it.
- It identifies itself as `JobTrackerBot/1.0`, follows robots.txt, waits between requests and runs at most once a day, or a few times three hours apart if the site could not be reached at all ([ADR 0013](docs/adr/0013-scraper-politeness.md)). FreeJobAlert, Technopark and GovtJobsAlert only receive requests for their lists and pages: no keyword is sent to them. **Himalayas is sent each keyword**, as a search, because it does the matching ([ADR 0018](docs/adr/0018-scraper-sources.md)).

## Study plan

Open **Learn**. Press **Start from a template** for a ready-made syllabus (GATE CS core, General Aptitude), or **Add a subject** to build your own, as deep as eight levels. A template gives you your own copy to edit, tick off and extend; using it twice gives two separate copies, and later changes to a template never touch your copy.

**Preparedness.** On a government job, choose the subject you are preparing for it. The job then shows coverage (topics ticked), revision confidence (a topic is full after three revisions) and their average, with your five weakest topics. It counts your own ticks, not your chance of passing ([ADR 0019](docs/adr/0019-preparedness-score.md)). A job takes one subject: for an exam made of two templates, move both under one.

To add a template, put one JSON file in `apps/web/src/syllabus/templates/` (see `gate-cs.json`), list it in `syllabus/templates.ts`, and keep to topic names from the official syllabus, with its link in `sourceUrl`. `pnpm test` checks the file.

- **Tick a topic** when you have learnt it. A topic with others under it has no box of its own: its figures are counted from the topics below.
- **Revise it** the next day, then after 3 days, 7 days, and every 21 days from then on. Press **Revised** each time, or **Revise all** on a subject for every ticked topic under it.
- **The dashboard** reminds you, once per subject, when revisions are due. A late revision is counted from the day you do it.
- **Undo last revision** reverses the latest one, for a press by mistake.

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

Open **Settings → Backups** to back up and **Settings → Restore** to restore.

- **Back up now** writes an encrypted `.zip` to `data/backups/` that you can download. It is encrypted with your recovery key (AES-256-GCM). Your API key (if any), the clipper's pairing code and the AI vectors are left out, so pair the extension again after a restore. After a restore the vectors are rebuilt: automatically with Ollama, and only after you confirm with a cloud provider (it can cost money).
- **Restore** takes a backup file and asks for the recovery key that made it. Your current data is backed up first (`pre-restore-*.zip`, the latest three are kept), then the app restarts to swap the data in. You can also restore from the first-run screen on a fresh install.
- Backups in `data/backups/` sit next to your key, so they are no safer than the live database. **Copy a backup somewhere else regularly.** The dashboard reminds you when it has been a while.

### Automatic backups

The app can write the same encrypted backup once a week into a folder of yours. It is off until you set it up:

1. Create a folder **outside this project**.
2. Add `BACKUP_DIR=/absolute/path/to/that/folder` to `.env.local`.
3. Restart the app.

- It runs only while the app is running, and catches up when you next start it. The newest eight `auto-*.zip` files are kept; nothing else in the folder is deleted.
- If the folder is missing or cannot be written, the dashboard says so and the app tries again about a day later. The app never creates the folder, so an unplugged drive is not mistaken for success.
- **A folder on this computer does not survive losing this computer.** Copy it elsewhere with a tool you trust, for example [Syncthing](https://syncthing.net/), or `rclone copy /path/to/folder remote:job-tracker --exclude ".*"` on a timer. The app only knows that it wrote the file, not that it was copied.
- Never copy the project folder with it: `.env.local` holds the key that opens the backups.
- Use a separate folder for each install, or one will delete the other's old backups.
- **On a new computer:** install the app, put your saved recovery key in `.env.local`, start it, and restore the newest `auto-*.zip` from the first-run screen.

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
- AI is off by default. With Ollama on this computer, nothing leaves your machine. With your own API key, or Ollama on another computer, job text goes there, and personal data (your profile, resume text) goes only if you switch on the consent option in Settings. Moving to another provider turns that off again and deletes the saved key. An `http://` address on another machine sends text, and your API key if there is one, unencrypted: use `https://` where you can.

## Optional AI

Settings → **AI** has three modes: **Off** (default), **Ollama** (a model on your computer) and **Your own provider** (any OpenAI-compatible endpoint with your key). Every field is set there (there are no AI environment variables) and has a **Reset to default**. **Test connection** checks the setup in plain words.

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

The [public demo](https://open-job-tracker.vercel.app) is a read-only copy with invented data and no AI. Its first page introduces the project; a normal install opens the dashboard and has that page at `/about`.

`DEMO_MODE=1` runs the same thing yourself. It needs `TURSO_DATABASE_URL` (a `libsql:` address, or a `file:` path to try it locally). Build the sample database from `apps/web`:

```bash
pnpm exec tsx scripts/make-demo-db.ts            # writes data/demo/demo.db
```

then start with `DEMO_MODE=1 TURSO_DATABASE_URL=file:/full/path/to/demo.db pnpm start`.

## Troubleshooting

| You see | What to do |
|:---|:---|
| Clipper: "Can't reach the app" | Start it with `pnpm dev` or `pnpm start`, and check the address in the extension's settings. A waiting clip is sent later. |
| Clipper: "The pairing code is wrong or revoked" | Make a new code in **Settings → Browser clipper**, save it in the extension, then press **Try again**. |
| Clipper: "The app refused this extension" | Load the extension from this repository's `apps/extension/dist`. |
| Clipper: "That is the read-only demo" | Point the extension at your own app; the demo accepts no clips. |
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
pnpm build && pnpm e2e   # browser tests of the demo and a throwaway install (needs Google Chrome)
```

The code is a pnpm workspace: `apps/web` (Next.js 16, React, TypeScript, Tailwind, Drizzle on libSQL), `apps/extension` (the browser clipper, Manifest V3 and Vite) and `packages/shared` (what the two agree on). Where to look:

| Document | What it covers |
|:---|:---|
| `PRD.md` | What the product is and the phased scope |
| `docs/STACK.md` | Every tool in use, with the reason |
| `docs/adr/` | Why each major technical choice was made |
| `docs/DESIGN.md` | The visual design |
| `docs/PHASE-1-PLAN.md` | The Phase 1 task list (done) |
| `docs/PHASE-2-PLAN.md` | The clipper and scraper task list, with what was left over |
| `docs/PHASE-3-PLAN.md` | The learning tools task list (in progress) |
| `MEMORY.md` | Current state of the project |

Eligibility rules are plain code in `apps/web/src/eligibility/` and must never import anything from the AI layer (a test enforces it).

## Licence

Copyright (C) 2026 Ajay Sajikumar.

[GNU AGPL-3.0](LICENSE). You can use, change and share it. If you share a changed version, or let others use it over a network, you must publish your source under the same licence. Versions up to commit `6fbed8e` were released under the MIT licence.
