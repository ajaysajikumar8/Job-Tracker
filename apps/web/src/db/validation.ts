import {
  type BacklogCandidate,
  backlogCandidateSchema,
  dateOnly,
  timeOfDay,
} from "@jat/shared/clip";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";
import { STAGE_LINE } from "../jobs/lifecycle";
import { REMINDER_TYPES } from "../jobs/reminders";
import {
  applications,
  backlogItems,
  ELIGIBILITY_OVERRIDES,
  ELIGIBILITY_STATUSES,
  files,
  jobPostingHistory,
  jobPostings,
  profile,
  REJECTION_REASONS,
  refCategories,
  refDisciplines,
  refQualificationLevels,
  refRegions,
  reminderDismissals,
  revisionLog,
  SECTOR_TYPES,
  settings,
  stageHistory,
  syllabusNodes,
  tasks,
  WORK_MODELS,
} from "./schema";

// One place for every Zod schema that touches the database: forms, Server Actions and backup
// validation (ADR 0008) import from here. Entity schemas come from the Drizzle tables, so a column
// cannot drift from its schema. Only the JSON columns and a few formats are written by hand.

/** A lookup key such as `cat:obc` or `custom:<uuid>` (ADR 0010). */
const lookupKey = z.string().min(1);
const years = z.number().int().nonnegative();

// ── JSON columns ───────────────────────────────────────────────────────────

/** `profile.manual_demographics`. */
export const manualDemographicsSchema = z.strictObject({
  dob: dateOnly.optional(),
  category: lookupKey.optional(),
  flags: z.array(lookupKey).optional(),
  domicile_region: lookupKey.optional(),
});

/** `profile.manual_professional_data`. */
export const manualProfessionalDataSchema = z.strictObject({
  qualifications: z
    .array(
      z.strictObject({
        level: lookupKey,
        discipline: lookupKey.optional(),
        status: z.enum(["completed", "pursuing"]),
        completed_on: dateOnly.optional(),
      }),
    )
    .optional(),
  skills: z.array(z.string().min(1)).optional(),
  years_of_experience: z.number().nonnegative().optional(),
  ctc: z.number().nonnegative().optional(),
});

// ── Profile form ───────────────────────────────────────────────────────────
// The form and its Server Action share this schema. The column schemas above stay lenient (a
// partial profile is valid and yields `needs_info`); the form asks for the core intake (PRD Epic 7).

const dobSchema = z.iso
  .date({ error: "Enter your date of birth" })
  .refine(
    (value) => value >= "1900-01-01" && value <= new Date().toISOString().slice(0, 10),
    "Enter a real date of birth",
  );

export function dedupeIgnoringCase(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const folded = value.toLowerCase();
    if (seen.has(folded)) return false;
    seen.add(folded);
    return true;
  });
}

export const skillNameSchema = z.string().trim().min(1).max(60);

export const MAX_SKILLS = 50;

/** Skills as the user types or picks them. */
const skillListInput = z.array(skillNameSchema).max(MAX_SKILLS).transform(dedupeIgnoringCase);

const required = (message: string) => z.string({ error: message }).min(1, message);

export const profileInputSchema = z.strictObject({
  demographics: manualDemographicsSchema.extend({
    dob: dobSchema,
    category: required("Choose a category"),
    flags: z.array(lookupKey).max(20).optional(),
    domicile_region: required("Choose a state or union territory"),
  }),
  professional: manualProfessionalDataSchema.extend({
    qualifications: z
      .array(
        z.strictObject({
          level: required("Choose a level"),
          discipline: lookupKey.optional(),
          status: z.enum(["completed", "pursuing"]),
          completed_on: dateOnly.optional(),
        }),
      )
      .max(10)
      .optional(),
    years_of_experience: z
      .number({ error: "Enter years of experience (0 if none)" })
      .min(0)
      .max(60),
    ctc: z
      .number({ error: "Enter a whole number" })
      .int("Enter a whole number")
      .min(0)
      .max(1_000_000_000)
      .optional(),
    skills: skillListInput.optional(),
  }),
});
export type ProfileInput = z.input<typeof profileInputSchema>;
export type ProfileData = z.output<typeof profileInputSchema>;

