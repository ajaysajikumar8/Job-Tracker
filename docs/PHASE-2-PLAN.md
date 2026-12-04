# Phase 2 Implementation Plan: Discovery Pipeline and Backlog

> Scope: PRD §6 Phase 2 (Epics 1, 3 and 8). ADRs 0006 and 0007.
> Status: Rewritten 2026-12-02 after a full review (three independent reads of this plan, Phase 3, and every ADR against the real code). Earlier drafts: 2026-11-02, refreshed 2026-12-01. P2-M1 and P2-M5 are built, and P2-M6 slices 6a to 6c were merged on 2026-12-04. **Decisions D1 to D13 ("Open decisions") were accepted by the user on 2026-12-02 ("go with the defaults")** and are written into the tasks below. Items marked Proposed in Phase 3 stay proposals until P3-M0.
> Ground rules from `PHASE-1-PLAN.md` still apply (an ADR for major choices; update `MEMORY.md` per milestone).

## Entry gate

- [x] **Waived by the user on 2026-12-01.** The original gate asked for Phase 1 to be used for real for a couple of weeks. Phase 1 finished on 2026-11-30 and no real jobs have been entered yet. Consequence: the first scraper adapters (P2-M4) cannot be chosen from real use yet, and the duplicate matcher (P2-M2) has no real data to be tuned on. Both are handled by the order below.
- [x] Phase 1 M1–M9 and M11 are done except the leftovers listed in `MEMORY.md` (Docker image, hosting, passcode, demo review). Nothing in Phase 2 needs those.
- [x] Next free ADR number is 0012 (ADR 0011 is the phone access and crash recovery ADR).

## Phase 1 leftovers that touch Phase 2

- [x] **Commit, back up, then apply migration `0004`.** Done 2026-12-02, but not in that order: `0004` was applied to the real `data/app.db` at 12:26 (pre-migrate copy `data/backups/pre-migrate-20261202T065638368Z.db`), and the commits and the full backup followed at about 21:08.
- [ ] **Bootstrap failure notices never reach the UI.** `db/bootstrap.ts` produces `restore_failed` and `seed_failed` notices; only `scripts/bootstrap.ts` prints them (`console.warn`). ADR 0008 and ADR 0010 and Phase 1's plan promise a banner. Decided (D12): persist the notice (a file in `data/`, read like the worker heartbeat) and show a banner, since the restore path is the highest-risk path; or amend the ADRs to say "console only" (D12).

## Milestone order

```
P2-M0 Decide ─▶ P2-M1 Backlog (built) ─▶ [commit, back up, apply 0004]
      ─▶ P2-M5 Clip API + shared package ─▶ P2-M6 Extension clipper
      ─▶ P2-M2 Duplicate check (non-AI)           (moved after the clipper, D11)
      ─▶ P2-M3 Python ingest (child process) ─▶ P2-M4 Scraper adapters
      ─▶ P2-M8 Post-mortem + skill priorities ─▶ P2-M9 Hardening   (P2-M7 dropped)
```

**Why this order.** The clipper works on every site and needs no Python, so it goes first. It is also the first thing that puts real jobs into the Backlog: today nothing feeds the Backlog (the manual-entry toggle was dropped), so a duplicate matcher built now would have no data to be tuned on. Hence M2 moves after M6 (accepted, D11). Scrapers (M3, M4) come last because they are the heaviest and need real use to pick sites. Milestone numbers keep their old labels, so the order is not numeric.

## Decisions (D1 to D13, accepted 2026-12-02)

