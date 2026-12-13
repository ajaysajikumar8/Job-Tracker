import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobPostings, profile, tasks } from "../schema";
import { createTestDb } from "../testing";
import { jobInputSchema, profileInputSchema, stageChangeInputSchema } from "../validation";
import { saveAiOverrides } from "./ai-config";
import { changeStage } from "./applications";
import {
  confirmReembed,
  dropOutdatedVectors,
  EMBEDDING_PAUSED,
  EMBEDDING_PIN,
  embeddingSource,
  embedMissing,
  getEmbeddingStatus,
  getPause,
  getPin,
  pauseEmbedding,
  reconcileEmbeddings,
  requestEmbedding,
  resolveEmbeddingModel,
  retryEmbedding,
  setPin,
  storeEmbedding,
} from "./embeddings";
import { createJob, repostJob, updateJob } from "./jobs";
import { saveProfile } from "./profile";
import { removeResume, saveResume, setResumeText } from "./resume";
import { getSetting } from "./settings";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const vec = (seed = 1) => Array.from({ length: 768 }, (_, i) => Math.sin(i * seed));
const mode = (m: "none" | "ollama" | "byok", embedding_model?: string) =>
  saveAiOverrides(t.db, { mode: m, ...(embedding_model ? { embedding_model } : {}) });

const job = (patch: Record<string, unknown> = {}) =>
  jobInputSchema.parse({
    sector_type: "PRIVATE",
    organization: "Acme",
    title: "Engineer",
    description_text: "Build and run services.",
    ...patch,
  });
const embedTasks = async () =>
  (await t.db.select().from(tasks)).filter((row) => row.type.startsWith("embed_"));
const queuedTypes = async () => (await embedTasks()).map((row) => row.type).sort();
const addJob = async (patch: Record<string, unknown> = {}) =>
  (await createJob(t.db, job(patch))).jobId;
const embedJobRow = async (id: string, model = "nomic-embed-text", seed = 1) =>
  storeEmbedding(t.db, { kind: "job", id }, vec(seed), model);
const jobRow = async (id: string) =>
  (await t.db.select().from(jobPostings).where(eq(jobPostings.id, id)))[0];
const profileData = (skills = ["Go"]) =>
  profileInputSchema.parse({
    demographics: { dob: "1992-03-04", category: "cat:sc", domicile_region: "reg:kerala" },
    professional: { years_of_experience: 5, skills },
  });

