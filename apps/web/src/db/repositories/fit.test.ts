import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FIT_VERSION } from "../../ai/fit";
import { applications, profile, tasks } from "../schema";
import { createTestDb } from "../testing";
import { jobInputSchema, profileInputSchema } from "../validation";
import { saveAiOverrides } from "./ai-config";
import { reconcileEmbeddings, requestEmbedding, retryJobFit, storeEmbedding } from "./embeddings";
import {
  clearAllFit,
  FIT_SCORE,
  getJobFitStatus,
  isProfileThin,
  isWorkingOnJob,
  requestFitScore,
  scoreAllJobs,
} from "./fit";
import { createJob, listJobs } from "./jobs";
import { saveProfile } from "./profile";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const MODEL = "nomic-embed-text";
const unit = (cosineWithE0: number) => {
  const v = new Array<number>(768).fill(0);
  v[0] = cosineWithE0;
  v[1] = Math.sqrt(1 - cosineWithE0 ** 2);
  return v;
};
const e0 = unit(1);

const addJob = async (patch: Record<string, unknown> = {}) =>
  (
    await createJob(
      t.db,
      jobInputSchema.parse({
        sector_type: "PRIVATE",
        organization: "Acme",
        title: "Engineer",
        description_text: "Build services.",
        ...patch,
      }),
    )
  ).jobId;
const setProfile = async () => {
  await saveProfile(
    t.db,
    profileInputSchema.parse({
      demographics: { dob: "1992-03-04", category: "cat:sc", domicile_region: "reg:kerala" },
      professional: { years_of_experience: 5, skills: ["Go"] },
    }),
  );
  await storeEmbedding(t.db, { kind: "profile" }, e0, MODEL);
};
const embedJob = (id: string, cosine: number, model = MODEL) =>
  storeEmbedding(t.db, { kind: "job", id }, unit(cosine), model);
const row = async (jobId: string) =>
  (await t.db.select().from(applications).where(eq(applications.jobId, jobId)))[0];
const fitTasks = async () => (await t.db.select().from(tasks)).filter((r) => r.type === FIT_SCORE);

describe("scoreAllJobs", () => {
  it("scores each private job from its vector and records where the score came from", async () => {
    await setProfile();
    const best = await addJob();
    const middle = await addJob({ title: "Other" });
    await embedJob(best, 1);
    await embedJob(middle, 0.725);

    expect(await scoreAllJobs(t.db, 1234)).toBe(2);
    expect(await row(best)).toMatchObject({
      fitScore: 100,
      fitProvider: "local",
      fitModel: MODEL,
      fitPromptVersion: FIT_VERSION,
      fitGeneratedAt: 1234,
    });
    expect((await row(middle))?.fitScore).toBe(50);
  });

  it("scores each job on its own, so another job never changes it", async () => {
    await setProfile();
    const first = await addJob();
    await embedJob(first, 0.6);
    await scoreAllJobs(t.db);
    const before = (await row(first))?.fitScore;

    const second = await addJob({ title: "Another" });
    await embedJob(second, 0.9);
    await scoreAllJobs(t.db);
    expect((await row(first))?.fitScore).toBe(before);
  });

  it("never compares vectors from different models", async () => {
    await setProfile();
    const id = await addJob();
    await embedJob(id, 1, "some-other-model");
    expect(await scoreAllJobs(t.db)).toBe(0);
    expect((await row(id))?.fitScore).toBeNull();
  });

  it("does nothing without a profile vector, and skips jobs with no vector", async () => {
    const id = await addJob();
    await embedJob(id, 1);
    expect(await scoreAllJobs(t.db)).toBe(0);

    await setProfile();
    const bare = await addJob({ title: "No vector yet" });
    await scoreAllJobs(t.db);
    expect((await row(bare))?.fitScore).toBeNull();
    expect((await row(id))?.fitScore).toBe(100);
  });

  it("never scores a government job, and does not touch updated_at", async () => {
    await setProfile();
    const gov = await addJob({ sector_type: "GOVERNMENT" });
    const id = await addJob();
    await embedJob(id, 1);
    const updatedAt = (await row(id))?.updatedAt;
    await scoreAllJobs(t.db);
    expect((await row(gov))?.fitScore).toBeNull();
    expect((await row(id))?.updatedAt).toBe(updatedAt);
  });
});

