import { desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { localDate } from "../../jobs/table";
import { dueSubjects, nextDueOn } from "../../syllabus/revision";
import { subtreeIds } from "../../syllabus/tree";
import { revisionLog, syllabusNodes } from "../schema";
import type { RevisionEntries } from "../validation";
import type { Executor } from "./executor";

// Ticking topics off and revising them (ADR 0017). Only leaves carry progress; every date is the
// local calendar day of `now`.

/** How many log rows are kept: the log exists only to undo the latest revision. */
export const KEEP_REVISIONS = 20;

export type TickResult = { ok: true } | { ok: false; reason: "not_found" | "not_a_leaf" };

/**
 * Ticks or unticks a topic. Ticking starts its schedule from the revisions it already has;
 * unticking clears the due date and keeps the count. Doing what is already done changes nothing.
 */
export async function setTopicDone(
  db: Executor,
  id: string,
  done: boolean,
  now = new Date(),
): Promise<TickResult> {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(syllabusNodes);
    const node = rows.find((row) => row.id === id);
    if (!node) return { ok: false, reason: "not_found" } as const;
    if (rows.some((row) => row.parentId === id))
      return { ok: false, reason: "not_a_leaf" } as const;
    if (node.done === done) return { ok: true } as const;
    await tx
      .update(syllabusNodes)
      .set({ done, dueOn: done ? nextDueOn(localDate(now), node.revisionCount) : null })
      .where(eq(syllabusNodes.id, id));
    return { ok: true } as const;
  });
}

export type ReviseResult =
  | { ok: true; revised: number; skipped: number }
  | { ok: false; reason: "not_found" };

/**
 * Revises a topic, or every ticked topic below a subject or topic: the count goes up by one and
 * the next due date is set. Topics that are not ticked are skipped and counted. One log row records
 * what each revised topic held before, so the revision can be undone.
 */
export async function reviseTopics(
  db: Executor,
  id: string,
  now = new Date(),
): Promise<ReviseResult> {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(syllabusNodes);
    if (!rows.some((row) => row.id === id)) return { ok: false, reason: "not_found" } as const;
    const parents = new Set(rows.map((row) => row.parentId));
    const below = new Set(subtreeIds(rows, id));
    const topics = rows.filter((row) => below.has(row.id) && !parents.has(row.id));
    const ticked = topics.filter((row) => row.done);
    if (ticked.length === 0) return { ok: true, revised: 0, skipped: topics.length } as const;

    const today = localDate(now);
    for (const topic of ticked) {
      await tx
        .update(syllabusNodes)
        .set({
          revisionCount: topic.revisionCount + 1,
          dueOn: nextDueOn(today, topic.revisionCount + 1),
        })
        .where(eq(syllabusNodes.id, topic.id));
    }
    const entries: RevisionEntries = ticked.map((topic) => ({
      id: topic.id,
      revisionCount: topic.revisionCount,
      dueOn: topic.dueOn,
    }));
    await tx.insert(revisionLog).values({ rootNodeId: id, entries, createdAt: now.getTime() });

    const keep = await tx
      .select({ id: revisionLog.id })
      .from(revisionLog)
      .orderBy(desc(revisionLog.createdAt), desc(sql`rowid`))
      .limit(KEEP_REVISIONS);
    await tx.delete(revisionLog).where(
      notInArray(
        revisionLog.id,
        keep.map((row) => row.id),
      ),
    );
    return { ok: true, revised: ticked.length, skipped: topics.length - ticked.length } as const;
  });
}

const latestUndoable = (db: Executor) =>
  db
    .select()
    .from(revisionLog)
    .where(isNull(revisionLog.undoneAt))
    .orderBy(desc(revisionLog.createdAt), desc(sql`rowid`))
    .limit(1);

/** The revision "Undo" would reverse, for the screen to offer it, or undefined when there is none. */
export async function getUndoableRevision(
  db: Executor,
): Promise<{ topics: number; at: number } | undefined> {
  const [latest] = await latestUndoable(db);
  return latest
    ? { topics: (latest.entries as RevisionEntries).length, at: latest.createdAt }
    : undefined;
}

export type UndoResult =
  | { ok: true; restored: number; skipped: number }
  | { ok: false; reason: "nothing" };

/**
 * Reverses the latest revision that has not been undone. A topic changed since (its count is no
 * longer the logged one plus one) is left alone and counted as skipped.
 */
export async function undoLatestRevision(db: Executor, now = new Date()): Promise<UndoResult> {
  return db.transaction(async (tx) => {
    const [latest] = await latestUndoable(tx);
    if (!latest) return { ok: false, reason: "nothing" } as const;
    const entries = latest.entries as RevisionEntries;
    const current = await tx
      .select()
      .from(syllabusNodes)
      .where(
        inArray(
          syllabusNodes.id,
          entries.map((entry) => entry.id),
        ),
      );
    const byId = new Map(current.map((row) => [row.id, row]));
    let restored = 0;
    for (const entry of entries) {
      const topic = byId.get(entry.id);
      if (!topic || topic.revisionCount !== entry.revisionCount + 1) continue;
      await tx
        .update(syllabusNodes)
        .set({ revisionCount: entry.revisionCount, dueOn: topic.done ? entry.dueOn : null })
        .where(eq(syllabusNodes.id, entry.id));
      restored++;
    }
    await tx
      .update(revisionLog)
      .set({ undoneAt: now.getTime() })
      .where(eq(revisionLog.id, latest.id));
    return { ok: true, restored, skipped: entries.length - restored } as const;
  });
}

/** The subjects with topics due for revision today, for the dashboard reminders. */
export async function listDueSubjects(db: Executor, now = new Date()) {
  const rows = await db.select().from(syllabusNodes);
  return dueSubjects(rows, localDate(now));
}
