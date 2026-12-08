import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { ENGINE_VERSION, evaluate } from "../../eligibility/evaluate";
import type {
  EligibilityProfile,
  EligibilityResult,
  Lookups as EngineLookups,
} from "../../eligibility/types";
import type { StaleCutoff } from "../../jobs/reminders";
import {
  applications,
  jobPostings,
  profile,
  refDisciplines,
  refQualificationLevels,
} from "../schema";
import {
  type EligibilityOverrideInput,
  eligibilityCriteriaSchema,
  manualDemographicsSchema,
  manualProfessionalDataSchema,
} from "../validation";
import type { Executor } from "./executor";
import { enqueue } from "./tasks";

/** Seeding changed lookup data: recompute and report changed verdicts. */
export const RECOMPUTE_ALL_KEY = "recompute_eligibility:all";
/** The profile changed: recompute quietly (the user made the change themselves). */
export const RECOMPUTE_PROFILE_KEY = "recompute_eligibility:profile";

/**
 * Queues the worker's recompute. The two scopes have separate dedupe keys so a quiet request can
 * never swallow a request that must report.
 */
export async function requestRecompute(
  db: Executor,
  { report }: { report: boolean },
  now = Date.now(),
) {
  return enqueue(
    db,
    {
      type: "recompute_eligibility",
      payload: { report },
      dedupeKey: report ? RECOMPUTE_ALL_KEY : RECOMPUTE_PROFILE_KEY,
    },
    now,
  );
}

type Context = { profile: EligibilityProfile; lookups: EngineLookups };

async function loadContext(db: Executor): Promise<Context> {
  const [[row], levels, disciplines] = await Promise.all([
    db
      .select({
        demographics: profile.manualDemographics,
        professional: profile.manualProfessionalData,
      })
      .from(profile),
    db
      .select({ key: refQualificationLevels.key, rank: refQualificationLevels.rank })
      .from(refQualificationLevels),
    db
      .select({ key: refDisciplines.key, parentKey: refDisciplines.parentKey })
      .from(refDisciplines),
  ]);
  const demographics = manualDemographicsSchema.nullish().parse(row?.demographics);
  const professional = manualProfessionalDataSchema.nullish().parse(row?.professional);
  return {
    profile: {
      dob: demographics?.dob,
      category: demographics?.category,
      flags: demographics?.flags,
      domicile_region: demographics?.domicile_region,
      qualifications: professional?.qualifications,
    },
    lookups: {
      levelRank: new Map(levels.map((l) => [l.key, l.rank])),
      disciplineParent: new Map(disciplines.map((d) => [d.key, d.parentKey])),
    },
  };
}

type Row = { id: string; status: EligibilityResult["status"]; criteria: unknown };

/**
 * The verdict, or undefined when the stored criteria no longer match the schema (for example a
 * backup from a newer release). Stored dates are Zod-validated, so the engine's date errors cannot occur.
 */
function verdictFor(
  { profile: p, lookups }: Context,
  criteria: unknown,
): EligibilityResult | undefined {
  if (criteria == null) return evaluate(p, null, lookups);
  const parsed = eligibilityCriteriaSchema.safeParse(criteria);
  return parsed.success ? evaluate(p, parsed.data, lookups) : undefined;
}

export type RecomputeSummary = { evaluated: number; skipped: number; changed: number };

async function recomputeRows(
  db: Executor,
  rows: Row[],
  { report, now }: { report: boolean; now: number },
): Promise<RecomputeSummary> {
  const context = await loadContext(db);
  const summary: RecomputeSummary = { evaluated: 0, skipped: 0, changed: 0 };
  for (const row of rows) {
    const result = verdictFor(context, row.criteria);
    if (!result) {
      summary.skipped += 1;
      continue;
    }
    // A first evaluation is not a change, and neither is a verdict the user caused (report off).
    const changed = report && row.status !== "not_evaluated" && row.status !== result.status;
    await db
      .update(applications)
      .set({
        eligibilityStatus: result.status,
        ineligibilityReason: result.checks.find((c) => c.status === "fail")?.message ?? null,
        eligibilityResult: result,
        eligibilityEvaluatedAt: now,
        engineVersion: result.engine_version,
        ...(changed ? { previousEligibilityStatus: row.status, eligibilityChangedAt: now } : {}),
      })
      .where(eq(applications.id, row.id));
    summary.evaluated += 1;
    if (changed) summary.changed += 1;
  }
  return summary;
}

