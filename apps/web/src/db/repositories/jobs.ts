import { asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { FIT_VERSION } from "../../ai/fit";
import type { EligibilityCriteria } from "../../eligibility/types";
import { canonical, type TrackedField } from "../../jobs/fields";
import { normalizeBreakdown, type VacancyBreakdown } from "../../jobs/vacancies";
import {
  applications,
  jobPostingHistory,
  jobPostings,
  reminderDismissals,
  stageHistory,
} from "../schema";
import {
  eligibilityCriteriaSchema,
  eligibilityResultSchema,
  type JobData,
  vacancyBreakdownSchema,
} from "../validation";
import { aiResultsVisible } from "./ai-config";
import { recomputeApplication } from "./eligibility";
import { requestEmbedding } from "./embeddings";
import type { Executor } from "./executor";
import { requestSkillExtraction } from "./skills";

/** A stored breakdown that no longer fits the schema reads as none; an edit then leaves it alone. */
function readBreakdown(value: unknown): VacancyBreakdown | null {
  const parsed = vacancyBreakdownSchema.safeParse(value);
  return parsed.success ? normalizeBreakdown(parsed.data) : null;
}

/** The form fields as database columns. A field left blank is stored as null. */
function jobColumns(data: JobData) {
  return {
    sectorType: data.sector_type,
    organization: data.organization,
    title: data.title,
    workModel: data.work_model ?? null,
    vacancies: data.vacancies ?? null,
    deadlineOn: data.deadline_on ?? null,
    deadlineTime: data.deadline_time ?? null,
    sourceUrl: data.source_url ?? null,
    descriptionText: data.description_text ?? null,
    criteriaNote: data.criteria_note ?? null,
  };
}

/** Where a job came from when it did not come from the form: set by Accept (P2-M1). */
export type JobSource = { sourceType: "SCRAPER" | "CLIPPER"; contentHash: string };

/**
 * Creates the posting, its application at DISCOVERED, the first stage-history row and the first
 * eligibility verdict in one transaction. Without `source` the job is a manual entry.
 */
export async function createJob(
  db: Executor,
  data: JobData,
  now = Date.now(),
  source?: JobSource,
): Promise<{ jobId: string; applicationId: string }> {
  return db.transaction(async (tx) => {
    const [job] = await tx
      .insert(jobPostings)
      .values({
        ...jobColumns(data),
        sourceType: source?.sourceType ?? "MANUAL",
        contentHash: source?.contentHash ?? null,
        vacancyBreakdown: normalizeBreakdown(data.vacancy_breakdown),
        eligibilityCriteria: data.eligibility_criteria ?? null,
      })
      .returning({ id: jobPostings.id });
    const jobId = (job as { id: string }).id;
    const [application] = await tx
      .insert(applications)
      .values({ jobId, lifecycleStage: "DISCOVERED" })
      .returning({ id: applications.id });
    const applicationId = (application as { id: string }).id;
    await tx
      .insert(stageHistory)
      .values({ applicationId, fromStage: null, toStage: "DISCOVERED", changedAt: now });
    if (data.eligibility_criteria) await recomputeApplication(tx, applicationId, { now });
    await requestEmbedding(tx, { kind: "job", id: jobId }, now);
    await requestSkillExtraction(tx, jobId, now);
    return { jobId, applicationId };
  });
}

/** Edits to these change what a job's vector describes. */
const EMBEDDED_FIELDS = new Set<TrackedField>(["organization", "title", "description_text"]);

export type UpdateJobResult =
  | { ok: true; changed: TrackedField[] }
  | { ok: false; reason: "not_found" | "sector_locked" };

/** The tracked values of a form submission, in the shape they are stored and compared. */
function trackedValues(
  data: JobData,
): Record<Exclude<TrackedField, "eligibility_criteria" | "vacancy_breakdown">, unknown> {
  return {
    organization: data.organization,
    title: data.title,
    work_model: data.work_model ?? null,
    vacancies: data.vacancies ?? null,
    deadline_on: data.deadline_on ?? null,
    deadline_time: data.deadline_time ?? null,
    source_url: data.source_url ?? null,
    description_text: data.description_text ?? null,
    criteria_note: data.criteria_note ?? null,
  };
}

/**
 * The sector is fixed once a job exists: government and private jobs hold different data. Each
 * tracked field that changed gets one `job_posting_history` row, all sharing `now`, in the same
 * transaction as the edit. An unchanged save writes no row and leaves `updated_at` alone.
 */
export async function updateJob(
  db: Executor,
  jobId: string,
  data: JobData,
  now = Date.now(),
): Promise<UpdateJobResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        job: jobPostings,
        applicationId: applications.id,
      })
      .from(jobPostings)
      .leftJoin(applications, eq(applications.jobId, jobPostings.id))
      .where(eq(jobPostings.id, jobId));
    if (!existing) return { ok: false, reason: "not_found" } as const;
    const { job } = existing;
    if (job.sectorType !== data.sector_type) return { ok: false, reason: "sector_locked" } as const;

    const before: Record<TrackedField, unknown> = {
      organization: job.organization,
      title: job.title,
      work_model: job.workModel,
      vacancies: job.vacancies,
      vacancy_breakdown: job.vacancyBreakdown,
      deadline_on: job.deadlineOn,
      deadline_time: job.deadlineTime,
      source_url: job.sourceUrl,
      description_text: job.descriptionText,
      criteria_note: job.criteriaNote,
      eligibility_criteria: job.eligibilityCriteria,
    };
    const after: Record<TrackedField, unknown> = {
      ...trackedValues(data),
      vacancy_breakdown:
        data.vacancy_breakdown === undefined
          ? job.vacancyBreakdown
          : normalizeBreakdown(data.vacancy_breakdown),
      eligibility_criteria: data.keep_criteria
        ? job.eligibilityCriteria
        : (data.eligibility_criteria ?? null),
    };
    const changed = (Object.keys(after) as TrackedField[]).filter(
      (field) => canonical(before[field]) !== canonical(after[field]),
    );

    if (changed.length > 0) {
      await tx
        .update(jobPostings)
        .set({
          ...jobColumns(data),
          ...(data.keep_criteria ? {} : { eligibilityCriteria: data.eligibility_criteria ?? null }),
          ...(data.vacancy_breakdown === undefined
            ? {}
            : { vacancyBreakdown: normalizeBreakdown(data.vacancy_breakdown) }),
          updatedAt: now,
        })
        .where(eq(jobPostings.id, jobId));
      await tx.insert(jobPostingHistory).values(
        changed.map((field) => ({
          jobId,
          field,
          oldValue: before[field] == null ? null : canonical(before[field]),
          newValue: after[field] == null ? null : canonical(after[field]),
          changedAt: now,
        })),
      );
    }
    if (changed.some((field) => EMBEDDED_FIELDS.has(field))) {
      await requestEmbedding(tx, { kind: "job", id: jobId }, now);
    }
    if (changed.includes("description_text")) await requestSkillExtraction(tx, jobId, now);
    if (existing.applicationId && data.sector_type === "GOVERNMENT") {
      await recomputeApplication(tx, existing.applicationId, { now });
    }
    return { ok: true, changed } as const;
  });
}

