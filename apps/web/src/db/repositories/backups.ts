import { and, desc, eq, inArray } from "drizzle-orm";
import { tasks } from "../schema";
import type { Executor } from "./executor";
import { enqueue } from "./tasks";

export const BACKUP_EXPORT = "backup_export";

/** Queues an export unless one is already waiting. Returns whether a new task was queued. */
export function requestBackup(db: Executor, now = Date.now()): Promise<boolean> {
  return enqueue(db, { type: BACKUP_EXPORT, payload: {}, dedupeKey: BACKUP_EXPORT }, now);
}

export type BackupTaskView = {
  status: (typeof tasks.$inferSelect)["status"];
  lastError: string | null;
  createdAt: number;
};

/** The most recent export task, or null if none was ever requested. */
export async function getBackupTask(db: Executor): Promise<BackupTaskView | null> {
  const [row] = await db
    .select({ status: tasks.status, lastError: tasks.lastError, createdAt: tasks.createdAt })
    .from(tasks)
    .where(eq(tasks.type, BACKUP_EXPORT))
    .orderBy(desc(tasks.createdAt))
    .limit(1);
  return row ?? null;
}

export const BACKUP_RESTORE = "backup_restore";

/**
 * Queues a restore unless one is queued or running. The typed key rides in the payload only until
 * the worker has decrypted the backup (ADR 0008).
 */
export async function requestRestore(
  db: Executor,
  payload: { upload: string; key: string },
  now = Date.now(),
): Promise<"queued" | "busy"> {
  const [active] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.type, BACKUP_RESTORE), inArray(tasks.status, ["queued", "running"])))
    .limit(1);
  if (active) return "busy";
  const queued = await enqueue(
    db,
    { type: BACKUP_RESTORE, payload, dedupeKey: BACKUP_RESTORE },
    now,
  );
  return queued ? "queued" : "busy";
}

/** The most recent restore task. Never includes the payload. */
export async function getRestoreTask(db: Executor): Promise<BackupTaskView | null> {
  const [row] = await db
    .select({ status: tasks.status, lastError: tasks.lastError, createdAt: tasks.createdAt })
    .from(tasks)
    .where(eq(tasks.type, BACKUP_RESTORE))
    .orderBy(desc(tasks.createdAt))
    .limit(1);
  return row ?? null;
}
