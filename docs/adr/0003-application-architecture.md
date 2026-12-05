# 3. Application Architecture: Single Next.js App in a pnpm Workspace

Date: 2026-10-30

## Status

Accepted. Replaces the original ADR 0003 (Next.js + tRPC BFF) and ADR 0004 (FastAPI + Celery + Redis data engine) from commit `3de4acf`.

## Context

ADR 0002 makes this a single-user, local-first tool. The original design split work across Next.js, a FastAPI service and Celery workers backed by Redis. That split existed to keep heavy work away from a shared web server and to scale workers horizontally. Neither concern applies to one user.

The app still needs:
- a desktop-first UI with dense tables and long forms,
- background work that must not block the UI (AI extraction takes 3–8 s on CPU; scheduled reminders; scraping in Phase 2),
- HTTP endpoints the browser extension can call (Phase 2),
- Python-grade PDF table extraction for government notifications (Phase 3).

## Decision

### One full-stack Next.js 16 app (Phase 1)

- **React Server Components** read from the database directly.
- **Server Actions** handle all mutations from the UI. They are type-safe end to end, with Zod validation on every input.
- **Route Handlers** expose plain HTTP endpoints only where something outside the UI needs them: the extension, and health checks.
- **No tRPC.** In a single app, Server Actions already give typed client→server calls. The extension needs plain HTTP anyway.
- **No TanStack Query and no SSE in Phase 1.** Server Components plus `revalidatePath` cover data loading for one user. Task status is polled. Either can be added if a concrete screen needs it.

### Background work: worker process plus a `tasks` table

- A `tasks` table in the database holds queued work: type, payload, status, attempts, last error, run-after time. It is named `tasks` to avoid confusion with job *postings*.
- A separate Node process (`apps/web/src/worker.ts`, run with `tsx`) polls the table, runs tasks with retry and backoff, and hosts cron schedules (`node-cron`).
- It is a separate process because Next.js has no reliable hook for long-running background work, and AI calls must never block a request.
- Redis and Celery are not used. A database-backed queue is durable, can be inspected with plain SQL, and is plenty for one user.

### Repository layout: pnpm workspace

```
apps/web/            Next.js app + worker            (Phase 1)
apps/extension/      Plasmo Web Clipper              (Phase 2)
packages/shared/     Zod schemas, enums, types       (Phase 2, when a 2nd consumer exists)
services/ingest/     Python ingestion service        (Phase 2, not a pnpm package)
```

*Note (2026-12-03): the clipper is planned with plain Vite, not Plasmo (ADR 0007, fifth amendment).*

- The workspace layout is created on day one, with only `apps/web`. That avoids moving the app and rewriting CI/Docker paths later.
- Code moves into `packages/*` only when it has **two real consumers**. Dependencies point one way only: `apps → packages`.
- Internal packages export TypeScript source directly (`"exports": "./src/index.ts"`) and are compiled by the consuming bundler (`transpilePackages` in Next.js). There is no separate build step.
- Shared dependency versions (React, Zod, TypeScript) are pinned once via pnpm **catalogs**.
- No Turborepo or Nx. `pnpm -r` and `pnpm --filter` are enough at this size.

### Python is deferred to Phase 2

- `services/ingest` is added when scraping and government-PDF parsing arrive. Python's table-extraction tooling (pdfplumber, camelot) is clearly better than the TS equivalents.
- It is managed with `uv` and its own `pyproject.toml`, outside the pnpm workspace.
- **FastAPI vs a plain worker is decided at that point.** FastAPI is worth it only if Next.js needs synchronous calls (for example "parse this PDF now"). In that case its OpenAPI spec generates the TypeScript client types. If the service only consumes the `tasks` table, a plain Python worker is enough.
- Only the TypeScript side (drizzle-kit) runs schema migrations. Python reads and writes the existing tables.

### UI foundation

Tailwind CSS (theme tokens as CSS variables), Radix UI primitives, `cmdk` for searchable comboboxes, TanStack Table v8 for data tables (no Kanban boards), React Hook Form with Zod resolvers, `date-fns`, and fonts loaded through `next/font`. Visual direction lives in `docs/DESIGN.md`.

### Auth

