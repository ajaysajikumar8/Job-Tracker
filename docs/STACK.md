# Tech Stack Reference

> Current tools only, each with a one-line reason. The reasoning behind each decision is in the linked ADR.
> Last updated: 2026-12-02

---

## Architecture Overview

```
                ┌────────────────────── Your machine ──────────────────────┐
                │                                                          │
  Browser ──────┼──▶  apps/web  (Next.js 16)                               │
                │       RSC reads · Server Actions writes · Route Handlers │
                │            │                                             │
  Extension ────┼──▶  /api/clips (pairing token)        [Phase 2]          │
  (MV3, Vite)   │            │                                             │
                │            ▼                                             │
                │     data/app.db  (SQLite / libSQL, encrypted)            │
                │       tables · JSON columns · vectors · `tasks` queue    │
                │            ▲                     ▲                       │
                │            │                     │                       │
                │     worker.ts (Node) ── runs ──▶ services/ingest (Python) │
                │     AI tasks · cron        scrapers (Phase 2) · PDF      │
                │            │               tables (Phase 3); a child     │
                │            │               process, never opens the DB   │
                │            ▼                                             │
                │     Ollama (optional) ── or ── BYOK cloud endpoint       │
                └──────────────────────────────────────────────────────────┘

  Public demo (planned):  Vercel (DEMO_MODE, read-only) ──▶ Turso (invented sample data). No AI calls.
```

---

## 1. Core App: Phase 1 ([ADR 0003](adr/0003-application-architecture.md))

| Tool | Why |
|:---|:---|
| **Next.js 16 (App Router)** | One app for the UI and the backend: RSC reads, Server Actions writes, Route Handlers for the extension. |
| **TypeScript (strict)** | The eligibility rules are edge-case heavy; types catch mistakes early. |
| **Zod** | One schema validates forms, Server Action input, extension payloads and LLM output. |
| **pnpm workspaces + catalogs** | `apps/*` and `packages/*` in one repo, with one lockfile and aligned versions. |
| **tsx** | Runs the `worker.ts` background process. |
| **node-cron** | Recurring schedules inside the worker (today only an empty daily hook; reminders are derived when a page loads; scrapes will be caught up at start and hourly, see `docs/PHASE-2-PLAN.md`). |

## 2. UI: Phase 1

| Tool | Why |
|:---|:---|
| **Tailwind CSS** | Theme tokens as CSS variables, light/dark mode, separate status-color set. |
| **Radix UI primitives** | Accessible, keyboard-navigable dialogs, menus, selects. |
| **cmdk** | Searchable comboboxes for long lists (organisations, skills, categories). |
| **TanStack Table v8** | Dense, sortable, filterable application tables with sticky headers. |
| **React Hook Form + Zod resolver** | The long onboarding form without re-rendering on every keystroke; reuses server schemas. |
| **next/font** | Self-hosted fonts with no layout shift; choices recorded in `docs/DESIGN.md`. |

## 3. Data: Phase 1 ([ADR 0004](adr/0004-data-storage.md))

| Tool | Why |
|:---|:---|
| **SQLite via libSQL** (`@libsql/client`) | A single-file DB with native vectors and encryption at rest; nothing to install. |
| **Drizzle ORM + drizzle-kit** | Typed queries; the only migration tool in the repo. |
| **`files` table (BLOBs)** | Resumes and PDFs inside the encrypted database; no file paths. |
| **Bootstrap step** | Before web and worker start: applies a staged restore, migrations (after a pre-migration copy) and lookup seeding. |
| **`fflate`** | Writes and reads the encrypted backup ZIP ([ADR 0008](adr/0008-backup-and-restore.md)). |
| **Turso** | Hosted libSQL for the read-only demo (not deployed yet); same driver as local. The same app reads a plain `file:` copy of the demo database locally. |

## 4. AI: Optional ([ADR 0005](adr/0005-ai-strategy.md))