describe("when a row needs a new embedding", () => {
  it("queues nothing, ever, while AI is off, but still drops a vector that no longer fits", async () => {
    const id = await addJob(); // mode none by default
    await saveProfile(t.db, profileData());
    await embedJobRow(id);
    await updateJob(t.db, id, job({ description_text: "Something else entirely." }));
    await saveResume(t.db, { mime: "application/pdf", content: Buffer.from("pdf") });
    await removeResume(t.db);
    await setResumeText(t.db, "no-such-file", "text");
    expect(await embedTasks()).toEqual([]);
    expect((await jobRow(id))?.embedding).toBeNull();
  });

  it("queues a private job when it is saved, with a task of its own", async () => {
    await mode("ollama");
    const id = await addJob();
    expect(await embedTasks()).toMatchObject([
      { type: "embed_job", status: "queued", payload: { jobId: id }, dedupeKey: `embed_job:${id}` },
    ]);
  });

  it("queues nothing for a government job, or a job with nothing to describe it", async () => {
    await mode("ollama");
    await addJob({ sector_type: "GOVERNMENT" });
    await addJob({ description_text: undefined });
    expect(await embedTasks()).toEqual([]);
  });

  it("does not queue the same row twice", async () => {
    await mode("ollama");
    const id = await addJob();
    expect(await requestEmbedding(t.db, { kind: "job", id })).toBe(false);
    expect(await embedTasks()).toHaveLength(1);
  });

  it("re-embeds a job when what describes it changes, and not when something else does", async () => {
    await mode("ollama");
    const id = await addJob();
    await t.db.delete(tasks);
    await embedJobRow(id);

    await updateJob(t.db, id, job({ vacancies: 3, deadline_on: "2030-01-01" }));
    expect(await embedTasks()).toEqual([]);
    expect((await jobRow(id))?.embedding).not.toBeNull();

    await updateJob(t.db, id, job({ title: "Staff Engineer" }));
    expect(await queuedTypes()).toEqual(["embed_job"]);
    const row = await jobRow(id);
    expect(row?.embedding).toBeNull();
    expect(row?.embeddingModel).toBeNull();
  });

  it("queues a re-posted job", async () => {
    await mode("ollama");
    const { jobId, applicationId } = await createJob(t.db, job());
    await changeStage(
      t.db,
      applicationId,
      stageChangeInputSchema.parse({ to: "REJECTED", rejection_reason: "rejected" }),
    );
    await t.db.delete(tasks);
    const again = await repostJob(t.db, jobId);
    expect(again.ok).toBe(true);
    expect(await queuedTypes()).toEqual(["embed_job"]);
  });

  it("re-embeds the profile only when its text changes", async () => {
    await mode("ollama");
    await saveProfile(t.db, profileData(["Go"]));
    expect(await queuedTypes()).toEqual(["embed_profile"]);
    await t.db.delete(tasks);

    await saveProfile(t.db, profileData(["Go"])); // the same again
    expect(await embedTasks()).toEqual([]);
    await saveProfile(t.db, profileData(["Go", "SQL"]));
    expect(await queuedTypes()).toEqual(["embed_profile"]);
  });

  it("re-embeds the profile when the resume text arrives, and when the resume is removed", async () => {
    await mode("ollama");
    await saveProfile(t.db, profileData());
    await saveResume(t.db, { mime: "application/pdf", content: Buffer.from("pdf") });
    const [row] = await t.db.select({ id: profile.resumeFileId }).from(profile);
    await t.db.delete(tasks);

    await setResumeText(t.db, row?.id as string, "Ten years of Go services");
    expect(await queuedTypes()).toEqual(["embed_profile"]);
    await t.db.delete(tasks);
    await removeResume(t.db);
    expect(await queuedTypes()).toEqual(["embed_profile"]);
  });

  it("leaves updated_at alone when a vector is stored or dropped", async () => {
    await mode("ollama");
    const id = await addJob();
    const before = (await jobRow(id))?.updatedAt;
    await embedJobRow(id);
    expect((await jobRow(id))?.updatedAt).toBe(before);
    await requestEmbedding(t.db, { kind: "job", id });
    expect((await jobRow(id))?.updatedAt).toBe(before);
  });
});

describe("storing a vector", () => {
  it("refuses a vector of the wrong size, and stores nothing", async () => {
    const id = await addJob();
    await expect(
      storeEmbedding(t.db, { kind: "job", id }, vec().slice(0, 100), "m"),
    ).rejects.toThrow("wrong size");
    expect((await jobRow(id))?.embedding).toBeNull();
  });

  it("stores a profile vector with its model", async () => {
    await saveProfile(t.db, profileData());
    await storeEmbedding(t.db, { kind: "profile" }, vec(), "m1");
    const [row] = await t.db.select().from(profile);
    expect(row?.embeddingModel).toBe("m1");
    expect(row?.embedding).toHaveLength(768);
  });
});

describe("what gets embedded", () => {
  it("is empty for a missing row, a government job and an empty profile", async () => {
    const gov = await addJob({ sector_type: "GOVERNMENT" });
    expect(await embeddingSource(t.db, { kind: "job", id: gov })).toBe("");
    expect(await embeddingSource(t.db, { kind: "job", id: "nope" })).toBe("");
    expect(await embeddingSource(t.db, { kind: "profile" })).toBe("");
  });

  it("is the job's title, organisation and description, or the profile's skills and experience", async () => {
    const id = await addJob();
    expect(await embeddingSource(t.db, { kind: "job", id })).toBe(
      "Engineer at Acme\n\nBuild and run services.",
    );
    await saveProfile(t.db, profileData(["Go"]));
    expect(await embeddingSource(t.db, { kind: "profile" })).toBe(
      "Skills: Go\nExperience: 5 years",
    );
  });
});

