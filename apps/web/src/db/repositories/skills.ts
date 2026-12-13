import { and, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { SKILLS_PROMPT_VERSION, skillSourceText } from "../../ai/skills";
import { type SkillGap, skillGap } from "../../jobs/skill-gap";
import { applications, jobPostings, profile, tasks } from "../schema";
import { type SuggestedSkills, skillsSchema, suggestedSkillsSchema } from "../validation";
import { aiResultsVisible, getAiConfig } from "./ai-config";
import type { Executor } from "./executor";
import { getProfile } from "./profile";
import { enqueue } from "./tasks";

// Skills the AI found in a private job's description (ADR 0005). Government jobs are matched by
// rules, so they never get any.

export const SKILL_EXTRACT = "skill_extract";
export const RESUME_PARSE = "resume_parse";

const dedupeKey = (jobId: string) => `${SKILL_EXTRACT}:${jobId}`;

/** The description the model is shown, or "" when the job is gone, is not private, or has none. */
export async function jobSkillSource(db: Executor, jobId: string): Promise<string> {
  const [job] = await db
    .select({ sector: jobPostings.sectorType, description: jobPostings.descriptionText })
    .from(jobPostings)
    .where(eq(jobPostings.id, jobId));
  return job?.sector === "PRIVATE" ? skillSourceText(job.description) : "";
}

export type SkillProvenance = { provider: string; model: string; promptVersion: string };

/** Writes the skills and all four provenance fields together, leaving `updated_at` as it was. */
export async function storeJobSkills(
  db: Executor,
  jobId: string,
  skills: string[],
  by: SkillProvenance,
  now = Date.now(),
): Promise<void> {
  await db
    .update(jobPostings)
    .set({
      extractedSkills: skills,
      skillsProvider: by.provider,
      skillsModel: by.model,
      skillsPromptVersion: by.promptVersion,
      skillsGeneratedAt: now,
      updatedAt: sql`${jobPostings.updatedAt}`,
    })
    .where(eq(jobPostings.id, jobId));
}

/**
 * Called when a job's description may have changed. The old skills describe text that is gone, so
 * they are dropped at once, and a new extraction is queued when AI is on and there is text.
 */
export async function requestSkillExtraction(
  db: Executor,
  jobId: string,
  now = Date.now(),
): Promise<boolean> {
  await db
    .update(jobPostings)
    .set({
      extractedSkills: null,
      skillsProvider: null,
      skillsModel: null,
      skillsPromptVersion: null,
      skillsGeneratedAt: null,
      updatedAt: sql`${jobPostings.updatedAt}`,
    })
    .where(and(eq(jobPostings.id, jobId), isNotNull(jobPostings.extractedSkills)));
  if ((await getAiConfig(db)).mode === "none") return false;
  if ((await jobSkillSource(db, jobId)) === "") return false;
  return enqueue(db, { type: SKILL_EXTRACT, payload: { jobId }, dedupeKey: dedupeKey(jobId) }, now);
}

export type JobSkillStatus = {
  /** Null until the description has been read; an empty list means it was read and held none. */
  skills: string[] | null;
  model: string | null;
  task: "waiting" | "failed" | null;
  reason: string | null;
};

/** What a private job's page shows about its skills, or undefined for a job that never has any. */
export async function getJobSkillStatus(
  db: Executor,
  jobId: string,
): Promise<JobSkillStatus | undefined> {
  const [job] = await db
    .select({
      sector: jobPostings.sectorType,
      skills: jobPostings.extractedSkills,
      model: jobPostings.skillsModel,
    })
    .from(jobPostings)
    .where(eq(jobPostings.id, jobId));
  if (job?.sector !== "PRIVATE") return undefined;
  const [latest] = await db
    .select({ status: tasks.status, error: tasks.lastError })
    .from(tasks)
    .where(
      and(eq(tasks.type, SKILL_EXTRACT), sql`json_extract(${tasks.payload}, '$.jobId') = ${jobId}`),
    )
    .orderBy(sql`${tasks.createdAt} desc`)
    .limit(1);
  const skills = Array.isArray(job.skills) ? (job.skills as string[]) : null;
  const waiting = latest?.status === "queued" || latest?.status === "running";
  const failed = skills === null && latest?.status === "failed";
  return {
    skills,
    model: job.model,
    task: waiting ? "waiting" : failed ? "failed" : null,
    reason: waiting || failed ? (latest?.error ?? null) : null,
  };
}

// ── The gap ────────────────────────────────────────────────────────────────

export type SkillGapView = SkillGap & {
  /** Stored skills are not used while AI is off. */
  aiOff: boolean;
  /** Private jobs that are not rejected, read or not. */
  tracked: number;
};

export async function getSkillGap(db: Executor): Promise<SkillGapView> {
  const [visible, person, rows] = await Promise.all([
    aiResultsVisible(db),
    getProfile(db),
    db
      .select({ skills: jobPostings.extractedSkills })
      .from(jobPostings)
      .innerJoin(applications, eq(applications.jobId, jobPostings.id))
      .where(
        and(eq(jobPostings.sectorType, "PRIVATE"), ne(applications.lifecycleStage, "REJECTED")),
      ),
  ]);
  const jobs = visible ? rows.map((row) => skillsSchema.safeParse(row.skills).data ?? []) : [];
  const gap = skillGap({
    jobs,
    own: person?.professional?.skills ?? [],
    focus: person?.focusSkills ?? [],
  });
  return { ...gap, aiOff: !visible, tracked: rows.length };
}

// ── The resume ─────────────────────────────────────────────────────────────

/** The resume text the model is shown, or "" when there is none. */
export async function resumeSkillSource(db: Executor): Promise<string> {
  const [row] = await db.select({ text: profile.resumeCorpusText }).from(profile);
  return skillSourceText(row?.text);
}

/** Saves what the AI found, for the user to look at. Leaves `updated_at` as it was. */
export async function storeResumeSuggestions(
  db: Executor,
  skills: string[],
  by: SkillProvenance,
  now = Date.now(),
): Promise<void> {
  const suggested: SuggestedSkills = { skills, ...by, generatedAt: now };
  await db
    .update(profile)
    .set({ suggestedSkills: suggested, updatedAt: sql`${profile.updatedAt}` })
    .where(eq(profile.id, 1));
}

/** The resume changed or its text arrived: forget old suggestions, and queue a reading when AI is on. */
export async function requestResumeParse(db: Executor, now = Date.now()): Promise<boolean> {
  await db
    .update(profile)
    .set({ suggestedSkills: null, updatedAt: sql`${profile.updatedAt}` })
    .where(and(eq(profile.id, 1), isNotNull(profile.suggestedSkills)));
  if ((await getAiConfig(db)).mode === "none") return false;
  if ((await resumeSkillSource(db)) === "") return false;
  return enqueue(db, { type: RESUME_PARSE, payload: {}, dedupeKey: RESUME_PARSE }, now);
}

/** "Dismiss": nothing is pending, and the resume is not read again. */
export async function dismissResumeSuggestions(db: Executor): Promise<void> {
  const [row] = await db.select({ value: profile.suggestedSkills }).from(profile);
  const current = suggestedSkillsSchema.safeParse(row?.value);
  if (!current.success) return;
  await db
    .update(profile)
    .set({ suggestedSkills: { ...current.data, skills: [] }, updatedAt: sql`${profile.updatedAt}` })
    .where(eq(profile.id, 1));
}

export type ResumeSkillStatus = {
  /** Found in the resume and not already among the user's own skills. */
  suggestions: string[];
  model: string | null;
  /** The reading is queued or running, or it ended as failed (with the reason). */
  task: "waiting" | "failed" | null;
  reason: string | null;
};

/** What the profile page shows about the resume's skills. */
export async function getResumeSkillStatus(db: Executor): Promise<ResumeSkillStatus> {
  const [row] = await db
    .select({
      suggested: profile.suggestedSkills,
      manual: profile.manualProfessionalData,
      resumeFileId: profile.resumeFileId,
    })
    .from(profile);
  const found = suggestedSkillsSchema.safeParse(row?.suggested);
  const own = new Set(
    ((row?.manual as { skills?: string[] } | null)?.skills ?? []).map((s) => s.toLowerCase()),
  );
  const [latest] = await db
    .select({ status: tasks.status, error: tasks.lastError })
    .from(tasks)
    .where(eq(tasks.type, RESUME_PARSE))
    .orderBy(sql`${tasks.createdAt} desc`)
    .limit(1);
  // A task left over from a removed resume says nothing about the page.
  const hasResume = row?.resumeFileId != null;
  const waiting = hasResume && (latest?.status === "queued" || latest?.status === "running");
  const failed = hasResume && !found.success && latest?.status === "failed";
  return {
    suggestions: found.success ? found.data.skills.filter((s) => !own.has(s.toLowerCase())) : [],
    model: found.success ? found.data.model : null,
    task: waiting ? "waiting" : failed ? "failed" : null,
    reason: waiting || failed ? (latest?.error ?? null) : null,
  };
}

/**
 * Queues reading for what never had it, e.g. from before AI was turned on, and again for jobs read
 * by an older version. Their old skills stay until the new ones arrive. A resume is not read again,
 * since that would bring back suggestions the user dismissed.
 */
export async function queueMissingSkills(db: Executor, now = Date.now()): Promise<number> {
  if ((await getAiConfig(db)).mode === "none") return 0;
  const jobs = await db
    .select({ id: jobPostings.id })
    .from(jobPostings)
    .where(
      and(
        eq(jobPostings.sectorType, "PRIVATE"),
        or(
          isNull(jobPostings.extractedSkills),
          ne(jobPostings.skillsPromptVersion, SKILLS_PROMPT_VERSION),
        ),
        sql`trim(coalesce(${jobPostings.descriptionText}, '')) != ''`,
      ),
    );
  let queued = 0;
  for (const { id } of jobs) {
    const added = await enqueue(
      db,
      { type: SKILL_EXTRACT, payload: { jobId: id }, dedupeKey: dedupeKey(id) },
      now,
    );
    if (added) queued++;
  }
  const [person] = await db.select({ read: profile.suggestedSkills }).from(profile);
  if (person && person.read == null && (await resumeSkillSource(db)) !== "") {
    if (await enqueue(db, { type: RESUME_PARSE, payload: {}, dedupeKey: RESUME_PARSE }, now)) {
      queued++;
    }
  }
  return queued;
}
