import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import {
  applications,
  backlogItems,
  files,
  jobPostingHistory,
  jobPostings,
  profile,
  refCategories,
  refDisciplines,
  refQualificationLevels,
  refRegions,
  reminderDismissals,
  revisionLog,
  settings,
  stageHistory,
  syllabusNodes,
  tasks,
} from "../db/schema";
import type { schemas } from "../db/validation";

// The one list that drives export, import and validation (ADR 0008). A table that is not here makes
// `registry.test.ts` fail, so a new table cannot silently miss a backup. The order is the insert
// order for a restore: a table comes after the ones it points at. `job_postings` points at itself
// (re-apply chains); a restore defers foreign-key checks for that.

type Row = Record<string, unknown>;

export type TableSpec = {
  /** The SQL table name, also the file name `tables/<name>.json` in the payload. */
  name: string;
  table: SQLiteTable;
  /**
   * The schema version (number of migrations) in which the table first exists. A backup made at an
   * earlier version has no data for it, which is valid.
   */
  since: number;
  /** The Zod schemas that validate this table's rows after a restore (`schemas` in `db/validation.ts`). */
  schema: keyof typeof schemas;
  /** False for tables that are never exported, with the reason. */
  exported: boolean;
  reason?: string;
  /** Row properties (Drizzle's camelCase names) left out of the export. */
  omit?: readonly string[];
  /** Drops rows that must not be exported. */
  keep?: (row: Row) => boolean;
  /** A BLOB column written as its own binary entry, named by the row's id, instead of as JSON. */
  blob?: { column: string; folder: string };
  /** Created in a later phase: a backup of an install without it is still valid. */
  optional?: boolean;
};

/** Settings that hold a credential or belong to this install, not to the user's data. */
const SECRET_SETTING = /(api[_-]?key|secret|token|passcode|password|hash)/i;
/** Settings that describe this install, not the user's data: never exported, and a restore keeps the current install's own. */
export const INSTALL_SPECIFIC_SETTINGS = new Set([
  "recovery_key_confirmed",
  "last_restore",
  "ai_allow_cloud_pii",
  "embedding_paused",
  "scheduled_backup",
  "scraper_run",
]);

/** Run state of the scraper's other sources: `scraper_run_<source>`. */
const SCRAPER_RUN_PREFIX = "scraper_run_";

export const isExportableSetting = (key: string) =>
  !SECRET_SETTING.test(key) &&
  !INSTALL_SPECIFIC_SETTINGS.has(key) &&
  !key.startsWith(SCRAPER_RUN_PREFIX);

const customOnly = (row: Row) => row.isCustom === true;

const lookup = (name: string, table: SQLiteTable, schema: keyof typeof schemas): TableSpec => ({
  name,
  table,
  schema,
  since: 2,
  exported: true,
  keep: customOnly,
});

export const REGISTRY: readonly TableSpec[] = [
  {
    name: "files",
    table: files,
    schema: "files",
    since: 1,
    exported: true,
    omit: ["content"],
    blob: { column: "content", folder: "files" },
  },
  {
    name: "profile",
    table: profile,
    schema: "profile",
    since: 1,
    exported: true,
    omit: ["embedding", "embeddingModel"],
  },
  // Before `job_postings`, which links to a syllabus root (ADR 0016).
  {
    name: "syllabus_nodes",
    table: syllabusNodes,
    schema: "syllabusNodes",
    since: 7,
    exported: true,
  },
  { name: "revision_log", table: revisionLog, schema: "revisionLog", since: 7, exported: true },
  {
    name: "job_postings",
    table: jobPostings,
    schema: "jobPostings",
    since: 1,
    exported: true,
    omit: ["embedding", "embeddingModel"],
  },
  {
    name: "job_posting_history",
    table: jobPostingHistory,
    schema: "jobPostingHistory",
    since: 1,
    exported: true,
  },
  {
    name: "backlog_items",
    table: backlogItems,
    schema: "backlogItems",
    since: 5,
    exported: true,
  },
  { name: "applications", table: applications, schema: "applications", since: 1, exported: true },
  { name: "stage_history", table: stageHistory, schema: "stageHistory", since: 1, exported: true },
  {
    name: "settings",
    table: settings,
    schema: "settings",
    since: 1,
    exported: true,
    keep: (row) => typeof row.key === "string" && isExportableSetting(row.key),
  },
  {
    name: "reminder_dismissals",
    table: reminderDismissals,
    schema: "reminderDismissals",
    since: 1,
    exported: true,
  },
  lookup("ref_categories", refCategories, "refCategories"),
  lookup("ref_regions", refRegions, "refRegions"),
  lookup("ref_qualification_levels", refQualificationLevels, "refQualificationLevels"),
  lookup("ref_disciplines", refDisciplines, "refDisciplines"),
  {
    name: "tasks",
    table: tasks,
    schema: "tasks",
    since: 1,
    exported: false,
    reason: "The work queue is rebuilt by the app; a restored one could replay old work.",
  },
];

export const EXPORTED = REGISTRY.filter((spec) => spec.exported);
