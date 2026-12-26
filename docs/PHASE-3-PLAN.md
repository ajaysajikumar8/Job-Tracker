# Phase 3 Implementation Plan: Learning Tools and Preparedness

> Scope: PRD §6 Phase 3: Epic 6 (syllabus, progress, revision), the Preparedness Score from Epic 2, and the vacancy numbers of Epic 5 (entered by hand in v1).
> Status: **Re-planned 2026-12-07 (P3-M0)**; decisions P3-1 to P3-8 accepted by the user the same day. This replaces the draft of 2026-11-02 and its review of 2026-12-02. Python, `services/ingest` and automatic PDF parsing are out of v1 (ADR 0014).
> Ground rules from `PHASE-1-PLAN.md` still apply (an ADR for major choices; update `MEMORY.md` per milestone). Phase 3 is the easiest phase to over-build: Epic 6 stays at templates, CRUD, checklists and revision counters.

## Entry gate

- [x] **Phase 2 cut short by the user on 2026-12-07**, with the leftovers listed in the closing note of `PHASE-2-PLAN.md`. They are fixed together later.
- [x] **"Used for real" check waived by the user on 2026-12-07** (as the Phase 2 gate was waived on 2026-12-01). Consequence: the syllabus screens, the revision ladder and the score are designed without real use of them, so the first real week after M3 should be allowed to change M5.
- [x] Next free ADR number is 0016 (ADR 0015, the passcode, is Proposed and on hold).

## Decisions (accepted 2026-12-07)

| # | Decision | Answer |
|:--|:--|:--|
| P3-1 | Vacancy extraction | v1 is a **hand-entered category breakdown** with a sum check. Automatic PDF parsing waits for 5 to 10 real notification PDFs from the user; if they never come, entry stays by hand. No new dependency is needed later: `unpdf` already exposes `extractTextItems`. |
| P3-2 | Data model | One `syllabus_nodes` table (`parent_id`), with progress as columns on the node; roots act as roadmaps; parent progress is derived; a small `revision_log` exists only to undo a cascade. ADR 0016. |
| P3-3 | Syllabus link | `job_postings.syllabus_root_id`, per posting, copied by repost. Exam labels only if many open postings turn out to share one syllabus. |
| P3-4 | AI | None in v1: no new AI output, no new provenance columns. |
| P3-5 | Templates | Topic names only, written or approved by the user, each linking to the official syllabus. Nothing is written from memory. |
| P3-6 | Revision | A counter plus a fixed ladder of 1, 3, 7 and 21 days stored as `due_on`; reminders derived at read time; no SM-2. Own ADR, written at M3. |
| P3-7 | Preparedness Score | Derived at read time. Coverage and revision confidence shown separately plus one combined number with equal weights; "not set up" instead of 0%. Own ADR, written at M5. |
| P3-8 | Cuts | M6 only highlights matching nodes. M3 is number-first, with no heat view. The 2,000-node check is a test, not a task. |

**Open questions for the user (not blocking M1):** which two exams the starter templates are for, and the topic lists (needed at M2); whether real notification PDFs will ever be supplied (P3-1).

## Milestone order

```
P3-M0 Re-plan (done) ─▶ P3-M1 Syllabus data ─▶ P3-M2 Curriculum + templates ─▶ P3-M3 Progress + revision
      ─▶ P3-M4 Vacancy breakdown ─▶ P3-M5 Preparedness Score ─▶ P3-M6 Post-mortem highlight ─▶ P3-M7 Polish
```

The syllabus (M1 to M3) must exist before the score (M5), which reads its progress. M4 does not depend on them and can move earlier if category vacancies matter more day to day.

## P3-M0: Re-plan and decisions

- [x] Decisions P3-1 to P3-8 accepted (above); this file rewritten.
- [x] **ADR 0016: syllabus data model** (written 2026-12-07).
- [x] The scheduling ADR is written at the start of M3, and the score ADR at the start of M5, each when its code is next. They record P3-6 and P3-7 and are not drafted earlier.

