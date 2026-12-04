# Phase 3 Implementation Plan: LMS Ecosystem and Preparedness

> Scope: PRD §6 Phase 3 (Epics 5 and 6, plus the Preparedness Score from Epic 2).
> Status: Draft, 2026-11-02; reviewed against the real code 2026-12-02 (changes below, marked **Proposed** until the user decides). This is the furthest-out phase and the least certain. Treat it as a map of the work and the open questions, not a commitment. **Re-plan at the start of Phase 3 (task P3-M0).**
> Ground rules from `PHASE-1-PLAN.md` still apply.

## Entry gate

- [ ] Phase 2 complete (or deliberately cut short). **Python is needed only for P3-M4** (vacancy extraction); the LMS and the Preparedness Score can start without it. Under the Phase 2 decision D1, Python is a child process of the Node worker and never opens the database.
- [ ] Phase 1/2 used for real. Phase 3 is the largest feature set and the easiest to over-build: confirm the LMS will actually be used before investing.
- [ ] Next free ADR number checked.

## Milestone order

```
P3-M0 Re-plan + decisions ─▶ P3-M1 Syllabus data model ─▶ P3-M2 Curriculum CRUD + templates
      ─▶ P3-M3 Progress + revision ("rewatch") ─▶ P3-M4 Vacancy extraction
      ─▶ P3-M5 Preparedness Score ─▶ P3-M6 Post-mortem to roadmap link ─▶ P3-M7 Polish
```

The LMS (M1–M3) must exist before the Preparedness Score (M5), because the score reads LMS progress. **Proposed order: LMS (M1–M3), M5, M6 first, without Python; vacancy extraction (M4) last, and only if the Python service exists by then.** M4 can move earlier if government notifications are the bigger daily pain.

## Changes from the 2026-12-02 review (all Proposed)

