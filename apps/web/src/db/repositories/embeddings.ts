import { and, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_RECIPE_VERSION,
  jobEmbeddingText,
  profileEmbeddingText,
} from "../../ai/embedding-text";
import { jobPostings, profile, settings, tasks } from "../schema";
import { getAiConfig } from "./ai-config";
import type { Executor } from "./executor";
import { clearAllFit, clearJobFit, requestFitScore } from "./fit";
import { getSetting, setSetting } from "./settings";
import { queueMissingSkills } from "./skills";
import { enqueue } from "./tasks";

// Embeddings (ADR 0005). A vector is only comparable with vectors from the same model, so the model
// and size are pinned in settings when the first vector is written, and every row stores its own.

export const EMBED_JOB = "embed_job";
export const EMBED_PROFILE = "embed_profile";
export const EMBEDDING_PIN = "embedding_pin";
export const EMBEDDING_PAUSED = "embedding_paused";
export const EMBEDDING_RECIPE = "embedding_recipe";

const pinSchema = z.strictObject({
  model: z.string().min(1),
  dimensions: z.literal(EMBEDDING_DIMENSIONS),
});
const pauseSchema = z.strictObject({ model: z.string().min(1), at: z.number() });
export type EmbeddingPin = z.infer<typeof pinSchema>;

export type EmbedTarget = { kind: "job"; id: string } | { kind: "profile" };

export const taskTypeFor = (target: EmbedTarget) =>
  target.kind === "job" ? EMBED_JOB : EMBED_PROFILE;
export const payloadFor = (target: EmbedTarget) =>
  target.kind === "job" ? { jobId: target.id } : {};
const dedupeKeyFor = (target: EmbedTarget) =>
  target.kind === "job" ? `${EMBED_JOB}:${target.id}` : EMBED_PROFILE;

export async function getPin(db: Executor): Promise<EmbeddingPin | null> {
  const parsed = pinSchema.safeParse(await getSetting(db, EMBEDDING_PIN));
  return parsed.success ? parsed.data : null;
}

export const setPin = (db: Executor, model: string, now = Date.now()) =>
  setSetting(db, EMBEDDING_PIN, { model, dimensions: EMBEDDING_DIMENSIONS }, now);

/** Set when no provider serves the model. Install-specific: a restore never brings it along. */
export async function getPause(db: Executor) {
  const parsed = pauseSchema.safeParse(await getSetting(db, EMBEDDING_PAUSED));
  return parsed.success ? parsed.data : null;
}

export const pauseEmbedding = (db: Executor, model: string, now = Date.now()) =>
  setSetting(db, EMBEDDING_PAUSED, { model, at: now }, now);

async function clearPause(db: Executor) {
  await db.delete(settings).where(eq(settings.key, EMBEDDING_PAUSED));
}

// ── What gets embedded ─────────────────────────────────────────────────────

/** Private jobs with something to describe them. Government jobs are matched by rules, not vectors. */
const eligibleJob = and(
  eq(jobPostings.sectorType, "PRIVATE"),
  or(
    sql`trim(coalesce(${jobPostings.descriptionText}, '')) <> ''`,
    sql`json_array_length(coalesce(${jobPostings.extractedSkills}, '[]')) > 0`,
  ),
);

async function profileText(db: Executor): Promise<string> {
  const [row] = await db
    .select({ resume: profile.resumeCorpusText, professional: profile.manualProfessionalData })
    .from(profile);
  if (!row) return "";
  const professional = (row.professional ?? {}) as {
    skills?: string[];
    years_of_experience?: number;
  };
  return profileEmbeddingText({
    resumeText: row.resume,
    skills: professional.skills,
    yearsOfExperience: professional.years_of_experience,
  });
}

/** The text to embed for a target, or "" when it is gone, not a private job, or has nothing to say. */
export async function embeddingSource(db: Executor, target: EmbedTarget): Promise<string> {
  if (target.kind === "profile") return profileText(db);
  const [job] = await db
    .select({
      sector: jobPostings.sectorType,
      title: jobPostings.title,
      organization: jobPostings.organization,
      descriptionText: jobPostings.descriptionText,
      extractedSkills: jobPostings.extractedSkills,
    })
    .from(jobPostings)
    .where(eq(jobPostings.id, target.id));
  return job && job.sector === "PRIVATE" ? jobEmbeddingText(job) : "";
}