describe("the pinned model", () => {
  it("follows the configuration while nothing is pinned", async () => {
    expect(await resolveEmbeddingModel(t.db, "nomic-embed-text")).toEqual({
      model: "nomic-embed-text",
      mismatch: false,
    });
    expect(await getPin(t.db)).toBeNull();
  });

  it("stays on the pinned model while vectors exist and the configuration has moved on", async () => {
    const id = await addJob();
    await setPin(t.db, "old-model");
    await embedJobRow(id, "old-model");
    expect(await resolveEmbeddingModel(t.db, "new-model")).toEqual({
      model: "old-model",
      mismatch: true,
    });
    expect(await getPin(t.db)).toEqual({ model: "old-model", dimensions: 768 });
  });

  it("follows the configuration, silently, when there is no vector to protect", async () => {
    await setPin(t.db, "old-model");
    expect(await resolveEmbeddingModel(t.db, "new-model")).toEqual({
      model: "new-model",
      mismatch: false,
    });
    expect((await getPin(t.db))?.model).toBe("new-model");
  });

  it("counts a profile vector as a vector too", async () => {
    await saveProfile(t.db, profileData());
    await setPin(t.db, "old-model");
    await storeEmbedding(t.db, { kind: "profile" }, vec(), "old-model");
    expect((await resolveEmbeddingModel(t.db, "new-model")).mismatch).toBe(true);
  });

  it("ignores a pin that is not valid", async () => {
    await t.db.insert((await import("../schema")).settings).values({
      key: EMBEDDING_PIN,
      value: { model: "m", dimensions: 1024 },
    });
    expect(await getPin(t.db)).toBeNull();
  });
});

describe("reconciling after a start, a restore or a settings change", () => {
  const fill = async () => {
    const a = await addJob({ title: "A" });
    const b = await addJob({ title: "B" });
    await saveProfile(t.db, profileData());
    return { a, b };
  };

  it("queues what is missing on Ollama, once", async () => {
    await fill();
    await mode("ollama");
    expect(await reconcileEmbeddings(t.db)).toBe(3);
    expect(await queuedTypes()).toEqual(["embed_job", "embed_job", "embed_profile"]);
    expect(await reconcileEmbeddings(t.db)).toBe(0); // already queued
  });

  it("queues nothing when AI is off, so switching it on is the only thing that starts work", async () => {
    await fill();
    expect(await reconcileEmbeddings(t.db)).toBe(0);
    expect(await embedTasks()).toEqual([]);
  });

  it("does not spend the user's money without asking: nothing on a cloud provider", async () => {
    await fill();
    await mode("byok");
    expect(await reconcileEmbeddings(t.db)).toBe(0);
    expect(await embedTasks()).toEqual([]);
    expect((await getEmbeddingStatus(t.db)).state).toBe("needs_backfill");
  });

  it("queues them once the user says yes on a cloud provider", async () => {
    await fill();
    await mode("byok");
    expect(await embedMissing(t.db)).toBe(3);
    expect((await getEmbeddingStatus(t.db)).state).toBe("ready"); // nothing left to ask about
  });

  it("embeds nothing on request while AI is off", async () => {
    await fill();
    expect(await embedMissing(t.db)).toBe(0);
    expect(await confirmReembed(t.db)).toBe(0);
  });

  it("waits for the user when the model has changed", async () => {
    const { a } = await fill();
    await setPin(t.db, "old-model");
    await embedJobRow(a, "old-model");
    await mode("ollama", "new-model");
    expect(await reconcileEmbeddings(t.db)).toBe(0);
  });

  it("queues only what has no vector from the model in use", async () => {
    const { a, b } = await fill();
    await mode("ollama");
    await embedJobRow(a, "nomic-embed-text");
    await embedJobRow(b, "some-other-model");
    expect(await reconcileEmbeddings(t.db)).toBe(2); // b (wrong model) and the profile
  });

  it("restores into a clean slate: vectors are not in a backup, so everything is queued on Ollama", async () => {
    const { a } = await fill();
    await setPin(t.db, "nomic-embed-text"); // the pin travels in a backup, the vectors do not
    await mode("ollama");
    expect(await getEmbeddingStatus(t.db).then((s) => s.jobs.embedded)).toBe(0);
    expect(await reconcileEmbeddings(t.db)).toBe(3);
    expect(a).toBeTruthy();
  });
});

