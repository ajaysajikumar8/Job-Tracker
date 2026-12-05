# 8. Backup and Restore: Encrypted Portable Archive

Date: 2026-11-02

## Status

Accepted (2026-11-02). The open questions are answered at the end, using ADR 0009 for where the recovery key lives.

Amended (2026-12-02): the row "Cloud or scheduled remote backup" in Alternatives is superseded by ADR 0011 stage 1 (scheduled encrypted backups into a folder the user syncs). The dashboard's last-backup date reads only `data/backups`, so that stage must change it or the reminder goes stale.

Amended 2026-11-04: the restore flow now validates after migrating and swaps the database during bootstrap instead of inside the running app; restore runs as a worker task; the manifest is authenticated; files are database rows (ADR 0004 amendment).

## Context

The app is local-first and single-user (ADR 0002). There is no account and no hosted copy, so a lost disk or a broken upgrade means total data loss. A backup is the only safety net.

Current state of the docs:

- ADR 0004 originally treated a backup as a file copy, with the README explaining how to back up the key and `data/`. That is a manual procedure, not a feature.
- The design mockups (Settings → Data & privacy, and the first-run screen) already show **Back up everything**, **Restore from a backup**, a **Recovery key**, and a **Restore from a backup (.zip)** button on first run.

Problems with "just copy `data/`":

1. **Version coupling.** A raw `app.db` only opens with a compatible schema and libSQL version. A backup from an older release is a trap.
2. **Unencrypted resumes.** Originally `data/files/` sat outside database encryption, so a plain copy leaked resumes. ADR 0004's 2026-11-04 amendment moved files into the encrypted database, so this no longer applies, but the backup must not undo it.
3. **WAL consistency.** Copying `app.db` while the web app and worker are writing can produce a corrupt copy.
4. **Machine moves.** A new machine needs one portable file, not a folder and several instructions.

The data is sensitive (DOB, category, CTC, resume text), so a backup must not be weaker than the live database.

## Decision

### One backup format: an encrypted ZIP

A backup is a single `.zip` file with two entries:

| Entry | Content |
|:---|:---|
| `manifest.json` (plaintext) | `format_version`, `app_version`, `schema_version` (latest Drizzle migration), `created_at`, `embedding_model`, row counts, `kdf_salt`, `payload_sha256`. No personal data. |
| `payload.enc` (encrypted) | An archive of one JSON file per table (the `files` table exports its metadata as JSON and each BLOB as a binary entry named by file id), encrypted with AES-256-GCM. |

- **Logical export, not a database copy.** Tables are exported as JSON, validated against the same Zod schemas the app uses. This decouples the backup from the SQLite file format and makes version upgrades a migration problem, which Drizzle already owns (ADR 0004).
- **Encryption key:** the existing **recovery key** (the one that opens the database, supplied as the `RECOVERY_KEY` environment variable, see ADR 0009). A per-backup encryption key is derived from it with HKDF and the random salt in the manifest. One secret to protect, and restoring on a new machine needs only the key the user must already keep.
- **The manifest is authenticated.** Its exact bytes are passed to AES-GCM as additional authenticated data, so changing `schema_version`, `app_version` or the row counts makes decryption fail. Those fields drive migration decisions, so they must not be editable without detection.
- **Implementation:** Node's built-in `node:crypto`, so no new crypto dependency. The ZIP reader/writer is a streaming library, chosen at implementation time.

### What is included and excluded

| Included | Excluded |
|:---|:---|
| Profile, jobs and their edit history, applications and stage history, notes, reminder dismissals, roadmaps and progress (when they exist), settings that are not secrets, `scraper_sources` | **Secrets:** a BYOK API key saved in Settings (a key from the environment is never in the database), extension pairing token, passcode hash |
| The `files` table (resumes, notification PDFs) | **Derived data:** embeddings (rebuilt after restore), the `tasks` queue |
| Custom lookup rows the user added (ADR 0010). Seeded lookup rows are rebuilt from the seed files at start-up, so they are not exported | Seeded lookup rows |

Secrets are excluded by **column-level redaction** in the table registry (a table can export with named columns or keyed rows dropped), because the `settings` table holds both exportable values and secrets.

