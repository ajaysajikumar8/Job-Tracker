# 6. Data Ingestion: Manual Entry, Curated Scrapers and the Web Clipper

Date: 2026-10-30

## Status

Accepted. Replaces the original ADR 0002 (Three-Tier Model with community-requested sources) from commit `3de4acf`.

Amended (2026-12-01): the Backlog is a table, not a stage (amendment at the end).

Amended (2026-12-04): how addresses are matched and corrigenda applied.

Amended (2026-12-05): the duplicate check.

Amended (2026-12-05): how scrapers run and behave, ADRs 0013 and 0014 (last amendments).

## Context

Jobs reach the tracker in three ways. Under ADR 0002 there is no shared platform, so "community-requested sources shared across all users" no longer applies: each installation scrapes only for its own user.

Rejected approaches carried over from the original analysis:
- **Scraping primary government portals directly:** unstandardised HTML, CAPTCHAs, frequent restructuring, ambiguous scraping policies.
- **Sending raw HTML to an LLM on every scrape:** slow on local models, non-deterministic, and wasteful for structured listing pages.
- **Arbitrary user-entered URLs fetched by a server:** SSRF and abuse risk. This matters again if the app is ever exposed beyond localhost.

## Decision

### 1. Manual entry (Phase 1)

Phase 1 has no scrapers. Jobs are added through a form, with an optional "paste the job description" field that AI can pre-fill when it's enabled. This is the baseline every other ingestion path falls back to.

### 2. Curated scraper adapters (Phase 2)

- A small set of vetted aggregator sites (for example FreeJobAlert, SarkariResult) each get a dedicated adapter implementing a common `BaseScraper` interface.
- Adapters live in `services/ingest` (Python) and are registered in a `SCRAPER_REGISTRY` map keyed by `adapter_key`.
- Sources and run state live in a `scraper_sources` table, seeded from `sources.json`.
- The worker schedules runs daily. **Each installation scrapes for itself.** Keep the frequency low and identify politely (honest user agent, respect `robots.txt`, back off on errors).
- Adding a source means writing one adapter class, adding a registry entry and adding a seed row. The core engine does not change.
- Adding a new site happens through a GitHub issue and pull request.

### 3. Web Clipper (Phase 2)

For any other site (LinkedIn, Naukri, company career pages), the browser extension clips the current page in the user's own browser and sends it to the local app. See ADR 0007.

### Everything lands in the Backlog

Scraped and clipped jobs enter the `BACKLOG` stage first and are triaged by the user (merge duplicates, correct fields) before reaching the tracker. Corrigendums (for example extended deadlines) update the existing posting instead of creating a new one.

## Consequences

- **Positive:** Phase 1 is fully usable with no scraping infrastructure.
- **Positive:** Adapters are isolated and additive. A broken site breaks one adapter, not the pipeline.
- **Negative:** Scrapers break whenever a site changes its HTML. This is the main ongoing maintenance cost of the project.
- **Negative:** Every self-hosted copy scrapes independently. That is acceptable at personal scale. A shared, published dataset of parsed notifications is a possible future option, but out of scope.

## Amendment (2026-12-01): the Backlog is a table; one ingest function

"Everything lands in the Backlog" still holds, but the Backlog is the `backlog_items` table (ADR 0004 amendment of the same date), not the `BACKLOG` lifecycle stage. The original wording above is history.

- **One entry point.** Scrapers and the clipper both call `ingestToBacklog` (`db/repositories/backlog.ts`), with a source type, an address and a loose candidate. Nothing else writes to the Backlog.
- **Same page, same item.** The address is normalised first (http(s) only; no credentials, fragment or tracking parameters; sorted query; no trailing slash). The candidate is hashed over sector, organisation, title, work model, vacancies, deadline date and time, and the whitespace-collapsed description.
- **Outcomes.** A new address creates a pending item. The same address with the same hash does nothing. A pending item with a changed hash is updated in place. A rejected item stays rejected, even when the notification changes. An address that is already a posting with a hash is a corrigendum: the posting is updated through `updateJob`, which writes the history row, and keeps its stage, sector, eligibility criteria and notes. A job entered by hand (no hash) is never overwritten by a source.
- **Changed 2026-12-02:** "stays rejected" now holds for scrapers only; a clip brings a rejected item back (ADR 0007, fourth amendment).
- **No AI before Accept.** Ingesting queues no embedding or skill extraction. Those start when the user accepts the item, as for a manual job.
- **Triage is Accept and Reject.** Merging duplicates is the duplicate check of P2-M2, not part of the Backlog screen.
- **Deferred.** Retention (old tombstones and `raw_payload`) belongs to the scraper milestone. The Backlog screen filters in memory, which fits while it is cleared regularly.

## Amendment (2026-12-02): corrections to the 2026-12-01 amendment

