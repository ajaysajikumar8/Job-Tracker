import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AIClient, type Provider } from "../ai/client";
import { ProviderError } from "../ai/errors";
import { SKILLS_PROMPT_VERSION } from "../ai/skills";
import {
  type AiConfig,
  saveAiOverrides,
  saveByokApiKey,
  setAllowCloudPii,
} from "../db/repositories/ai-config";
import { createJob, updateJob } from "../db/repositories/jobs";
import { saveProfile } from "../db/repositories/profile";
import { getResumeInfo, removeResume, saveResume, setResumeText } from "../db/repositories/resume";
import {
  dismissResumeSuggestions,
  getJobSkillStatus,
  getResumeSkillStatus,
  queueMissingSkills,
  RESUME_PARSE,
  requestSkillExtraction,
  SKILL_EXTRACT,
} from "../db/repositories/skills";
import { jobPostings, profile, tasks } from "../db/schema";
import { createTestDb } from "../db/testing";
import { jobInputSchema, profileInputSchema, schemas } from "../db/validation";
import { DeferTaskError, PermanentTaskError } from "./registry";
import { createRunner } from "./runner";
import { skillHandlers } from "./skill-handlers";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

type Chat = (request: { model: string; system: string; user: string }) => Promise<string>;

function world(chat: Chat) {
  const calls: { model: string; user: string }[] = [];
  const provider: Provider = {
    chat: async (request) => {
      calls.push({ model: request.model, user: request.user });
      return chat(request);
    },
    embed: async () => [],
  };
  const handlers = skillHandlers(
    (config: AiConfig) =>
      new AIClient({
        config,
        providers: { ollama: provider, byok: provider },
        sleep: async () => {},
      }),
  );
  return { calls, handlers };
}
const reply = (skills: string[]) => async () => JSON.stringify({ skills });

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
    description_text: "We use Go, PostgreSQL and Kubernetes.",
    ...patch,
  });
const row = async (id: string) =>
  (await t.db.select().from(jobPostings).where(eq(jobPostings.id, id)))[0];
const skillTasks = async () =>
  (await t.db.select().from(tasks)).filter((r) => r.type === SKILL_EXTRACT);
const withJob = async (patch: Record<string, unknown> = {}) => {
  await saveAiOverrides(t.db, { mode: "ollama" });
  return (await createJob(t.db, job(patch))).jobId;
};