| # | Question | Decision (accepted 2026-12-02) |
|:--|:---|:---|
| D1 | How does Python deliver scraped items? | A **child process of the Node worker**: the `scrape_source` task runs `uv run ingest scrape <adapter_key>`, Python prints one JSON line per item, Node validates it with Zod and calls `ingestToBacklog`. Python never opens the database and never holds `RECOVERY_KEY`. One writer, one normaliser and hasher, no shared task queue. Replaces the three Python ADRs with one. |
| D2 | What may a source update (corrigendum) overwrite on a tracked job? | Only `deadline_on`, `deadline_time` and `vacancies` (and `vacancies` only until the user confirms a value extracted from the notification in Phase 3; after that the source's value is shown as a prompt). Any other changed field is shown on the job as "the source says X now" and is not applied, so a user's own corrections survive. (Today `ingestToBacklog` overlays every field the source gave; this is a bug to fix with a test.) |
| D3 | Can a clip bring back an item the user rejected? | Yes for the clipper (a clip is an explicit user action) with a popup message; scrapers stay ignored. |
| D4 | Final candidate fields | Add optional `reference` (advertisement number) and `other_dates` to the candidate (stored as JSON, so **no schema change**); prefix the hash with a version (`v1:`); do **not** add `raw_payload` or a `clip_id` column. Migration `0004` and `schema-5.zip` stay as they are: nothing real holds an item or a source hash yet, so changing these in code later touches no real data. |
| D5 | Where does "keep both" live? | In `reminder_dismissals` (type `duplicate_pair`, subject = the two normalised source URLs sorted, trigger key = the two content hashes). No migration, already backed up, survives Accept, and a changed item is flagged again. Replaces the `dismissed_matches` column. |
| D6 | Embedding duplicate matcher? | **Dropped** (not "M2b"): embeddings exist only for private jobs and the main duplicates are government jobs; no real data to tune on. Revisit if real misses are recorded. PRD Epic 1 and Feature 1 amended 2026-12-04. |
| D7 | A third duplicate action, "Update tracked job from this"? | Yes, limited to dates and vacancies, then the item becomes a tombstone. It is the only way a deadline extension published under another URL reaches the tracker. |
| D8 | Where do focus skills live? | One JSON column on `profile` (exported in backups). With AI off, the skill-gap analysis shows an explicit empty state ("needs AI skill extraction"). |
| D9 | Entry gate | Waived (recorded above). |
| D10 | Apply `0004` when? | After D4, with the commit-backup-start order above, before M5. |
| D11 | Move M2 after M6? | Yes, see the order above. |
| D12 | Show bootstrap failure notices? | Yes, persisted banner. |
| D13 | Passcode | One short dedicated ADR that also settles the first-run "optional passcode" item and how the clip token relates to the passcode. ADR 0011 stage 1 (scheduled backups) is worth pulling forward to before M3, because real data will exist by then. |

---

## P2-M0: Decide

- [x] **Re-read the PRD, ADRs and this plan against the real code.** Done 2026-12-02 by three independent reviews; the findings are applied in this rewrite and in the ADR, PRD, STACK, README and `MEMORY.md` updates of the same date.
- [x] **LinkedIn risk decision (2026-12-01): drop the referral bridge (P2-M7).** The risk is a ban of the user's personal account, whether it runs as a script or as an extension. The clipper stays: it only reads the page the user is viewing. If referrals are wanted later, the low-risk shape is a link to LinkedIn's own people-search page.
- [x] **ADR 0007 amendment (2026-12-01):** records the drop and that the clipper is universal.
- [x] **Decide D1 to D13** above. Accepted 2026-12-02.
- [ ] **One ADR: "Python is a child process of the Node worker; it never opens the database"** (D1). Replaces "FastAPI vs plain worker" (answer: neither, no server) and "Python and the shared database" (answer: it does not open it). Records why: ADR 0004's check 7 proved Python can open the encrypted file, but then Python would have to reimplement URL normalisation, a byte-identical hash and the corrigendum path, and the shared task queue cannot be shared (`claimNext` claims any due task; the Node runner fails a type it does not know as permanent, and its stale recovery would fail Python's running tasks). **Due before P2-M3.** Amends ADR 0003, 0004 and 0006.
- [ ] **ADR: scraper legality and politeness policy.** `robots.txt`, user agent, per-source rate limit, backoff, per-source kill switch; review each target site's terms before its adapter. **Due before P2-M3.**
- [ ] **Decide the first 2 adapters** (candidates: FreeJobAlert, SarkariResult) from the sites the clipper shows you use. **Due before P2-M4.**
- [x] **Apply the ADR 0011 no-regret constraints** (section below) to the tasks that follow.

## P2-M1: Backlog (intake table)

**Decision 2026-12-01 (ADR 0004 and 0006 amendments written): the Backlog is its own table, `backlog_items`, not a lifecycle stage.** A posting and its application are created only on Accept. Why: no existing query reads the new table, so nothing leaks into counts, reminders, suggestions or AI work; no embedding or skill extraction runs on untrusted text until the user accepts; the tracker's history starts at `DISCOVERED` on the day of acceptance; and a rejected row can stay as a tombstone so scrapers do not bring it back. The alternatives (a `BACKLOG` application, or a posting with no application) needed guards in about 10 queries and would have queued AI work per scraped item. `BACKLOG` stays in the stage enum, unused (no CHECK constraint, the status chip references it).

Columns of `backlog_items`: `id`, `source_type` (`SCRAPER` | `CLIPPER`), `source_url` (normalised, unique), `content_hash`, `status` (`pending` | `rejected`), `candidate` (JSON, loosely validated; dropped on reject), `created_at`, `updated_at`. `raw_payload` arrives with the scrapers (P2-M4) and `clip_id` with the clip API (P2-M5). `job_postings` gains `content_hash` and an index on `source_url`. Accept deletes the intake row; Reject keeps a tombstone.

