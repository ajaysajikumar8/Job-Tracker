import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AIClient, type Provider } from "../ai/client";
import { ProviderError } from "../ai/errors";
import {
  type AiConfig,
  getAiConfig,
  saveAiOverrides,
  setAllowCloudPii,
} from "../db/repositories/ai-config";
import {
  confirmReembed,
  EMBED_JOB,
  getEmbeddingStatus,
  getPause,
  getPin,
  retryEmbedding,
  setPin,
} from "../db/repositories/embeddings";
import { createJob, updateJob } from "../db/repositories/jobs";
import { saveProfile } from "../db/repositories/profile";
import { jobPostings, profile, tasks } from "../db/schema";
import { createTestDb } from "../db/testing";
import { jobInputSchema, profileInputSchema } from "../db/validation";
import { embedHandlers } from "./embed-handlers";
import { DeferTaskError, PermanentTaskError } from "./registry";
import { createRunner } from "./runner";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const vec = (n = 768, seed = 1) => Array.from({ length: n }, (_, i) => Math.sin(i * seed));

/** What a provider does next. The last behaviour repeats. */
type Behaviour = "ok" | "down" | "no_model" | "bad_key" | "wrong_size" | "refused";
function world(initial: Behaviour = "ok") {
  const state = {
    ollama: initial,
    byok: "ok" as Behaviour,
    calls: [] as { who: string; model: string }[],
    onCall: undefined as undefined | (() => Promise<void>),
  };
  const make = (who: "ollama" | "byok"): Provider => ({
    chat: async () => "{}",
    embed: async ({ model, input }) => {
      state.calls.push({ who, model });
      await state.onCall?.();
      const mode = state[who];
      if (mode === "down") throw new ProviderError("transient");
      if (mode === "no_model") throw new ProviderError("model_not_found");
      if (mode === "bad_key") throw new ProviderError("auth");
      if (mode === "refused") throw new ProviderError("bad_request");
      return input.map(() => vec(mode === "wrong_size" ? 512 : 768));
    },
  });
  const providers = { ollama: make("ollama"), byok: make("byok") };
  const handlers = embedHandlers(
    (config: AiConfig) => new AIClient({ config, providers, sleep: async () => {} }),
  );
  return { state, handlers };
}

const ctx = () => ({
  db: t.db,
  signal: new AbortController().signal,
  taskId: "t",
  requestRestart: () => {},
});
const job = (patch: Record<string, unknown> = {}) =>
  jobInputSchema.parse({
    sector_type: "PRIVATE",
    organization: "Acme",
    title: "Engineer",
    description_text: "Build services.",
    ...patch,
  });
const row = async (id: string) =>
  (await t.db.select().from(jobPostings).where(eq(jobPostings.id, id)))[0];
const mode = (m: "none" | "ollama" | "byok", extra: Record<string, string> = {}) =>
  saveAiOverrides(t.db, { mode: m, ...extra });
const withJob = async () => {
  await mode("ollama");
  const { jobId } = await createJob(t.db, job());
  return jobId;
};