export type JobChange = {
  field: string;
  oldValue: string | null;
  newValue: string | null;
  changedAt: number;
};

/** Recorded edits of one job, newest first. Rows of one save share `changedAt`. */
export async function listJobHistory(db: Executor, jobId: string): Promise<JobChange[]> {
  return db
    .select({
      field: jobPostingHistory.field,
      oldValue: jobPostingHistory.oldValue,
      newValue: jobPostingHistory.newValue,
      changedAt: jobPostingHistory.changedAt,
    })
    .from(jobPostingHistory)
    .where(eq(jobPostingHistory.jobId, jobId))
    .orderBy(desc(jobPostingHistory.changedAt), asc(jobPostingHistory.field));
}

export type JobView = {
  id: string;
  sector: "GOVERNMENT" | "PRIVATE";
  organization: string;
  title: string;
  workModel: "onsite" | "hybrid" | "remote" | null;
  vacancies: number | null;
  /** Null when none was entered, or when what is stored cannot be read. */
  vacancyBreakdown: VacancyBreakdown | null;
  deadlineOn: string | null;
  deadlineTime: string | null;
  sourceUrl: string | null;
  descriptionText: string | null;
  criteriaNote: string | null;
  /** Null when the job has none or they could not be read (see `criteriaUnreadable`). */
  criteria: EligibilityCriteria | null;
  /** Stored criteria that no longer match the schema, for example from a newer backup. */
  criteriaUnreadable: boolean;
  createdAt: number;
  updatedAt: number;
  application: {
    id: string;
    stage: (typeof applications.$inferSelect)["lifecycleStage"];
    eligibilityStatus: (typeof applications.$inferSelect)["eligibilityStatus"];
    ineligibilityReason: string | null;
    result: ReturnType<typeof eligibilityResultSchema.parse> | null;
    override: "eligible" | "ineligible" | null;
    overrideNote: string | null;
    evaluatedAt: number | null;
    recruiterName: string | null;
    recruiterContact: string | null;
    lastContactAt: number | null;
    nextActionDue: string | null;
  };
};