- **Local:** none by default. An optional passcode (a `proxy.ts` check against a hashed value; Next.js 16 renamed `middleware.ts` to `proxy.ts`) protects the app if it is exposed on a LAN.
- **Network exposure:** the servers bind to `127.0.0.1` by default (`-H 127.0.0.1` on `next dev` and `next start`; in Docker the process inside the container must bind `0.0.0.0` (via `-H 0.0.0.0` on `next start`, or `HOSTNAME` for a standalone `server.js`; confirmed against the Next.js 16 docs in M1. Docker sets `HOSTNAME` to the container ID, so the launcher never takes its bind address from it and M11 uses a dedicated variable), otherwise the published port cannot reach it, and the host publishes it as `127.0.0.1:4817` only). The proxy also rejects any request whose `Host` header (compared without the port) is not `localhost`, `127.0.0.1` or `[::1]`. This check is skipped under `DEMO_MODE`, where the app is public, read-only and served from a real domain. The second check matters because a DNS-rebinding page passes Next.js's Origin-versus-Host check (both headers carry the attacker's domain), and without it any website could reach Reveal recovery key, backup download and restore when no passcode is set. Using the app from another device on a LAN is an explicit opt-in that requires a passcode (design settled in Phase 1 M4).
- **Demo:** none, because it is read-only.
- Auth.js is not used.

## Consequences

- **Positive:** Phase 1 is one language, one app and one database file. `pnpm dev` plus the worker is the whole system.
- **Positive:** The workspace layout absorbs the extension and the Python service later without restructuring.
- **Negative:** The worker is a second process to run. Mitigated by a single `pnpm dev` script that starts both, and, for those who want a container, by both running inside one optional Docker image.
- **Negative:** Without tRPC, the extension's HTTP contract is not automatically typed. Mitigated by validating both ends with the same Zod schema from `packages/shared`.
- **Trade-off accepted:** The design does not scale to many concurrent users. That is intentional (ADR 0002). If hosting is ever revisited, this ADR must be revisited with it.

## Amendment (2026-11-24): task queue rules (Phase 1 M3)

- **Claim:** one `UPDATE … WHERE id = (SELECT … queued and due … LIMIT 1) RETURNING` that sets `running`, adds 1 to `attempts` and sets `updated_at`. `attempts` is counted at claim time, so a task that crashes the worker still counts toward the cap. Every later write (done, failed, re-queued) is guarded by `status = 'running' AND attempts = <claimed value>`, so a late finisher cannot overwrite a re-queued row.
- **Retry:** at most 5 attempts, delay `30 s × 2^(attempts-1)` capped at 10 min. A bad payload, an unknown type and a `PermanentTaskError` fail at once. A handler declared `retry: false` is never retried and never re-queued as stale (ADR 0008 `backup_restore`).
- **Stale recovery:** at start and then every 60 s between tasks, `running` rows whose `updated_at` is older than 15 min are re-queued, or failed when the handler is not retryable, unknown, or out of attempts. The timeout must stay longer than the longest task, since `updated_at` is only set at claim. A crash is therefore noticed after up to 15 min.
- **Dedupe collisions:** a row cannot go back to `queued` while another queued row has the same `dedupe_key`. Retry, stale recovery and shutdown release all use one statement for this and fail the old row as "superseded" instead.
- **Shutdown:** stop claiming, abort the handlers' `AbortSignal`, wait up to 8 s (under the launcher's 10 s), then release the task: re-queued with its attempt returned, or failed when not retryable.
- **Heartbeat:** the worker rewrites `data/worker.heartbeat` every 10 s. The web app reads its mtime with one `stat`. A file, not a `settings` row, because a row means a database commit every 10 s forever, a backup exclusion, and the database client imported into the root layout. The app shows the banner only when the file is older than 30 s **and** a task is due; the database is opened only on that stalled path. The file sits in `data/`, outside the backup.
- **Idle polling:** every 2 s the worker runs a read-only `SELECT` for a due task and only runs the claiming `UPDATE` when one exists, so an idle worker never takes the write lock.
- **Secrets:** `last_error` and logs carry the error message and Zod issue paths, never the payload.


## Amendment (2026-11-24): host allow-list, write guard and deferred passcode (Phase 1 M4)