/** Stores a vector with the model that made it, leaving `updated_at` as it was. */
export async function storeEmbedding(
  db: Executor,
  target: EmbedTarget,
  vector: number[],
  model: string,
): Promise<void> {
  if (vector.length !== EMBEDDING_DIMENSIONS)
    throw new Error("Refusing to store a vector of the wrong size");
  if (target.kind === "profile") {
    await db
      .update(profile)
      .set({ embedding: vector, embeddingModel: model, updatedAt: sql`${profile.updatedAt}` })
      .where(eq(profile.id, 1));
  } else {
    await db
      .update(jobPostings)
      .set({ embedding: vector, embeddingModel: model, updatedAt: sql`${jobPostings.updatedAt}` })
      .where(eq(jobPostings.id, target.id));
  }
}

/**
 * Called when the text a vector was made from may have changed. The old vector is dropped at once,
 * since it no longer describes the row, and a new one is queued when AI is on and there is text.
 */
export async function requestEmbedding(
  db: Executor,
  target: EmbedTarget,
  now = Date.now(),
): Promise<boolean> {
  if (target.kind === "profile") {
    await db
      .update(profile)
      .set({ embedding: null, embeddingModel: null, updatedAt: sql`${profile.updatedAt}` })
      .where(and(eq(profile.id, 1), isNotNull(profile.embedding)));
    await clearAllFit(db);
  } else {
    await db
      .update(jobPostings)
      .set({ embedding: null, embeddingModel: null, updatedAt: sql`${jobPostings.updatedAt}` })
      .where(and(eq(jobPostings.id, target.id), isNotNull(jobPostings.embedding)));
    await clearJobFit(db, target.id);
  }
  if ((await getAiConfig(db)).mode === "none") return false;
  if ((await embeddingSource(db, target)) === "") return false;
  return enqueue(
    db,
    { type: taskTypeFor(target), payload: payloadFor(target), dedupeKey: dedupeKeyFor(target) },
    now,
  );
}

/** Runs `change`, then re-embeds the profile if the text it is described by is different. */
export async function withProfileEmbeddingSync<T>(
  db: Executor,
  change: () => Promise<T>,
): Promise<T> {
  const before = await profileText(db);
  const result = await change();
  if ((await profileText(db)) !== before) await requestEmbedding(db, { kind: "profile" });
  return result;
}

/**
 * Drops vectors made from differently built text, and the scores made from them, once per recipe
 * version. They cannot be compared with new ones. `reconcileEmbeddings` then queues them again.
 */
export async function dropOutdatedVectors(db: Executor, now = Date.now()): Promise<boolean> {
  if ((await getSetting(db, EMBEDDING_RECIPE)) === EMBEDDING_RECIPE_VERSION) return false;
  return db.transaction(async (tx) => {
    const jobs = await tx
      .update(jobPostings)
      .set({ embedding: null, embeddingModel: null, updatedAt: sql`${jobPostings.updatedAt}` })
      .where(isNotNull(jobPostings.embedding))
      .returning({ id: jobPostings.id });
    const people = await tx
      .update(profile)
      .set({ embedding: null, embeddingModel: null, updatedAt: sql`${profile.updatedAt}` })
      .where(isNotNull(profile.embedding))
      .returning({ id: profile.id });
    await clearAllFit(tx);
    await setSetting(tx, EMBEDDING_RECIPE, EMBEDDING_RECIPE_VERSION, now);
    return jobs.length + people.length > 0;
  });
}

// ── The model in use ───────────────────────────────────────────────────────

async function vectorCount(db: Executor): Promise<number> {
  const [jobs] = await db.all<{ n: number }>(
    sql`select count(*) as n from job_postings where embedding is not null`,
  );
  const [people] = await db.all<{ n: number }>(
    sql`select count(*) as n from profile where embedding is not null`,
  );
  return Number(jobs?.n ?? 0) + Number(people?.n ?? 0);
}

/**
 * The model new vectors must be made with. With no vectors stored the pin means nothing, so it
 * simply follows the configuration. With vectors stored it is the pinned model, even if the
 * configuration has moved on: mixing models would make every comparison meaningless.
 */
export async function resolveEmbeddingModel(
  db: Executor,
  configured: string,
): Promise<{ model: string; mismatch: boolean }> {
  const pin = await getPin(db);
  if (!pin || pin.model === configured) return { model: configured, mismatch: false };
  if ((await vectorCount(db)) === 0) {
    await setPin(db, configured);
    return { model: configured, mismatch: false };
  }
  return { model: pin.model, mismatch: true };
}

