# 4. Data Storage: SQLite (libSQL) with Drizzle

Date: 2026-10-30

## Status

Accepted. Replaces the original ADR 0005 (PostgreSQL + pgvector + Redis + Cloudflare R2) from commit `3de4acf`.

## Context

Storage needs for a single-user, local-first tool (ADR 0002):

1. **Relational data:** profile, job postings, applications, tasks, scraper sources. These need foreign keys and transactions.
2. **Flexible nested data:** LMS syllabus trees and eligibility criteria. These are user-customisable and awkward to fully normalise.
3. **Vectors:** embeddings for fit scoring and duplicate detection.
4. **Files:** uploaded resumes and downloaded notification PDFs.
5. **Encryption at rest:** the PRD requires it because the DB holds DOB, category, CTC and resume text.

Running a database server (PostgreSQL) and a cache/broker (Redis) for one user adds installation and operational burden with no benefit.

## Decision

### Database: SQLite via libSQL

- **One file** (`data/app.db`). Nothing to install. Backups are encrypted exports (ADR 0008), not raw file copies.
- **libSQL** (the SQLite fork used by Turso) adds:
  - **native vector columns** (`F32_BLOB(768)`, sized to the pinned embedding model, which is `nomic-embed-text` by default) with vector search, so no pgvector or separate vector store is needed;
  - **encryption at rest** for local database files through the client's encryption key. The key is the **recovery key**, read from the `RECOVERY_KEY` environment variable at startup (see ADR 0009 for format, storage, startup rules and rotation);
  - a **hosted option (Turso)** that uses the same driver, used for the read-only demo.
- **Nested data** is stored as JSON columns (`text` with Zod-validated shape) and queried with SQLite JSON functions where needed.
- **WAL mode** is enabled so the web app and worker can read while one writes.

### ORM and migrations: Drizzle

- Typed, close-to-SQL queries. SQLite/libSQL support is first-class, and there is no engine binary.
- `drizzle-kit` owns all migrations, and it is the **only** migration tool in the repo. The Phase 2 Python service reads and writes existing tables but never migrates.
- If the project ever moves to PostgreSQL, Drizzle supports it with the same schema style.

### Files: BLOBs in the database

- Uploaded resumes (and, in Phase 3, notification PDFs) are stored as BLOBs in a `files` table (`id`, `kind`, `mime`, `size`, `sha256`, `content`, `created_at`), so they are covered by database encryption and by one consistent snapshot. Other tables reference a file by `file_id`.
- Uploads are capped at 10 MB. There is no file path on disk, so path traversal and file-versus-database drift cannot happen.
- Text extraction and parsing read the BLOB in the worker, never a user-supplied path.
- `data/` is git-ignored as a whole (`/data/` in `.gitignore`).

### Single-user schema

There is exactly one profile, so tables do not carry `user_id` foreign keys. Adding multi-user support later would be a deliberate migration, not a hidden assumption.

## Alternatives Considered

| Option | Why not |
|:---|:---|
| PostgreSQL + pgvector | A database server to install and operate for one user. |
| Redis (cache / broker) | The `tasks` table replaces the broker (ADR 0003). One user does not need a cache layer. |
| Prisma | Heavier, ships an engine binary, and libSQL support is weaker than Drizzle's. |
| `sqlite-vec` extension | A reasonable choice, but libSQL's built-in vectors avoid loading an extension and match the Turso demo. |
| Cloudflare R2 / S3 | No hosted file storage is needed. |

## Consequences

- **Positive:** Zero infrastructure. Setting up locally means installing dependencies and starting the app, which applies migrations itself (see the amendment below).
- **Positive:** The local app and the demo use the same engine, driver and schema.
- **Negative:** SQLite allows one writer at a time. That is fine for one user plus one worker in WAL mode, and a known limit if usage ever grows.
- **Negative:** Files live in the database, so the file grows with every upload and backups carry them. At single-user scale (a handful of resumes, 10 MB cap) this is fine. If large document volumes ever appear, move files out and encrypt them at file level.
- **Negative:** Losing the encryption key means losing the data. The README must document how to back up the key. Data backup is the in-app feature defined in ADR 0008.
- **Negative:** The key lives in an env file on the same machine (ADR 0009). Encryption at rest protects a copied `app.db` (resumes included), not a compromised logged-in machine. Full-disk encryption covers that case.
- **Trade-off accepted:** JSON columns trade some query power for flexibility. Shapes are enforced by Zod at the application boundary.

