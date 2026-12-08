import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import {
  createdAt,
  ELIGIBILITY_OVERRIDES,
  ELIGIBILITY_STATUSES,
  f32Vector768,
  LIFECYCLE_STAGES,
  REJECTION_REASONS,
  SECTOR_TYPES,
  SOURCE_TYPES,
  updatedAt,
  uuidPk,
  WORK_MODELS,
} from "./columns";
import { syllabusNodes } from "./syllabus";

/** Dates are `YYYY-MM-DD` text, instants are epoch milliseconds in UTC (ADR 0004 amendment, 2026-11-16). */
export const jobPostings = sqliteTable(
  "job_postings",
  {
    id: uuidPk(),
    sourceType: text("source_type", { enum: SOURCE_TYPES }).notNull(),
    sourceUrl: text("source_url"),
    /** Set once by Re-apply, never edited. */
    repostedFromJobId: text("reposted_from_job_id").references(
      (): AnySQLiteColumn => jobPostings.id,
      {
        onDelete: "set null",
      },
    ),
    sectorType: text("sector_type", { enum: SECTOR_TYPES }).notNull(),
    organization: text("organization").notNull(),
    title: text("title").notNull(),
    workModel: text("work_model", { enum: WORK_MODELS }),
    vacancies: integer("vacancies"),
    /** Seats per category, keyed by `ref_categories` key, entered by hand. Null when not known. */
    vacancyBreakdown: text("vacancy_breakdown", { mode: "json" }),
    deadlineOn: text("deadline_on"),
    /** `HH:mm` local; empty means end of day. */
    deadlineTime: text("deadline_time"),
    otherDates: text("other_dates", { mode: "json" }),
    descriptionText: text("description_text"),
    eligibilityCriteria: text("eligibility_criteria", { mode: "json" }),
    criteriaNote: text("criteria_note"),
    extractedSkills: text("extracted_skills", { mode: "json" }),
    skillsProvider: text("skills_provider"),
    skillsModel: text("skills_model"),
    skillsPromptVersion: text("skills_prompt_version"),
    skillsGeneratedAt: integer("skills_generated_at"),
    /** Hash of what an ingested source said, to spot a changed notification. Null for manual jobs. */
    contentHash: text("content_hash"),
    preparednessScore: real("preparedness_score"),
    /** The syllabus (a root node) this job is prepared against; copied by Re-apply (ADR 0016). */
    syllabusRootId: text("syllabus_root_id").references(() => syllabusNodes.id, {
      onDelete: "set null",
    }),
    embedding: f32Vector768("embedding"),
    embeddingModel: text("embedding_model"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("job_postings_deadline_on_idx").on(t.deadlineOn),
    index("job_postings_source_url_idx").on(t.sourceUrl),
    uniqueIndex("job_postings_reposted_from_uq").on(t.repostedFromJobId),
    check("job_postings_no_self_repost", sql`${t.repostedFromJobId} <> ${t.id}`),
  ],
);

export const jobPostingHistory = sqliteTable(
  "job_posting_history",
  {
    id: uuidPk(),
    jobId: text("job_id")
      .notNull()
      .references(() => jobPostings.id, { onDelete: "cascade" }),
    field: text("field").notNull(),
    /** JSON text. */
    oldValue: text("old_value"),
    newValue: text("new_value"),
    changedAt: integer("changed_at").notNull(),
  },
  (t) => [index("job_posting_history_job_changed_idx").on(t.jobId, t.changedAt)],
);

export const applications = sqliteTable(
  "applications",
  {
    id: uuidPk(),
    jobId: text("job_id")
      .notNull()
      .references(() => jobPostings.id, { onDelete: "cascade" }),
    lifecycleStage: text("lifecycle_stage", { enum: LIFECYCLE_STAGES }).notNull(),
    rejectionReason: text("rejection_reason", { enum: REJECTION_REASONS }),
    postMortemNotes: text("post_mortem_notes"),
    lastContactAt: integer("last_contact_at"),
    nextActionDue: text("next_action_due"),
    recruiterName: text("recruiter_name"),
    recruiterContact: text("recruiter_contact"),
    /** Derived from `eligibilityResult`: the recompute writes both in one transaction. */
    eligibilityStatus: text("eligibility_status", { enum: ELIGIBILITY_STATUSES })
      .notNull()
      .default("not_evaluated"),
    ineligibilityReason: text("ineligibility_reason"),
    eligibilityResult: text("eligibility_result", { mode: "json" }),
    eligibilityEvaluatedAt: integer("eligibility_evaluated_at"),
    engineVersion: integer("engine_version"),
    /** Set only by a report-enabled recompute whose status changed; the dashboard derives a reminder from it. */
    previousEligibilityStatus: text("previous_eligibility_status", { enum: ELIGIBILITY_STATUSES }),
    eligibilityChangedAt: integer("eligibility_changed_at"),
    eligibilityOverride: text("eligibility_override", { enum: ELIGIBILITY_OVERRIDES }),
    eligibilityOverrideNote: text("eligibility_override_note"),
    fitScore: real("fit_score"),
    fitProvider: text("fit_provider"),
    fitModel: text("fit_model"),
    fitPromptVersion: text("fit_prompt_version"),
    fitGeneratedAt: integer("fit_generated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("applications_job_id_uq").on(t.jobId),
    index("applications_lifecycle_stage_idx").on(t.lifecycleStage),
  ],
);

export const stageHistory = sqliteTable(
  "stage_history",
  {
    id: uuidPk(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    fromStage: text("from_stage", { enum: LIFECYCLE_STAGES }),
    toStage: text("to_stage", { enum: LIFECYCLE_STAGES }).notNull(),
    rejectionReason: text("rejection_reason", { enum: REJECTION_REASONS }),
    note: text("note"),
    changedAt: integer("changed_at").notNull(),
  },
  (t) => [index("stage_history_application_changed_idx").on(t.applicationId, t.changedAt)],
);