describe("changing the model", () => {
  it("is guarded: nothing is re-embedded until the user confirms", async () => {
    const id = await addJob();
    await mode("ollama");
    await setPin(t.db, "old-model");
    await embedJobRow(id, "old-model");
    await saveAiOverrides(t.db, { embedding_model: "new-model" });
    expect(await reconcileEmbeddings(t.db)).toBe(0);
    expect(await getEmbeddingStatus(t.db)).toMatchObject({ state: "mismatch", mismatch: true });
    expect(await embedTasks()).toEqual([]);
  });

  it("moves the pin, queues every row again and keeps the old vectors until each is replaced", async () => {
    const id = await addJob();
    await saveProfile(t.db, profileData());
    await mode("ollama");
    await setPin(t.db, "old-model");
    await embedJobRow(id, "old-model");
    await pauseEmbedding(t.db, "old-model");
    await saveAiOverrides(t.db, { embedding_model: "new-model" });

    expect(await confirmReembed(t.db)).toBe(2);
    expect((await getPin(t.db))?.model).toBe("new-model");
    expect(await getPause(t.db)).toBeNull();
    const row = await jobRow(id);
    expect(row?.embeddingModel).toBe("old-model"); // still there, and skipped as it is another model's
    const status = await getEmbeddingStatus(t.db);
    expect(status).toMatchObject({ state: "ready", jobs: { total: 1, embedded: 0 }, queued: 2 });
  });
});

describe("asking for work to start", () => {
  const waitLongAgo = async () => {
    const [waiting] = await embedTasks();
    await t.db
      .update(tasks)
      .set({
        runAfter: 9_000_000_000_000,
        lastError: "No AI provider serves the configured model.",
      })
      .where(eq(tasks.id, waiting?.id as string));
  };

  it("runs a task that was told to wait, now, and drops its stale reason, whichever button was pressed", async () => {
    for (const press of [embedMissing, confirmReembed, retryEmbedding]) {
      await t.db.delete(tasks);
      await mode("ollama");
      await addJob({ title: `job ${press.name}` });
      await waitLongAgo();
      await press(t.db, 1234);
      const rows = await embedTasks();
      expect(rows.find((r) => r.type === "embed_job")).toMatchObject({
        runAfter: 1234,
        lastError: null,
      });
    }
  });

  it("leaves waiting tasks alone when the queue is only being kept in line automatically", async () => {
    await mode("ollama");
    await addJob();
    await waitLongAgo();
    await reconcileEmbeddings(t.db, 1234);
    expect((await embedTasks())[0]?.runAfter).toBe(9_000_000_000_000);
  });
});

describe("switching between none, Ollama and your own provider", () => {
  it("never re-embeds: the vectors stay valid while the model stays the same", async () => {
    const id = await addJob();
    await saveProfile(t.db, profileData());
    await mode("ollama");
    await embedJobRow(id);
    await storeEmbedding(t.db, { kind: "profile" }, vec(2), "nomic-embed-text");
    await setPin(t.db, "nomic-embed-text");

    for (const next of ["byok", "none", "ollama", "none", "byok"] as const) {
      await mode(next);
      expect(await reconcileEmbeddings(t.db)).toBe(0);
      expect(await embedMissing(t.db)).toBe(0);
      const status = await getEmbeddingStatus(t.db);
      expect(status.state).toBe(next === "none" ? "off" : "ready");
      expect(status).toMatchObject({
        jobs: { total: 1, embedded: 1 },
        profile: { embedded: true },
      });
    }
    expect(await embedTasks()).toEqual([]);
    expect((await jobRow(id))?.embedding).toHaveLength(768);
  });
});