## Amendment (2026-11-03): migrations run automatically at start-up

`drizzle-kit` still generates and owns the migration files, and remains the only tool that creates them. The change is who **applies** them: the app's `bootstrap` step applies pending migrations itself on every start, so an update (`git pull` or a new Docker image) needs no separate migrate command.

- Before applying any pending migration, bootstrap checkpoints the WAL (`PRAGMA wal_checkpoint(TRUNCATE)`, so the copy contains every committed write) and copies the database to `data/backups/pre-migrate-<timestamp>`, keeping the latest 3. This is the rollback. Nothing else has the file open at that point, because bootstrap runs before web and worker.
- A failed migration is fatal: the app does not start, and the log names the failing migration and the copy to restore.
- Bootstrap runs once, before the web app and worker start (`pnpm dev`, `pnpm start`, the Docker entrypoint), so web and worker never migrate concurrently. It also runs after a restore, where it performs the database swap (ADR 0008).
- Bootstrap exposes a `migrateTo(version)` helper that applies only the first N generated migrations (the Drizzle migrator on a sliced list). Restore uses it to rebuild a database at an older backup's `schema_version` before migrating forward.
- Applying uses the Drizzle runtime migrator on the already-generated files. No schema generation happens at runtime.
- In `DEMO_MODE` bootstrap makes no writes.
- Seeding of reference data runs right after migrations in the same step (ADR 0010).
- **Risk:** a destructive migration (dropping or rewriting a column) runs without a prompt. Mitigated by the pre-migration copy, by reviewing every generated migration before release, and by the restore-fixture tests in ADR 0008. A migration that cannot be made safe should be split into an additive release followed by a cleanup release.

## Amendment (2026-11-04): uploaded files are stored in the database

The original decision kept resumes and PDFs under `data/files/`, outside database encryption. That left the most sensitive document next to the key, in plain text, and forced restore to swap two paths consistently. Files are now BLOBs in a `files` table (see "Files: BLOBs in the database"). Effects: resumes are encrypted at rest, a backup is one consistent snapshot, restore swaps a single file, and no code path handles a user-supplied file path. Cost: a larger database file, accepted at single-user scale.

## Amendment (2026-11-09): vector size is fixed by the schema

The `embedding` column is `F32_BLOB(768)`. Only embedding models that return 768 values can be used (ADR 0005, "Embeddings are pinned"). Moving to a different size is a release change: a new Drizzle migration for the column plus a full re-embed. Vectors are derived data and are not backed up (ADR 0008), so the migration can rebuild the column without losing anything that cannot be recomputed.

## Amendment (2026-11-16): real column or JSON, and date formats

This narrows "Nested data is stored as JSON columns" above.

- **Column or JSON.** A field is a real column if it is filtered, sorted, indexed, joined or shown in a table row. It is JSON only when it is always read and written whole (profile objects, `eligibility_criteria`, `eligibility_result`, `other_dates`, task payloads). So `deadline_on`, `lifecycle_stage` and `eligibility_status` are columns. The PRD's nested `dates` object is split into `deadline_on` (a column, indexed), `deadline_time` and `other_dates` (JSON).
- **Calendar dates** (date of birth, `deadline_on`, `as_on`, `next_action_due`) are plain `YYYY-MM-DD` text, never timestamps, so they sort as text and do not shift with the machine's timezone (same rule as ADR 0010).
- **Instants** (`created_at`, `updated_at`, `changed_at`, `last_contact_at`, `run_after`, `eligibility_evaluated_at`) are integer epoch milliseconds in UTC.
- **Derived pairs.** `eligibility_status` is derived from `eligibility_result`. The recompute writes both in one transaction and never sets the status on its own.
- **One application per posting.** `applications.job_id` is unique. Re-applying creates a new posting linked by a unique, set-once `reposted_from_job_id`, so each attempt keeps its own deadline and criteria.