- **Host allow-list:** `src/proxy.ts` runs on every request (no matcher, so route handlers and `_next` assets too, on the Node runtime). It returns 403 unless the `Host` header, port stripped and lower-cased, is `localhost`, `127.0.0.1` or `[::1]`. A missing Host is rejected. It is skipped only when `DEMO_MODE` is exactly `"1"`; any other value (such as `true`) keeps the check on. Checked live: a foreign Host (GET, POST, static path, `127.0.0.1.nip.io`) gets 403, and under `DEMO_MODE=1` a foreign Host gets 200.
- **Why skipping it in demo mode is safe:** the demo instance has no `RECOVERY_KEY` and `db/client.ts` throws in `DEMO_MODE`, so it cannot open a real database. The demo serves fake, precomputed data only.
- **Write guard:** `assertWritable()` (`src/write-guard.ts`) throws `ReadOnlyError` under `DEMO_MODE`. It reads the mode through `parseEnv`, so an invalid value throws instead of allowing writes. `write-guard.test.ts` scans all of `src/` and fails when a `"use server"` file or a mutating Route Handler (`POST`, `PUT`, `PATCH`, `DELETE`) has fewer `assertWritable()` calls than exported actions or handlers. The check is per file, not per function body, and rejects default and re-exports it cannot count. The per-endpoint POST check is the M10 audit.
- **Passcode (deferred, design settled):** not built in M4, because with the servers bound to `127.0.0.1` it protects nothing. It is needed when the app is reachable by others (home server, VPN, public host). Design for when it is built: `PASSCODE_HASH` (scrypt, from a `pnpm passcode` script, like `pnpm keygen`) in the env file or the host's secrets; the app never writes env files (ADR 0009), so Settings shows On/Off and instructions, not a "set passcode" form. Session: signed httpOnly cookie, key derived from `RECOVERY_KEY` (HKDF). Failed attempts rate-limited in memory. LAN or hosted use also needs `ALLOWED_HOSTS` (honoured only when a passcode is set) and a launcher bind variable.
- **Public hosting is a separate decision.** Vercel-style serverless cannot run this app with real data: it needs a persistent disk for the encrypted SQLite file and a long-running worker. Candidates are a VPS or Fly.io-style volume running the M11 image, or a private network such as Tailscale. A public host also needs HTTPS-only cookies, real rate limiting and `ALLOWED_HOSTS` set to its domain. This needs its own ADR that revisits ADR 0002.

## Amendment (2026-12-02): corrections found by the full review

- **Why the demo cannot open a real database.** The text above says `db/client.ts` throws in `DEMO_MODE`. It does not. Under `DEMO_MODE=1`, `getDb` opens `TURSO_DATABASE_URL` through `openDemoDatabase` and never reads `RECOVERY_KEY`. For a `file:` URL it sets `PRAGMA query_only`; for a hosted Turso URL it relies on a **read-only token created at deploy time**, which the code does not enforce. Writes are also refused by `assertWritable()` at the top of every Server Action and mutating Route Handler (`write-guard.test.ts` enforces it).
- **Environment variables not recorded in an ADR before:** `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` (demo only), `DATA_DIR` (where `app.db`, backups and restore files live) and `WEB_PORT` (a second install on another port). `DATA_DIR` must never point at a synced folder (ADR 0011).
- **Route Handlers.** The text above says they exist only for the extension and health checks. Four exist for the UI itself: the recovery key, the backup download, the restore upload and the restore status. Each refuses a cross-site request (`sec-fetch-site`), apart from the Host allow-list.
- **Python.** The text above says `services/ingest` reads and writes the tables. That is superseded by the Python ADR planned in `docs/PHASE-2-PLAN.md` (Python as a child process of the Node worker that never opens the database; decision D1, accepted 2026-12-02, to be recorded as its own ADR before P2-M3). PDF table parsing is **Phase 3** (Epic 5), not Phase 2.

## Amendment (2026-12-05): the Python ADR

The Python decision announced in the 2026-12-02 amendment is ADR 0012: a child process of the Node worker that never opens the database. It supersedes "Python is deferred to Phase 2" where the two differ.

## Amendment (2026-12-05): no Python in Phase 2

ADR 0014 supersedes ADR 0012: scrapers run in the TypeScript worker, and `services/ingest` is not added in Phase 2.

## Amendment (2026-12-06): security review of the intake path

- Every response forbids framing (`frame-ancestors 'none'` and `X-Frame-Options: DENY`). The host allow-list and the Fetch Metadata checks stop another site's requests, but not another page steering clicks onto the app inside a frame.
- **Known limit:** because there is a proxy, Next holds each request body in memory, up to `proxyClientMaxBodySize` (101 MB, for restore uploads), even when the request is then refused. Four 100 MB posts raised memory by about 420 MB. Refusing early in the proxy was tried and made no measurable difference. No data is exposed. The proxy still covers the upload route, so its host check stays.
