# 12. Python Is a Child Process of the Node Worker and Never Opens the Database

Date: 2026-12-05

## Status

Superseded by ADR 0014 (2026-12-05), before anything was built on it. Was accepted: records decision D1 of `docs/PHASE-2-PLAN.md` (accepted 2026-12-02). Supersedes what ADR 0003 said about the Python service ("FastAPI vs a plain worker", reading and writing the tables) and what ADR 0004 said about Python access.

## Context

ADR 0003 deferred a Python service to Phase 2, for scraping and PDF tables. Since then the app gained one way in for found jobs, `ingestToBacklog`, which normalises the address, hashes the content and applies corrigenda, all in TypeScript. The ADR 0004 spike showed that Python can open the encrypted file, but doing so would cost:

- a second copy of the address normalisation, a byte-identical content hash and the corrigendum rules;
- a shared `tasks` table that cannot be shared as built: `claimNext` claims any due task, the Node runner fails a type it does not know as permanent, and its stale recovery would fail Python's running tasks;
- `RECOVERY_KEY` in a second program.

## Decision

There is no Python server and no Python worker. The Node worker's `scrape_source` task runs `uv run ingest scrape <adapter_key>` and reads what it prints. Node validates each item with Zod and calls `ingestToBacklog`: one writer, one normaliser, one hasher.

The contract:

- **Output.** stdout carries one JSON item per line and nothing else; logs go to stderr. A non-zero exit fails the task with the error text. Items are ingested as they arrive, which is safe to repeat. A line that does not validate is counted and skipped.
- **Limits.** A run has a hard time limit of 10 minutes or less (the runner takes one task at a time and re-queues after 15 minutes). The child is killed at the limit and when the worker's abort signal fires. A line is capped at 256 KB and a run at 500 items.
- **Start-up.** No shell, and an `adapter_key` that is in the registry.
- **Environment.** The child gets an explicit list of variables (`PATH`, `HOME`, locale and time zone, `UV_CACHE_DIR`, and the service's own `INGEST_*`), never the worker's `process.env`: the launcher loads `.env.local` into it, so an ordinary spawn would pass `RECOVERY_KEY` on. A test asserts the child does not receive it.
- **Configuration** comes only from environment variables and the service runs headless (ADR 0011, constraint 2).
- **Code.** `services/ingest`, managed by `uv` with a committed lock file, outside the pnpm workspace. The item shape is a JSON Schema generated from the Zod candidate schema and committed.

## Consequences

- Python holds no schema knowledge beyond the item shape, and no migration can break it.
- This is not a security boundary. The child runs as the same user and could read files in the repository, `.env.local` included. It protects against accidents, not against a hostile dependency; keep the dependencies few and locked.
- Setting up the app then needs `uv`, and CI and any Docker image carry a second toolchain.
- A synchronous call into Python is not possible. Revisit if Phase 3's PDF parsing needs one.
- **To weigh before P2-M3 starts:** both candidate sites publish feeds (ADR 0013). Reading a feed needs little that the TypeScript worker could not do, and Python's clear advantage is the Phase 3 PDF work. If the first adapters are feed readers, writing them in TypeScript would avoid the second toolchain, and would supersede this ADR.