describe("skill_extract", () => {
  it("stores the skills with all four provenance fields, leaving updated_at alone", async () => {
    const { handlers } = world(reply(["Go", "PostgreSQL"]));
    const id = await withJob();
    const before = (await row(id))?.updatedAt;
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    expect(await row(id)).toMatchObject({
      extractedSkills: ["Go", "PostgreSQL"],
      skillsProvider: "ollama",
      skillsModel: "qwen2.5:3b",
      skillsPromptVersion: SKILLS_PROMPT_VERSION,
      updatedAt: before,
    });
    expect((await row(id))?.skillsGeneratedAt).toEqual(expect.any(Number));
  });

  it("drops a skill the description does not mention", async () => {
    const { handlers } = world(reply(["Go", "Java", "Kubernetes"]));
    const id = await withJob();
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    expect((await row(id))?.extractedSkills).toEqual(["Go", "Kubernetes"]);
  });

  it("shows the model the description as a document, and nothing else", async () => {
    const { handlers, calls } = world(reply([]));
    const id = await withJob();
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    expect(calls).toEqual([
      {
        model: "qwen2.5:3b",
        user: "<document>\nWe use Go, PostgreSQL and Kubernetes.\n</document>",
      },
    ]);
  });

  it("reads a long description in chunks and merges what each one names", async () => {
    let call = 0;
    const { handlers, calls } = world(async () =>
      JSON.stringify({ skills: call++ === 0 ? ["Go"] : ["Go", "Kubernetes"] }),
    );
    const id = await withJob({
      description_text: `We use Go. ${"More about us. ".repeat(500)}We run Kubernetes.`,
    });
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    expect(calls).toHaveLength(2);
    expect((await row(id))?.extractedSkills).toEqual(["Go", "Kubernetes"]);
  });

  it("reads a job again after a version change, keeping its old skills meanwhile", async () => {
    const { handlers } = world(reply(["Go"]));
    const id = await withJob();
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    await t.db.update(tasks).set({ status: "done" });
    await t.db.update(jobPostings).set({ skillsPromptVersion: "skills-v1" });
    expect(await queueMissingSkills(t.db)).toBe(1);
    expect((await row(id))?.extractedSkills).toEqual(["Go"]);
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    await t.db.update(tasks).set({ status: "done" });
    expect(await queueMissingSkills(t.db)).toBe(0);
  });

  it("stores an empty list as 'looked, found none', so it is not asked again", async () => {
    const { handlers } = world(reply([]));
    const id = await withJob();
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    expect((await row(id))?.extractedSkills).toEqual([]);
    expect(await queueMissingSkills(t.db)).toBe(0);
  });

  it("queues a new embedding when skills are found, since the vector includes them", async () => {
    const { handlers } = world(reply(["Go"]));
    const id = await withJob();
    await t.db.update(tasks).set({ status: "done" });
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    const queued = (await t.db.select().from(tasks)).filter(
      (r) => r.type === "embed_job" && r.status === "queued",
    );
    expect(queued).toHaveLength(1);
  });

  it("writes nothing if the description was edited while the model worked", async () => {
    const id = await withJob();
    const { handlers } = world(async () => {
      await updateJob(t.db, id, job({ description_text: "Now we want Rust." }));
      return JSON.stringify({ skills: ["Go"] });
    });
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    expect((await row(id))?.extractedSkills).toBeNull();
    expect((await row(id))?.skillsProvider).toBeNull();
  });

  it("calls no provider when AI was turned off while the task waited", async () => {
    const { handlers, calls } = world(reply(["Go"]));
    const id = await withJob();
    await saveAiOverrides(t.db, { mode: "none" });
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    expect(calls).toEqual([]);
    expect((await row(id))?.extractedSkills).toBeNull();
  });

  it("does nothing for a job that is gone", async () => {
    const { handlers, calls } = world(reply(["Go"]));
    await saveAiOverrides(t.db, { mode: "ollama" });
    await handlers.skill_extract?.execute({ jobId: "missing" }, ctx());
    expect(calls).toEqual([]);
  });

  it("waits, losing nothing, when the provider is down", async () => {
    const { handlers } = world(async () => {
      throw new ProviderError("transient");
    });
    const id = await withJob();
    await expect(handlers.skill_extract?.execute({ jobId: id }, ctx())).rejects.toBeInstanceOf(
      DeferTaskError,
    );
  });

  it("fails for good when the model never gives a usable reply", async () => {
    const { handlers } = world(async () => "not json at all");
    const id = await withJob();
    await expect(handlers.skill_extract?.execute({ jobId: id }, ctx())).rejects.toBeInstanceOf(
      PermanentTaskError,
    );
    expect((await row(id))?.extractedSkills).toBeNull();
  });

  it("finishes a slow generation through the real runner, once", async () => {
    const { handlers, calls } = world(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return JSON.stringify({ skills: ["Go"] });
    });
    const id = await withJob();
    const runner = createRunner({ db: t.db, handlers });
    await runner.runOnce(); // the queued embed_job, which this registry cannot do
    await runner.runOnce();
    expect((await skillTasks())[0]).toMatchObject({ status: "done", attempts: 1 });
    expect(calls).toHaveLength(1);
    expect((await row(id))?.extractedSkills).toEqual(["Go"]);
  });
});

