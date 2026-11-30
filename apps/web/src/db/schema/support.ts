import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { createdAt, TASK_STATUSES, updatedAt, uuidPk } from "./columns";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Reminders are derived at read time; only the dismissal is stored. `subject` has no foreign key. */
export const reminderDismissals = sqliteTable(
  "reminder_dismissals",
  {
    id: uuidPk(),
    type: text("type").notNull(),
    subject: text("subject").notNull(),
    triggerKey: text("trigger_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("reminder_dismissals_uq").on(t.type, t.subject, t.triggerKey)],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: uuidPk(),
    type: text("type").notNull(),
    payload: text("payload", { mode: "json" }).notNull(),
    status: text("status", { enum: TASK_STATUSES }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    runAfter: integer("run_after").notNull(),
    /** Encodes the task scope, e.g. `recompute_eligibility:all`. Only one queued task per key. */
    dedupeKey: text("dedupe_key"),
    createdAt: createdAt(),
    /** Set at claim time; used for stale-task recovery. */
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tasks_status_run_after_idx").on(t.status, t.runAfter),
    uniqueIndex("tasks_dedupe_queued_uq").on(t.dedupeKey).where(sql`${t.status} = 'queued'`),
  ],
);