describe("the paused state", () => {
  it("shows as paused for the model in use, and not for another", async () => {
    await mode("ollama");
    await addJob();
    await pauseEmbedding(t.db, "nomic-embed-text");
    expect((await getEmbeddingStatus(t.db)).state).toBe("paused");
    await pauseEmbedding(t.db, "some-model-we-no-longer-use");
    expect((await getEmbeddingStatus(t.db)).state).toBe("ready");
  });

  it("still offers the way out when the model was changed while paused", async () => {
    await mode("ollama");
    const id = await addJob();
    await setPin(t.db, "old-model");
    await embedJobRow(id, "old-model");
    await pauseEmbedding(t.db, "old-model");
    await saveAiOverrides(t.db, { embedding_model: "new-model" });
    expect(await getEmbeddingStatus(t.db)).toMatchObject({ state: "paused", mismatch: true });
    await confirmReembed(t.db);
    expect(await getEmbeddingStatus(t.db)).toMatchObject({ state: "ready", mismatch: false });
  });

  it("is never part of a backup, and Try again clears it and lets waiting tasks run now", async () => {
    await mode("ollama");
    await addJob();
    await pauseEmbedding(t.db, "nomic-embed-text");
    const [waiting] = await embedTasks();
    await t.db
      .update(tasks)
      .set({ runAfter: Date.now() + 3_600_000 })
      .where(eq(tasks.id, waiting?.id as string));

    await retryEmbedding(t.db, 5000);
    expect(await getPause(t.db)).toBeNull();
    expect(await getSetting(t.db, EMBEDDING_PAUSED)).toBeUndefined();
    expect((await embedTasks())[0]?.runAfter).toBe(5000);
  });

  it("ignores a stored pause that is not valid", async () => {
    await t.db
      .insert((await import("../schema")).settings)
      .values({ key: EMBEDDING_PAUSED, value: "yes" });
    expect(await getPause(t.db)).toBeNull();
  });
});

describe("the status shown in Settings", () => {
  it("counts jobs and the profile, and says why a task is waiting", async () => {
    await mode("ollama");
    const a = await addJob({ title: "A" });
    await addJob({ title: "B" });
    await addJob({ title: "No text", description_text: undefined }); // not counted
    await addJob({ sector_type: "GOVERNMENT" }); // not counted
    await saveProfile(t.db, profileData());
    await embedJobRow(a);

    const [task] = await embedTasks();
    await t.db
      .update(tasks)
      .set({ lastError: "No AI provider could be reached." })
      .where(eq(tasks.id, task?.id as string));
    const status = await getEmbeddingStatus(t.db);
    expect(status).toMatchObject({
      state: "ready",
      configuredModel: "nomic-embed-text",
      jobs: { total: 2, embedded: 1 },
      profile: { eligible: true, embedded: false },
      queued: 3, // job A's task is still queued: its vector was stored by hand
      missing: 2,
      waitingReason: "No AI provider could be reached.",
    });
  });

  it("reports tasks that gave up for good, with the latest reason", async () => {
    await mode("ollama");
    await addJob({ title: "A" });
    await addJob({ title: "B" });
    const [first, second] = await embedTasks();
    await t.db
      .update(tasks)
      .set({
        status: "failed",
        lastError: "The provider returned vectors of the wrong size.",
        updatedAt: 2,
      })
      .where(eq(tasks.id, first?.id as string));
    await t.db
      .update(tasks)
      .set({ status: "failed", lastError: "The provider refused the request.", updatedAt: 3 })
      .where(eq(tasks.id, second?.id as string));
    expect(await getEmbeddingStatus(t.db)).toMatchObject({
      failed: 2,
      lastFailure: "The provider refused the request.",
      queued: 0,
      missing: 2,
    });
    expect(await embedMissing(t.db)).toBe(2); // Try again queues them afresh
  });

  it("is off when AI is off, with nothing to report as waiting", async () => {
    await addJob();
    expect(await getEmbeddingStatus(t.db)).toMatchObject({
      state: "off",
      queued: 0,
      waitingReason: null,
      profile: { eligible: false, embedded: false },
    });
  });
});

describe("dropOutdatedVectors", () => {
  it("clears vectors from an older text recipe once, so they are queued again", async () => {
    await mode("ollama");
    const { jobId } = await createJob(t.db, job());
    await storeEmbedding(t.db, { kind: "job", id: jobId }, vec(), "nomic-embed-text");
    await t.db.update(tasks).set({ status: "done" });

    expect(await dropOutdatedVectors(t.db)).toBe(true);
    expect((await t.db.select().from(jobPostings))[0]?.embedding).toBeNull();
    expect(await reconcileEmbeddings(t.db)).toBe(1);

    await storeEmbedding(t.db, { kind: "job", id: jobId }, vec(), "nomic-embed-text");
    expect(await dropOutdatedVectors(t.db)).toBe(false);
    expect((await t.db.select().from(jobPostings))[0]?.embedding).not.toBeNull();
  });
});