- [x] **1a. Migration `0004` (built 2026-12-01, not applied to the real database):** the `backlog_items` table, `job_postings.content_hash` and an index on `job_postings.source_url`. Registry entry (`since: 5`), validation schemas, backup fixture `schema-5.zip`. **Done when:** the migration applies cleanly on a copy of a Phase 1 database (temporary databases only; the real one only after the user's OK), the Phase 1 backup fixtures still restore, and a Phase 2 backup round-trips. **Built:** `drizzle/0004_backlog_intake.sql` (additive: the table, `content_hash`, two indexes), `db/schema/backlog.ts`, `backlogCandidateSchema` in `validation.ts`, registry entry `since: 5`, fixture `schema-5.zip` (older fixtures left untouched; regenerate only the new one), tests for constraints, a schema-4 database migrating forward with its rows, validation and the backup round trip. Test helper `CURRENT_SCHEMA_VERSION` in `backup/testing.ts` replaces hardcoded versions. 1,031 tests, typecheck and Biome pass.
- [x] **1b. `ingestToBacklog` (built 2026-12-01)** (repository, one transaction; the single entry point the clipper and scrapers will use): a new URL creates a pending row; a known URL with the same hash does nothing; a pending row with a changed hash is updated in place; a tombstoned URL is ignored; an already-accepted posting (matched by `source_url`) with a changed hash is updated through `updateJob`, which writes the history row (corrigendum). `createJob` takes a source type, a URL and `content_hash` instead of hardcoding `MANUAL`. **Done when:** a changed deadline shows as an update on the posting, not a new Backlog item, and nothing here queues AI work. **Built:** `db/repositories/backlog.ts` (`ingestToBacklog`, result `created` | `updated` | `unchanged` | `ignored` | `invalid`), pure helpers in `jobs/intake.ts` (`normalizeSourceUrl`: http(s) only, no credentials, fragment or tracking parameters, sorted query; `hashCandidate`; `trimCandidate`), and `createJob` takes an optional `{ sourceType, contentHash }`. Decisions: a posting entered by hand (no hash) is never overwritten by a source (`already_tracked`); a rejected tombstone stays rejected even when the notification changes; a corrigendum keeps the stage, the sector, the user's criteria and notes, and only overlays the fields the source gave; an item needs a title or an organisation. 1,051 tests, typecheck and Biome pass.
- [x] **1c. Accept and Reject (built 2026-12-01)** (bulk, transactional, partial results): Accept validates each candidate against the strict job schema and creates the job through `createJob` ("3 accepted, 2 need edits"); Reject turns the row into a tombstone. **Done when:** Accept is atomic per item and an invalid candidate is reported, not dropped. **Built** in `db/repositories/backlog.ts`: `acceptBacklogItem` (one item with form data, for Edit then Accept: creates the job through `createJob` and deletes the row in one transaction, always keeps the item's own address and hash, and refuses with `already_tracked` when a job with that address exists), `acceptBacklogItems` (bulk, one transaction per item, results `accepted` | `needs_edits` with the problem fields | `already_tracked` | `not_found`, in order, duplicates ignored) and `rejectBacklogItems` (tombstone, returns how many were pending). A test drops a table mid-accept to prove the item survives a failure. 1,061 tests pass.
- [x] **1d. Backlog screen (built and checked live 2026-12-01):** sidebar entry with a count; a TanStack table of pending items with bulk Accept and Reject (confirm dialog); **Edit then Accept** opens the existing New Job form prefilled from the item. **Done when:** the page has loading, empty and error states, scraped text is rendered escaped (never as HTML), and Accept is disabled while in flight. **Built:** `/backlog` (`components/backlog/backlog-table.tsx`, TanStack table with selection, search, sort, 50 per page, bulk Accept and Reject with a confirm dialog and a "not added" list with reasons), `/backlog/[id]` (the New Job form prefilled, saving accepts the item; asks for the sector first when the source gave none), sidebar entry with a count, server actions in `app/(app)/backlog/actions.ts`, read-only in the demo. Checked in a browser on a throwaway install (port 4840, own data folder): mixed bulk Accept (2 added, 1 needs an edit), Edit then Accept, Reject, the empty state, a `<script>` description shown as text, and re-ingest (rejected ignored, accepted unchanged). Not checked: light theme, a phone width, the loading and error states by eye (the code paths exist), more than 50 items. 1,066 tests pass.
- [x] **1e. Fix-ups from the review (D2, D4); code and tests only, no migration change. Done 2026-12-02.** (1) Candidate fields: add optional `reference` (advertisement number) and `other_dates` to `backlogCandidateSchema` (JSON, so no schema change); prefix the content hash with a version (`v1:`); no `raw_payload`, no `clip_id` column. (2) Corrigendum rule: an update of an already accepted posting applies only `deadline_on`, `deadline_time` and `vacancies`; any other changed field is not applied. Test: "a corrected title survives a deadline-only corrigendum". The "the source says X now" display on the job page is a follow-up. (3) Update the tests, the ADR 0006 and ADR 0010 wording that now says "decided", and `MEMORY.md`. **Done when:** the suite passes and the hash and candidate shape no longer need to change for the clipper or the first adapters.
- [x] **Docs (2026-12-01):** ADR 0004 and ADR 0006 amendments, PRD wording (Backlog queue, `BacklogItem` entity, `content_hash`), `MEMORY.md`, UI checklist (in the 1d report).
- Moved: **Merge** to P2-M2 (duplicate groups). The "manual entry through the Backlog" toggle is dropped. Not built here: `scraper_sources` and `source_run` (P2-M4).

## P2-M2: Duplicate check (non-AI; runs after P2-M6)

Scope: groups that contain at least one **pending Backlog item**. Duplicates among already-tracked jobs are out of scope (delete one by hand). Computed when the Backlog page loads (a few hundred items against a few thousand jobs is milliseconds), so there is no "Duplicate Check" worker task and no progress UI.

- [ ] **2a. Pure matcher `src/dedupe/` and its measured accuracy.** Normalise (lowercase, strip punctuation, drop "pvt", "ltd", "limited", "the", "of"); similarity = the higher of character-bigram Dice and word-set Dice, separately for organisation and title. Never flag when titles differ by a level word (junior/senior, assistant/deputy, I/II/III), a bracketed discipline ("JE (Civil)" vs "(Electrical)"), a post code, or a different number or year. Last dates: same or one missing = likely; within 30 days = possible; further apart = a different cycle (a government repost), not flagged. Compare only items that share an organisation word, and only against pending items plus postings from the last 120 days. Never pair two rows with the same source address or two postings already linked as a repost; compare a pending item's normalised address with the normalised address of manual postings (stored raw). Each flagged pair has a reason ("same organisation, title 92% alike, same last date"). **Done when:** a hand-written set of 30 or more labelled pairs (including hard negatives: same organisation with different roles, same title at other organisations, repost cycles, level words) records precision and recall (targets 90% and 80%), the thresholds are written down, and they are re-checked on real clips after P2-M6; a timing test with 10,000 jobs and 200 items stays under a second.
  **Built 2026-12-04** (`dedupe/match.ts`, 49 invented labelled pairs in `labelled-pairs.ts`). Thresholds: organisation 0.80, title 0.75. One rule beyond the list above: when each organisation name has words the other lacks, those words must be spellings of each other (letter-pair Dice 0.75), and numbers on both sides settle it; without it precision was 73%, because "Public Service Commission" outweighs the word naming whose. A level word blocks even on one side only; brackets and numbers only when they contradict; "private" is ignored like "pvt". Measured: precision 95% (19 of 20), `likely` alone 94% (16 of 17), recall 86% (19 of 22). The rule and the last five pairs were added after the first measurement, so treat the figures as optimistic. Missed: no organisation (never flagged; the largest gap), organisation as initials, advertising words in a title. Wrongly flagged: a discipline without brackets in a long title. Speed: 200 items against 10,000 jobs about 0.2 s alone and up to 0.9 s with the whole suite running; if every row named one organisation, about 1 s alone. **Owed:** re-check on real clips.
- [x] **2b. Groups and "keep both".** `findDuplicateGroups(db)` and `keepBoth` (D5: a row in `reminder_dismissals`, no migration). **Done when:** a resolved pair is never shown again until one side's content changes, and a group's pairs are decided in one transaction.
  **Built 2026-12-04** (in `db/repositories/backlog.ts`; no screen calls it yet). Pending items against each other and against jobs created in the last 120 days. D5's keys are stored as SHA-256 digests, because addresses and hashes are too long for a dismissal: subject = the two addresses (a job with none is known by its id), trigger key = the two "everything" digests; a job typed by hand gets one from its fields. `duplicate_pair` is deliberately not in `REMINDER_TYPES`, so the dashboard's dismiss action cannot write it. A kept pair comes back when a source's content changes or a job typed by hand is edited, but not when a job accepted from a clip is edited: its hash is the source's (D5). Deleting a job leaves its rows behind (harmless).
- [ ] **2c. UI.** A chip per row and a banner on `/backlog`, linking to `/backlog/duplicates`: groups side by side (tracked job or Backlog item, organisation, title, last date, source), differences marked; actions **Reject this one**, **Keep both**, and for a pending-vs-tracked pair **Update tracked job from this** (D7: dates and vacancies through `updateJob`, then tombstone). Bulk Accept asks for confirmation when flagged items are selected. **Done when:** loading, empty and error states exist and every action is checked in a browser. A Backlog-to-Backlog Reject leaves a tombstone; there is no undo (a re-clip of the same page after a reject is allowed for the clipper, D3).
- [ ] **2d. Docs.** ADR 0006 amendment (the matcher, D5, D6), this plan (the PRD was amended 2026-12-04), `MEMORY.md`.
- Known gap: a rejected item has no details, so a second site's copy of it comes back as a new item. Fixing it means keeping organisation, title and date on rejected rows, which changes what ADRs 0004 and 0006 say about Reject. Left until real use shows it matters.

## P2-M3: Python ingest service (a child process of the Node worker)

- [ ] **`services/ingest`** with `uv`, `pyproject.toml`, Ruff and pytest, outside the pnpm workspace. All configuration comes from environment variables and it runs headless, so it can join the Docker image (ADR 0011 constraint 2). It never opens the database and never receives `RECOVERY_KEY` (D1). **Done when:** `uv run pytest` passes.
- [ ] **`scrape_source` handler in the Node worker.** Starts `uv run ingest scrape <adapter_key>`, reads one JSON line per item from stdout, validates each line with Zod and calls `ingestToBacklog`; kills the child when the worker's abort signal fires. The runner takes one task at a time, so a scrape blocks AI tasks while it runs, and `updated_at` is set only at claim, with a 15-minute stale timeout (ADR 0003 amendment): **a hard per-source time limit of 10 minutes or less.** **Done when:** a fixture run ends in `ingestToBacklog` calls, a hung child is killed at the limit, and a failed child fails the task with its error text.
- [ ] **`BaseScraper` interface** and `SCRAPER_REGISTRY` keyed by `adapter_key`. **Contract:** generate a JSON Schema from the Zod candidate schema (`z.toJSONSchema`), commit it, validate adapter output against it in pytest, and a vitest test fails when the committed file is stale. **Done when:** a changed Zod schema without the regenerated file fails CI.
- [ ] **HTTP layer:** `httpx`, honest user agent, `robots.txt`, per-domain rate limit, retry with backoff, timeout, response-size cap. **SSRF rule:** only http(s) URLs on the source's registered host(s), no redirect off those hosts, no private addresses (detail and pagination links on the same site are allowed; no user-entered URL is ever fetched). **Done when:** each rule has a test against a fake server.
- [ ] **Catch-up scheduler.** The app is often off, so a fixed 03:00 cron misses scrapes. At worker start and then hourly, enqueue `scrape_source` for each enabled source whose last success is older than about 20 hours (dedupe key `scrape_source:<adapter_key>`); back off using `consecutive_failures`. **Done when:** a disabled source never runs and a failing source is not retried in a tight loop.

## P2-M4: Scraper adapters

Each adapter is additive and isolated: one class, one registry entry, one seed row (ADR 0006).

- [ ] **`scraper_sources` table** (migration, registry entry with `since`, backup fixture, `make-backup-fixtures.ts`): `adapter_key` (unique), `enabled`, and run state as columns (`last_run_at`, `last_ok_at`, `last_count`, `last_invalid`, `last_error`, `consecutive_failures`), with the run-state columns in the registry's `omit`. No `source_run` table. **Seeding runs in bootstrap on every start** (as the lookup tables do, not in demo mode), by `adapter_key`, insert-or-ignore, never touching `enabled`, so an adapter shipped later appears. **Done when:** re-seeding is idempotent and a restore keeps the user's `enabled` choices.
- [ ] **Adapter 1** (from P2-M0) with saved HTML fixtures, so tests never use the network. Adapters emit **only stable fields**: text such as "posted 3 days ago" would change the content hash on every run and make every daily run an update (and re-queue AI work for accepted private jobs). **Done when:** fixtures yield the right organisation, title, dates and `reference`; a changed fixture is a clear parse error, not empty data; and scraping the same fixture twice with only volatile text changed yields `unchanged`.
- [ ] **Adapter 2.** Same.
- [ ] **First run of a source** ingests only items whose deadline has not passed (no flood of old notices).
- [ ] **Retention** in the daily maintenance hook: delete tombstones not updated for 180 days; turn pending items whose `deadline_on` has passed into tombstones. **Done when:** the Backlog cannot grow without limit and the tests say so.
- [ ] **Per-source health in Settings:** last run, count, invalid count, last error, enable/disable, "run now".
- [ ] **Breakage canary:** zero items from a source that usually returns many, or a run that is mostly `invalid`, is flagged as suspected breakage. **Done when:** a warning shows and the run is not marked healthy.
- [ ] **Contributor guide:** how to add an adapter through an issue and a PR.

## P2-M5: Clip API and `packages/shared`

*Creates `packages/shared` (add `packages/*` to `pnpm-workspace.yaml`, which lists only `apps/*` today).*

- [x] **`packages/shared`:** the clip payload Zod schema and enums, TypeScript source, no build step, `transpilePackages` in Next.js. **Done when:** `apps/web` imports it.
- [x] **`POST /api/clips`:** pairing token check (constant-time compare), origin allow-list (`chrome-extension://<id>`, pinned ID; Firefox's random `moz-extension://` origin cannot be allow-listed, so the token is its only gate), payload validated with the shared schema, request size cap, then **`ingestToBacklog`** (one entry point). No reads. It answers the CORS preflight (`OPTIONS`) for the pinned extension origin only, never `*`. It returns 200 with `{status, reason}` for every ingest outcome (`created`, `updated`, `unchanged`, `ignored` with its reason, D3) and 422 for `invalid`, so the popup can say "Already in your tracker", "Updated your tracked job" or "You rejected this earlier". Links in responses are relative (ADR 0011 constraint 3). First line `assertWritable()`. **Done when:** missing token, wrong token, wrong origin, a preflight from another origin, oversized and malformed payloads are each rejected with tests, and the `Origin` header is shown to arrive.
- [x] **Idempotency without a `clip_id` column:** a resend has the same normalised address and the same hash, so `ingestToBacklog` returns `unchanged` (a clip of a rejected item brings it back, D3, answering `restored`; and still `unchanged` after Accept, because the posting keeps the item's hash). `clip_id` stays in the payload only as the extension's outbox key. **Done when:** posting the same clip twice, before and after Accept, creates no second item. (Amends ADR 0007's "repeat of a known `clip_id`".)
- [x] **`GET /api/health`:** exactly `{ ok: true }`, allowed from the extension origin, 403 under `DEMO_MODE`.
- [x] **Pairing in Settings:** generate, rotate, revoke. Stored as **`clip_token_hash`** (SHA-256 of a 32-byte random token; the name matches the registry's secret-setting pattern, so it is excluded from backups), shown once. After a restore the existing post-restore notice also says "re-pair the extension". **Done when:** rotating invalidates the old token at once and a restore does not carry the hash.
- [ ] **Passcode interplay:** the passcode does not exist yet. When it is built (ADR 0011 stage 2), `/api/clips` and `/api/health` are exempt from the session cookie and gated by the token only (the extension cannot hold a cookie session).
- [ ] **No rate limit on bad tokens:** a 256-bit token cannot be guessed, and an in-memory limit per process is overbuilt (dropped from the earlier plan).

**Built 2026-12-02.** `packages/shared` (`./clip`, `./extension`), the pairing code in Settings → Browser clipper, `POST /api/clips` (`clips/receive.ts`, body capped at 256 KB while reading), `GET /api/health`. The extension's identity is fixed now: public key and id in `packages/shared/src/extension.ts` (the private key was not kept). Checked with a throwaway test extension in a real Chromium against the running app: the id matches, the `Origin` header arrives on a POST, wrong token 401, bad clip 422, too large 413, a web page 403. Not checked live: a clip that creates an item (covered by tests; first real one comes with P2-M6), and Firefox.

## P2-M6: Extension: universal Web Clipper

*Reviewed 2026-12-03 (research plus an experiment in a scratch folder). **Accepted 2026-12-03:** plain Manifest V3 built with Vite instead of Plasmo (reasons and design in the ADR 0007 amendment of that date), Firefox as a trial only, fonts from `@fontsource`.*

Folder: `apps/extension/` with a hand-written `public/manifest.json`, `popup.html`, `options.html`, and `src/` (`background.ts`, `outbox.ts`, `api.ts`, `extract/`, `popup/`, `options/`). New dev dependencies: `vite`, `@vitejs/plugin-react`, `@types/chrome`, `happy-dom` (with 6b), `@fontsource/*`. The package has `build`, `typecheck` and `test` scripts, so CI picks it up with no workflow change.

- [x] **6a. Skeleton and pairing (built 2026-12-03).** Manifest with `activeTab`, `scripting`, `storage`, `alarms`, host permissions `http://localhost/*` and `http://127.0.0.1/*` (a ts.net host is an optional permission asked for at runtime, ADR 0011), no `<all_urls>`, no declared content script, and the `key` from `@jat/shared/extension`. Options page: app address (a setting, never hardcoded) and pairing code, with a connection test (`POST /api/clips` with `{}`). Shared design tokens move to a plain CSS file; fonts are bundled from `@fontsource`; `.gitignore` and the `globals.css` comment drop their Plasmo wording. **Done when:** it loads unpacked in Chrome with an id equal to `EXTENSION_ID`, a wrong code and an unreachable app each say so, a test compares the manifest key with the shared one, and a server test pins origin → token → body.
  Checked in a real Chromium against a temporary install: loads under `EXTENSION_ID`, right code, wrong code, app off, refused address, settings kept after reload, fonts from the package, light and dark. The action button and popup arrive with 6c. Not checked: a ts.net address, Firefox.
- [x] **6b. Reading a page (built 2026-12-03).** One generic extractor, injected on click: JSON-LD `JobPosting`, then meta tags, then visible text. No Zod inside it; fields are cut to limits exported from `@jat/shared/clip`. JSON-LD cases to handle: `@graph`, arrays and a list-valued `@type`; organisation as text or object; `validThrough` with a time zone converted to a local date and time (never sliced); HTML or escaped descriptions; broken JSON in one block; several postings on one page; `datePosted` is not a deadline; `identifier` → reference, `TELECOMMUTE` → remote, `totalJobOpenings` → vacancies; the sector is left empty. Where a page cannot be read (browser pages, PDF viewer, web store), clip its address and title. **Done when:** saved sample pages (Vitest with happy-dom) record what it gets right and wrong. Per-site extractors later, from real use.
  Built as `src/extract/` (4.5 KB `extract.js`) and `src/read-page.ts`, with limits in `packages/shared/src/limits.ts`. Checked in a real Chromium against hand-written test pages (not saved real ones) and a page with a strict content policy, served on 127.0.0.1, which the manifest already allows, so access through a click (`activeTab`) on other sites is **not** yet tested: two-step injection works, hidden text is not read, injected markup fetches nothing, a browser page refuses. **Gets right:** structured postings; title and text elsewhere; an English application deadline stated once. **Leaves empty:** organisation without structured data, sector, vacancies and reference from plain text, any deadline stated twice or not in English. Numeric dates are read day first, so a US-style 03/05/2027 becomes 3 May (the review popup is where it is caught). Not yet tried on real job sites: that starts with 6c, which adds the popup.
- [ ] **6c. Review and send.** A popup where the user corrects fields; nothing is sent without confirming, and the draft survives the popup closing. The worker is the only sender, through an outbox in `chrome.storage.local`: sent at once, retried with backoff by alarms, entries removed once delivered. A status dot from `/api/health` (3 s timeout) and a message for every outcome (`created`, `restored`, `updated`, `unchanged`, `ignored: already_tracked`, 401, 403 origin, 403 demo, 413, 422, 5xx, unreachable). Only unreachable and 5xx are retried. **Done when:** the outbox state machine is unit-tested (including a worker stopped mid-send), and a clip confirmed while the app is off arrives once after it starts, checked in a real Chrome.
  **Built 2026-12-04:** `popup.html` + `src/popup/`, `background.ts`, `outbox.ts` (no browser calls, unit-tested), `draft.ts`, `messages.ts`. Checked in Playwright's Chromium (headless) against a temporary install: fields read, draft kept after closing, inline validation, created and already-there answers, a clip confirmed while the app was off delivered once by the alarm with the popup closed, wrong code kept as "needs attention" then fixed by Try again, Edit, Discard, browser pages, light and dark. A page under a non-local name refused injection and hid its address without a click.
  **Still owed:** one manual click by the user on a real job page (the toolbar button cannot be automated, so `activeTab` access is unproven), and 3 to 5 real clipped pages, with personal details removed, saved as fixtures. Not checked: a ts.net address, Firefox. The extension has no toolbar icon yet.
- [x] **6d. Docs (done 2026-12-04, before the owed real-site test).** Load-unpacked instructions (README, "Browser clipper"), this plan, `STACK.md`, `MEMORY.md`. ADR 0007 needed no change: the 2026-12-03 amendment already records the acceptance. M6 stays open until 6c's real-Chrome check is done.

**Firefox is a trial, not part of M6's Done-when.** After 6c: load it temporarily and see which `Origin` header arrives. If it is `null`, the server needs a decision (it refuses that today). A permanent install needs Mozilla's unlisted signing; decide in P2-M9.

## P2-M7: Extension: LinkedIn referral bridge (DROPPED 2026-12-01)

Dropped: account-ban risk to the user's personal LinkedIn account for a feature the tracker does not need. The number stays so older references still make sense.

## P2-M8: Post-mortem and skill priorities (Epic 3)

Scope (PRD, 2026-11-04): in Phase 2 the post-mortem feeds a **skill-priority list** only; Phase 3 connects it to syllabus nodes. No syllabus tree, no checklists, no revision counters.

Already built in Phase 1: `applications.post_mortem_notes`, `rejection_reason`, and a note field on Close (`stage-panel.tsx`). Missing, and added here: a home for focus skills, the post-mortem rule below, and the skill-gap panel.

- [ ] **Post-mortem only for `rejected`.** Today a note is saved for any reason, including `no_response`. Offer free text on `rejected` only; `no_response` and `withdrawn` skip it. An optional setting `post_mortem_required` (default off). No tags: the confirmed skills are the tags.
- [ ] **Focus skills (D8):** one JSON column on `profile` (exported). Non-AI path: the user picks or types skills in the existing skills combobox on the post-mortem. AI path: validated suggestions with provenance, confirmed by the user. **Done when:** with AI off the feature still works, and nothing changes without the user's confirmation.
- [ ] **Skill-gap analysis** over private jobs that are not `REJECTED`: demanded skills the profile lacks, ranked by demand count, and by closeness (co-occurrence with skills you already know in the same jobs). Deterministic and explained ("needed by 7 of 12 jobs; you already know X, which it builds on"). With AI off there are no extracted skills, so it shows an explicit empty state ("needs AI skill extraction"). **Done when:** loading, empty and error states exist.
- [ ] **"Next skill to learn" panel** on the Private tab and dashboard.
- [ ] **Scope guard:** no syllabus, checklist or revision tables, and no audit trail table.

## P2-M9: Hardening and docs

- [ ] **Docker (only if the Phase 1 image exists; it does not today):** one image that also holds Python and `uv`. No Compose is needed under D1.
- [ ] **CI:** add Ruff and pytest (the extension is already covered by `pnpm -r`). **Done when:** PRs run both toolchains.
- [ ] **Extension distribution:** include the three font licence texts (OFL) in any zip or signed build; unpacked-load instructions for Chrome; Firefox signing (see P2-M6); store submission is a separate decision.
- [ ] **Tests:** a vitest integration test feeds adapter-fixture JSON lines through the handler into `ingestToBacklog`; a Playwright test on a **temporary install** (temp `DATA_DIR`, test `RECOVERY_KEY`, test token) goes POST `/api/clips` → Backlog → Accept (the existing Playwright suite runs only on the read-only demo). Add `/backlog` to the demo e2e screens now.
- [ ] **Security review** of the clip endpoint, the child-process path and the extension permissions.
- [ ] **Demo:** sample Backlog rows and one duplicate group in `make-demo-db`/`demo-data.ts` (the demo's `/backlog` is empty today); clip endpoint and scraper controls stay disabled.
- [ ] **Update `MEMORY.md`, `docs/STACK.md`, the ADR index and backup fixtures.**

---

## Not in Phase 2

- Vacancy extraction from notification PDFs (Epic 5), LMS and spaced repetition (Epic 6), Preparedness Score → **Phase 3**.
- Embedding duplicate matcher (dropped, D6), field-level merge of duplicates, an undo for rejects.
- Shared/published dataset of parsed notifications (ADR 0006).
- LinkedIn referral bridge (dropped, see P2-M7). Email digest and extension notifications → later (no plan yet).
- Store-listed extension, Firefox parity beyond a working build → optional, no owner.
- AI-drafted follow-up messages (PRD says "possible later in Phase 2"): **not planned**; delete the PRD line or plan it.

## Constraints from ADR 0011

Phase 2 work must keep these true so phone access over Tailscale needs no rework:

1. The extension's API base URL is configurable, not hardcoded to `localhost` (the pairing token stays). A ts.net host is an optional permission requested at runtime.
2. The Python ingest service reads all configuration from environment variables, runs headless, and can be added to the Docker image.
3. No code builds absolute URLs from a hardcoded `localhost` (for example reminder links).

## Risks and scalability notes

| Risk | Mitigation |
|:---|:---|
| Scrapers break whenever a site changes HTML (ADR 0006's main maintenance cost) | Fixture tests, zero-result and mostly-invalid canary, per-source health, per-source kill switch |
| Scraping policy or terms violations | Politeness ADR, honest user agent, `robots.txt`, low frequency |
| Two sources of truth for URL normalisation and hashing | Python never writes: Node validates and calls `ingestToBacklog` (D1) |
| A scrape blocks AI tasks (the runner takes one task at a time) and the 15-minute stale timeout re-queues long tasks | Per-source limit of 10 minutes or less |
| Volatile page text makes every run an "update" and re-queues AI work | Stable fields only; test with a volatile-text fixture |
| A source corrigendum overwrites the user's own corrections | D2: only dates and vacancies are applied; test "a corrected title survives a deadline-only corrigendum" |
| A source moves a government deadline, but the eligibility cutoff date (`as_on`) is not moved (ADR 0010 asks the form to confirm it) | Decided: a dashboard reminder "deadline changed by the source, check the cutoff date"; never move `as_on` silently |
| Any web page can hit `localhost` | Pairing token, origin allow-list, create-only endpoint, no reads; the passcode does not exist yet |
| Backlog grows without bound | Retention rules in P2-M4 |
| Duplicate matcher flags real reposts or misses aliases | Date rule, level-word rule, accuracy numbers recorded, thresholds re-checked on real clips; aliases ("TCS") are a known miss |
| Clipper DOM heuristics are fragile | Review popup, per-site extractors, fixture tests |
| Firefox may send `Origin: null`, which the server refuses | Trial after 6c; Chrome is the M6 deliverable |
| No extension framework: manifests and reload are manual | Small surface; WXT is the fallback (both Vite) |
| Migration `0004` applied before a commit and backup | Commit, back up, then start the app (Phase 1 leftovers above) |