## P3-M1: Syllabus data model and tree engine

- [x] **Migration `0006`** (`0006_syllabus.sql`): `syllabus_nodes`, `revision_log` and `job_postings.syllabus_root_id`. **Built 2026-12-07.** Applied to a scratchpad copy of the real database (0005 and 0006 went on cleanly, no foreign-key problems); the real `data/app.db` is still at 5 migrations and takes `0006` at the next start, after a pre-migrate copy. drizzle-kit left `ON DELETE set null` off the `ADD COLUMN`, so the SQL was corrected by hand before anything applied it (a test covers it); check this again for any later `ADD COLUMN` with a foreign key.
- [x] **Backup registry and fixtures:** both tables listed (`since: 7`) with `syllabus_nodes` before `job_postings`; `schema-7.zip` made from a sample that now holds a small syllabus, a log row and a job link. Backup tests drop newer tables with `dropTablesNewerThan` and use `CURRENT_SCHEMA_VERSION`, so the next migration needs no edit there.
- [x] **Tree operations as a pure, tested module** (`apps/web/src/syllabus/tree.ts`): build with derived progress, subtree ids, move check, depth cap, ordering. Built 2026-12-07 with a 2,000-node test.
- [x] **Zod schemas** (`syllabusNodes`, `revisionLog`, `revisionEntriesSchema` in `db/validation.ts`), shared with backup validation.

## P3-M2: Curriculum CRUD and starter templates

- [x] **Repository and actions** (`db/repositories/syllabus.ts`, `app/(app)/learn/actions.ts`): add, rename, notes, move up and down, move under another parent, delete a subtree. Built 2026-12-07.
- [x] **Tree UI** (`/learn`, one page with the whole tree rather than a list plus a detail page): expand and collapse, add, edit, up and down, delete with a confirm that names the topic count; "Move under" is a searchable list that leaves out the node's own subtree. Keyboard-operable (real buttons, `aria-expanded`). Loading, empty and error states; read-only in the demo. Built 2026-12-07 and covered by `e2e/learn.spec.ts` on the throwaway install. Notes are plain text (URLs are not turned into links).
- [x] **Starter templates and fork. Built 2026-12-09** (ADR 0016 amendment; no migration). Two JSON files, `gate-cs` (GATE CS core) and `general-aptitude`, topic names taken from the official IIT Madras GATE 2027 PDFs that each file links to (P3-5: the user approves the topic names before they are committed). `syllabus/templates.ts` validates and loads them; `forkTemplate` copies one into the tree as a new subject (a second fork is a labelled copy; no merging of a newer version); "Start from a template" on `/learn`, hidden in the demo. Unit and repository tests pass, and so does the browser test in `e2e/learn.spec.ts` (build and 17 browser tests, 2026-12-09). A second exam's template is one new file. **Open for M5:** two roots versus one `syllabus_root_id` (see the ADR amendment).

## P3-M3: Progress and revision

Per ADR 0017 (accepted 2026-12-07): a fixed 1, 3, 7, 21 day ladder, only ticked topics can be revised, reminders per subject, undo of the latest revision, no snooze, no migration.

- [x] **ADR 0017** (the scheduling ADR).
- [x] **3a, logic with no UI. Built 2026-12-07.** `syllabus/revision.ts` (ladder, date arithmetic, due subjects), `db/repositories/revision.ts` (tick and untick, revise one topic or a whole subtree, undo the latest, due subjects), the `revision_due` dashboard reminder, and the Server Actions `setDoneAction`, `reviseAction` and `undoRevisionAction`. Tests on a temporary database, including the dashboard path.
- [x] **3b, screens. Built 2026-12-07**, covered by `e2e/learn.spec.ts` (tick, revise, undo, untick). The dashboard reminder and its dismissal are covered by a unit test (`dashboard.test.ts`), not a browser test. A checkbox on each leaf; a mono line such as "revised 2× · due 12 Dec"; "Revised" on ticked topics and "Revise all" on nodes with children (the result says how many were revised and skipped); an Undo offer for the latest revision; progress as numbers ("4 / 12 done · 33%") with an optional thin neutral bar (never the accent); every figure has a text form. Extend `e2e/learn.spec.ts`. **Done when:** ticking a leaf updates every ancestor's figures, and a due topic shows on the dashboard and can be dismissed.
- Cut: a heat or confidence view, any gamification, a snooze, a settings screen for the ladder.