describe("embed_job", () => {
  it("embeds a long description in chunks and stores one vector", async () => {
    const { handlers, state } = world();
    await mode("ollama");
    const { jobId } = await createJob(
      t.db,
      job({ description_text: "Build services. ".repeat(700) }),
    );
    await handlers.embed_job?.execute({ jobId }, ctx());
    expect(state.calls).toHaveLength(2);
    expect((await row(jobId))?.embedding).toHaveLength(768);
  });

  it("embeds the job, stores the vector with its model, and pins the model", async () => {
    const { handlers } = world();
    const id = await withJob();
    const updatedAt = (await row(id))?.updatedAt;
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    const saved = await row(id);
    expect(saved?.embedding).toHaveLength(768);
    expect(saved?.embeddingModel).toBe("nomic-embed-text");
    expect(saved?.updatedAt).toBe(updatedAt);
    expect(await getPin(t.db)).toEqual({ model: "nomic-embed-text", dimensions: 768 });
  });

  it("queues one re-score once a vector is stored, and not when nothing was embedded", async () => {
    const { handlers } = world();
    const id = await withJob();
    const fitTasks = async () =>
      (await t.db.select().from(tasks)).filter((row) => row.type === "fit_score");
    await handlers.embed_job?.execute({ jobId: "missing" }, ctx());
    expect(await fitTasks()).toHaveLength(0);
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect(await fitTasks()).toHaveLength(1);
  });

  it("sends the text it was meant to, and nothing else", async () => {
    const seen: string[] = [];
    const id = await withJob();
    const handlers = embedHandlers(
      (config) =>
        new AIClient({
          config,
          providers: {
            ollama: {
              chat: async () => "{}",
              embed: async ({ input }) => {
                seen.push(...input);
                return input.map(() => vec());
              },
            },
            byok: { chat: async () => "{}", embed: async () => [] },
          },
        }),
    );
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect(seen).toEqual(["Engineer at Acme\nBuild services."]);
  });

  it("does nothing when AI was turned off while the task waited, and calls no provider", async () => {
    const { handlers, state } = world();
    const id = await withJob();
    await mode("none");
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect(state.calls).toEqual([]);
    expect((await row(id))?.embedding).toBeNull();
  });

  it("does nothing for a job that is gone, or no longer has anything to describe it", async () => {
    const { handlers, state } = world();
    await mode("ollama");
    await handlers.embed_job?.execute({ jobId: "gone" }, ctx());
    const id = await withJob();
    await updateJob(t.db, id, job({ description_text: undefined }));
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect(state.calls).toEqual([]);
  });

  it("rejects an invalid payload before it reaches the work", async () => {
    const { handlers } = world();
    await expect(handlers.embed_job?.execute({}, ctx())).rejects.toBeInstanceOf(PermanentTaskError);
  });

  it("never writes a vector of the wrong size, and fails the task for good", async () => {
    const { handlers } = world("wrong_size");
    const id = await withJob();
    await expect(handlers.embed_job?.execute({ jobId: id }, ctx())).rejects.toBeInstanceOf(
      PermanentTaskError,
    );
    expect((await row(id))?.embedding).toBeNull();
    expect(await getPin(t.db)).toBeNull();
  });

  it("fails for good when the request itself is refused", async () => {
    const { handlers } = world("refused");
    const id = await withJob();
    await expect(handlers.embed_job?.execute({ jobId: id }, ctx())).rejects.toBeInstanceOf(
      PermanentTaskError,
    );
  });

  it("waits, rather than fails, when the provider is down", async () => {
    const { handlers } = world("down");
    const id = await withJob();
    const error = await handlers.embed_job?.execute({ jobId: id }, ctx()).catch((e) => e);
    expect(error).toBeInstanceOf(DeferTaskError);
    expect(error.delayMs).toBe(60_000);
    expect((await row(id))?.embedding).toBeNull();
  });

  it("waits longer for a rejected key, since only the user can fix that", async () => {
    const { handlers } = world("bad_key");
    const id = await withJob();
    const error = await handlers.embed_job?.execute({ jobId: id }, ctx()).catch((e) => e);
    expect(error).toBeInstanceOf(DeferTaskError);
    expect(error.delayMs).toBe(10 * 60_000);
  });

  it("pauses when the model is gone, and stays paused without calling the provider again", async () => {
    const { handlers, state } = world("no_model");
    const id = await withJob();
    const first = await handlers.embed_job?.execute({ jobId: id }, ctx()).catch((e) => e);
    expect(first).toBeInstanceOf(DeferTaskError);
    expect(await getPause(t.db)).toMatchObject({ model: "nomic-embed-text" });
    expect((await getEmbeddingStatus(t.db)).state).toBe("paused");

    const callsBefore = state.calls.length;
    const second = await handlers.embed_job?.execute({ jobId: id }, ctx()).catch((e) => e);
    expect(second).toBeInstanceOf(DeferTaskError);
    expect(state.calls).toHaveLength(callsBefore);
  });

  it("recovers from a pause once the model is back: Try again, then success clears the state", async () => {
    const { handlers, state } = world("no_model");
    const id = await withJob();
    await handlers.embed_job?.execute({ jobId: id }, ctx()).catch(() => {});
    state.ollama = "ok";
    await retryEmbedding(t.db);
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect((await row(id))?.embedding).toHaveLength(768);
    expect(await getPause(t.db)).toBeNull();
    expect((await getEmbeddingStatus(t.db)).state).toBe("ready");
  });

  it("drops the pause by itself when a later embedding succeeds", async () => {
    const { handlers, state } = world("no_model");
    const id = await withJob();
    await handlers.embed_job?.execute({ jobId: id }, ctx()).catch(() => {});
    state.ollama = "ok";
    await confirmReembed(t.db); // moving the pin clears the pause too
    expect(await getPause(t.db)).toBeNull();
  });

  it("does not store a vector for text that was edited while the provider worked", async () => {
    const { handlers, state } = world();
    const id = await withJob();
    state.onCall = async () => {
      await updateJob(t.db, id, job({ description_text: "A completely different role." }));
    };
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect((await row(id))?.embedding).toBeNull();
    // the edit queued its own task
    const queued = (await t.db.select().from(tasks)).filter(
      (r) => r.type === EMBED_JOB && r.status === "queued",
    );
    expect(queued).toHaveLength(1);
  });

  it("keeps using the pinned model for a new job while the configuration has moved on", async () => {
    const { handlers, state } = world();
    await mode("ollama");
    const first = (await createJob(t.db, job())).jobId;
    await handlers.embed_job?.execute({ jobId: first }, ctx());
    await saveAiOverrides(t.db, { embedding_model: "newer-model" });

    const second = (await createJob(t.db, job({ title: "Another" }))).jobId;
    await handlers.embed_job?.execute({ jobId: second }, ctx());
    expect(state.calls.map((c) => c.model)).toEqual(["nomic-embed-text", "nomic-embed-text"]);
    expect((await row(second))?.embeddingModel).toBe("nomic-embed-text");
  });

  it("uses the new model once the user has confirmed the re-embed", async () => {
    const { handlers, state } = world();
    await mode("ollama");
    const id = (await createJob(t.db, job())).jobId;
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    await saveAiOverrides(t.db, { embedding_model: "newer-model" });
    await confirmReembed(t.db);
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect(state.calls.at(-1)?.model).toBe("newer-model");
    expect((await row(id))?.embeddingModel).toBe("newer-model");
    expect((await getPin(t.db))?.model).toBe("newer-model");
  });

  it("follows the configured model when nothing has been embedded yet, even with an old pin", async () => {
    const { handlers, state } = world();
    await mode("ollama", { embedding_model: "fresh-model" });
    await setPin(t.db, "stale-pin");
    const id = (await createJob(t.db, job())).jobId;
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect(state.calls[0]?.model).toBe("fresh-model");
  });

  it("works through your own provider when Ollama is down, for a job, since it holds no personal data", async () => {
    const { handlers, state } = world("down");
    await mode("byok", { byok_base_url: "https://cloud.test/v1", byok_model: "cloud-x" });
    const { saveByokApiKey } = await import("../db/repositories/ai-config");
    await saveByokApiKey(t.db, "sk-TEST");
    const id = (await createJob(t.db, job())).jobId;
    await handlers.embed_job?.execute({ jobId: id }, ctx());
    expect(state.calls.map((c) => c.who)).toEqual(["ollama", "ollama", "ollama", "byok"]);
    expect((await row(id))?.embedding).toHaveLength(768);
  });
});