| Tool | Why |
|:---|:---|
| **`openai` npm SDK** | One client for Ollama and any OpenAI-compatible BYOK provider. |
| **Ollama** (user-installed) | Free, private local inference. |
| **`nomic-embed-text`** | Default embedding model (768-dim), pinned per install. Runs on Ollama or BYOK. |
| **`qwen2.5:3b`** (configurable) | Structured extraction, always validated with Zod. |
| **unpdf** | Resume PDF → text. |
| **mammoth** | Resume `.docx` → text. |

Modes: `none` (default) · `ollama` · `byok`. Each task has a fallback chain plus a PII guard. Every AI setting is chosen in Settings → AI and stored in the database; there are no AI environment variables (ADR 0005 amendment, 2026-11-30).

**If `nomic-embed-text` is ever unavailable.** Only the fit score depends on embeddings; vectors are derived data (never backed up) and are rebuilt from your text. Any model that meets all of these can replace it in Settings → AI, followed by a guarded re-embed:

- it returns exactly **768 values** (natively, or by shortening through the `dimensions` parameter);
- it accepts about 1,500 tokens of input (the app sends at most 6,000 characters);
- it is served through an OpenAI-style `/embeddings` endpoint, which Ollama and most providers offer.

Models that fit the 768 size include `nomic-embed-text` (v1.5), `embeddinggemma`, `bge-base`, `all-mpnet-base-v2` and `e5-base`. Only `nomic-embed-text` has measured score calibration (`src/ai/fit.ts`); any other model works but its scores are marked "not calibrated". `nomic-embed-text` is open-weights (check the current licence on its Hugging Face page), so a copy can be loaded into Ollama without Ollama's registry. A different vector size is a maintainer release: a migration for the column plus a re-embed (ADR 0005).

## 5. Phase 2 Additions ([ADR 0006](adr/0006-data-ingestion.md), [ADR 0007](adr/0007-browser-extension.md))

| Tool | Why |
|:---|:---|
| **Python + uv** (`services/ingest`) | Python's PDF-table and scraping tools are the strongest available. |
| **Python as a child process of the Node worker** | Decided for Phase 2 (D1, 2026-12-02): no FastAPI, no second HTTP server, and Python never opens the database. |
| **pdfplumber** (camelot fallback) | Vacancy, eligibility and date tables from government PDFs. |
| **httpx + BeautifulSoup4** | Static HTML scraping for curated adapters. |
| **Playwright (Python)** | Only for sources that render with JavaScript. |
| **Pydantic v2** | Python-side schemas; OpenAPI generates TS types if FastAPI is used. |
| **Plain Manifest V3 + Vite** (`apps/extension`) | Universal Web Clipper, Chrome first. No extension framework (Plasmo is no longer maintained; WXT is the fallback), ADR 0007 amendment 2026-12-03. Fonts are bundled from `@fontsource`; `happy-dom` gives the page-reader tests a DOM. |
| **`packages/shared`** | Clip schema, field limits, extension identity and design tokens, shared by the web app and the extension. |

## 6. Quality, CI and Distribution

| Tool | Why |
|:---|:---|
| **Vitest** | Unit tests, especially for the eligibility engine. |
| **Playwright (TS)** | Seven smoke tests against a production build of the demo (`pnpm build && pnpm e2e`); drives the installed Google Chrome, so no browser download. |
| **Biome** | Lint and format in one fast tool (replaces ESLint + Prettier). |
| **Ruff + pytest** | Python lint/format and tests (Phase 2). |
| **GitHub Actions** | Install, typecheck, lint, test, build and the Playwright smoke tests on every pull request. |
| **Docker (single image, optional)** | Self-host convenience: web app + worker, with `data/` mounted as a volume. Not built yet; the app runs as plain processes. Compose only if Python arrives and the image is built. |
| **Vercel** | Will host the read-only demo (not deployed yet). |
| **Demo database script** | `apps/web/scripts/make-demo-db.ts` loads invented data (`demo-data.ts`) into one plain SQLite file; skills and fit scores are hand-written sample values, so it needs no AI ([ADR 0002](adr/0002-product-direction.md) amendment). |