describe("queueing", () => {
  it("queues one task for a new private job with a description", async () => {
    await withJob();
    expect(await skillTasks()).toHaveLength(1);
  });

  it("queues nothing with AI off, for a government job, or without a description", async () => {
    await createJob(t.db, job());
    await saveAiOverrides(t.db, { mode: "ollama" });
    await createJob(
      t.db,
      jobInputSchema.parse({
        sector_type: "GOVERNMENT",
        organization: "Dept",
        title: "Clerk",
        description_text: "Typing and Excel.",
      }),
    );
    await createJob(t.db, job({ description_text: "" }));
    expect(await skillTasks()).toHaveLength(0);
  });

  it("drops the old skills and queues again when the description changes", async () => {
    const { handlers } = world(reply(["Go"]));
    const id = await withJob();
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    await t.db.update(tasks).set({ status: "done" });

    await updateJob(t.db, id, job({ description_text: "Now we want Rust." }));
    expect(await row(id)).toMatchObject({
      extractedSkills: null,
      skillsProvider: null,
      skillsModel: null,
      skillsPromptVersion: null,
      skillsGeneratedAt: null,
    });
    expect((await skillTasks()).filter((r) => r.status === "queued")).toHaveLength(1);
  });

  it("leaves the skills alone when something else about the job changes", async () => {
    const { handlers } = world(reply(["Go"]));
    const id = await withJob();
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    await updateJob(t.db, id, job({ title: "Senior Engineer" }));
    expect((await row(id))?.extractedSkills).toEqual(["Go"]);
  });

  it("backfills private jobs that never had skills, once", async () => {
    await createJob(t.db, job());
    await createJob(t.db, job({ title: "Other" }));
    await saveAiOverrides(t.db, { mode: "ollama" });
    expect(await queueMissingSkills(t.db)).toBe(2);
    expect(await queueMissingSkills(t.db)).toBe(0);
  });
});

// ── The resume ─────────────────────────────────────────────────────────────

const RESUME = "Backend engineer. Built APIs in Go and PostgreSQL, deployed on Kubernetes and AWS.";
const person = (skills: string[] = []) =>
  profileInputSchema.parse({
    demographics: { dob: "1992-03-04", category: "cat:sc", domicile_region: "reg:kerala" },
    professional: { years_of_experience: 5, skills },
  });
const profileRow = async () => (await t.db.select().from(profile))[0];
const resumeTasks = async () =>
  (await t.db.select().from(tasks)).filter((r) => r.type === RESUME_PARSE);
/** An uploaded resume whose text has been read, as the worker leaves it. */
const withResume = async (text = RESUME) => {
  await saveAiOverrides(t.db, { mode: "ollama" });
  await saveProfile(t.db, person());
  await saveResume(t.db, { mime: "application/pdf", content: Buffer.from("x") });
  const info = await getResumeInfo(t.db);
  await setResumeText(t.db, info?.id as string, text);
};

