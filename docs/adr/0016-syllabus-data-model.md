# 16. Syllabus Data Model: One Node Table With Progress on the Node

Date: 2026-12-07

## Status

Accepted (2026-12-07), as decision P3-2 of `docs/PHASE-3-PLAN.md`. It replaces the PRD's `UserLearningRoadmap` entity (JSON `customized_nodes` and `progress_tracking`). The revision schedule (P3-6) and the Preparedness Score formula (P3-7) get their own ADRs at M3 and M5.

## Context

Epic 6 needs a user-editable tree (subjects, topics, sub-topics), a done flag and a revision count per leaf, and cascading actions over a subtree. The Preparedness Score reads the same progress for a job's syllabus. The PRD stored the tree and the progress as two JSON values on one roadmap row. That reads well but is poor for what the app must do: count and aggregate per node, move a node, cascade a counter and keep a 300-node tree fast. The database has no `user_id` (ADR 0004), so one install holds exactly one learner.

## Decision

1. **One table, `syllabus_nodes`.** Text UUID `id` (ADR 0004 conventions), `parent_id` (self reference, null for a root), `position` (integer order among siblings), `title`, `notes` (text, may hold links), `done` (0 or 1), `revision_count` (integer, default 0), `due_on` (plain date or null), `template_key` (set on the root of an imported template, with its version, so a second import can be labelled), `created_at`, `updated_at`. A **root is a roadmap or subject**; there is no roadmap table.
2. **Progress lives on the node, and only leaves are written.** A node with children has no meaning of its own for `done` or `revision_count`: its figures are derived from its leaves at read time and never stored, so a parent cannot drift. Adding a first child to a done leaf clears its `done`, so the old flag cannot leak into the derived figure.
3. **Reads use recursive queries** over `parent_id`. Depth is capped (the pure tree module rejects deeper trees and any move into the node's own subtree). Targets: a 300-node tree in the UI, and 2,000 nodes tested.
4. **`revision_log`, for one purpose: undoing a cascade.** One row per cascade (text UUID, `root_node_id`, the node ids with their previous `revision_count` and `due_on` as JSON, `created_at`, `undone_at`). It is not an audit trail. A cascade and its log row are written in one transaction, and an undo restores the recorded values only for nodes that still exist and have not been edited since.
5. **A job links to a syllabus by `job_postings.syllabus_root_id`**, a nullable foreign key to a root node with `ON DELETE SET NULL` (deleting a syllabus never deletes a job). It is per posting and is copied when a job is re-posted (`reposted_from_job_id`). There is no exam label; if many open postings turn out to share one syllabus, a label is a later, separate decision.
6. **Focus skills match nodes by title, not by a stored mapping.** A rejection note's focus skills are compared with node titles by name (case-insensitive), as the Phase 2 note suggestions do. No table, no AI.
7. **No AI output in Phase 3 v1**, so no provenance columns are added (P3-4).
8. **Backup.** Migration `0006` adds the two tables and the column. In `backup/registry.ts`, `syllabus_nodes` is listed before `job_postings` (the link points at it) and `revision_log` after it, each with `since` set to the migration count where it lands, and `schema-7.zip` is added. A restore defers foreign-key checks, so the self reference needs no special order. Deleting a node deletes its subtree after a confirm that names the count; the backup is the undo (ADR 0004).
9. **Demo.** The demo database gets a hand-written sample syllabus with progress. Writes are disabled in `DEMO_MODE` and every new action calls `assertWritable()`.

## Alternatives rejected

- **The PRD's JSON tree on one row.** Moving a node, counting per node and cascading all mean rewriting and re-parsing the whole value, and concurrent edits to it are easy to lose.
- **A separate `node_progress` table.** With one learner, progress is one-to-one with a node, so it would add a join and a second place for deletes to go wrong.
- **A `roadmaps` table.** A root node already is one.
- **Storing derived parent progress or the score.** It drifts. The unused `job_postings.preparedness_score` column stays unused.
- **Closure table or materialised path.** Faster subtree reads than recursive queries, but more writes and more ways to corrupt on a move. Not needed at these sizes.

## Consequences

- **Positive:** simple queries, one place for progress, cascades in one transaction, and a 2,000-node tree is cheap.
- **Negative:** subtree reads depend on recursive queries and a depth cap. A cascade log row can be large (about 200 nodes of JSON), which is acceptable and exported with the data.
- **Scalability:** one learner and a few thousand nodes. A many-user version would need a `user_id` throughout, which ADR 0002 rules out.
- **Security:** titles and notes are untrusted text rendered by React and never as HTML; links in notes are shown only as `http` or `https` (as on the job page).
- **Later:** M1 adds the migration, registry entries, the `schema-7.zip` fixture and the pure tree module. Applying `0006` to the real database waits for the user's go-ahead.
