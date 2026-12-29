# 2. Product Direction: Local-First Personal Tool with a Precomputed Public Demo

Date: 2026-10-30

## Status

Accepted

## Context

The first architecture draft (commit `3de4acf`) assumed a hosted, multi-user SaaS: shared server-side scrapers, community-requested sources, per-user auth, PostgreSQL + Redis + Celery, and a cloud LLM fallback.

On review, that direction does not hold up:

- **No clear market for a paid tracker.** Generic job trackers (Huntr, Teal, Simplify) give tracking away for free and monetise AI resume tooling. The target audience (Indian government + private job seekers) pays for exam-prep content, not for tracking.
- **Hosting other people's data is a liability.** The app stores DOB, reservation category, CTC and full resumes. Holding that for other users brings DPDP Act 2023 obligations, breach risk and support load.
- **Running inference for others costs money.** Either we pay for cloud LLM calls per user, or we operate GPU/CPU-heavy model servers.
- **The real goal is personal.** The project exists to make the author's own job search faster, to use AI without recurring API bills, and to serve as a strong portfolio project.

## Decision

1. **The product is a local-first, single-user personal tool.** It runs on the user's own machine. All personal data (profile, resume, applications) stays on that machine.
2. **AI is optional and runs locally by default.** Inference uses the user's own Ollama install, or the user's own API key (BYOK). With AI disabled, every core feature still works through manual entry. See ADR 0005.
3. **No multi-tenant hosting.** We do not create accounts for other people or store their data. There is no auth system beyond an optional local passcode.
4. **A public demo exists for showcase purposes only:**
   - It runs on **fake, seeded data**. Real data entry and uploads are disabled.
   - All AI results are **precomputed** locally and exported into the demo database. The demo makes **zero live AI calls**, so it costs nothing to run and cannot be abused.
   - It is **read-only**. Mutating actions are disabled behind a `DEMO_MODE` flag.
5. **Distribution happens through the public GitHub repository.** Anyone who wants to use the tool for real runs their own copy by following the README (Docker image or `pnpm` scripts). Feature requests and feedback go through GitHub issues.

## Alternatives Considered

| Option | Why not |
|:---|:---|
| Hosted freemium SaaS | PII liability, per-user LLM cost, scraper operations. No validated willingness to pay. |
| Open core (OSS plus a paid hosted tier) | Keeps every SaaS cost. Can be revisited later if real demand appears. Nothing in this design blocks it. |
| Interactive demo with guest sessions | Needs session isolation, nightly resets and abuse protection. Read-only covers the showcase need. |

## Consequences

- **Positive:** No infrastructure bill, no PII held for anyone but the author, no inference cost.
- **Positive:** The stack can be sized for one user (ADRs 0003 and 0004), which removes most of the operational complexity of the earlier design.
- **Positive:** The demo is static in practice. It cannot break from load, abuse or provider outages.
- **Negative:** Real users must self-host, so the realistic audience is developers rather than every job seeker.
- **Negative:** Demo visitors cannot try the AI features live. They only see precomputed output.
- **License: MIT** (`LICENSE` at the repo root). It suits a portfolio project that others can self-host. AGPL-3.0 would only matter for protecting a future hosted tier, and this ADR drops that direction. If an open-core hosted option is ever revived, the license is the first thing to revisit, and relicensing stays easy only while there are no outside contributors.

## Amendment 2026-11-30: demo skills and fit scores are sample values

Point 4 said the demo's AI results are precomputed locally. The demo's skills and fit scores are now written by hand in `apps/web/scripts/demo-data.ts` and stored with the label "demo sample" (provider `demo`), never as the output of a model. Building the demo database then needs no Ollama, no key and no AI code path, and nothing can fail on a machine or host without AI. The demo still makes zero live AI calls. The cost: a visitor sees sample numbers, not output from the real pipeline, so the demo cannot be used to judge fit quality. The real pipeline is shown by the app itself when self-hosted.


## Amendment 2026-12-27: the demo has a landing page

The public demo now opens on a page that explains the project and invites contributions; the dashboard is one click away. For this the dashboard moved from `/` to `/dashboard` in every install. `/` renders the landing page when `DEMO_MODE` is `"1"` and otherwise redirects to `/dashboard`, decided at request time so one build serves both. The same page is at `/about` in every install, linked from the sidebar. The page reads no database. Its screenshots are files in `apps/web/public/landing/`, taken from invented demo data (the demo and a temporary install), so they need retaking when those screens change. A separate site was rejected as a second thing to maintain. Outside contributors are now invited, which ends the easy relicensing noted above once one contributes.

The landing page is meant to be indexed: it has a canonical address (`SITE_URL`), structured data, a sitemap and a link to its author. The app screens are `noindex`, since they show invented jobs.

## Amendment 2026-12-27: AGPL-3.0, and visit counts on the demo

The licence is now **AGPL-3.0-only**, replacing MIT, decided before any outside contribution while the author held all the copyright. The project is being promoted and others are invited to fork it; AGPL keeps it open source but stops a closed copy being sold or hosted. It does not forbid charging. A non-commercial licence was rejected as not open source. Commits up to `6fbed8e` stay available under MIT. Relicensing again now needs each contributor's consent.

The hosted demo counts visits with Vercel Web Analytics (`@vercel/analytics`), loaded only when `DEMO_MODE` is `"1"` on Vercel. A local install and a fork running elsewhere send nothing to us.

## Amendment 2026-12-29: browser edition

Point 4 and the rejected interactive demo no longer hold for the hosted site: besides the read-only demo it serves a browser tracker at `/app` that keeps a visitor's data on their own device. No server receives it. See ADR 0021.
