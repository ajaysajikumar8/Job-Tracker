import { sql } from "drizzle-orm";
import { customType, integer, text } from "drizzle-orm/sqlite-core";

// Enum lists live here so Zod schemas and the DB types share one source. Stored as plain text with
// no CHECK constraint (ADR 0004): validation is Zod's job.
export const FILE_KINDS = ["resume"] as const;
export const SOURCE_TYPES = ["MANUAL", "SCRAPER", "CLIPPER"] as const;
/** What can arrive in the Backlog: manual entry goes straight to the tracker. */
export const INTAKE_SOURCE_TYPES = ["SCRAPER", "CLIPPER"] as const;
/** A rejected item stays as a tombstone so a scraper does not bring it back (P2-M1). */
export const BACKLOG_STATUSES = ["pending", "rejected"] as const;
export const SECTOR_TYPES = ["GOVERNMENT", "PRIVATE"] as const;
export const WORK_MODELS = ["onsite", "hybrid", "remote"] as const;
/** BACKLOG is never written: waiting items live in `backlog_items` (ADR 0004 amendment, 2026-12-01). */
export const LIFECYCLE_STAGES = [
  "BACKLOG",
  "DISCOVERED",
  "APPLIED",
  "ASSESSMENT",
  "INTERVIEW",
  "OFFER",
  "REJECTED",
] as const;
export const REJECTION_REASONS = ["rejected", "no_response", "withdrawn"] as const;
export const ELIGIBILITY_STATUSES = [
  "eligible",
  "ineligible",
  "needs_info",
  "not_evaluated",
] as const;
export const ELIGIBILITY_OVERRIDES = ["eligible", "ineligible"] as const;
export const CATEGORY_KINDS = ["reservation", "special"] as const;
export const REGION_KINDS = ["state", "union_territory"] as const;
export const TASK_STATUSES = ["queued", "running", "done", "failed"] as const;

/** `F32_BLOB(768)`: the size is fixed by the schema (ADR 0004 amendment, 2026-11-09). */
export const f32Vector768 = customType<{ data: number[]; driverData: Uint8Array }>({
  dataType: () => "F32_BLOB(768)",
  toDriver: (value) => sql`vector32(${JSON.stringify(value)})`,
  // Copy to an aligned buffer: a Node Buffer can start at an odd offset in a shared pool.
  fromDriver: (value) =>
    Array.from(
      new Float32Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)),
    ),
});

const nowMs = sql`(cast(unixepoch('subsec') * 1000 as integer))`;

/** Text UUID primary key (ADR 0004 amendment, 2026-11-17). */
export const uuidPk = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

/** Epoch milliseconds, UTC. The default is in the database so raw writers cannot forget it. */
export const createdAt = () => integer("created_at").notNull().default(nowMs);
export const updatedAt = () =>
  integer("updated_at")
    .notNull()
    .default(nowMs)
    .$onUpdateFn(() => Date.now());