---

## Repository Layout

```
apps/web/            Next.js app + worker.ts, scripts/ (launcher, bootstrap, demo data), e2e/   Phase 1
apps/extension/      Browser clipper (MV3, Vite)      Phase 2
packages/shared/     Clip contract and design tokens   Phase 2 (schema, limits, extension identity)
services/ingest/     Python ingestion (uv)            Phase 2, outside the pnpm workspace
docs/                PRD support, ADRs, STACK, DESIGN
data/                Local DB, backups, restore staging (git-ignored)
.env.local           Recovery key and optional data folder and port, repo root (git-ignored)
```

Rules: `apps → packages` only; a package exists only once it has two consumers; internal packages export TS source (no build step).

---

## Deliberately Not Used

| Dropped | Reason |
|:---|:---|
| PostgreSQL + pgvector | A database server for one user; libSQL covers relational data, JSON and vectors. |
| Redis + Celery | The `tasks` table + worker is enough for one user. |
| tRPC | Server Actions already give typed calls in a single app. |
| TanStack Query, SSE | Not needed for one user; add only if a concrete screen needs it. |
| Auth.js | Single user; optional local passcode only. |
| date-fns | Age and deadline math use a few plain-date helpers (`eligibility/dates.ts`), so no timezone can change a verdict ([ADR 0010](adr/0010-eligibility-rule-model.md) amendment). |
| Prisma | Heavier; weaker libSQL support than Drizzle. |
| Cloudflare R2 / S3 | No hosted file storage. |
| LangChain | No chains or agents; single structured calls. |
| Turborepo / Nx | Unnecessary with 1–3 packages. |
| Kanban boards | Dense tables suit the data better. |

---

## ADR Index

| ADR | Decision |
|:---|:---|
| [0001](adr/0001-record-architecture-decisions.md) | Use ADRs for architectural decisions |
| [0002](adr/0002-product-direction.md) | Local-first personal tool; read-only demo on invented sample data with no live AI; distributed via GitHub |
| [0003](adr/0003-application-architecture.md) | Single Next.js app + worker in a pnpm workspace; Python deferred to Phase 2 |
| [0004](adr/0004-data-storage.md) | SQLite (libSQL) + Drizzle; files as BLOBs in the encrypted DB; auto-migration at start-up; single-user schema; the Backlog is the `backlog_items` table |
| [0005](adr/0005-ai-strategy.md) | Optional AI: `none` / `ollama` / `byok`, fallback chains, PII guard, pinned embeddings; configured in Settings only |
| [0006](adr/0006-data-ingestion.md) | Manual entry → curated scrapers → Web Clipper; scraped and clipped jobs go through one function, `ingestToBacklog`, into the `backlog_items` table |
| [0007](adr/0007-browser-extension.md) | Universal clipper (plain Vite) with pairing token and offline outbox (referral bridge dropped) |
| [0008](adr/0008-backup-and-restore.md) | Encrypted, versioned ZIP backup keyed by the recovery key; stage the restore, swap the database in bootstrap |
| [0009](adr/0009-recovery-key-storage.md) | Recovery key lives in the `RECOVERY_KEY` env var (root `.env.local`); app never writes env files; `pnpm keygen`; rotation via backup + restore |
| [0010](adr/0010-eligibility-rule-model.md) | Age limits typed per job (highest matching row wins); seeded lookup lists keyed by stable text keys; pure eligibility engine with its own plain-date helpers |
| [0011](adr/0011-phone-access-and-crash-recovery.md) | Scheduled encrypted backups to a synced folder; phone reaches the laptop over Tailscale (passcode mandatory, never public); VPS deferred |
