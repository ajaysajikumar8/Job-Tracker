import { index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { BACKLOG_STATUSES, createdAt, INTAKE_SOURCE_TYPES, updatedAt, uuidPk } from "./columns";

/**
 * The intake queue (P2-M1): what scrapers and the clipper found, waiting for the user. A posting and
 * its application exist only after Accept, so nothing here reaches counts, reminders, suggestions or
 * AI work. Accept deletes the row; Reject keeps a tombstone (`candidate` null) so the same URL is not
 * suggested again.
 */
export const backlogItems = sqliteTable(
  "backlog_items",
  {
    id: uuidPk(),
    sourceType: text("source_type", { enum: INTAKE_SOURCE_TYPES }).notNull(),
    /** Normalised by the ingest code; one row per URL. */
    sourceUrl: text("source_url").notNull(),
    /** Hash of the candidate, to tell an unchanged source from a changed one. */
    contentHash: text("content_hash").notNull(),
    status: text("status", { enum: BACKLOG_STATUSES }).notNull().default("pending"),
    /** Loosely validated job fields (`backlogCandidateSchema`); null on a tombstone. */
    candidate: text("candidate", { mode: "json" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("backlog_items_source_url_uq").on(t.sourceUrl),
    index("backlog_items_status_idx").on(t.status),
  ],
);