const selectRows = (db: Executor) =>
  db
    .select({
      id: applications.id,
      status: applications.eligibilityStatus,
      criteria: jobPostings.eligibilityCriteria,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobId, jobPostings.id));

/**
 * Re-evaluates one application. Pass the `tx` of the Server Action that saved the job criteria, so
 * the criteria and the verdict commit together. The override columns are never written here.
 */
export async function recomputeApplication(
  db: Executor,
  applicationId: string,
  { report = false, now = Date.now() } = {},
): Promise<RecomputeSummary> {
  const rows = await selectRows(db).where(eq(applications.id, applicationId));
  return recomputeRows(db, rows, { report, now });
}

/** Re-evaluates every application that is not `REJECTED`, in one transaction. */
export async function recomputeAll(
  db: Executor,
  { report = false, now = Date.now() } = {},
): Promise<RecomputeSummary> {
  return db.transaction(async (tx) => {
    const rows = await selectRows(tx).where(ne(applications.lifecycleStage, "REJECTED"));
    return recomputeRows(tx, rows, { report, now });
  });
}

/**
 * Queues a reporting recompute when any stored verdict came from another engine version. Called when
 * the worker starts, so a rule change is applied and its effects reported, never silent.
 */
export async function requestRecomputeIfEngineChanged(db: Executor, now = Date.now()) {
  const [stale] = await db
    .select({ id: applications.id })
    .from(applications)
    .where(
      and(isNotNull(applications.engineVersion), ne(applications.engineVersion, ENGINE_VERSION)),
    )
    .limit(1);
  if (!stale) return false;
  return requestRecompute(db, { report: true }, now);
}

export type VerdictChange = {
  applicationId: string;
  jobId: string;
  stage: (typeof applications.$inferSelect)["lifecycleStage"];
  organization: string;
  title: string;
  previousStatus: EligibilityResult["status"];
  status: EligibilityResult["status"];
  reason: string | null;
  changedAt: number;
};

/** Applications whose verdict a reported recompute changed, newest first. The dashboard derives its reminder from this. */
export async function listVerdictChanges(db: Executor): Promise<VerdictChange[]> {
  const rows = await db
    .select({
      applicationId: applications.id,
      jobId: jobPostings.id,
      stage: applications.lifecycleStage,
      organization: jobPostings.organization,
      title: jobPostings.title,
      previousStatus: applications.previousEligibilityStatus,
      status: applications.eligibilityStatus,
      reason: applications.ineligibilityReason,
      changedAt: applications.eligibilityChangedAt,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobId, jobPostings.id))
    .where(isNotNull(applications.eligibilityChangedAt))
    .orderBy(desc(applications.eligibilityChangedAt));
  return rows as VerdictChange[];
}

/**
 * Government applications (not rejected) whose cutoff is set to follow the last date but no longer
 * equals it. The form saves "keep this date" as a custom cutoff, so a mismatch here was not chosen.
 */
export async function listStaleCutoffs(db: Executor): Promise<StaleCutoff[]> {
  const rows = await db
    .select({
      applicationId: applications.id,
      jobId: jobPostings.id,
      organization: jobPostings.organization,
      title: jobPostings.title,
      deadlineOn: jobPostings.deadlineOn,
      criteria: jobPostings.eligibilityCriteria,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobId, jobPostings.id))
    .where(
      and(
        eq(jobPostings.sectorType, "GOVERNMENT"),
        isNotNull(jobPostings.deadlineOn),
        ne(applications.lifecycleStage, "REJECTED"),
      ),
    );
  return rows.flatMap(({ criteria, deadlineOn, ...row }) => {
    const age = eligibilityCriteriaSchema.safeParse(criteria).data?.age;
    return deadlineOn !== null && age?.as_on_basis === "last_date" && age.as_on !== deadlineOn
      ? [{ ...row, deadlineOn, asOn: age.as_on }]
      : [];
  });
}

/** Sets or clears the user's override. Recomputes never touch it. False when the application does not exist. */
export async function setEligibilityOverride(
  db: Executor,
  applicationId: string,
  input: EligibilityOverrideInput,
): Promise<boolean> {
  const updated = await db
    .update(applications)
    .set({
      eligibilityOverride: input.override,
      eligibilityOverrideNote: input.override === null ? null : input.note,
    })
    .where(eq(applications.id, applicationId))
    .returning({ id: applications.id });
  return updated.length > 0;
}