- **"Ingesting queues no embedding or skill extraction" has one exception:** a corrigendum to an already accepted posting goes through `updateJob`, which re-queues embedding and skill extraction when the description changed and AI is on, exactly as a manual edit does.
- **A corrigendum overlays every field the source gave.** That can undo a user's own correction. Decided 2026-12-02 (`docs/PHASE-2-PLAN.md`, D2; to be built in slice 1e): apply only `deadline_on`, `deadline_time` and `vacancies` and show other changes as "the source says X now". Until built, treat the current behaviour as a known gap.
- **Python scrapers cannot call `ingestToBacklog`** (a TypeScript function). Decided 2026-12-02 (D1): the Node worker runs Python as a child process and calls `ingestToBacklog` with the validated output, so there is one normaliser, one hasher and one writer.
- **Duplicate matching** is the non-AI matcher of P2-M2; no embedding matcher is planned (decision D6).

## Amendment (2026-12-04): matching addresses and applying corrigenda

Found by a code review of Phase 2. This refines the 2026-12-01 and 2026-12-02 amendments.

- **Route fragments are kept.** A fragment starting `#/` or `#!` names a page on a single-page site, so it stays in the address (without a trailing slash). Any other fragment is still dropped. A site that routes on another fragment form (`#job=12`) is still read as one page.
- **The query is not re-encoded.** Tracking parameters are removed and the rest sorted as written, because the stored address is also the link the app opens. The 2000-character limit applies to the encoded result too.
- **Only what the source changed is applied.** The content hash is now `v2:<everything>:<date>:<time>:<vacancies>`, so a corrigendum applies `deadline_on`, `deadline_time` or `vacancies` only when the source gives a value it had not given before. The user's corrections to the others survive. A field the source leaves out is remembered. No schema change; a `v1` hash has no short digests, so its first changed clip applies all three, as before.
- **A new last date does not keep the old closing time.** It takes the source's time, or none.
- **A posting is found by its normalised link**, both on ingest and on Accept, so a job typed by hand with another form of the address counts as already tracked. This reads every posting's link, which is fine for one user; frequent scraper runs over a large tracker would need a stored normalised address.

## Amendment (2026-12-05): the duplicate check

Built in P2-M2. It looks for one opening that arrived twice: from two sites, or already tracked.

- **No AI.** An organisation or title is compared by the Dice coefficient over letter pairs or whole words, whichever is higher (`dedupe/match.ts`). Thresholds: organisation 0.80, title 0.75. When each organisation name has words the other lacks, those words must be spellings of each other (0.75). A level word (junior, deputy, II and so on) on either side keeps two titles apart; bracketed words and numbers do so only when they contradict. Last dates more than 30 days apart belong to different cycles. The thresholds were set on invented pairs and are still to be checked on real clips. No embedding matcher (decision D6, noted in the 2026-12-02 amendment).
- **What is compared.** Only rows that share a word of the organisation. Pending items are compared with each other and with jobs created in the last 120 days; two tracked jobs are never paired. Groups are worked out on each Backlog load and stored nowhere.
- **"Keep both" (D5)** is a `reminder_dismissals` row of type `duplicate_pair`, so there is no schema change. Addresses and hashes are too long for a dismissal, so the subject is a SHA-256 of the two addresses (a job with none is known by its id) and the trigger key a SHA-256 of what the two sources said; a job typed by hand gets a hash made from its fields. The pair comes back when a source's content changes or a hand-typed job is edited, but not when a job accepted from a clip is edited. The type is deliberately outside `REMINDER_TYPES`, so the dashboard's dismiss action cannot write it.
- **No merge.** The Decision above says "merge duplicates"; the actions are Reject, Keep both and Update tracked job. Accepting several items asks first if one is flagged.
- **Update tracked job (D7)** is the second way an item changes a posting, besides a corrigendum from its own address. It copies the vacancy count, and the last date and closing time only when they close later than the job's or the job has no date; a date with no time closes at the end of its day. It goes through `updateJob`, so history is written, and the item becomes a tombstone. It does nothing if the item or the pair has changed since the page was loaded.

Consequences:

- A row without an organisation is never flagged. The page reader leaves it empty on pages without structured job data, so this may be the largest gap in practice.
- A tombstone left by Reject or Update means a scraper will not report later changes from that address.
- A deadline that was really brought forward under another address has to be entered by hand.
- The matcher runs on every Backlog load, and again inside the write transaction of Update, which holds back other database work meanwhile. Fine for one person's volume; revisit with the scrapers (P2-M4).

## Amendment (2026-12-05): how scrapers run and behave

How a Python adapter hands items to the app is ADR 0012 (decision D1). What an adapter may fetch, how often and what it keeps is ADR 0013.

## Amendment (2026-12-05): adapters are TypeScript

ADR 0014 supersedes what the amendment above and the earlier ones say about Python: adapters run in the Node worker. The first and only planned source is FreeJobAlert, filtered by the user's keywords. With one source there is no `scraper_sources` table and no `sources.json`: its settings and run state are settings rows.

## Amendment (2026-12-06): rejected records expire

A rejected item's record is no longer kept for ever: after 180 days untouched it is deleted. Cleanup of waiting scraped items is in ADR 0014.