/** Records the model on first use. */
export async function ensurePin(db: Executor, model: string) {
  if (!(await getPin(db))) await setPin(db, model);
}

/** Rows that have no vector from `model`, as targets. */
async function stale(db: Executor, model: string): Promise<EmbedTarget[]> {
  const jobs = await db
    .select({ id: jobPostings.id })
    .from(jobPostings)
    .where(
      and(
        eligibleJob,
        or(sql`${jobPostings.embedding} is null`, ne(jobPostings.embeddingModel, model)),
      ),
    );
  const [person] = await db
    .select({ embedding: profile.embedding, model: profile.embeddingModel })
    .from(profile);
  const targets: EmbedTarget[] = jobs.map((job) => ({ kind: "job", id: job.id }));
  if (person && (!person.embedding || person.model !== model) && (await profileText(db)) !== "") {
    targets.push({ kind: "profile" });
  }
  return targets;
}

async function queueStale(db: Executor, model: string, now: number): Promise<number> {
  let queued = 0;
  for (const target of await stale(db, model)) {
    const added = await enqueue(
      db,
      { type: taskTypeFor(target), payload: payloadFor(target), dedupeKey: dedupeKeyFor(target) },
      now,
    );
    if (added) queued++;
  }
  return queued;
}

/**
 * Brings the queue in line with the settings, after a start, a restore or a settings change. It
 * queues what is missing on Ollama, which costs nothing. It does nothing when the model has moved
 * on (the user decides) or on a cloud provider (one API call per row, so the user decides).
 */
export async function reconcileEmbeddings(db: Executor, now = Date.now()): Promise<number> {
  const config = await getAiConfig(db);
  // Scoring is local arithmetic, so it is redone on every start and settings change (this also
  // picks up a new formula version) whatever the provider.
  await requestFitScore(db, now);
  if (config.mode !== "ollama") return 0;
  await queueMissingSkills(db, now);
  const { model, mismatch } = await resolveEmbeddingModel(db, config.embeddingModel);
  if (mismatch) return 0;
  return queueStale(db, model, now);
}

/** A person asked for this: tasks that were told to wait run now, and their old reason is dropped. */
async function runWaitingTasksNow(db: Executor, now: number) {
  await db
    .update(tasks)
    .set({ runAfter: now, lastError: null })
    .where(and(eq(tasks.status, "queued"), sql`${tasks.type} in (${EMBED_JOB}, ${EMBED_PROFILE})`));
}

/** "Embed them now": the user agreed to the cost. Queues whatever has no vector from the model in use. */
export async function embedMissing(db: Executor, now = Date.now()): Promise<number> {
  const config = await getAiConfig(db);
  if (config.mode === "none") return 0;
  await queueMissingSkills(db, now);
  const { model } = await resolveEmbeddingModel(db, config.embeddingModel);
  await runWaitingTasksNow(db, now);
  return queueStale(db, model, now);
}

/**
 * The guarded action: moves the pin to the configured model and queues every row again. Old
 * vectors stay until each is replaced, and are skipped meanwhile because their model differs.
 */
export async function confirmReembed(db: Executor, now = Date.now()): Promise<number> {
  const config = await getAiConfig(db);
  if (config.mode === "none") return 0;
  await setPin(db, config.embeddingModel, now);
  await clearPause(db);
  await runWaitingTasksNow(db, now);
  return queueStale(db, config.embeddingModel, now);
}

/** "Try again" after a paused state: forget the pause and let waiting tasks run now. */
export async function retryEmbedding(db: Executor, now = Date.now()): Promise<void> {
  await clearPause(db);
  await db
    .update(tasks)
    .set({ runAfter: now })
    .where(and(eq(tasks.status, "queued"), sql`${tasks.type} in (${EMBED_JOB}, ${EMBED_PROFILE})`));
  await embedMissing(db, now);
}

/**
 * "Try again" on one job's fit: queues the vectors it needs (this job's and the profile's) and
 * lets waiting tasks run now. It is the user's choice, so it also runs on a cloud provider.
 */
