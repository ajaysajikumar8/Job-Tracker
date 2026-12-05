import { and, desc, eq, inArray } from "drizzle-orm";
import { backlogItems, jobPostings, profile, tasks } from "../schema";
import type { ScheduledBackup } from "../validation";
import type { Executor } from "./executor";
import { getScheduledBackup, SCHEDULED_BACKUP, setSetting } from "./settings";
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

export const BACKUP_SCHEDULED = "backup_scheduled";

const DAY_MS = 86_400_000;
const EVERY_MS = 7 * DAY_MS;
const RETRY_MS = DAY_MS;

export function saveScheduledBackup(db: Executor, state: ScheduledBackup): Promise<void> {
  return setSetting(db, SCHEDULED_BACKUP, state, state.lastAttemptAt);
}

/** A new install pointed at an old folder must not push good backups out with empty ones. */
async function holdsData(db: Executor): Promise<boolean> {
  const found = await Promise.all([
    db.select({ id: profile.id }).from(profile).limit(1),
    db.select({ id: jobPostings.id }).from(jobPostings).limit(1),
    db.select({ id: backlogItems.id }).from(backlogItems).limit(1),
  ]);
  return found.some((rows) => rows.length > 0);
}

/**
 * Queues a scheduled backup when one is due: weekly, a day after a failure, and at once for a new
 * folder. Asked at worker start and hourly, so weeks the app was off are caught up.
 */
export async function requestScheduledBackup(
  db: Executor,
  folder: string,
  now = Date.now(),
): Promise<boolean> {
  const last = await getScheduledBackup(db);
  if (last?.folder === folder) {
    const wait = last.lastError === null ? EVERY_MS : RETRY_MS;
    if (now - last.lastAttemptAt < wait) return false;
  }
  if (!(await holdsData(db))) return false;
  return enqueue(db, { type: BACKUP_SCHEDULED, payload: {}, dedupeKey: BACKUP_SCHEDULED }, now);
}