/** One job with its application, or undefined. Never selects the embedding. */
export async function getJob(db: Executor, jobId: string): Promise<JobView | undefined> {
  const [row] = await db
    .select({
      job: {
        id: jobPostings.id,
        sector: jobPostings.sectorType,
        organization: jobPostings.organization,
        title: jobPostings.title,
        workModel: jobPostings.workModel,
        vacancies: jobPostings.vacancies,
        vacancyBreakdown: jobPostings.vacancyBreakdown,
        deadlineOn: jobPostings.deadlineOn,
        deadlineTime: jobPostings.deadlineTime,
        sourceUrl: jobPostings.sourceUrl,
        descriptionText: jobPostings.descriptionText,
        criteriaNote: jobPostings.criteriaNote,
        eligibilityCriteria: jobPostings.eligibilityCriteria,
        createdAt: jobPostings.createdAt,
        updatedAt: jobPostings.updatedAt,
      },
      application: {
        id: applications.id,
        stage: applications.lifecycleStage,
        eligibilityStatus: applications.eligibilityStatus,
        ineligibilityReason: applications.ineligibilityReason,
        eligibilityResult: applications.eligibilityResult,
        override: applications.eligibilityOverride,
        overrideNote: applications.eligibilityOverrideNote,
        evaluatedAt: applications.eligibilityEvaluatedAt,
        recruiterName: applications.recruiterName,
        recruiterContact: applications.recruiterContact,
        lastContactAt: applications.lastContactAt,
        nextActionDue: applications.nextActionDue,
      },
    })
    .from(jobPostings)
    .innerJoin(applications, eq(applications.jobId, jobPostings.id))
    .where(eq(jobPostings.id, jobId));
  if (!row) return undefined;

  const { eligibilityCriteria, vacancyBreakdown, ...job } = row.job;
  const criteria =
    eligibilityCriteria == null
      ? undefined
      : eligibilityCriteriaSchema.safeParse(eligibilityCriteria);
  const { eligibilityResult, ...application } = row.application;
  const result =
    eligibilityResult == null ? undefined : eligibilityResultSchema.safeParse(eligibilityResult);
  return {
    ...job,
    vacancyBreakdown: readBreakdown(vacancyBreakdown),
    criteria: criteria?.success ? criteria.data : null,
    criteriaUnreadable: criteria !== undefined && !criteria.success,
    application: { ...application, result: result?.success ? result.data : null },
  };
}

export type JobDeletionSummary = {
  organization: string;
  title: string;
  stageChanges: number;
  postingChanges: number;
};

/** What deleting this job takes with it, for the confirmation message. */
export async function describeJobDeletion(
  db: Executor,
  jobId: string,
): Promise<JobDeletionSummary | undefined> {
  const [job] = await db
    .select({ organization: jobPostings.organization, title: jobPostings.title })
    .from(jobPostings)
    .where(eq(jobPostings.id, jobId));
  if (!job) return undefined;
  const [stages] = await db
    .select({ n: count() })
    .from(stageHistory)
    .innerJoin(applications, eq(stageHistory.applicationId, applications.id))
    .where(eq(applications.jobId, jobId));
  const [postings] = await db
    .select({ n: count() })
    .from(jobPostingHistory)
    .where(eq(jobPostingHistory.jobId, jobId));
  return { ...job, stageChanges: stages?.n ?? 0, postingChanges: postings?.n ?? 0 };
}

