import { and, eq, lte, sql } from "drizzle-orm";
import { tasks } from "../schema";
import type { Executor } from "./executor";

export type TaskRow = typeof tasks.$inferSelect;

/** A claimed task carries the `attempts` value of its claim: every later write is guarded by it. */
type Claimed = Pick<TaskRow, "id" | "attempts">;

export type NewTask = {
  type: string;
  payload: unknown;
  /** Scope of the task, e.g. `recompute_eligibility:all`. Leave out to never dedupe. */
  dedupeKey?: string;
  runAfter?: number;
};

/**
 * Inserts a queued task unless one with the same `dedupeKey` is already queued. A running task
 * does not block a new one. Returns whether a row was inserted.
 */
export async function enqueue(db: Executor, task: NewTask, now = Date.now()): Promise<boolean> {
  const inserted = await db
    .insert(tasks)
    .values({
      type: task.type,
      payload: task.payload,
      status: "queued",
      runAfter: task.runAfter ?? now,
      dedupeKey: task.dedupeKey ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: tasks.id });
  return inserted.length > 0;
}

/** A read only: unlike the claim, it takes no write lock, so an idle worker can poll with it. */
export async function hasDueTask(db: Executor, now = Date.now()): Promise<boolean> {
  const [due] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.status, "queued"), lte(tasks.runAfter, now)))
    .limit(1);
  return due !== undefined;
}

/**
 * Claims the oldest due task with one statement: SQLite runs it under the write lock, so two workers
 * can never take the same row. `attempts` goes up at claim time so a task that kills the worker
 * still counts toward the cap.
 */
export async function claimNext(db: Executor, now = Date.now()): Promise<TaskRow | undefined> {
  if (!(await hasDueTask(db, now))) return undefined;
  const [claimed] = await db
    .update(tasks)
    .set({ status: "running", attempts: sql`${tasks.attempts} + 1`, updatedAt: now })
    .where(
      eq(
        tasks.id,
        sql`(select id from tasks where status = 'queued' and run_after <= ${now} order by run_after, created_at limit 1)`,
      ),
    )
    .returning();
  return claimed;
}

const stillOurs = (task: Claimed) =>
  and(eq(tasks.id, task.id), eq(tasks.status, "running"), eq(tasks.attempts, task.attempts));

/** False when the row is no longer ours (released, recovered or already settled). */
export async function complete(db: Executor, task: Claimed, now = Date.now()): Promise<boolean> {
  const done = await db
    .update(tasks)
    .set({ status: "done", lastError: null, updatedAt: now })
    .where(stillOurs(task))
    .returning({ id: tasks.id });
  return done.length > 0;
}

export async function fail(
  db: Executor,
  task: Claimed,
  error: string,
  now = Date.now(),
): Promise<boolean> {
  const failed = await db
    .update(tasks)
    .set({ status: "failed", lastError: error, updatedAt: now })
    .where(stillOurs(task))
    .returning({ id: tasks.id });
  return failed.length > 0;
}

export type RequeueOptions = {
  runAfter: number;
  error: string | null;
  /** Hands back the attempt taken at claim time (a release is not a failure). */
  giveBackAttempt?: boolean;
  now?: number;
};

/**
 * Puts a running task back in the queue. If an identical task (same `dedupeKey`) is already queued,
 * the unique index would reject this row, so it is failed as superseded instead. That one statement
 * is why retry, stale recovery and release all go through here.
 */
export async function requeue(
  db: Executor,
  task: Claimed,
  { runAfter, error, giveBackAttempt = false, now = Date.now() }: RequeueOptions,
): Promise<"queued" | "superseded" | "lost"> {
  const queued = await db
    .update(tasks)
    .set({
      status: "queued",
      runAfter,
      lastError: error,
      attempts: giveBackAttempt ? task.attempts - 1 : task.attempts,
      updatedAt: now,
    })
    .where(
      and(
        stillOurs(task),
        sql`not exists (select 1 from tasks q where q.status = 'queued' and q.dedupe_key = tasks.dedupe_key)`,
      ),
    )
    .returning({ id: tasks.id });
  if (queued.length > 0) return "queued";

  const note = "superseded by an identical queued task";
  const replaced = await fail(db, task, error ? `${error} (${note})` : note, now);
  return replaced ? "superseded" : "lost";
}

/** Running tasks whose last write is older than `olderThan`. */
export function findStale(db: Executor, olderThan: number): Promise<TaskRow[]> {
  return db
    .select()
    .from(tasks)
    .where(and(eq(tasks.status, "running"), lte(tasks.updatedAt, olderThan)));
}

/** Removes named fields from a task's payload, so a secret does not outlive the work that needed it. */
export async function scrubPayload(
  db: Executor,
  taskId: string,
  fields: readonly string[],
): Promise<void> {
  const [row] = await db.select({ payload: tasks.payload }).from(tasks).where(eq(tasks.id, taskId));
  if (!row || typeof row.payload !== "object" || row.payload === null) return;
  const payload = { ...(row.payload as Record<string, unknown>) };
  let changed = false;
  for (const field of fields) {
    if (field in payload) {
      delete payload[field];
      changed = true;
    }
  }
  if (changed) await db.update(tasks).set({ payload }).where(eq(tasks.id, taskId));
}