Secrets are excluded so a backup file that leaks, or is restored on another machine, does not silently carry credentials. After a restore the user re-enters the API key (if it was saved in Settings rather than the environment), re-pairs the extension, and sets a passcode if wanted. These are the same choices the first-run screen already asks for.

### Export flow

1. A Server Action enqueues a `backup_export` task. Export is a long-running job, so it runs in the worker (ADR 0003), never in a request.
2. The worker writes the archive to `data/backups/`, reading tables inside one read transaction so the snapshot is consistent.
3. The UI shows progress. When the task completes, a Route Handler streams the file as a download.
4. Settings shows the **last backup date**. If there has never been a backup, or the last one is over 30 days old, the dashboard shows an in-app reminder (the Phase 1 reminder mechanism in the PRD).

### Restore flow

Restore uses the same code path on first run (empty install) and from Settings (replacing existing data).

Like export, the heavy work runs in the worker (ADR 0003): after the upload, a Server Action enqueues one `backup_restore` task, and steps 2–7 are that task. Only one can be queued or running at a time. The task never retries, and stale-task recovery marks it failed instead of re-queuing it (see step 3). The UI polls the task for progress.

1. **Upload:** streamed to `data/restore/` with a size cap, never held in memory.
2. **Read the manifest** and reject unknown `format_version` or a `schema_version` newer than the running app ("made by a newer version, update the app first").
3. **Ask for the recovery key that encrypted the backup.** Decrypt in two passes, with the manifest as AAD. The first pass streams the ciphertext through AES-GCM and discards the output, only to verify the tag. The second pass decrypts again straight into the archive reader, so no plaintext file is ever written to `data/restore/`. Nothing is parsed until the tag has verified: a wrong key or a tampered file fails in the first pass and nothing is touched. This key is entered by the user and may differ from the running `RECOVERY_KEY` (for example after a key rotation, ADR 0009). It is used only to decrypt. It travels in the task payload (a row in the encrypted database, excluded from backups) and is overwritten as soon as the second pass has ended, whether it succeeded or failed. Steps 4 and 5 consume that pass's output as it streams, so the key is gone before step 6 begins. It is never logged, never put in `last_error`, and never kept after that point.
4. **Check the archive:** verify `payload_sha256`, accept only the file names the table registry expects (no paths, so no zip-slip), and cap total uncompressed size (zip bomb).
5. **Build a staging database at the backup's schema version.** Create `data/restore/staged.db`, encrypted with the running `RECOVERY_KEY`. Apply migrations up to the manifest's `schema_version` (`migrateTo`, ADR 0004 amendment), and insert the rows in one transaction. Unknown tables or columns are rejected, and SQLite's own constraints apply. Then apply the remaining migrations to reach the current version, which is where any change to a column's shape (including JSON columns) is handled. Finally, validate every row against the **current** Zod schemas. Validating before migrating would reject every older backup.
6. **Back up first:** if there is existing data, write `data/backups/pre-restore-<timestamp>.zip` using the export code. This matches the mockup copy: "Your current data is backed up first."
7. **Stage and restart:** write `data/restore/pending.json`, mark the task done (so stale-task recovery does not report it as failed if the swap later fails), then the worker exits with code 75 to ask the launcher to restart. The launcher is the one script behind `pnpm dev`, `pnpm start` and the Docker entrypoint: when either process exits with code 75 it stops the other and runs bootstrap again. If the app was started some other way, the UI says "restore staged, restart the app to finish". The running database is untouched until then.
8. **Swap in bootstrap, before any connection opens.** Bootstrap sees `pending.json`, checks that the staged file opens with the running key, deletes any stale `app.db-wal` and `app.db-shm`, and renames the staged file over `app.db` (same filesystem, so atomic). Then migrations and seeding run as usual (ADR 0010). If anything fails, the old `app.db` stays, `pending.json` is renamed to `failed-<timestamp>.json` so it is not retried on every start, and the failure is shown as a banner. Bootstrap also deletes leftover uploads and staged files in `data/restore/` that no `pending.json` refers to. This is why the swap is not done inside the running app: both the web process and the worker hold the file open, and renaming over a live file leaves them on the old inode.
9. **Rebuild embeddings** for every job. With AI off this is a no-op. With `ollama` it is queued automatically. With `byok` it costs one API call per row, so the app shows a banner and asks for confirmation instead (ADR 0005, "Embeddings are pinned").