describe("resume_parse", () => {
  it("stores suggestions with provenance, and never touches the user's own skills", async () => {
    const { handlers } = world(reply(["Go", "PostgreSQL", "Java"]));
    await withResume();
    await saveProfile(t.db, person(["Rust"]));
    await handlers.resume_parse?.execute({}, ctx());
    const row = await profileRow();
    expect(row?.suggestedSkills).toMatchObject({
      skills: ["Go", "PostgreSQL"],
      provider: "ollama",
      model: "qwen2.5:3b",
      promptVersion: SKILLS_PROMPT_VERSION,
    });
    expect(row?.manualProfessionalData).toMatchObject({ skills: ["Rust"] });
  });

  it("queues a reading when the text arrives, and not with AI off or no text", async () => {
    await withResume();
    expect(await resumeTasks()).toHaveLength(1);

    await t.db.delete(tasks);
    await saveAiOverrides(t.db, { mode: "none" });
    const info = await getResumeInfo(t.db);
    await setResumeText(t.db, info?.id as string, RESUME);
    await setResumeText(t.db, info?.id as string, "   ");
    expect(await resumeTasks()).toHaveLength(0);
  });

  it("forgets suggestions when the resume is replaced or removed", async () => {
    const { handlers } = world(reply(["Go"]));
    await withResume();
    await handlers.resume_parse?.execute({}, ctx());
    expect((await profileRow())?.suggestedSkills).not.toBeNull();

    await saveResume(t.db, { mime: "application/pdf", content: Buffer.from("y") });
    expect((await profileRow())?.suggestedSkills).toBeNull();

    await handlers.resume_parse?.execute({}, ctx()); // no text yet: nothing to read
    expect((await profileRow())?.suggestedSkills).toBeNull();

    await withResume();
    await handlers.resume_parse?.execute({}, ctx());
    await removeResume(t.db);
    expect((await profileRow())?.suggestedSkills).toBeNull();
  });

  it("writes nothing if the resume was replaced while the model worked", async () => {
    await withResume();
    const { handlers } = world(async () => {
      await saveResume(t.db, { mime: "application/pdf", content: Buffer.from("z") });
      return JSON.stringify({ skills: ["Go"] });
    });
    await handlers.resume_parse?.execute({}, ctx());
    expect((await profileRow())?.suggestedSkills).toBeNull();
  });

  it("calls no provider with AI off, and none without resume text", async () => {
    const { handlers, calls } = world(reply(["Go"]));
    await saveAiOverrides(t.db, { mode: "ollama" });
    await handlers.resume_parse?.execute({}, ctx());
    await withResume();
    await saveAiOverrides(t.db, { mode: "none" });
    await handlers.resume_parse?.execute({}, ctx());
    expect(calls).toEqual([]);
  });

  it("waits when the provider is down", async () => {
    const { handlers } = world(async () => {
      throw new ProviderError("transient");
    });
    await withResume();
    await expect(handlers.resume_parse?.execute({}, ctx())).rejects.toBeInstanceOf(DeferTaskError);
  });

  describe("personal data and the cloud", () => {
    /** Local provider down, cloud provider up: whether the resume reaches the cloud is up to consent. */
    function twoProviders() {
      const seen: string[] = [];
      const down: Provider = {
        chat: async () => {
          throw new ProviderError("transient");
        },
        embed: async () => [],
      };
      const cloud: Provider = {
        chat: async ({ user }) => {
          seen.push(user);
          return JSON.stringify({ skills: ["Go"] });
        },
        embed: async () => [],
      };
      const handlers = skillHandlers(
        (config) =>
          new AIClient({
            config,
            providers: { ollama: down, byok: cloud },
            sleep: async () => {},
          }),
      );
      return { seen, handlers };
    }
    const cloudMode = async () => {
      await saveAiOverrides(t.db, {
        mode: "byok",
        byok_base_url: "https://cloud.example/v1",
        byok_model: "m",
      });
      await saveByokApiKey(t.db, "k");
    };

    it("does not send the resume to a cloud provider without consent", async () => {
      const { seen, handlers } = twoProviders();
      await withResume();
      await cloudMode();
      await expect(handlers.resume_parse?.execute({}, ctx())).rejects.toBeInstanceOf(
        DeferTaskError,
      );
      expect(seen).toEqual([]);
    });

    it("sends it once the user allowed cloud processing", async () => {
      const { seen, handlers } = twoProviders();
      await withResume();
      await cloudMode();
      await setAllowCloudPii(t.db, true);
      await handlers.resume_parse?.execute({}, ctx());
      expect(seen).toHaveLength(1);
      expect((await profileRow())?.suggestedSkills).toMatchObject({ provider: "byok" });
    });

    it("sends a job description to the cloud without needing that consent", async () => {
      const { seen, handlers } = twoProviders();
      await cloudMode();
      const { jobId } = await createJob(t.db, job());
      await handlers.skill_extract?.execute({ jobId }, ctx());
      expect(seen).toHaveLength(1);
    });
  });
});

