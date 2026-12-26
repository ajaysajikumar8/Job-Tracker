# 19. Preparedness Score: Coverage and Revision Confidence, Counted at Read Time

Date: 2026-12-26

## Status

Accepted (2026-12-26), with the P3-M5 plan. It records decision P3-7 of `docs/PHASE-3-PLAN.md` and settles the open point of the ADR 0016 amendment (one syllabus per job).

## Context

Epic 2 asks how ready the learner is for a government job, from their progress in the exam's syllabus. The data is what ADR 0016 and 0017 already hold: the tree, `done` and `revision_count` on each leaf, and `job_postings.syllabus_root_id`.

## Decision

A **topic** is a leaf under the syllabus linked to the job.

1. **Coverage** = topics ticked done / all topics.
2. **Revision confidence** = the average over all topics of `min(revision_count, 3) / 3`. A topic that is not ticked counts 0, even if it kept a count from before it was unticked.
3. **Score** = (coverage + confidence) / 2, rounded only at the end.

Example: 10 topics, 6 ticked, 3 of them revised three times: coverage 60%, confidence 30%, score 45%.

4. **Three revisions are full.** They cover the 1, 3 and 7 day steps of the ladder; the 21 day step is upkeep.
5. **All three figures are shown together**, never the score alone.
6. **Not set up** when the job has no syllabus, or the linked node has no topics under it. Never 0%.
7. **Weakest topics** (five): not ticked first, in syllabus order; then the fewest revisions; then the earliest due date. A ticked topic with three revisions is not weak.
8. **Nothing is stored.** The figures are counted when a page loads. `job_postings.preparedness_score` stays unused.
9. **One syllabus per job.** A learner with several templates for one exam (GATE CS and General Aptitude) moves them under one subject and links that. Re-apply copies the link.

## What the number does not say

It reads the learner's own ticks. It does not know how well a topic was understood, how many marks it carries or how hard the paper is, and it is no prediction of a result. Every topic weighs the same, so a finely divided unit counts for more than a coarse one. Overdue revisions do not lower it; the dashboard reminder covers those.

## Alternatives rejected

- **One number only.** It hides whether the gap is unread topics or unrevised ones.
- **Confidence over ticked topics only.** One revised topic out of a hundred would read as 100%.
- **Topic weights or marks.** They would have to be typed in and kept right for every syllabus.
- **Decay for overdue topics.** The number would fall while nothing happened, and need explaining.
- **Several syllabi per job.** A link table, a migration and backup changes, to save one "move" in `/learn`.

## Consequences

- **Positive:** no migration, no AI, never stale, and the formula fits on the screen.
- **Negative:** it rewards ticking, and two syllabi are comparable only as far as their topics are of similar size.
- **Scalability:** one tree read per page load and a walk over a few thousand rows.
- **Security:** the only new input is two ids, checked in the action.