### Not offered in the public demo

Export and restore are disabled in the read-only demo (ADR 0002).

### Copy rules for the UI

- Call it an "encrypted backup" in the UI. The mockup text "a ZIP (JSON + PDFs)" should be updated to match.
- State plainly that **the recovery key is not inside the backup** and that a backup without the key cannot be opened.

## Alternatives Considered

| Option | Why not |
|:---|:---|
| Copy `app.db` (the original ADR 0004 text) | Version-coupled, and risk of copying mid-write. Stays documented as a manual route for advanced users, with the key. |
| Plain ZIP of JSON + PDFs (as the mockup wording suggests) | Readable by anyone who finds the file. A backup must not be weaker than the live database. |
| `VACUUM INTO` / libSQL encrypted copy | Still tied to the engine and schema version, and cannot be re-encrypted under a different key or validated row by row. |
| Separate backup passphrase | A second secret to lose. The recovery key is already mandatory. |
| ZIP-level AES encryption (WinZip AES) | Library support is uneven, and file names stay visible. Encrypting one payload keeps the format under our control. |
| Cloud or scheduled remote backup | Conflicts with "personal data never leaves the machine" (PRD). Could be an opt-in later, as its own ADR. |

## Consequences

- **Positive:** One file moves a user to a new machine or recovers from a bad upgrade.
- **Positive:** Backups are no weaker than the live database, and tampering is detected.
- **Positive:** Versioned, logical format. Old backups keep working through migrations.
- **Negative:** A bug-free migration path is now a requirement. Every schema change needs a test that restores a fixture backup from an earlier `schema_version`.
- **Negative:** Rotating the recovery key makes old backups readable only with the old key. Rotation is done by backup then restore (ADR 0009), so the UI must warn before a rotation, and the first-run flow must make the user confirm the key is saved.
- **Negative:** Excluding secrets means a small amount of re-setup after a restore. That is deliberate.
- **Negative:** Exporting and restoring are tied to the worker, so they need the worker running. The same limit as every other background task.
- **Negative:** During a restore the old backup's key briefly sits in a `tasks` row (Resolved Question 4). It is overwritten right after decryption.
- **Negative:** Finishing a restore needs a process restart, which depends on the launcher (or a manual restart). That is the price of never swapping a database file under a live connection.
- **Scalability:** Single user means small data, so streaming each table is enough. Uploaded files dominate size, which is why upload is size-capped (10 MB) and streamed.
- **Security:** Restore accepts a user-supplied file and replaces all data, so it is the highest-risk input path in the app. It requires the passcode (when set) and runs the validation in the order above before any write. The servers bind to localhost and reject unknown `Host` headers (ADR 0003), so a web page cannot reach these endpoints through DNS rebinding. If the user opts into LAN access, the passcode is mandatory, since anyone on the network could otherwise download or restore backups.

## Resolved Questions

1. **Where does the app keep the recovery key at runtime?** In the `RECOVERY_KEY` environment variable, supplied through `.env.local` or the Docker environment, outside `data/`. The app never writes env files. A `pnpm keygen` script generates the key. **Reveal recovery key** in Settings reads the variable. First-run does not create the key; it asks the user to confirm they saved it. Details: ADR 0009.
2. **Same key for backups and the database?** Yes. The backup file is what leaves the machine, and the key stays in the env file, so a leaked backup is unreadable. Backups kept in `data/backups/` are no more exposed than the live database, which sits next to the same key. This is documented as a limit. Details: ADR 0009.
3. **Backup retention for `pre-restore-*` files.** Keep the latest 3 and say so in the UI. Older ones are deleted after a successful restore. This is a default and can be changed later without a new ADR.
4. **Where does restore run? (2026-11-04)** In the worker, as a `backup_restore` task, like export. The alternative was a Route Handler that keeps the typed key in memory only. The worker wins on consistency, a responsive UI and surviving a closed tab. The cost is that the backup's key sits in the task payload until decryption finishes. That is acceptable: the row is inside the encrypted database, tasks are excluded from backups, and the key only protects a backup file the user already holds, so anyone who could read it from `app.db` already has the data. Rules that keep the exposure short: overwrite the payload right after decryption (success or failure), no retries, stale recovery fails the task, and a test asserts the key is absent from `tasks` afterwards. Freed space may still hold the old bytes inside the encrypted file until pages are reused; that is covered by the same encryption.