describe("when a score no longer fits", () => {
  const scored = async () => {
    await setProfile();
    const id = await addJob();
    await embedJob(id, 0.9);
    await scoreAllJobs(t.db);
    return id;
  };

  it("is cleared with a job whose text changed", async () => {
    const id = await scored();
    await requestEmbedding(t.db, { kind: "job", id });
    expect(await row(id)).toMatchObject({
      fitScore: null,
      fitProvider: null,
      fitModel: null,
      fitPromptVersion: null,
      fitGeneratedAt: null,
    });
  });

  it("is cleared for every job when the profile text changed", async () => {
    const id = await scored();
    await requestEmbedding(t.db, { kind: "profile" });
    expect((await row(id))?.fitScore).toBeNull();
  });

  it("clearAllFit leaves nothing behind", async () => {
    const id = await scored();
    await clearAllFit(t.db);
    expect((await row(id))?.fitScore).toBeNull();
  });
});

describe("queueing a re-score", () => {
  it("queues nothing while AI is off", async () => {
    expect(await requestFitScore(t.db)).toBe(false);
    expect(await reconcileEmbeddings(t.db)).toBe(0);
    expect(await fitTasks()).toHaveLength(0);
  });

  it("queues one task however many times it is asked", async () => {
    await saveAiOverrides(t.db, { mode: "ollama" });
    expect(await requestFitScore(t.db)).toBe(true);
    expect(await requestFitScore(t.db)).toBe(false);
    expect(await fitTasks()).toHaveLength(1);
  });

  it("is queued by a start or settings change on every provider, as it needs none", async () => {
    await saveAiOverrides(t.db, { mode: "byok" });
    await reconcileEmbeddings(t.db);
    expect(await fitTasks()).toHaveLength(1);
  });
});

describe("what a job's page shows", () => {
  const on = () => saveAiOverrides(t.db, { mode: "ollama" });
  const status = async (id: string) => getJobFitStatus(t.db, id);
  const failTask = async (type: string, payload: unknown, error = "refused") =>
    t.db.insert(tasks).values({ type, payload, status: "failed", lastError: error, runAfter: 0 });

  it("has nothing for a government job or a job that is gone", async () => {
    const gov = await addJob({ sector_type: "GOVERNMENT" });
    expect(await status(gov)).toBeUndefined();
    expect(await status("nope")).toBeUndefined();
  });

  it("says what is missing: a description, then a profile", async () => {
    await on();
    const bare = await addJob({ description_text: undefined });
    expect((await status(bare))?.state).toBe("no_description");
    const id = await addJob();
    expect((await status(id))?.state).toBe("no_profile");
  });

  it("shows the score with where it came from, and a thin profile warning without a resume", async () => {
    await on();
    await setProfile();
    const id = await addJob();
    await embedJob(id, 0.725);
    await scoreAllJobs(t.db);
    expect(await status(id)).toMatchObject({
      state: "scored",
      score: 50,
      model: MODEL,
      calibrated: true,
      stale: false,
      thinProfile: true,
    });
    await t.db.update(profile).set({ resumeCorpusText: "Ten years of Go and SQL." });
    expect((await status(id))?.thinProfile).toBe(false);
  });

  it("marks a score stale after a formula change or a change of the profile's model, and not calibrated for an unmeasured model", async () => {
    await on();
    await setProfile();
    const id = await addJob();
    await embedJob(id, 0.9);
    await scoreAllJobs(t.db);

    await t.db.update(applications).set({ fitPromptVersion: "fit-0" });
    expect((await status(id))?.stale).toBe(true);
    await scoreAllJobs(t.db);
    expect((await status(id))?.stale).toBe(false);

    await t.db.update(profile).set({ embeddingModel: "embeddinggemma" });
    expect((await status(id))?.stale).toBe(true);
    await t.db.update(applications).set({ fitModel: "embeddinggemma" });
    expect(await status(id)).toMatchObject({ stale: false, calibrated: false });
  });

  it("is queued while an embedding is waiting, with the reason", async () => {
    await on();
    await setProfile();
    const id = await addJob(); // queues embed_job
    await t.db
      .update(tasks)
      .set({ lastError: "No answer from the provider." })
      .where(eq(tasks.type, "embed_job"));
    expect(await status(id)).toMatchObject({
      state: "queued",
      reason: "No answer from the provider.",
    });
  });

  it("fails only while the vector it was meant to make is missing", async () => {
    await on();
    await setProfile();
    const id = await addJob();
    await t.db.delete(tasks);
    await failTask("embed_job", { jobId: id });
    expect(await status(id)).toMatchObject({ state: "failed", reason: "refused" });

    await embedJob(id, 0.9); // the vector now exists: the old failure no longer matters
    expect((await status(id))?.state).toBe("not_scored");
  });

  it("is a failure of the profile's embedding too", async () => {
    await on();
    await setProfile();
    const id = await addJob();
    await embedJob(id, 0.9);
    await t.db.delete(tasks);
    await t.db.update(profile).set({ embedding: null, embeddingModel: null });
    await failTask("embed_profile", {}, "wrong size");
    expect(await status(id)).toMatchObject({ state: "failed", reason: "wrong size" });
  });

  it("Try again queues this job's and the profile's vectors and a re-score, and no other job's", async () => {
    await on();
    await t.db.insert(profile).values({ id: 1 }).onConflictDoNothing();
    await setProfile();
    await t.db.update(profile).set({ embedding: null, embeddingModel: null });
    const mine = await addJob();
    const other = await addJob({ title: "Other" });
    await t.db.delete(tasks);
    await retryJobFit(t.db, mine);
    const queued = (await t.db.select().from(tasks)).map(
      (row) => `${row.type}:${JSON.stringify(row.payload)}`,
    );
    expect(queued.sort()).toEqual(
      [`embed_job:{"jobId":"${mine}"}`, "embed_profile:{}", "fit_score:{}"].sort(),
    );
    expect(queued.join()).not.toContain(other);
  });

  it("Try again does nothing with AI off", async () => {
    const id = await addJob();
    await retryJobFit(t.db, id);
    expect(await t.db.select().from(tasks)).toHaveLength(0);
  });
});