## P3-M4: Vacancy breakdown (by hand)

Decisions (user, 2026-12-07): the sum check covers only the main categories (`cat:*`; PwBD and Ex-serviceman overlap them and are never added in); "for you" shows the user's category seats and the General (open to all) seats; a mismatch warns but does not block saving. No new ADR: it is one nullable column under P3-1.

- [x] **4a, data and logic, no screens. Built 2026-12-07.** Migration `0007_vacancy_breakdown.sql` (`job_postings.vacancy_breakdown`, nullable JSON, no foreign key), trialled on a scratchpad copy of the real database (5 to 8 migrations, no foreign-key problems; the real file is still at 5 and takes 0006 and 0007 at the next start). `schema-8.zip` fixture; `vacancyBreakdownSchema` and the `vacancy_breakdown` job field (left out means "keep what is stored", so a scraper update never touches it; `{}` clears it; dropped for private jobs); tracked in the job's edit history; a re-apply starts it fresh. Pure `jobs/vacancies.ts` (`checkBreakdown`, `seatsForYou`, `normalizeBreakdown`). Tests include a corrigendum that changes `vacancies` and leaves the breakdown alone.
- [x] **4b, screens. Built 2026-12-07**, covered by `e2e/vacancies.spec.ts` (entry, sum line, job page, tab without a profile category, unrelated edit, clearing); the tab's seat figures for a set category are covered by unit tests only. On the job form for government jobs: one number input per category with a live line such as "Sum 480 · total 500 · 20 short" (shown, never fixed, does not block saving). On the job page: a table of the breakdown with the user's own row first, and a prompt when the sum and the total disagree. On the Government tab: a "For you" column. **Done when:** a breakdown entered on the form shows on the job page and the tab, and survives a scraper update.
- Note: only seeded categories exist (nothing in the app creates one; a restore can carry one). Custom keys are `custom:<uuid>` (ADR 0010), which `vacancyBreakdownSchema` refuses and `isAdditive` does not sum, so if custom categories become creatable both must follow the lookup's `kind` instead.
- [ ] **Later, not in v1:** automatic parsing of notification PDFs, once real samples exist and an acceptance bar is written (its own ADR; scanned and Hindi-only PDFs stay manual).

## P3-M5: Preparedness Score

Built 2026-12-26 (ADR 0019; no migration). The open point of the ADR 0016 amendment is settled: one syllabus per job.

- [x] **Score ADR first** (P3-7): the formula, a worked example, and why the number is not misleading.
- [x] **Pure `score()` module:** syllabus subtree and progress in; coverage, revision confidence, overall and the weakest topics out. No I/O. **Done when:** tests cover empty, partial, complete and weighted cases.
- [x] **Link a job to a syllabus** through `syllabus_root_id` (editable; repost copies it).
- [x] **Show it** on the Government tab, the job page ("weakest 5 topics") and the dashboard. The dashboard's best government and best private jobs are shown separately, never on one scale. Each place shows coverage and confidence, not only one number.
- [x] **Edge cases:** no linked syllabus shows "not set up", never 0%; a syllabus changed after progress exists; a partly finished subtree.

## P3-M6: Post-mortem to syllabus

- [ ] **Highlight** syllabus nodes whose title matches a focus skill from a rejection note (name matching, no AI, as the Phase 2 note suggestions do). Nothing is created or changed without the user. Injecting nodes and reprioritising the review queue are cut.

## P3-M7: Polish, demo and release

