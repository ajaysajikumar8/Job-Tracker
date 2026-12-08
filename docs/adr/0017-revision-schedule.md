# 17. Revision Schedule: A Counter and a Fixed Ladder, Reminders Derived at Read Time

Date: 2026-12-07

## Status

Accepted (2026-12-07), with the P3-M3 plan. It is decision P3-6 of `docs/PHASE-3-PLAN.md`: a counter plus a 1, 3, 7 and 21 day ladder, derived reminders, no SM-2. It builds on ADR 0016, so it needs no migration: `done`, `revision_count`, `due_on` and `revision_log` exist.

## Context

Epic 6 asks for concept-based revision counters ("Rewatch") that can be raised for one topic or across a subject, and reminders when a revision is due. The app already derives its reminders every time the dashboard loads and stores only dismissals (Phase 1, M7), and its worker has no cron job for this. One learner and a few hundred topics are the target.

## Decision

1. **The ladder.** `REVISION_LADDER_DAYS = [1, 3, 7, 21]`, fixed in code and not a setting. Ticking a leaf done starts it: the first revision is due the next day. Revision number *n* is followed by the step `ladder[min(n, 3)]`, so the gaps run 1, 3, 7, then 21 days for ever after. There is no per-answer quality rating and no SM-2.
2. **Only a done leaf can be revised.** "Revised" on a leaf raises `revision_count` by one and sets `due_on` to today plus the next step. A cascade ("Revise all") over a subject or topic does this for every done leaf below it and skips the others; the screen says how many were revised and how many skipped. A parent has no count of its own (ADR 0016).
3. **Unticking and re-ticking.** Unticking a leaf clears `due_on` and keeps `revision_count`. Ticking it again sets `due_on` from the count it already has, as in point 1. A ticked leaf's `due_on` is therefore always set.
4. **Dates are plain local dates.** `due_on` is `YYYY-MM-DD` in the computer's local day, computed on the server when the action runs, with the clock injected so tests are exact. A late revision schedules from today, not from the missed date, so a long break does not leave a pile of back-dated steps.
5. **Due means ticked and `due_on` on or before today.** Nothing is stored to say so. A dashboard reminder `revision_due` is derived for each subject (each root) that has any due topics: "Maths: 6 topics are due for revision", with an Open link to `/learn`. Its trigger key is the latest due date among those topics, so a dismissal holds until something newly falls due. There are no per-topic reminders (one subject can have dozens) and no snooze: the reminder goes away by revising the topics or by dismissing it.
6. **Undo.** Every Revised action, single or cascade, writes one `revision_log` row in the same transaction, holding each touched topic's id with the count and due date it had before. "Undo" reverses only the **latest** row that has not been undone, restores a topic only if its count is still the logged count plus one (a topic changed since is left alone and counted as skipped), and stamps `undone_at`. Only the newest 20 log rows are kept, so the log stays small.
7. **Reading `revision_count` is for the score.** What a count means as confidence is decided in the Preparedness Score ADR, not here.

## Alternatives rejected

- **SM-2 or another adaptive scheduler.** It needs a quality grade on every revision and an ease factor per topic. That is a feature, and a chore, that costs more than a fixed ladder returns for one learner.
- **A reminder per topic.** A subject with 40 due topics would bury the dashboard.
- **A snooze, or a settings screen for the ladder.** Neither was asked for, and each adds state and UI. Either can be added later without a migration.
- **A stored "is due" flag or a cron job.** It would drift from `due_on` and needs a worker task; deriving it on read cannot miss a day the computer was off.
- **Undoing any past action.** Undoing out of order can restore values over later changes; the latest-only rule keeps it correct and small.

## Consequences

- **Positive:** no migration, no new task type, no new table. Reminders survive a computer that was asleep. Undo covers the one risky action, the cascade.
- **Negative:** the ladder is not tunable, and a topic revised twice in a day just steps up twice. Due topics are found by scanning ticked leaves; at a few thousand rows that is milliseconds, and `due_on` could be indexed later if it ever matters.
- **Scalability:** one learner. The log is capped at 20 rows. A cascade is one transaction over at most a few hundred rows.
- **Security:** no new input beyond ids and a direction; the actions check ids and call `assertWritable()`.