describe("embed_profile", () => {
  const setUpCloud = async () => {
    await mode("byok", { byok_base_url: "https://cloud.test/v1", byok_model: "cloud-x" });
    const { saveByokApiKey } = await import("../db/repositories/ai-config");
    await saveByokApiKey(t.db, "sk-TEST");
    await saveProfile(
      t.db,
      profileInputSchema.parse({
        demographics: { dob: "1992-03-04", category: "cat:sc", domicile_region: "reg:kerala" },
        professional: { years_of_experience: 5, skills: ["Go"] },
      }),
    );
  };

  it("embeds the profile", async () => {
    const { handlers } = world();
    await mode("ollama");
    await saveProfile(
      t.db,
      profileInputSchema.parse({
        demographics: { dob: "1992-03-04", category: "cat:sc", domicile_region: "reg:kerala" },
        professional: { years_of_experience: 5, skills: ["Go"] },
      }),
    );
    await handlers.embed_profile?.execute({}, ctx());
    const [saved] = await t.db.select().from(profile);
    expect(saved?.embedding).toHaveLength(768);
    expect(saved?.embeddingModel).toBe("nomic-embed-text");
  });

  it("never reaches a cloud provider without consent, so with Ollama down it waits", async () => {
    const { handlers, state } = world("down");
    await setUpCloud();
    const error = await handlers.embed_profile?.execute({}, ctx()).catch((e) => e);
    expect(error).toBeInstanceOf(DeferTaskError);
    expect(state.calls.some((c) => c.who === "byok")).toBe(false);
    const [saved] = await t.db.select().from(profile);
    expect(saved?.embedding).toBeNull();
  });

  it("waits for consent while Ollama is on another computer, then sends", async () => {
    const { handlers, state } = world("ok");
    await setUpCloud();
    await saveAiOverrides(t.db, { ollama_base_url: "http://192.168.1.20:11434/v1" });
    const error = await handlers.embed_profile?.execute({}, ctx()).catch((e) => e);
    expect(error).toBeInstanceOf(DeferTaskError);
    expect(error.message).toContain("consent");
    expect(state.calls).toEqual([]);
    await setAllowCloudPii(t.db, true);
    await handlers.embed_profile?.execute({}, ctx());
    expect(state.calls).not.toEqual([]);
  });

  it("goes to the cloud provider once consent is given", async () => {
    const { handlers, state } = world("down");
    await setUpCloud();
    await setAllowCloudPii(t.db, true);
    await handlers.embed_profile?.execute({}, ctx());
    expect(state.calls.at(-1)?.who).toBe("byok");
    expect((await getAiConfig(t.db)).allowCloudPii).toBe(true);
  });
});