- [x] **Demo data (done 2026-12-08, ahead of M5):** an invented syllabus with progress and seats by category on three government jobs (one short of its total, to show the prompt) in `scripts/demo-data.ts`, loaded through the repository functions (no AI, no computed scores per ADR 0002). Writes stay disabled under `DEMO_MODE`; `write-guard.test.ts` requires `assertWritable()` in every new action.
- [x] **Full backup and restore cycle** on a Phase 3 database from an empty install (2026-12-08, a permanent test in `restore.test.ts`: the demo tracker plus a moved topic, a linked job, an undone revision and a dismissed revision reminder; every table compared row by row, and the due list, seats and undo checked on the restored install). No fault found. It drives the staging and bootstrap functions, not the Settings screen, worker task and self-restart, which are unchanged since Phase 1.
- [x] **Security review** of any new Route Handler and of the job form's new input. Done 2026-12-08 for M1 to M4: no new Route Handler; all eight syllabus actions guard writes and validate ids; typed text is only rendered as React text; no syllabus text reaches the AI code; restored rows are validated, and a looping tree from a tampered backup is skipped, not followed. No fault found. Noted, not changed: the number of categories in a breakdown and of syllabus nodes is unbounded, which only the user of a local install can reach. Repeated for M5 on 2026-12-26: one new action, guarded by `assertWritable()`, ids validated, only a government job and only a root node can be linked; syllabus titles are rendered as React text; no new Route Handler. No fault found.
- [ ] **Docs** (README and PRD brought up to date 2026-12-08 for M1 to M4; README updated for templates 2026-12-09; the rest waits for M5): README feature list, contributor note for templates, `MEMORY.md`, `docs/STACK.md`, the ADR index, and the PRD (the `UserLearningRoadmap` entity is replaced by ADR 0016).
- [ ] **Retrospective:** what was cut, what next, and whether ADR 0002's open-core question is worth revisiting.

---

## Not in Phase 3

- Automatic vacancy extraction from PDFs; any AI feature; Python.
- Email digest, notifications, cloud sync (superseded by ADR 0011 stage 1), multi-user or hosted versions (ADR 0002 first), a template marketplace.
- Mobile layout: the accepted subset is ADR 0011 stage 2. Revision-due reminders are derived dashboard reminders, so they reach a phone with no extra work. Syllabus views stay desktop-only.

## Risks and scalability notes

| Risk | Mitigation |
|:---|:---|
| A misleading score drives real decisions | Score ADR, coverage and confidence shown separately, "not set up" instead of 0% |
| Cascades corrupt progress on error | One transaction, a `revision_log` row, undo, a 200-node test |
| Cycles or runaway depth in the tree | Pure module rejects them; depth cap; tests |
| Large trees are slow | Recursive queries and derived progress tested at 2,000 nodes (UI target 300) |
| Old backups break as the schema grows | A `schema-N.zip` fixture per migration (Phase 1 M8) |
| Template content is wrong or copied | Topic names only, supplied or approved by the user, linked to the official syllabus |
| Scope creep (gamification, social, content library) | Epic 6 stays at templates, CRUD, checklists and revision counters |
| Breakdown typed wrong | Sum check against `vacancies`, mismatch shown and never fixed silently |

## Later stages promised elsewhere

None has a plan yet; each needs its own plan or ADR.

- ADR 0011 stage 2 (Tailscale and the mobile subset) and the passcode (ADR 0015, Proposed, on hold). Stage 1, scheduled backups, is built.
- Email digest, extension and browser notifications; AI-drafted follow-up messages (not planned).
- Docker image (no Dockerfile exists); hosted demo on Turso and Vercel (deferred by the user).
- LinkedIn people-search link (needs its own ADR). OS keychain for the recovery key (ADR 0009). A provider column on vector rows (ADR 0005).
- Open core, hosted or multi-user versions (ADR 0002 would have to be revisited first). Store listing and Firefox parity for the extension.