describe("whether the worker is working on a job", () => {
  const NOW = 10_000;
  const live = async () => true;
  const working = (jobId: string, alive = live) => isWorkingOnJob(t.db, jobId, { now: NOW, alive });
  const addTask = (
    type: string,
    payload: unknown,
    status: "queued" | "running" | "done" | "failed",
    runAfter = NOW,
  ) => t.db.insert(tasks).values({ type, payload, status, runAfter });

  it("is working while one of this job's tasks is running or queued and due", async () => {
    const id = await addJob();
    expect(await working(id)).toBe(false);
    await addTask("embed_job", { jobId: id }, "running");
    expect(await working(id)).toBe(true);

    const other = await addJob();
    await addTask("skill_extract", { jobId: other }, "queued");
    expect(await working(other)).toBe(true);
  });

  it("counts the profile's embedding and the re-score, which change every job's fit", async () => {
    const id = await addJob();
    await addTask("embed_profile", {}, "queued");
    expect(await working(id)).toBe(true);
    await t.db.delete(tasks);
    await addTask(FIT_SCORE, {}, "running");
    expect(await working(id)).toBe(true);
  });

  it("is not working on a task put off until later, finished, failed, or for another job", async () => {
    const id = await addJob();
    const other = await addJob();
    await addTask("embed_job", { jobId: id }, "queued", NOW + 1);
    await addTask("skill_extract", { jobId: id }, "done");
    await addTask("embed_profile", {}, "failed");
    await addTask("embed_job", { jobId: other }, "running");
    await addTask("recompute_eligibility", {}, "running");
    expect(await working(id)).toBe(false);
  });

  it("is not working without a live worker, even with a task due", async () => {
    const id = await addJob();
    await addTask("embed_job", { jobId: id }, "running");
    expect(await working(id, async () => false)).toBe(false);
  });
});

describe("the profile", () => {
  it("is thin until it has resume text", async () => {
    await setProfile();
    expect(await isProfileThin(t.db)).toBe(true);
    await t.db.update(profile).set({ resumeCorpusText: "  " });
    expect(await isProfileThin(t.db)).toBe(true);
    await t.db.update(profile).set({ resumeCorpusText: "Go developer" });
    expect(await isProfileThin(t.db)).toBe(false);
  });
});

describe("the jobs list", () => {
  it("shows no score while AI is off, and flags a stale one while it is on", async () => {
    await setProfile();
    const id = await addJob();
    await embedJob(id, 1);
    await scoreAllJobs(t.db);
    expect((await listJobs(t.db, "PRIVATE"))[0]).toMatchObject({ fitScore: null, fitStale: false });

    await saveAiOverrides(t.db, { mode: "ollama" });
    expect((await listJobs(t.db, "PRIVATE"))[0]).toMatchObject({ fitScore: 100, fitStale: false });

    await t.db.update(applications).set({ fitPromptVersion: "fit-0" });
    expect((await listJobs(t.db, "PRIVATE"))[0]).toMatchObject({ fitScore: 100, fitStale: true });
  });
});