describe("what the profile page shows", () => {
  it("lists suggestions the user does not already have, ignoring case", async () => {
    const { handlers } = world(reply(["Go", "PostgreSQL"]));
    await withResume();
    await handlers.resume_parse?.execute({}, ctx());
    await t.db.update(tasks).set({ status: "done" });
    await saveProfile(t.db, person(["postgresql"]));
    expect(await getResumeSkillStatus(t.db)).toMatchObject({
      suggestions: ["Go"],
      model: "qwen2.5:3b",
      task: null,
    });
  });

  it("says a reading is waiting, and when it failed", async () => {
    await withResume();
    expect(await getResumeSkillStatus(t.db)).toMatchObject({ task: "waiting", suggestions: [] });

    const { handlers } = world(async () => "not json");
    const runner = createRunner({ db: t.db, handlers });
    for (let i = 0; i < 4; i++) await runner.runOnce(); // other queued tasks come first
    expect(await getResumeSkillStatus(t.db)).toMatchObject({ task: "failed" });
  });

  it("shows nothing about a reading once the resume is removed, even if its task is still queued", async () => {
    await withResume();
    expect(await getResumeSkillStatus(t.db)).toMatchObject({ task: "waiting" });
    await removeResume(t.db);
    expect(await resumeTasks()).toHaveLength(1); // still queued
    expect(await getResumeSkillStatus(t.db)).toMatchObject({ task: null, reason: null });
  });

  it("dismissing clears the list but remembers the resume was read", async () => {
    const { handlers } = world(reply(["Go"]));
    await withResume();
    await handlers.resume_parse?.execute({}, ctx());
    await dismissResumeSuggestions(t.db);
    expect((await getResumeSkillStatus(t.db)).suggestions).toEqual([]);
    expect((await profileRow())?.suggestedSkills).toMatchObject({
      skills: [],
      model: "qwen2.5:3b",
    });
    expect(await queueMissingSkills(t.db)).toBe(0); // not read again
  });

  it("dismissing with nothing to dismiss changes nothing", async () => {
    await withResume();
    await dismissResumeSuggestions(t.db);
    expect((await profileRow())?.suggestedSkills).toBeNull();
  });

  it("backfills a resume that was never read, once", async () => {
    await withResume();
    await t.db.delete(tasks);
    expect(await queueMissingSkills(t.db)).toBe(1);
    expect(await queueMissingSkills(t.db)).toBe(0);
  });

  it("is a valid profile column for a backup", async () => {
    const { handlers } = world(reply(["Go"]));
    await withResume();
    await handlers.resume_parse?.execute({}, ctx());
    const [row] = await t.db.select().from(profile);
    expect(schemas.profile.select.safeParse(row).success).toBe(true);
  });
});

describe("what a job page shows", () => {
  it("is nothing for a government job or a job that is gone", async () => {
    await saveAiOverrides(t.db, { mode: "ollama" });
    const { jobId } = await createJob(
      t.db,
      jobInputSchema.parse({
        sector_type: "GOVERNMENT",
        organization: "Dept",
        title: "Clerk",
        description_text: "Typing.",
      }),
    );
    expect(await getJobSkillStatus(t.db, jobId)).toBeUndefined();
    expect(await getJobSkillStatus(t.db, "missing")).toBeUndefined();
  });

  it("goes from waiting, to the skills with the model that found them", async () => {
    const { handlers } = world(reply(["Go"]));
    const id = await withJob();
    expect(await getJobSkillStatus(t.db, id)).toMatchObject({ skills: null, task: "waiting" });

    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    await t.db.update(tasks).set({ status: "done" });
    expect(await getJobSkillStatus(t.db, id)).toEqual({
      skills: ["Go"],
      model: "qwen2.5:3b",
      task: null,
      reason: null,
    });
  });

  it("says when reading failed, and a retry queues it again", async () => {
    const { handlers } = world(async () => "not json");
    const id = await withJob();
    const runner = createRunner({ db: t.db, handlers });
    for (let i = 0; i < 4; i++) await runner.runOnce();
    expect(await getJobSkillStatus(t.db, id)).toMatchObject({ skills: null, task: "failed" });

    await requestSkillExtraction(t.db, id);
    expect(await getJobSkillStatus(t.db, id)).toMatchObject({ task: "waiting" });
  });

  it("tells an empty result from never having been read", async () => {
    const { handlers } = world(reply([]));
    const id = await withJob();
    await handlers.skill_extract?.execute({ jobId: id }, ctx());
    await t.db.update(tasks).set({ status: "done" });
    expect(await getJobSkillStatus(t.db, id)).toMatchObject({ skills: [], task: null });
  });
});
