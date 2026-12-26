import { and, desc, eq, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { clean } from "../../ai/embedding-text";
import { calibrationFor, cosineSimilarity, FIT_VERSION, fitFromCosine } from "../../ai/fit";
import { isHeartbeatFresh } from "../../worker/heartbeat";
import { applications, jobPostings, profile, tasks } from "../schema";
import { getAiConfig } from "./ai-config";
import type { Executor } from "./executor";
import { SKILL_EXTRACT } from "./skills";
import { enqueue } from "./tasks";

// The fit score of a private job (ADR 0005). It is arithmetic on two stored vectors, so it needs no
// provider, sends nothing anywhere and costs nothing to redo. It lives on the job's application row.

export const FIT_SCORE = "fit_score";

const noFit = {
  fitScore: null,
  fitProvider: null,
  fitModel: null,
  fitPromptVersion: null,
  fitGeneratedAt: null,
};

/** Queues a re-score of every private job. One task covers all jobs, so a burst of embeddings queues one. */
export async function requestFitScore(db: Executor, now = Date.now()): Promise<boolean> {
  if ((await getAiConfig(db)).mode === "none") return false;
  return enqueue(db, { type: FIT_SCORE, payload: {}, dedupeKey: FIT_SCORE }, now);
}

/** A job's text changed: its score described the old text, so it goes at once. */
export async function clearJobFit(db: Executor, jobId: string): Promise<void> {
  await db
    .update(applications)
    .set({ ...noFit, updatedAt: sql`${applications.updatedAt}` })
    .where(and(eq(applications.jobId, jobId), isNotNull(applications.fitScore)));
}

/** The profile's text changed: every score described the old profile. */
export async function clearAllFit(db: Executor): Promise<void> {
  await db
    .update(applications)
    .set({ ...noFit, updatedAt: sql`${applications.updatedAt}` })
    .where(isNotNull(applications.fitScore));
}

/**
 * Scores every private job whose vector came from the same model as the profile's. Vectors from
 * different models are never compared. A job with no usable vector keeps whatever it had (a
 * missing vector was already cleared with its text). Returns how many were scored.
 */
export async function scoreAllJobs(db: Executor, now = Date.now()): Promise<number> {
  const [person] = await db
    .select({ vector: profile.embedding, model: profile.embeddingModel })
    .from(profile);
  if (!person?.vector || !person.model) return 0;
  const { vector, model } = person;

  return db.transaction(async (tx) => {
    const jobs = await tx
      .select({ jobId: jobPostings.id, vector: jobPostings.embedding })
      .from(jobPostings)
      .innerJoin(applications, eq(applications.jobId, jobPostings.id))
      .where(
        and(
          eq(jobPostings.sectorType, "PRIVATE"),
          isNotNull(jobPostings.embedding),
          eq(jobPostings.embeddingModel, model),
        ),
      );
    for (const job of jobs) {
      if (!job.vector) continue;
      await tx
        .update(applications)
        .set({
          fitScore: fitFromCosine(cosineSimilarity(vector, job.vector), model),
          fitProvider: "local",
          fitModel: model,
          fitPromptVersion: FIT_VERSION,
          fitGeneratedAt: now,
          updatedAt: sql`${applications.updatedAt}`,
        })
        .where(eq(applications.jobId, job.jobId));
    }
    return jobs.length;
  });
}

// ── What the screens show ──────────────────────────────────────────────────

/** A resume gives the matcher far more to work with than a short skills list (ADR 0005). */
export async function isProfileThin(db: Executor): Promise<boolean> {
  const [row] = await db.select({ resume: profile.resumeCorpusText }).from(profile);
  return clean(row?.resume) === "";
}

/** Whether a stored score is out of date: made by an older formula, or from a model the profile no longer uses. */
export const isFitStale = (
  fit: { promptVersion: string | null; model: string | null },
  profileModel: string | null,
) => fit.promptVersion !== FIT_VERSION || fit.model !== profileModel;

export type JobFitState =
  | "scored"
  | "queued"
  | "failed"
  | "no_description"
  | "no_profile"
  | "not_scored";

export type JobFitStatus = {
  state: JobFitState;
  score: number | null;
  /** The embedding model the score came from. */
  model: string | null;
  /** False when nobody has measured how this model spreads its scores. */
  calibrated: boolean;
  stale: boolean;
  /** Why it is waiting or failed. */
  reason: string | null;
  thinProfile: boolean;
};

const WAITING = ["queued", "running"];

/** What a private job's page shows about its fit, or undefined for a job that never has one. */
export async function getJobFitStatus(
  db: Executor,
  jobId: string,
): Promise<JobFitStatus | undefined> {
  const [job] = await db
    .select({
      sector: jobPostings.sectorType,
      description: jobPostings.descriptionText,
      skills: jobPostings.extractedSkills,
      noVector: sql<number>`${jobPostings.embedding} is null`,
      score: applications.fitScore,
      model: applications.fitModel,
      version: applications.fitPromptVersion,
    })
    .from(jobPostings)
    .innerJoin(applications, eq(applications.jobId, jobPostings.id))
    .where(eq(jobPostings.id, jobId));
  if (job?.sector !== "PRIVATE") return undefined;

  const [person] = await db
    .select({
      resume: profile.resumeCorpusText,
      professional: profile.manualProfessionalData,
      model: profile.embeddingModel,
      noVector: sql<number>`${profile.embedding} is null`,
    })
    .from(profile);
  const ownSkills = ((person?.professional as { skills?: string[] } | null)?.skills ?? []).length;
  const thinProfile = clean(person?.resume) === "";
  const base = {
    score: job.score,
    model: job.model,
    calibrated: job.model ? calibrationFor(job.model).calibrated : true,
    stale: false,
    reason: null,
    thinProfile,
  };

  if (job.score !== null) {
    return {
      ...base,
      state: "scored",
      stale: isFitStale({ promptVersion: job.version, model: job.model }, person?.model ?? null),
    };
  }

  const hasText =
    clean(job.description) !== "" || (Array.isArray(job.skills) && job.skills.length > 0);
  if (!hasText) return { ...base, state: "no_description" };
  if (clean(person?.resume) === "" && ownSkills === 0) return { ...base, state: "no_profile" };

  const latest = async (type: string, jobScoped: boolean) =>
    (
      await db
        .select({ status: tasks.status, error: tasks.lastError })
        .from(tasks)
        .where(
          jobScoped
            ? and(eq(tasks.type, type), sql`json_extract(${tasks.payload}, '$.jobId') = ${jobId}`)
            : eq(tasks.type, type),
        )
        .orderBy(desc(tasks.createdAt))
        .limit(1)
    )[0];
  const embedJob = await latest("embed_job", true);
  const embedProfile = await latest("embed_profile", false);
  const scoring = await latest(FIT_SCORE, false);

  const waiting = [embedJob, embedProfile, scoring].filter(
    (task) => task && WAITING.includes(task.status),
  );
  if (waiting.length > 0) {
    return { ...base, state: "queued", reason: waiting.find((t) => t?.error)?.error ?? null };
  }
  // A failure only matters while the vector it was meant to make is still missing.
  const failed = [
    job.noVector ? embedJob : undefined,
    person?.noVector ? embedProfile : undefined,
  ].find((task) => task?.status === "failed");
  if (failed) return { ...base, state: "failed", reason: failed.error };
  return { ...base, state: "not_scored" };
}

/**
 * True while the worker is alive and has a task under way that changes this job's skills or fit:
 * running, or queued and due. A task put off until later (backoff, or waiting on the user) is not
 * under way, and with no live worker nothing is. The job page reloads only while this holds.
 */
export async function isWorkingOnJob(
  db: Executor,
  jobId: string,
  { now = Date.now(), alive = () => isHeartbeatFresh() } = {},
): Promise<boolean> {
  if (!(await alive())) return false;
  const [task] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        or(eq(tasks.status, "running"), and(eq(tasks.status, "queued"), lte(tasks.runAfter, now))),
        or(
          inArray(tasks.type, ["embed_profile", FIT_SCORE]),
          and(
            inArray(tasks.type, ["embed_job", SKILL_EXTRACT]),
            sql`json_extract(${tasks.payload}, '$.jobId') = ${jobId}`,
          ),
        ),
      ),
    )
    .limit(1);
  return task !== undefined;
}