export async function retryJobFit(db: Executor, jobId: string, now = Date.now()): Promise<void> {
  const config = await getAiConfig(db);
  if (config.mode === "none") return;
  const { model } = await resolveEmbeddingModel(db, config.embeddingModel);
  await runWaitingTasksNow(db, now);
  for (const target of await stale(db, model)) {
    if (target.kind === "job" && target.id !== jobId) continue;
    await enqueue(
      db,
      { type: taskTypeFor(target), payload: payloadFor(target), dedupeKey: dedupeKeyFor(target) },
      now,
    );
  }
  await requestFitScore(db, now);
}

export async function clearPauseIfSet(db: Executor) {
  if (await getPause(db)) await clearPause(db);
}

// ── What the screen shows ──────────────────────────────────────────────────

export type EmbeddingState = "off" | "ready" | "paused" | "mismatch" | "needs_backfill";

export type EmbeddingStatus = {
  state: EmbeddingState;
  /** The settings name a different model from the stored vectors. True while paused too: re-embedding is the way out. */
  mismatch: boolean;
  /** The model in settings, and the one the stored vectors came from (null before the first). */
  configuredModel: string;
  pinnedModel: string | null;
  jobs: { total: number; embedded: number };
  profile: { eligible: boolean; embedded: boolean };
  /** Tasks waiting in the queue, and why the latest one is waiting, if it is. */
  queued: number;
  waitingReason: string | null;
  /** Tasks that gave up for good (the provider refused, or returned vectors of the wrong size), and the latest reason. */
  failed: number;
  lastFailure: string | null;
  /** Rows without a vector from the model in use. */
  missing: number;
};

export async function getEmbeddingStatus(db: Executor): Promise<EmbeddingStatus> {
  const config = await getAiConfig(db);
  const pin = await getPin(db);
  const { model, mismatch } = await resolveEmbeddingModel(db, config.embeddingModel);

  const [counts] = await db
    .select({
      total: sql<number>`count(*)`,
      embedded: sql<number>`coalesce(sum(case when ${jobPostings.embedding} is not null and ${jobPostings.embeddingModel} = ${model} then 1 else 0 end), 0)`,
    })
    .from(jobPostings)
    .where(eligibleJob);
  const [person] = await db
    .select({ embedding: profile.embedding, model: profile.embeddingModel })
    .from(profile);
  const eligible = (await profileText(db)) !== "";

  const [queue] = await db
    .select({ n: sql<number>`count(*)` })
    .from(tasks)
    .where(and(eq(tasks.status, "queued"), sql`${tasks.type} in (${EMBED_JOB}, ${EMBED_PROFILE})`));
  const [waiting] = await db
    .select({ error: tasks.lastError })
    .from(tasks)
    .where(
      and(
        eq(tasks.status, "queued"),
        sql`${tasks.type} in (${EMBED_JOB}, ${EMBED_PROFILE})`,
        isNotNull(tasks.lastError),
      ),
    )
    .orderBy(sql`${tasks.updatedAt} desc`)
    .limit(1);

  const [gaveUp] = await db
    .select({ n: sql<number>`count(*)` })
    .from(tasks)
    .where(and(eq(tasks.status, "failed"), sql`${tasks.type} in (${EMBED_JOB}, ${EMBED_PROFILE})`));
  const [lastFailed] = await db
    .select({ error: tasks.lastError })
    .from(tasks)
    .where(and(eq(tasks.status, "failed"), sql`${tasks.type} in (${EMBED_JOB}, ${EMBED_PROFILE})`))
    .orderBy(sql`${tasks.updatedAt} desc`)
    .limit(1);

  const jobs = { total: Number(counts?.total ?? 0), embedded: Number(counts?.embedded ?? 0) };
  const embeddedProfile = Boolean(person?.embedding) && person?.model === model;
  const missing = jobs.total - jobs.embedded + (eligible && !embeddedProfile ? 1 : 0);
  const queued = Number(queue?.n ?? 0);
  const pause = await getPause(db);

  let state: EmbeddingState = "ready";
  if (config.mode === "none") state = "off";
  else if (pause?.model === model) state = "paused";
  else if (mismatch) state = "mismatch";
  else if (config.mode === "byok" && missing > queued) state = "needs_backfill";

  return {
    state,
    mismatch: config.mode !== "none" && mismatch,
    configuredModel: config.embeddingModel,
    pinnedModel: pin?.model ?? null,
    jobs,
    profile: { eligible, embedded: embeddedProfile },
    queued,
    waitingReason: waiting?.error ?? null,
    failed: Number(gaveUp?.n ?? 0),
    lastFailure: lastFailed?.error ?? null,
    missing,
  };
}
