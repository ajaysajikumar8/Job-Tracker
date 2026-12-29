import { z } from "zod";
import type { REJECTION_REASONS, SECTOR_TYPES } from "../db/schema/columns";
import { STAGE_LINE } from "../jobs/lifecycle";

// The browser edition's data (ADR 0021). No category, date of birth or ID numbers, ever: the objects
// are strict, so a field that is not listed here is refused.

export const SECTORS = ["GOVERNMENT", "PRIVATE"] as const satisfies typeof SECTOR_TYPES;
export const REASONS = [
  "rejected",
  "no_response",
  "withdrawn",
] as const satisfies typeof REJECTION_REASONS;
export const STAGES = [...STAGE_LINE, "REJECTED"] as const;
export const SECTOR_LABELS = { GOVERNMENT: "Government", PRIVATE: "Private" } as const;

const text = (max: number, message = `Keep this under ${max} characters`) =>
  z.string().trim().max(max, message);
/** Zero-width characters are kept, as scripts and emoji need them, but cannot be the whole name. */
const required = (max: number, message: string) =>
  text(max).refine((value) => /[^\p{Cf}\p{Z}\s]/u.test(value), message);

const BAD_LINK = "Enter a web address starting with https://";
/** http and https only: the link is rendered, and a `javascript:` address would run. */
function isWebLink(value: string) {
  if (value === "") return true;
  // `http:x.com` parses, but a browser reads it as a page of this site.
  if (!/^https?:\/\/[^\s/]/i.test(value)) return false;
  try {
    const { protocol, hostname } = new URL(value);
    return /^https?:$/.test(protocol) && /^(localhost|[^.%]+(\.[^.%]+)+\.?)$/.test(hostname);
  } catch {
    return false;
  }
}

const BAD_DATE = "Enter a date with a year between 1900 and 2199";
const optionalDate = z.iso
  .date({ error: BAD_DATE })
  .refine((value) => value >= "1900" && value < "2200", BAD_DATE)
  .nullable();

export const jobFieldsSchema = z.strictObject({
  organisation: required(200, "Enter the organisation"),
  title: required(300, "Enter the role"),
  sector: z.enum(SECTORS),
  link: text(2000, "Keep the link under 2,000 characters").refine(isWebLink, BAD_LINK),
  deadlineOn: optionalDate,
  followUpOn: optionalDate,
  notes: text(5000),
});
export type JobFields = z.output<typeof jobFieldsSchema>;
export const FIELDS = Object.keys(jobFieldsSchema.shape) as (keyof JobFields)[];

const id = z.string().min(1).max(64);
const instant = z.number().int().nonnegative();

const historySchema = z.strictObject({
  id,
  from: z.enum(STAGES).nullable(),
  to: z.enum(STAGES),
  at: instant,
});

/** When each field was last changed, so a merge can take the newer value of each. */
const fieldTimes = z.strictObject({
  organisation: instant,
  title: instant,
  sector: instant,
  link: instant,
  deadlineOn: instant,
  followUpOn: instant,
  notes: instant,
} satisfies Record<keyof JobFields, typeof instant>);
export type FieldTimes = z.output<typeof fieldTimes>;

const jobSchema = jobFieldsSchema.extend({
  id,
  fieldsAt: fieldTimes,
  stage: z.enum(STAGES),
  rejectionReason: z.enum(REASONS).nullable(),
  history: z.array(historySchema),
  updatedAt: instant,
  /** When "Replace everything" last brought it back, or 0. A deletion before that no longer applies. */
  restoredAt: instant,
  /** When the stage was last set. */
  stageAt: instant,
  /** Invented data shown on first open. Never exported or merged. */
  sample: z.boolean(),
});
export type LocalJob = z.output<typeof jobSchema>;

/** What is left of a deleted job: enough to delete it elsewhere, and none of its contents. */
const tombstoneSchema = z.strictObject({ id, updatedAt: instant, deletedAt: instant });

export const recordSchema = z.union([jobSchema, tombstoneSchema]);
export type LocalRecord = z.output<typeof recordSchema>;

/** Applications a device holds. Markers of deleted ones do not count. */
export const MAX_JOBS = 5000;
const MAX_RECORDS = 50_000;

/** Its message is written for the user. */
export class LimitError extends Error {
  override name = "LimitError";
}

const roomFor = (records: LocalRecord[]) =>
  records.length <= MAX_RECORDS && records.filter(isJob).length <= MAX_JOBS;

export function checkRoom(records: LocalRecord[]) {
  if (roomFor(records)) return;
  throw new LimitError(
    "This browser version holds at most 5,000 applications. Delete some and try again.",
  );
}

export const recordsSchema = z.array(recordSchema).refine(roomFor, "Too many records");

const keySchema = z.string().regex(/^[0-9a-f]{64}$/);

export const stateSchema = z.strictObject({
  version: z.literal(1),
  seeded: z.boolean(),
  records: recordsSchema,
  /** The export key, made on the first export. */
  recoveryKey: keySchema.nullable(),
  /** Counts changes to the user's own records, so the reminder does not depend on any clock. */
  changes: instant,
  /** `changes` as it was in the last export the user confirmed, and when that was. */
  exportedChanges: instant,
  lastExportAt: instant.nullable(),
});
export type LocalState = z.output<typeof stateSchema>;

/** Its message is written for the user. */
export class UnreadableStateError extends Error {
  override name = "UnreadableStateError";
  constructor(readonly newer: boolean) {
    super(
      newer
        ? "Your data was saved by a newer version. Reload this page."
        : "Your saved data is damaged and cannot be read.",
    );
  }
}

/** Data from a newer version is told apart first: it is fine, and must not be reset. */
export function readState(stored: unknown): LocalState {
  const version = (stored as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version > 1) throw new UnreadableStateError(true);
  const parsed = stateSchema.safeParse(stored);
  if (!parsed.success) throw new UnreadableStateError(false);
  return parsed.data;
}

/** What can still be read from damaged data, or nothing. */
export function salvage(stored: unknown): LocalState | null {
  const held = (stored ?? {}) as { records?: unknown; recoveryKey?: unknown };
  const byId = new Map<string, LocalRecord>();
  for (const entry of Array.isArray(held.records) ? held.records : []) {
    const parsed = recordSchema.safeParse(entry);
    if (parsed.success) byId.set(parsed.data.id, parsed.data);
  }
  if (byId.size === 0) return null;
  const parsed = stateSchema.safeParse({
    version: 1,
    seeded: true,
    records: [...byId.values()],
    recoveryKey: keySchema.safeParse(held.recoveryKey).data ?? null,
    changes: 1,
    exportedChanges: 0,
    lastExportAt: null,
  });
  return parsed.data ?? null;
}

export const isJob = (record: LocalRecord): record is LocalJob => !("deletedAt" in record);
export const liveJobs = (state: LocalState) => state.records.filter(isJob);