/**
 * The application, its stage changes and its posting history go with the job (foreign-key cascade).
 * A posting in the middle of a re-apply chain is taken out of it: its successor is re-pointed at the
 * posting before it, in the same transaction. The deleted posting lets go of its predecessor first,
 * because the unique index allows only one posting per predecessor.
 */
export async function deleteJob(db: Executor, jobId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [job] = await tx
      .select({ previous: jobPostings.repostedFromJobId })
      .from(jobPostings)
      .where(eq(jobPostings.id, jobId));
    if (!job) return false;
    await tx.update(jobPostings).set({ repostedFromJobId: null }).where(eq(jobPostings.id, jobId));
    await tx
      .update(jobPostings)
      .set({ repostedFromJobId: job.previous })
      .where(eq(jobPostings.repostedFromJobId, jobId));
    // A dismissal names the job or its application but has no foreign key to either.
    const [application] = await tx
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.jobId, jobId));
    await tx
      .delete(reminderDismissals)
      .where(
        inArray(reminderDismissals.subject, [jobId, ...(application ? [application.id] : [])]),
      );
    await tx.delete(jobPostings).where(eq(jobPostings.id, jobId));
    return true;
  });
}

export type RepostResult =
  | { ok: true; jobId: string; applicationId: string }
  | { ok: false; reason: "not_found" | "not_rejected" | "already_reposted" };

/**
 * Re-apply: a new posting for the same role after a rejection, in one transaction. It carries the
 * sector, organisation, title, work model, criteria, criteria note, description and syllabus, and is
 * linked to the rejected one. Dates, vacancies, link, AI fields, embedding and eligibility start fresh, since
 * a new posting has its own deadline. Only the latest posting of a chain can be reposted, and only
 * once (the unique index on `reposted_from_job_id` is the backstop).
 */
export async function repostJob(
  db: Executor,
  jobId: string,
  now = Date.now(),
): Promise<RepostResult> {
  return db.transaction(async (tx) => {
    const [old] = await tx
      .select({ job: jobPostings, stage: applications.lifecycleStage })
      .from(jobPostings)
      .innerJoin(applications, eq(applications.jobId, jobPostings.id))
      .where(eq(jobPostings.id, jobId));
    if (!old) return { ok: false, reason: "not_found" } as const;
    if (old.stage !== "REJECTED") return { ok: false, reason: "not_rejected" } as const;
    const [successor] = await tx
      .select({ id: jobPostings.id })
      .from(jobPostings)
      .where(eq(jobPostings.repostedFromJobId, jobId));
    if (successor) return { ok: false, reason: "already_reposted" } as const;

    const [created] = await tx
      .insert(jobPostings)
      .values({
        sourceType: "MANUAL",
        repostedFromJobId: jobId,
        sectorType: old.job.sectorType,
        organization: old.job.organization,
        title: old.job.title,
        workModel: old.job.workModel,
        criteriaNote: old.job.criteriaNote,
        descriptionText: old.job.descriptionText,
        eligibilityCriteria: old.job.eligibilityCriteria,
        syllabusRootId: old.job.syllabusRootId,
      })
      .returning({ id: jobPostings.id });
    const newJobId = (created as { id: string }).id;
    const [application] = await tx
      .insert(applications)
      .values({ jobId: newJobId, lifecycleStage: "DISCOVERED" })
      .returning({ id: applications.id });
    const applicationId = (application as { id: string }).id;
    await tx
      .insert(stageHistory)
      .values({ applicationId, fromStage: null, toStage: "DISCOVERED", changedAt: now });
    if (old.job.eligibilityCriteria != null) {
      await recomputeApplication(tx, applicationId, { now });
    }
    await requestEmbedding(tx, { kind: "job", id: newJobId }, now);
    await requestSkillExtraction(tx, newJobId, now);
    return { ok: true, jobId: newJobId, applicationId } as const;
  });
}

export type ChainAttempt = {
  jobId: string;
  organization: string;
  title: string;
  createdAt: number;
  stage: (typeof applications.$inferSelect)["lifecycleStage"];
  rejectionReason: (typeof applications.$inferSelect)["rejectionReason"];
};