## Amendment (2026-11-17): data-model conventions

Settled while reviewing the Phase 1 tables.

- **IDs.** Text UUIDs from `crypto.randomUUID()` for jobs, applications, files, tasks, history and dismissals, so the app knows an id before the insert and the extension and the Phase 2 service can create rows without asking the database. `ref_*` and `settings` use text keys. The `profile` row has `id = 1`. Order by timestamps, never by id.
- **Foreign keys.** `PRAGMA foreign_keys = ON` on every connection, because SQLite defaults to off. Deleting a job hard-deletes its application and both histories after a confirm dialog that names what goes with it; the backup is the undo. Deleting a file sets `profile.resume_file_id` to null. No foreign key to `ref_*` tables (ADR 0010).
- **Queue dedupe.** `tasks.dedupe_key` with a partial unique index where `status = 'queued'`, enqueued with insert-or-ignore. The key encodes the task's scope. A running task does not block a new queued one. Retry opt-out stays in the code-side handler registry.
- **Skills and organisations** are free text; comboboxes suggest values from the user's own data. No lookup table in Phase 1.
- **Corrigendum history.** One `job_posting_history` row per changed field, written in the same transaction as the edit, only for fields that changed.
- **Rejection note.** The column is `post_mortem_notes` (the PRD's name), so Phase 2 fills the same column.
- **AI provenance.** Four flat columns per AI value (`provider`, `model`, `prompt_version`, `generated_at`) so a stale value is a plain comparison. They are set or cleared together and cleared when the user edits the value. Embeddings keep only `embedding_model`.
- **Scale limit.** Flat provenance columns grow by four per new AI output. If AI outputs multiply, move provenance to one shared table.

## Amendment (2026-11-21): M2 spike outcome

A throwaway script (not committed) ran against `@libsql/client` 0.18.0, `drizzle-orm` 0.45.4, `drizzle-kit` 0.31.11 and Python `libsql` 0.1.11 (SQLite 3.42.0), on Node 22.14 (the repo prefers 24 LTS, so re-run the checks if the native module misbehaves there). The stack stands; no fallback is needed.

| # | Check | Result |
|---|---|---|
| 1 | `encryptionKey` on a local `file:` DB | Pass. The file has no `SQLite format 3` header and reopens with the key. |
| 2 | `F32_BLOB(768)` and `vector_distance_cos` with encryption | Pass. Brute-force nearest-neighbour returned the exact match first. |
| 3 | Two Node processes, one writing and one reading, WAL | Pass. `journal_mode` is `wal`; the reader's count grew 24 → 200 with no errors. |
| 4 | Drizzle migrator on the encrypted file, including a sliced run | Pass. See below. |
| 5 | Wrong key | Pass. A wrong key and a missing key both fail with `SQLITE_NOTADB: file is not a database`, and no file is created or changed. |
| 6 | Bundling under `next dev` / `next build`, Docker image | Not run. The Docker half moves to M11 (Docker is not installed). The Next.js bundling half is checked in the DB client task. |
| 7 | Python opens the same encrypted file | Pass. Python read a Node-created file with the same key while a Node process was writing it (count 202 → 308, no errors), wrote a row while Node held it open, and a wrong key failed the same way. Integrity check was `ok` afterwards. The Phase 2 Python fallback is not needed. |

Findings that affect the schema task:

- **`F32_BLOB(768)` needs a Drizzle `customType`** (`dataType: () => "F32_BLOB(768)"`). `drizzle-kit generate` emits it, a `CHECK (id = 1)` and a partial unique index (`WHERE status = 'queued'`) correctly, and all three are enforced after migrating the encrypted file. Vector queries work on the migrated table.
- **Sliced migrator.** `migrateTo(version)` is `readMigrationFiles({ migrationsFolder })`, then `db.dialect.migrate(all.slice(0, n), db.session, config)`, then the normal `migrate()` to move forward. `dialect.migrate` is not documented public API, so pin `drizzle-orm` and keep a test that runs a sliced migration.
- **Wrong key is not distinguishable from a corrupt file.** Both give `SQLITE_NOTADB`. The DB client must check that the file exists before connecting, because the spike did not test what opening a missing path with a key does, and ADR 0009 requires that a wrong key never creates a new database.
- **Python tooling.** The system Python 3.12 here has no `ensurepip`, so a venv needs another interpreter or the `python3-venv` package. Phase 2 setup docs should say so.

## Amendment (2026-11-23): one lock in front of the database client, per process

The libsql driver is synchronous. A write transaction spans `await`s, so if the same Node process starts a second write while one is open, SQLite makes the second wait, and that wait blocks the whole event loop for the full `busy_timeout`. The first transaction can never finish in that time, so the second fails with `SQLITE_BUSY` and the server has been frozen for nothing. This reproduces with a single client and two overlapping transactions, and in the web process it would happen whenever two Server Actions write at the same time.

- **Decision.** `openDatabase()` wraps the libsql client (`src/db/serialize.ts`) in one first-in-first-out async lock. Every `execute`, `batch`, `executeMultiple` and `migrate` call, and every transaction from `transaction()` until commit, rollback or close, takes its turn. Waiting is async, so nothing is blocked. This costs no real parallelism, because the driver is synchronous anyway.
- **Reads wait too.** Telling a write from a read by looking at SQL is unreliable (`WITH`, `PRAGMA`), so everything is serialized. Transactions are short, so the wait is milliseconds.
- **Footgun, made loud.** Using `db` instead of `tx` inside a `db.transaction()` callback would wait on its own transaction. The lock gives up after the `busy_timeout` and throws `DbLockTimeoutError`, whose message says to use `tx`.
- **Across processes** (web, worker, bootstrap) nothing changes: SQLite's own lock and `busy_timeout` apply, and the waiting process only blocks itself while the other one makes progress. Keep transactions short.
- **Not changed.** Multi-statement writes still belong in a transaction for atomicity, as before. The repository layer (M2) is where that is enforced.

## Amendment (2026-11-24): Zod schemas come from the tables; repositories arrive with their first user

- **Entity schemas** are generated from the Drizzle tables with `drizzle-zod` (pinned `0.8.3`), so a column cannot drift from its schema. Only the JSON columns (profile objects, `eligibility_criteria`, `eligibility_result`, `other_dates`, skills, task payloads, setting values) and a few formats (`YYYY-MM-DD`, `HH:mm`, 768-number embeddings) are written by hand, all in `apps/web/src/db/validation.ts`. Forms, Server Actions and backup validation (ADR 0008) import from there. Replacing a nullable column's schema drops its optional/nullable wrapper, so `nullableColumns()` puts it back (nullable to read, optional and nullable to write).
- **Direct database access is restricted by lint.** Pages and components may not import `db/client`, `@libsql/*` or `drizzle-orm/libsql` (Biome `noRestrictedImports`). Query functions per aggregate live in `src/db/repositories/` and are written in the milestone that first needs them, not before.
- **Bootstrap** is `src/db/bootstrap.ts` (database steps, injectable paths for tests) behind `scripts/bootstrap.ts` (env, `DEMO_MODE`, printing). A failed migration is fatal and leaves the pre-migration copy; a failed staged restore or failed seeding is a notice and the app starts. Migrations run in one transaction, so a failed one leaves the database as it was. Bootstrap must run alone: do not run `pnpm bootstrap` while the app is running.

## Amendment (2026-11-24): spike item 6, Next bundling

The native `libsql` module loads under `next dev` and bundles under `next build` (Next.js 16.4.6, Turbopack) with no extra configuration, with the database client reached from a Server Component through a repository function. The Docker base image check is still open and belongs to M11.


## Amendment (2026-11-27): changed-verdict columns on `applications`

Migration `0002` adds two nullable columns to `applications`: `previous_eligibility_status` and `eligibility_changed_at`. A recompute that was asked to report (ADR 0010, "Lookup rows changed by seeding") sets both when an already-evaluated application's engine status changes, so the dashboard can derive the "verdict changed" reminder from the row at read time (PHASE-1-PLAN M7). A first evaluation, a recompute the user caused (a profile or criteria save) and an unchanged verdict write neither. A later change overwrites an earlier report, and a dismissal is keyed by `eligibility_changed_at`. The migration is additive and needs no backfill. The `recompute_eligibility` task payload is `{ report: boolean }`; reporting and quiet requests use separate dedupe keys (`recompute_eligibility:all` and `:profile`) so a quiet request cannot swallow a reporting one.

## Amendment (2026-12-01): the Backlog is a table, `backlog_items` (migration `0004`)

Phase 2 needs somewhere for jobs found by scrapers and the clipper to wait for the user. Two earlier shapes were considered and rejected: an application at the `BACKLOG` stage, and a posting with no application until accepted. Either puts unreviewed rows in `job_postings`, which about ten existing queries read (counts, reminders, recompute, fit scoring, embedding backfill, and the organisation and skill suggestions). Each would have needed a guard, a missed guard fails silently, and every scraped item would have queued embedding and skill-extraction work on untrusted text.

- **Decision.** A separate intake table. A posting and its application are created only on Accept. No existing query reads `backlog_items`, so nothing leaks by default, and no AI work runs until the user accepts.
- **Columns.** `id`, `source_type` (`SCRAPER` or `CLIPPER`), `source_url` (normalised, unique), `content_hash`, `status` (`pending` or `rejected`), `candidate` (JSON, loosely validated by `backlogCandidateSchema`, null on a rejected row), `created_at`, `updated_at`. `raw_payload` and `clip_id` are added by the milestones that use them (scrapers, clip API).
- **Accept** creates the job through `createJob` and deletes the row in one transaction. **Reject** keeps the row as a tombstone (address and hash kept, details dropped) so a source does not bring the item back.
- **Changed 2026-12-02:** the tombstone keeps a scraper from bringing the item back; a clip does bring it back (ADR 0007, fourth amendment).
- **`job_postings.content_hash`** (nullable; null for manual entries) and an index on `job_postings.source_url` let ingest recognise a notification already in the tracker and update it as a corrigendum.
- **Backup.** `backlog_items` is exported (registry `since: 5`). Fixture `schema-5.zip` includes a pending item and a tombstone.
- **`BACKLOG` stays in the stage list**, unused (there is no CHECK constraint, and the status chip references it).
- **Consequence.** The duplicate check (P2-M2) compares across two tables. No fit score or skills exist for an item until it is accepted.

## Amendment (2026-12-02): records that were missing

- **Migration `0003` and `profile.suggested_skills`.** One nullable JSON column holds the skills the AI found in the resume, with their provenance inside the value (`skills`, `provider`, `model`, `promptVersion`, `generatedAt`). `[]` means "read, nothing pending" and `null` means "never read". This departs from the flat provenance columns of the 2026-11-17 amendment because the provenance describes one set of suggestions, replaced as a whole and never queried by field.
- **UUID table list:** `backlog_items` also uses a text UUID primary key (see the 2026-12-01 amendment).
- **Python access.** The Python access described in this ADR (spike check 7 passed) remains true, but the planned use is changed: Python does not open the database; see the Python ADR planned in `docs/PHASE-2-PLAN.md` (decision D1).
- **LMS shape.** "Syllabus trees ... JSON" above is not decided; the shape is settled by the Phase 3 syllabus ADR (`docs/PHASE-3-PLAN.md`, P3-M0).

## Amendment (2026-12-05): Python access

The planned Python ADR of the 2026-12-02 amendment is ADR 0012. Python does not open the database.

## Amendment (2026-12-05): focus skills (migration `0005`)

`profile.focus_skills` is a nullable JSON list of the skills the user chose to work on (Phase 2, D8). It has no provenance because only the user writes it: suggestions from a rejection note are plain name matching, and nothing is added without a click. Writing it leaves `profile.updated_at` alone, and can create the profile row before any profile is saved. Backups export it (schema 6).