describe("a provider that stops partway, through the real runner", () => {
  it("leaves the task queued, not lost, and finishes it when the provider is back", async () => {
    const { handlers, state } = world("down");
    const id = await withJob();
    let clock = Date.now();
    const runner = createRunner({ db: t.db, handlers, now: () => clock });

    await runner.runOnce();
    const [waiting] = (await t.db.select().from(tasks)).filter((r) => r.type === EMBED_JOB);
    expect(waiting).toMatchObject({ status: "queued", attempts: 0 });
    expect(waiting?.lastError).toContain("No AI provider could be reached");
    expect((await getEmbeddingStatus(t.db)).waitingReason).toContain(
      "No AI provider could be reached",
    );

    // many waits later, it is still not lost
    for (let i = 0; i < 8; i++) {
      clock += 60_000;
      await runner.runOnce();
    }
    expect((await t.db.select().from(tasks)).find((r) => r.type === EMBED_JOB)).toMatchObject({
      status: "queued",
    });

    state.ollama = "ok";
    clock += 60_000;
    await runner.runOnce();
    expect((await t.db.select().from(tasks)).find((r) => r.type === EMBED_JOB)).toMatchObject({
      status: "done",
      lastError: null,
    });
    expect((await row(id))?.embedding).toHaveLength(768);
  });

  it("fails, with a plain message, a task that can never work", async () => {
    const { handlers } = world("wrong_size");
    await withJob();
    const runner = createRunner({ db: t.db, handlers });
    await runner.runOnce();
    const failed = (await t.db.select().from(tasks)).find((r) => r.type === EMBED_JOB);
    expect(failed).toMatchObject({ status: "failed" });
    expect(failed?.lastError).toContain("wrong size");
  });
});