/** Earlier attempts at this role, oldest first, and the id of the posting that replaced this one. */
export async function getJobChain(
  db: Executor,
  jobId: string,
): Promise<{ earlier: ChainAttempt[]; next: string | null }> {
  // The depth limit stops a cycle that a damaged backup could contain.
  const earlier = await db.all<ChainAttempt>(sql`
    with recursive chain(id, previous, depth) as (
      select id, reposted_from_job_id, 0 from job_postings where id = ${jobId}
      union all
      select p.id, p.reposted_from_job_id, c.depth + 1
      from job_postings p join chain c on p.id = c.previous where c.depth < 100
    )
    select p.id as jobId, p.organization, p.title, p.created_at as createdAt,
           a.lifecycle_stage as stage, a.rejection_reason as rejectionReason
    from chain c
    join job_postings p on p.id = c.id
    join applications a on a.job_id = p.id
    where c.depth > 0
    order by c.depth desc
  `);
  const [successor] = await db
    .select({ id: jobPostings.id })
    .from(jobPostings)
    .where(eq(jobPostings.repostedFromJobId, jobId));
  return { earlier, next: successor?.id ?? null };
}

/** Earlier organisation names, trimmed and deduplicated ignoring case, for the form's suggestions. */
export async function listOrganizations(db: Executor): Promise<string[]> {
  const rows = await db.all<{ organization: string }>(sql`
    select min(trim(organization)) as organization from job_postings
    group by lower(trim(organization))
    order by lower(trim(organization))
  `);
  return rows.map((row) => row.organization);
}

export type JobListRow = {
  id: string;
  organization: string;
  title: string;
  deadlineOn: string | null;
  vacancies: number | null;
  vacancyBreakdown: VacancyBreakdown | null;
  recruiterName: string | null;
  /** Null when AI is off: no score is shown then (ADR 0005). */
  fitScore: number | null;
  /** The score is from an older formula or model, and a new one is on its way. */
  fitStale: boolean;
  /** When the application entered its current stage (epoch ms). */
  enteredAt: number | null;
  stage: (typeof applications.$inferSelect)["lifecycleStage"];
  /** The user's override when there is one, otherwise the engine's verdict. */
  eligibilityStatus: (typeof applications.$inferSelect)["eligibilityStatus"];
};

/** Jobs of one sector, soonest deadline first (no deadline last), newest first within a day. */
export async function listJobs(
  db: Executor,
  sector: "GOVERNMENT" | "PRIVATE",
): Promise<JobListRow[]> {
  const aiOn = await aiResultsVisible(db);
  const rows = await db
    .select({
      id: jobPostings.id,
      organization: jobPostings.organization,
      title: jobPostings.title,
      deadlineOn: jobPostings.deadlineOn,
      vacancies: jobPostings.vacancies,
      vacancyBreakdown: jobPostings.vacancyBreakdown,
      recruiterName: applications.recruiterName,
      fitScore: applications.fitScore,
      fitStale: sql<number>`(${applications.fitScore} is not null and (
        ${applications.fitPromptVersion} is not ${FIT_VERSION}
        or ${applications.fitModel} is not (select embedding_model from profile limit 1)))`,
      enteredAt: sql<number | null>`(select max(changed_at) from stage_history
        where application_id = ${applications.id} and (from_stage is null or from_stage <> to_stage))`,
      stage: applications.lifecycleStage,
      eligibilityStatus: sql<
        JobListRow["eligibilityStatus"]
      >`coalesce(${applications.eligibilityOverride}, ${applications.eligibilityStatus})`,
    })
    .from(jobPostings)
    .innerJoin(applications, eq(applications.jobId, jobPostings.id))
    .where(eq(jobPostings.sectorType, sector))
    .orderBy(
      sql`${jobPostings.deadlineOn} is null`,
      asc(jobPostings.deadlineOn),
      desc(jobPostings.createdAt),
    );
  return rows.map(({ fitScore, fitStale, vacancyBreakdown, ...row }) => ({
    ...row,
    vacancyBreakdown: readBreakdown(vacancyBreakdown),
    fitScore: aiOn ? fitScore : null,
    fitStale: aiOn && Boolean(fitStale),
  }));
}