1. **Backup size:** a kept notification PDF can be 10 MB each, export builds the whole archive in memory and restore refuses more than 100 MB, so a few dozen PDFs would make backups that cannot be restored (and ADR 0011's scheduled backups would write them unnoticed). Default: after confirmation keep only the extracted values, the file hash, the source URL and page references; keeping the PDF is opt-in per job; export warns or refuses above the upload limit, with a test.
2. **Where extraction output goes:** nothing in the schema holds it (`FILE_KINDS` is only `resume`; `job_postings` has no breakdown or provenance columns). Add the `notification_pdf` file kind, a `vacancy_extractions` draft table (unconfirmed output; not exported), and `job_postings.vacancy_breakdown` (JSON keyed by `ref_categories` keys such as `cat:obc`, `special:pwbd`) with provenance columns.
3. **Source updates vs confirmed values:** a user-confirmed extracted value is never overwritten by a scraper update; a differing source value becomes a "the source says X" prompt (Phase 2 decision D2). The breakdown's shape is fixed before P2-M4 because it can change the scraper candidate schema.
4. **Revision reminders** are derived at read time from a `due_on` date on node progress (dismissal key = the due date; snooze = moving `due_on`). There is no cron: reminders are not stored, and the daily worker hook is empty.
5. **Focus skills** live in the `profile` JSON column added in P2-M8 (D8); Phase 3 reads them.
6. **Preparedness is derived, not stored:** computed at read time by the pure `score()` function; the `job_postings.preparedness_score` column stays unused (or is dropped in a reviewed migration). It depends on the user's progress, not on the posting. The dashboard shows the best government job and the best private job separately, never on one mixed scale.
7. **Syllabus link per exam, not per posting:** re-apply creates a new posting every cycle, and many postings share one exam. Link a syllabus subtree to an exam label (`job_syllabus_links`, or `job_postings.syllabus_root_id`); re-apply copies the link.
8. **PDFs come in by user upload only in v1** (same magic-byte and size checks as resumes, through a Server Action within the existing 11 MB limit). A Backlog item is deleted on Accept and the clipper sends only a URL and title for a PDF, so there is no reliable source URL to fetch from; fetching from official domains is a later option and needs a Phase 2 politeness-policy update.
9. **Overbuilt items cut:** template re-import merge, drag-and-drop with virtualisation, undo for every delete, a reversible log for everything. See P3-M2 and P3-M3.

---

## P3-M0: Re-plan and decisions

- [ ] **Re-read the PRD, ADRs and Phase 1/2 outcomes.** Rewrite this file. **Done when:** every task below is confirmed or replaced.
- [ ] **ADR: syllabus data model.** The PRD lists `customized_nodes` (List of Objects) and `progress_tracking` (Map) as JSON on `UserLearningRoadmap`. That works for reading but is poor for per-node queries, the cascading revision count and the Preparedness Score. Decide between: (a) JSON tree in one column, (b) normalised `syllabus_nodes` table with `parent_id` (adjacency list) plus a `node_progress` table, (c) a hybrid. **Leading option:** (b), because cascading updates and score aggregation are table operations, and the template content can stay JSON. ADR 0004 (2026-11-16) says a value that is filtered, sorted or joined is a real column, which the PRD's JSON `customized_nodes` / `progress_tracking` would break. The PRD entity `UserLearningRoadmap` is marked "shape decided by this ADR". **Done when:** ADR Accepted with the cascade and aggregation queries sketched.
- [ ] **ADR: spaced-repetition scheduling.** The PRD describes a manual "revision counter" ("Rewatch") with cascading increments, plus reminders when a revision is due. Decide: counter only, or counter + due dates (a simple interval ladder such as 1/3/7/21 days vs SM-2). **Proposed:** counter plus the fixed ladder stored as `due_on`; reminders derived at read time (no cron); no SM-2. **Done when:** ADR Accepted, with the reminder trigger defined.
- [ ] **ADR: Preparedness Score formula.** Define it precisely before any code: how syllabus coverage and revision count combine, how topic weights are set (equal, per-exam weightage, user-set), and what "65% ready" means. **Done when:** ADR has the formula, a worked example, and explains why the number is not misleading (for example, shows coverage and revision confidence separately as well as combined).
- [ ] **Decide the template content source.** Who writes "GATE CS Basics" and "Core Frontend", and under what license? Do not copy copyrighted syllabus text. **Proposed:** templates list topic names only (no copied prose), written by the author, MIT, each linking to the official syllabus. **Done when:** a content policy and source are recorded.
- [ ] **Decide how AI provenance is stored** for post-mortem and vacancy outputs: flat provenance columns per table (as on `job_postings`) or one shared provenance table (ADR 0004 2026-11-17 "scale limit"). **Done when:** recorded in the syllabus ADR or its own.
- [ ] **Decide vacancy-extraction acceptance bar.** Government PDFs vary wildly. Set a target (for example "correct total + category split on 8 of 10 sample notifications, and every miss flagged for review"). Scanned or image-only PDFs and Hindi-only layouts are **out of scope** and fall back to manual entry; the bar says so. **Done when:** a sample set of real notification PDFs is collected and the bar is written down.

## P3-M1: Syllabus data model and engine

- [ ] **Migration** per the P3-M0 ADR: syllabus tables, node progress, revision log. **Done when:** it applies on a Phase 2 database copy and all earlier backup fixtures still restore.
- [ ] **Backup registry + fixtures:** each new table gets `since` equal to the migration count where it lands (never a number written into this plan) and a `schema-N.zip` per migration from `scripts/make-backup-fixtures.ts`. Insert order: syllabus nodes, node progress, revision log, then job links. Restore already defers foreign-key checks, so a self-referencing `parent_id` is fine. Deleting a job also deletes its notification file in the same transaction (files have no reverse foreign key), and a maintenance sweep removes orphaned files. **Done when:** a Phase 2 backup restores into Phase 3 and Phase 3 round-trips.
- [ ] **Tree operations in a pure, tested module:** add, move, reorder, delete (with subtree), aggregate. Reject cycles and cap depth. **Done when:** property-style tests cover move-into-own-subtree and large trees.
- [ ] **Zod schemas for nodes and progress**, shared with forms and backup validation.
- [ ] **Link the Phase 2 focus skills** (the `profile` JSON column from P2-M8) **to nodes** by a skill-to-node mapping. **Done when:** a focus skill can resolve to zero or more nodes.

## P3-M2: Curriculum CRUD and starter templates (Epic 6)

- [ ] **Syllabus tree UI:** expand/collapse, inline add/rename/delete, reorder with move up and move down (works by keyboard; drag-and-drop is cut). **Done when:** every action works by keyboard alone and a 300-node tree has no lag.
- [ ] **Build-from-scratch flow:** create a subject, add topics and sub-topics, attach notes and links. **Done when:** full micro-level CRUD works. Delete confirms and the backup is the undo (ADR 0004 2026-11-17).
- [ ] **Starter templates:** import a template into your roadmap (copied, so later edits never change the template). Templates are versioned JSON in the repo. **Done when:** importing twice makes a clearly labelled second copy and never silently duplicates. (Merging a newer template version is cut: re-import makes a new copy.)
- [ ] **Seed 2 templates** (from P3-M0 content policy). **Done when:** both import cleanly and render.
- [ ] **Add loading/empty/error states** to every LMS screen.

## P3-M3: Progress tracking and revision ("Rewatch") system

- [ ] **Checklist progress:** mark a node done/not done, with parent progress derived from children (computed, not hand-stored, to avoid drift). **Done when:** toggling a leaf updates every ancestor and the totals match a recomputation test.
- [ ] **Revision counters:** increment on one sub-topic or **cascade** across a subject. Cascades run in one transaction and write one log row per cascade, so a mistaken cascade can be undone (this is the only undo). **Done when:** a cascade over 200 nodes is atomic and reversible.
- [ ] **Revision-due reminders** (per the P3-M0 scheduling ADR): derived at read time from `due_on` on node progress, like the existing dashboard reminders (the worker's daily hook is empty and nothing stores reminders). Dismissal uses the due date as its key; snooze moves `due_on`. **Done when:** a due revision appears on the dashboard and can be dismissed or snoozed.
- [ ] **Progress visuals:** per-subject progress, revision heat/confidence view. Follow `docs/DESIGN.md`; avoid decorative gamification that hides the numbers. **Done when:** every visual has a text/number equivalent for accessibility.
- [ ] **Performance check:** aggregate queries on a seeded 2,000-node roadmap (the UI target is 300 nodes). **Done when:** numbers are recorded.

## P3-M4: Vacancy extraction (Epic 5)

- [ ] **Python parser in `services/ingest`:** `pdfplumber` first, `camelot` as the fallback, extracting total vacancies and the category-wise breakdown (keys from `ref_categories`) from notification PDFs. Same child-process pattern as the scrapers (Phase 2 D1): an `extract_vacancies` task in the Node worker passes the PDF bytes to Python on stdin and receives one JSON result; Python never opens the database. Node writes the result to `vacancy_extractions` as an unconfirmed draft. **Done when:** the sample set meets the P3-M0 acceptance bar.
- [ ] **PDF acquisition: user upload only in v1** (no server-side fetching, so no SSRF). **Done when:** an upload goes through the same size/MIME/magic-byte checks as resumes, and by default only the confirmed values, file hash, source URL and page references are kept (see the changes above).
- [ ] **Human-in-the-loop review screen:** extracted numbers shown next to the PDF page, with sum checks (category total must equal grand total) and confidence flags. **Done when:** nothing is saved to the posting without the user confirming, and a failed sum check is highlighted.
- [ ] **Store** `vacancies` and `vacancy_breakdown` with provenance (source page, parser version, confirmed by user). **Done when:** it is covered by backup/restore, a confirmed value survives a later scraper update, and the export size check has a test.
- [ ] **Rule-based first, AI optional:** use AI only for text sections (for example extracting eligibility prose), as a follow-up Node task (the AI client, consent switch and PII guard are TypeScript only), validated by Zod, never for the vacancy numbers without user confirmation. **Done when:** with AI off the table parser still works.
- [ ] **Link to eligibility:** quota data feeds the Government tab (category vacancies for the user's category). **Done when:** the tab shows "vacancies for your category" when known.
- [ ] **Regression suite:** a PDF fixture per supported layout, run in CI. **Done when:** a parser change that breaks a fixture fails CI.

## P3-M5: Preparedness Score (Epic 2)

*Requires the formula ADR and M3 data.*

- [ ] **Pure scoring module:** `score(syllabusForExam, progress) → { coverage, revisionConfidence, overall, gaps[] }`. No I/O. **Done when:** it has tests for empty, partial, complete and weighted cases.
- [ ] **Exam-to-syllabus mapping:** a syllabus subtree is linked to an **exam label** (not to one posting); re-apply copies the link. Needs a registry entry, restored after the nodes. **Done when:** a job can be linked to a syllabus, the link is editable, and a re-applied posting keeps it.
- [ ] **Compute the score at read time** with the pure `score()` function (Proposed: derived, not stored; the Phase 1 `preparedness_score` column stays unused). **Done when:** the displayed value always equals a fresh computation, and the formula version is shown.
- [ ] **Surface it:** Government tab column, job detail breakdown ("weakest 5 topics"), dashboard highlight ("highest Preparedness Score job right now", PRD Epic 4; the dashboard's `best` slot today sorts government jobs by an absent fit score, so their order is arbitrary: show the best government and the best private job separately). **Done when:** each place shows coverage and confidence, not only one opaque number.
- [ ] **Edge cases:** no linked syllabus (show "not set up", not 0%), changed syllabus after progress exists, partially linked topics. **Done when:** none of these displays a misleading number.

## P3-M6: Post-mortem to roadmap link (closes the Phase 2 gap)

- [ ] **Inject or highlight nodes** from confirmed post-mortem skills (the Phase 2 focus skills): highlight matching nodes, or offer to create a node when none exist. Never create nodes silently. **Done when:** a rejection note mentioning "Dynamic Programming" highlights or proposes the matching node, and the user confirms before anything is added.
- [ ] **Reprioritise the review queue** so highlighted nodes surface first in revision reminders. **Done when:** order changes are explainable ("added from post-mortem on <job>").
- [ ] **Undo** for an injection. **Done when:** removing an injected node leaves no orphaned progress rows.

## P3-M7: Polish, demo and release

- [ ] **Demo data:** a sample roadmap, progress and one confirmed vacancy breakdown added by hand to `scripts/demo-data.ts` (ADR 0002 amendment 2026-11-30: no AI pass, no computed scores). LMS writes and PDF uploads stay disabled under `DEMO_MODE`; `write-guard.test.ts` already requires `assertWritable()` in every new action. **Done when:** the demo guard test passes with the new endpoints.
- [ ] **Backup/restore full-cycle test** on a Phase 3 database from an empty install. **Done when:** progress, revisions and vacancy data survive a restore.
- [ ] **Security and privacy review:** PDF upload and parser inputs (untrusted files), any new Route Handlers. **Done when:** findings are fixed or recorded.
- [ ] **Docs:** README feature list, contributor guide for templates, update `MEMORY.md`, `docs/STACK.md`, ADR index and PRD status.
- [ ] **Retrospective:** what was cut, what to do next, and whether the "open core / hosted" question (ADR 0002) is worth revisiting. **Done when:** written down.

---

## Not in Phase 3 (candidates for later)

- Email digest, browser/extension push notifications.
- Cloud backup or sync as an app feature: **superseded by ADR 0011 stage 1** (scheduled encrypted backups into a folder the user syncs themselves).
- Multi-user or hosted version (ADR 0002 must be revisited first).
- Community template marketplace.
- Mobile layout: the accepted mobile subset is ADR 0011 stage 2 (dashboard and reminders). Revision-due items appear in the derived dashboard reminders, so they reach the phone with no extra work. Syllabus views stay desktop-only.

## Risks and scalability notes

| Risk | Mitigation |
|:---|:---|
| Government PDFs are inconsistent; extraction silently gives wrong numbers | Sum checks, confidence flags, mandatory user confirmation, fixture regression suite |
| A misleading Preparedness Score drives real decisions | Formula ADR, show coverage and confidence separately, "not set up" state instead of 0% |
| JSON-tree syllabus makes cascades and aggregates slow and error-prone | P3-M0 data-model ADR, normalised nodes, derived (not stored) parent progress |
| Kept notification PDFs make a backup that cannot be restored (100 MB cap) | Keep extracted values by default; PDFs opt-in; export size check |
| A scraper update overwrites a confirmed vacancy count | Confirmed values take precedence; the source's value is shown as a prompt |
| LMS scope creep (gamification, social, content library) | Epic 6 stays to: templates, CRUD, checklists, revision counters |
| Template content licensing | P3-M0 content policy; original or openly licensed content only |
| Cascade operations corrupt progress on error | Transactions, revision log, undo |
| Schema keeps growing, old backups break | Fixture restore per `schema_version` in CI (from Phase 1 M8) |
| Large syllabus trees slow the UI | Virtualised tree, aggregate queries tested at 2,000 nodes |

## Later stages promised elsewhere (found in the 2026-12-02 review)

None of these has a plan yet. They are listed so none is forgotten; each needs its own plan or ADR when taken up.

- **ADR 0011 stages** (accepted, "near the end", each with its own plan): the passcode ADR and build, stage 2 (Tailscale and the mobile subset), stage 1 (scheduled backups; note the dashboard's last-backup date reads only `data/backups`, so stage 1 must change that). Proposed order: Phase 3, then the passcode, then Tailscale, then scheduled backups (stage 1 may be pulled forward, see the Phase 2 plan, D13).
- Email digest through the user's SMTP, extension and browser notifications (PRD, `docs/DESIGN.md`); AI-drafted follow-up messages (PRD says "possible later in Phase 2": not planned).
- Docker image (a Phase 1 leftover, no Dockerfile exists); hosted demo on Turso and Vercel (deferred by the user).
- LinkedIn people-search link for referrals (ADR 0007 amendment; needs its own ADR). OS keychain for the recovery key (ADR 0009). A provider column on vector rows (ADR 0005).
- Open core, hosted or multi-user versions (ADR 0002 would have to be revisited first). Store listing and Firefox parity for the extension.