## Amendment (2026-11-24): `pending.json` and the swap, as implemented in bootstrap

- `data/restore/pending.json` is `{ "staged": "<file name>" }`. The name is a bare file name inside `data/restore/` (letters, digits, `_`, `.`, `-`), so the file can never point elsewhere. Anything else counts as a failed restore.
- Before renaming, bootstrap opens the staged file with the running key and checkpoints it (no `-wal` is left to move with it), and checkpoints the old `app.db` so deleting its `-wal` and `-shm` cannot discard a committed write. If any step fails, the old database stays, `pending.json` becomes `failed-<timestamp>.json`, and bootstrap reports a notice.
- After a swap attempt, bootstrap deletes every other regular file directly inside `data/restore/` except `failed-*.json`.

## Amendment (2026-11-29): how the format was built (M8 slice 8a)

- **Library:** `fflate` 0.8 reads and writes both ZIPs (the outer file and the inner payload archive). Encryption uses `node:crypto` only.
- **Outer file:** exactly two entries, `manifest.json` (stored, plaintext) and `payload.enc` (stored). Any other entry, or a repeated name, is refused.
- **Manifest:** strict Zod schema (`src/backup/manifest.ts`) with `format_version` 1, `app_version`, `schema_version` (the number of Drizzle migrations applied), `created_at`, `embedding_model`, `row_counts` (by table), `file_count`, `kdf_salt` (16 bytes), `iv` (12 bytes) and `payload_sha256`. It carries table names and counts but no row data. The IV is in the manifest, so it is authenticated too.
- **Key and cipher:** the per-backup key is HKDF-SHA256 over the 32-byte recovery key, with the manifest's salt and the info string `job-application-tracker backup v1`. AES-256-GCM, the exact manifest bytes as AAD, and the 16-byte tag appended to the ciphertext.
- **`payload_sha256` is the hash of the plaintext payload archive**, not of `payload.enc`. The manifest is the AAD, so it must be fixed before encrypting, and a hash of the ciphertext would depend on the manifest. It is checked after decryption.
- **Payload archive:** a ZIP with `tables/<name>.json` for every exported table (a list of rows with Drizzle's camelCase property names, JSON columns as objects) and `files/<file id>` for each uploaded file's bytes. Table JSON is deflated; files are stored. Only registry names and 36-character file ids are accepted on the way in.
- **One decryption pass, not two.** The payload is held in memory (single-user data plus resumes of at most 10 MB each stays in the tens of megabytes), and plaintext is used only after GCM's `final()` has verified the tag. That gives what the two-pass scheme gives a stream, and `read.ts` refuses oversized or unexpected entries before inflating them. If backups ever outgrow memory, this is where to switch to streaming and the two passes.
- **What is left out**, decided in `src/backup/registry.ts`: embeddings and `embedding_model` on `profile` and `job_postings`, the `tasks` table, seeded lookup rows (`is_custom = false`), and settings whose key matches `api key | secret | token | passcode | password | hash`. The setting `recovery_key_confirmed` is also left out, because it describes this install and the restored one should ask again. Matching by name pattern means a credential added later is excluded by default.
- **The registry is the single list** (the order is the insert order for a restore), and `registry.test.ts` fails when a schema table is not in it.
- **Consistent snapshot:** all tables are read inside one transaction. With the libsql driver that transaction takes the write lock for the few milliseconds it needs.

## Amendment (2026-11-29): how restore was built (M8 slice 8c)

- **Upload:** `POST /api/restore/upload` streams the body to `data/restore/upload-<uuid>.zip` with a 100 MB cap (`MAX_UPLOAD_BYTES`). It refuses a declared size over the cap before reading, cuts off a body that lies about its size, removes the partial file, and refuses a request from another site. `next.config.ts` raises `proxyClientMaxBodySize` to 101 MB, because the proxy buffers the body of every request (the 11 MB value from M5 would cut a backup off). The Server Action `startRestoreAction` then queues the task; only one restore may be queued or running.
- **The task** (`backup_restore`, `src/backup/restore.ts`) runs the ADR's steps 2 to 7: refuse a `schema_version` newer than this build, decrypt (one pass, see the 8a amendment), build the staged database, copy the current data to `data/backups/pre-restore-<UTC time>.zip` when there is any, write `pending.json` last, delete the upload, mark the task done, and exit with code 75 (`runner` option `onRestart`, called after the task is marked done) so the launcher runs bootstrap again. Any failure removes the upload and the staged file, writes no `pending.json`, and leaves `app.db` untouched. A wrong key therefore means choosing the file again.
- **Staged database:** a fresh file encrypted with the running key. `migrateTo` (`src/db/migrate-to.ts`, a copy of the Drizzle migrator limited to the first N migrations) builds the schema the backup was made with. Rows are inserted with raw SQL from the exported property names (camelCase to snake_case, names checked against `^[a-z][A-Za-z0-9]*$`, identifiers quoted), so the insert does not depend on the current Drizzle schema and an unknown column fails. JSON columns are written as JSON text, taken from the current table definition. Foreign keys are deferred during the insert (a re-apply chain points at itself) and `PRAGMA foreign_key_check` runs afterwards. Then the remaining migrations run, and every row is read back and validated against the current Zod schemas (`schemas[spec.schema]`). Error text names tables and columns, never row values.
- **Secrets in the payload:** a handler can name `secretFields`; the runner removes them from the payload when the task succeeds, fails, is recovered after a crash or is interrupted by shutdown, and the handler removes the key itself the moment decryption is over. `runner.test.ts` covers each of these.
- **Pre-restore copies:** `pre-restore-*.zip`, never listed among manual backups, newest three kept, listed in Settings and downloadable.
- **Install settings survive a restore (found in the first live restore).** `recovery_key_confirmed` describes this install, so it is never exported and a restore keeps the current install's own value (copied into the staged database after the migrations, and any copy inside a backup is dropped). The first version left it out of the restored data, which sent a user back through first-run after restoring onto the install they had already set up. On an empty install it stays unset, so first-run still asks.
- **Not done in 8c:** the first-run "Restore from a backup", the post-restore checklist and the dashboard reminder (8e), the committed fixture per schema version (8d), and the passcode checks (deferred).

## Amendment (2026-11-29): fixtures, older backups and the restore notice (M8 slices 8d and 8e)

- Every registry table carries `since`, the schema version in which it first exists. A backup made before that version is read with the table empty (and restore skips it); a backup that holds rows for a table its version cannot have is refused.
- One committed backup per schema version lives in `apps/web/src/backup/fixtures/`, made by `scripts/make-backup-fixtures.ts` with an invented key and invented data. `fixtures.test.ts` fails until each version has one and restores each into a fresh install. Adding a migration means regenerating the fixtures and committing the new file.
- `last_restore` is an install-specific setting (like `recovery_key_confirmed`: never exported, written into the staged database by the restore). The dashboard shows it as a dismissible notice for 14 days. The dashboard also reminds when there has never been a backup or the newest is over 30 days old.
- While a restore runs, the page polls `GET /api/restore/status` and treats an unreachable server as the restart in progress, reloading itself when the server answers.

## Amendment (2026-12-06): what a restore takes in, and when it copies first

From the security review of restore.

- **Restore applies the export's row filter on the way in.** A setting or lookup row that an export would leave out (a secret, an install-specific setting, a seeded lookup) is skipped, even when the file holds it. Before, a file made by someone holding its key could plant an API key or a clipper pairing code. Left-out columns (the vectors) are not filtered.
- **The pre-restore copy is made whenever any exported table has a row after that filter.** Before, only a profile, a job or a file counted, so an install holding only Backlog items or settings was replaced with no copy.

## Amendment (2026-12-06): what the ZIP reader refuses

From the security review of restore. The limits could be got around, and a small crafted file could keep the worker busy before any key was checked.

- **The reader stops at the first bad entry**, a repeated name included.
- **The two outer entries must be stored uncompressed**, as every release has written them, so nothing is inflated before the key is checked. A backup that was unpacked and zipped again with compression is refused.
- **A stored entry must state its true size**, the entries together cannot be larger than the file, and the payload may not hold more files than its manifest declares.
- **Known limit:** inside the payload, so only from someone holding the key, a compressed entry can state a tiny size and expand far beyond it. Memory stays bounded, but the time to decode it does not. A streaming inflate with an output cap would close this; not built.