/** `job_postings.eligibility_criteria`, `schema_version: 1` (ADR 0010). */
export const eligibilityCriteriaSchema = z.strictObject({
  schema_version: z.literal(1),
  age: z
    .strictObject({
      min: years.optional(),
      max: years,
      limits: z
        .array(
          z.strictObject({
            category: lookupKey.optional(),
            flags: z.array(lookupKey).optional(),
            max: years,
          }),
        )
        .optional(),
      as_on: dateOnly,
      as_on_basis: z.enum(["last_date", "jan_1", "custom"]).optional(),
    })
    .optional(),
  qualifications: z
    .strictObject({
      options: z.array(
        z.strictObject({
          min_level: lookupKey,
          disciplines: z.array(lookupKey).optional(),
          must_be_completed_by: dateOnly.optional(),
          allow_final_year: z.boolean().optional(),
        }),
      ),
    })
    .optional(),
  domicile: z.strictObject({ allowed_regions: z.array(lookupKey) }).optional(),
  allowed_categories: z.array(lookupKey).optional(),
  manual_checks: z.array(z.string()).optional(),
});

/** `applications.eligibility_result` (ADR 0010, "Engine output"). */
export const eligibilityResultSchema = z.strictObject({
  status: z.enum(ELIGIBILITY_STATUSES),
  checks: z.array(
    z.strictObject({
      check: z.enum(["age", "qualification", "domicile", "category"]),
      status: z.enum(["pass", "fail", "needs_info", "not_applicable"]),
      code: z.string().min(1),
      message: z.string().min(1),
      detail: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  manual_checks: z.array(z.string()),
  warnings: z.array(z.string()),
  engine_version: z.number().int(),
});

/** Setting or clearing an eligibility override. A note is required when one is set (ADR 0010). */
export const eligibilityOverrideInputSchema = z.union([
  z.strictObject({
    override: z.enum(ELIGIBILITY_OVERRIDES),
    note: z.string().trim().min(1, "Say why you are overriding").max(500),
  }),
  z.strictObject({ override: z.null() }),
]);
export type EligibilityOverrideInput = z.infer<typeof eligibilityOverrideInputSchema>;

// ── Job form ───────────────────────────────────────────────────────────────
// Shared by the form and its Server Action. A blank field means "not given": it becomes undefined
// here and null in the database, so an unchanged save compares equal (M7 corrigendum history).

const blankToUndefined = <T extends z.ZodType>(schema: T) =>
  z.union([z.literal("").transform((): undefined => undefined), schema]).optional();

const blankText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max.toLocaleString("en-IN")} characters`)
    .transform((value) => (value === "" ? undefined : value))
    .optional();

/** http and https only: the link is rendered on the job page, and a `javascript:` URL would run. */
const httpUrl = z
  .url({
    protocol: /^https?$/,
    error: "Enter a full web address starting with http:// or https://",
  })
  .max(2000);

/** Seats per category, keyed like `cat:obc`. Whether the keys exist is the form's concern: it only offers seeded ones. */
export const vacancyBreakdownSchema = z.record(
  z.string().regex(/^(cat|special):[a-z0-9_]{1,40}$/, "Not a category key"),
  z
    .number({ error: "Enter a whole number" })
    .int("Enter a whole number")
    .min(0, "Enter a whole number")
    .max(10_000_000),
);

export const jobInputSchema = z
  .strictObject({
    sector_type: z.enum(SECTOR_TYPES),
    organization: z
      .string({ error: "Enter the organisation" })
      .trim()
      .min(1, "Enter the organisation")
      .max(200),
    title: z.string({ error: "Enter the job title" }).trim().min(1, "Enter the job title").max(300),
    work_model: blankToUndefined(z.enum(WORK_MODELS)),
    vacancies: z
      .number({ error: "Enter a whole number" })
      .int("Enter a whole number")
      .min(0, "Enter a whole number")
      .max(10_000_000)
      .optional(),
    /** Left out means "keep what is stored" (a source update never sends it); `{}` clears it. */
    vacancy_breakdown: vacancyBreakdownSchema.optional(),
    deadline_on: blankToUndefined(dateOnly),
    deadline_time: blankToUndefined(timeOfDay),
    source_url: blankToUndefined(httpUrl),
    description_text: blankText(50_000),
    criteria_note: blankText(2_000),
    eligibility_criteria: eligibilityCriteriaSchema.optional(),
    /** Edit only: leave the stored criteria as they are (they could not be read into the form). */
    keep_criteria: z.literal(true).optional(),
  })
  .refine((job) => job.deadline_time === undefined || job.deadline_on !== undefined, {
    path: ["deadline_time"],
    message: "Set the last date first",
  })
  .refine((job) => !(job.keep_criteria && job.eligibility_criteria), {
    path: ["eligibility_criteria"],
    message: "Criteria cannot be both kept and replaced",
  })
  // Only government jobs have eligibility criteria or a breakdown of seats by category.
  .transform((job) =>
    job.sector_type === "PRIVATE"
      ? {
          ...job,
          eligibility_criteria: undefined,
          keep_criteria: undefined,
          vacancy_breakdown: undefined,
        }
      : job,
  );
export type JobInput = z.input<typeof jobInputSchema>;
export type JobData = z.output<typeof jobInputSchema>;

/** Moving an application to another stage. A rejection needs a reason; nothing else takes one. */
export const stageChangeInputSchema = z
  .strictObject({
    to: z.enum([...STAGE_LINE, "REJECTED"]),
    rejection_reason: z.enum(REJECTION_REASONS).optional(),
    note: blankText(1_000),
    focus_skills: skillListInput.optional(),
  })
  .refine((change) => change.to !== "REJECTED" || change.rejection_reason !== undefined, {
    path: ["rejection_reason"],
    message: "Choose why it was closed",
  })
  .refine((change) => change.to === "REJECTED" || change.rejection_reason === undefined, {
    path: ["rejection_reason"],
    message: "A reason applies only to a rejection",
  })
  .refine((change) => !change.focus_skills?.length || change.rejection_reason === "rejected", {
    path: ["focus_skills"],
    message: "Focus skills are chosen only after a rejection",
  });
export type StageChangeInput = z.input<typeof stageChangeInputSchema>;
export type StageChange = z.output<typeof stageChangeInputSchema>;

/** Recruiter details on a private application. Blank means not given. */
export const recruiterInputSchema = z.strictObject({
  recruiter_name: blankText(200),
  recruiter_contact: blankText(300),
});
export type RecruiterInput = z.input<typeof recruiterInputSchema>;
export type RecruiterData = z.output<typeof recruiterInputSchema>;

/** "Followed up", optionally hiding the reminder until a later date. */
export const followUpInputSchema = z.strictObject({
  snooze_until: blankToUndefined(dateOnly),
});
export type FollowUpInput = z.input<typeof followUpInputSchema>;
export type FollowUpData = z.output<typeof followUpInputSchema>;

/** `settings` key `clip_token_hash`: the browser clipper's pairing token, hashed (ADR 0007). */
export const clipTokenSchema = z.strictObject({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.number(),
});

/** `settings` key `last_restore`: set by a restore, so the dashboard can say it happened. Install-specific, never backed up. */
export const lastRestoreSchema = z.strictObject({
  at: z.number().int(),
  backup_created_at: z.iso.datetime(),
  pre_restore: z.string().nullable(),
});

/** `settings` key `scheduled_backup`: how the last automatic backup went (ADR 0011). Install-specific. */
export const scheduledBackupSchema = z.strictObject({
  folder: z.string(),
  lastAttemptAt: z.number().int(),
  lastOkAt: z.number().int().nullable(),
  lastError: z.string().nullable(),
});
export type ScheduledBackup = z.infer<typeof scheduledBackupSchema>;

/** The places the scraper can look (ADR 0014, ADR 0018). */
export const SCRAPER_SOURCES = [
  "freejobalert",
  "himalayas",
  "technopark",
  "govtjobsalert",
] as const;
export type ScraperSource = (typeof SCRAPER_SOURCES)[number];
export const SOURCE_LABELS: Record<ScraperSource, string> = {
  freejobalert: "FreeJobAlert",
  himalayas: "Himalayas",
  technopark: "Technopark",
  govtjobsalert: "GovtJobsAlert",
};

/**
 * `settings` key `scraper`: the switch, the words to look for, and which sources to look in. A
 * value saved before there were sources reads as FreeJobAlert alone.
 */
export const scraperSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  keywords: z.array(z.string().trim().min(1).max(60)).max(50).transform(dedupeIgnoringCase),
  sources: z
    .array(z.enum(SCRAPER_SOURCES))
    .max(SCRAPER_SOURCES.length)
    .transform((list) => [...new Set(list)])
    .default(["freejobalert"]),
});
export type ScraperSettings = z.infer<typeof scraperSettingsSchema>;

/** GovtJobsAlert brings every open job; the other sources look for keywords. */
export const needsKeywords = (source: ScraperSource) => source !== "govtjobsalert";

/** The selected sources that have what they need to run. */
export const runnableSources = ({ keywords, sources }: ScraperSettings) =>
  sources.filter((source) => keywords.length > 0 || !needsKeywords(source));

const count = z.number().int().min(0);

/** `settings` key `scraper_run`: how the last finished run went. Install-specific. */
export const scraperRunSchema = z.strictObject({
  finishedAt: z.number().int(),
  lastOkAt: z.number().int().nullable(),
  error: z.string().nullable(),
  failures: count,
  /** Runs in a row that nothing answered. Absent from runs stored before it was counted. */
  unreachable: count.default(0),
  holdUntil: z.number().int().nullable(),
  /** What the run looked for. Empty for runs stored before it was kept. */
  keywords: z.array(z.string()).default([]),
  /** `unreachable`: nothing answered at all, so the source was not really visited. */
  stoppedBy: z.enum(["done", "time", "requests", "site", "unreachable", "error"]),
  counts: z.strictObject({
    listed: count,
    openings: count,
    matched: count,
    opened: count,
    left: count,
    failed: count,
    noPosting: count,
    expired: count,
    created: count,
    restored: count,
    updated: count,
    unchanged: count,
    ignored: count,
    invalid: count,
  }),
});
export type ScraperRun = z.infer<typeof scraperRunSchema>;

/** `settings` key `ai_overrides`: only the AI fields the user has overridden (ADR 0005). The API key is kept apart, under a secret-named key, so backups leave it out. */
export const aiOverridesSchema = z.strictObject({
  mode: z.enum(["none", "ollama", "byok"]).optional(),
  ollama_base_url: z.url().optional(),
  embedding_model: z.string().trim().min(1).optional(),
  extraction_model: z.string().trim().min(1).optional(),
  byok_base_url: z.url().optional(),
  byok_model: z.string().trim().min(1).optional(),
  text_provider: z.enum(["byok", "ollama"]).optional(),
});
export type AiOverrides = z.infer<typeof aiOverridesSchema>;

/** `settings` key `ai_allow_cloud_pii`: the servers outside this computer that consent was given for. */
export const aiConsentSchema = z.strictObject({
  byok: z.string().nullable(),
  ollama: z.string().nullable(),
});
export type AiConsent = z.infer<typeof aiConsentSchema>;

/** `settings` key `follow_up_thresholds`: days of silence before a reminder (PHASE-1-PLAN M7). */
const thresholdDays = z.number().int().min(1).max(365);
export const followUpThresholdsSchema = z.strictObject({
  applied_days: thresholdDays,
  assessment_days: thresholdDays,
  cold_days: thresholdDays,
});
export type FollowUpThresholds = z.infer<typeof followUpThresholdsSchema>;
export const DEFAULT_FOLLOW_UP_THRESHOLDS: FollowUpThresholds = {
  applied_days: 7,
  assessment_days: 5,
  cold_days: 45,
};

/** Dismissing a reminder. It comes back only when its trigger key changes. */
export const reminderDismissalInputSchema = z.strictObject({
  type: z.enum(REMINDER_TYPES),
  subject: z.string().min(1).max(64),
  trigger_key: z.string().min(1).max(64),
});
export type ReminderDismissalInput = z.infer<typeof reminderDismissalInputSchema>;

/** `job_postings.other_dates`, for example an exam date. */
export const otherDatesSchema = z.array(z.strictObject({ label: z.string().min(1), on: dateOnly }));

export { type BacklogCandidate, backlogCandidateSchema, dateOnly, timeOfDay };

/** `job_postings.extracted_skills`. */
export const skillsSchema = z.array(z.string().min(1));

/**
 * `profile.suggested_skills`: what the AI found in the resume, waiting for the user. An empty list
 * with its provenance means "read, nothing pending" (added or dismissed); null means never read.
 */
export const suggestedSkillsSchema = z.strictObject({
  skills: z.array(z.string().min(1)),
  provider: z.string().min(1),
  model: z.string().min(1),
  promptVersion: z.string().min(1),
  generatedAt: z.number(),
});
export type SuggestedSkills = z.infer<typeof suggestedSkillsSchema>;

export const SYLLABUS_TITLE_MAX = 200;
export const SYLLABUS_NOTES_MAX = 10_000;

/** What the form sends for a syllabus node: an empty note means none. */
export const syllabusNodeInputSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1, "Give it a name")
    .max(SYLLABUS_TITLE_MAX, "That name is too long"),
  notes: z
    .string()
    .max(SYLLABUS_NOTES_MAX, "The notes are too long")
    .nullish()
    .transform((value) => (value?.trim() ? value : null)),
});
export type SyllabusNodeInput = z.input<typeof syllabusNodeInputSchema>;
export type SyllabusNodeData = z.output<typeof syllabusNodeInputSchema>;

/** `revision_log.entries`: what each node a cascade touched held before it (ADR 0016). */
export const revisionEntriesSchema = z.array(
  z.strictObject({ id: z.string().min(1), revisionCount: count, dueOn: dateOnly.nullable() }),
);
export type RevisionEntries = z.infer<typeof revisionEntriesSchema>;

/** `tasks.payload`. Per-type payload shapes are added with their handlers (M3). */
export const taskPayloadSchema = z.record(z.string(), z.json());

/** `settings.value`. Per-key shapes are added with the feature that owns the key. */
export const settingValueSchema = z.json();

const embeddingSchema = z.array(z.number()).length(768);

// ── Entities ───────────────────────────────────────────────────────────────

/**
 * Replacing a nullable column's schema drops what drizzle-zod added around it, so put it back:
 * reading may give null, writing may omit the column or send null.
 */
function nullableColumns<S extends Record<string, z.ZodType>>(shape: S) {
  const wrap = (wrapper: "nullable" | "nullish") =>
    Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, schema[wrapper]()])) as {
      [K in keyof S]: z.ZodNullable<S[K]>;
    };
  return { select: wrap("nullable"), insert: wrap("nullish") };
}

const profileColumns = nullableColumns({
  manualDemographics: manualDemographicsSchema,
  manualProfessionalData: manualProfessionalDataSchema,
  suggestedSkills: suggestedSkillsSchema,
  focusSkills: skillsSchema,
  embedding: embeddingSchema,
});
const jobPostingColumns = nullableColumns({
  deadlineOn: dateOnly,
  deadlineTime: timeOfDay,
  otherDates: otherDatesSchema,
  vacancyBreakdown: vacancyBreakdownSchema,
  eligibilityCriteria: eligibilityCriteriaSchema,
  extractedSkills: skillsSchema,
  embedding: embeddingSchema,
});
const syllabusNodeColumns = nullableColumns({
  notes: z.string().max(SYLLABUS_NOTES_MAX),
  dueOn: dateOnly,
});
const backlogItemColumns = nullableColumns({ candidate: backlogCandidateSchema });
const applicationColumns = nullableColumns({
  nextActionDue: dateOnly,
  eligibilityResult: eligibilityResultSchema,
});

export const schemas = {
  profile: {
    select: createSelectSchema(profile, profileColumns.select),
    insert: createInsertSchema(profile, profileColumns.insert),
  },
  files: { select: createSelectSchema(files), insert: createInsertSchema(files) },
  jobPostings: {
    select: createSelectSchema(jobPostings, jobPostingColumns.select),
    insert: createInsertSchema(jobPostings, jobPostingColumns.insert),
  },
  backlogItems: {
    select: createSelectSchema(backlogItems, backlogItemColumns.select),
    insert: createInsertSchema(backlogItems, backlogItemColumns.insert),
  },
  syllabusNodes: {
    select: createSelectSchema(syllabusNodes, {
      ...syllabusNodeColumns.select,
      title: z.string().trim().min(1).max(SYLLABUS_TITLE_MAX),
    }),
    insert: createInsertSchema(syllabusNodes, {
      ...syllabusNodeColumns.insert,
      title: z.string().trim().min(1).max(SYLLABUS_TITLE_MAX),
    }),
  },
  revisionLog: {
    select: createSelectSchema(revisionLog, { entries: revisionEntriesSchema }),
    insert: createInsertSchema(revisionLog, { entries: revisionEntriesSchema }),
  },
  jobPostingHistory: {
    select: createSelectSchema(jobPostingHistory),
    insert: createInsertSchema(jobPostingHistory),
  },
  applications: {
    select: createSelectSchema(applications, applicationColumns.select),
    insert: createInsertSchema(applications, applicationColumns.insert),
  },
  stageHistory: {
    select: createSelectSchema(stageHistory),
    insert: createInsertSchema(stageHistory),
  },
  settings: {
    select: createSelectSchema(settings, { value: settingValueSchema }),
    insert: createInsertSchema(settings, { value: settingValueSchema }),
  },
  reminderDismissals: {
    select: createSelectSchema(reminderDismissals),
    insert: createInsertSchema(reminderDismissals),
  },
  tasks: {
    select: createSelectSchema(tasks, { payload: taskPayloadSchema }),
    insert: createInsertSchema(tasks, { payload: taskPayloadSchema }),
  },
  refCategories: {
    select: createSelectSchema(refCategories),
    insert: createInsertSchema(refCategories),
  },
  refRegions: { select: createSelectSchema(refRegions), insert: createInsertSchema(refRegions) },
  refQualificationLevels: {
    select: createSelectSchema(refQualificationLevels),
    insert: createInsertSchema(refQualificationLevels),
  },
  refDisciplines: {
    select: createSelectSchema(refDisciplines),
    insert: createInsertSchema(refDisciplines),
  },
};
