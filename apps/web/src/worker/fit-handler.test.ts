import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { saveAiOverrides } from "../db/repositories/ai-config";
import { storeEmbedding } from "../db/repositories/embeddings";
import { createJob } from "../db/repositories/jobs";
import { saveProfile } from "../db/repositories/profile";
import { applications } from "../db/schema";
import { createTestDb } from "../db/testing";
import { jobInputSchema, profileInputSchema } from "../db/validation";
import { handlers } from "./handlers";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const ctx = () => ({
  db: t.db,
  signal: new AbortController().signal,
  taskId: "t",
  requestRestart: () => {},
});
const vector = (second: number) => {
  const v = new Array<number>(768).fill(0);
  v[0] = 1;
  v[1] = second;
  return v;
};

async function scoredSetup() {
  await saveProfile(
    t.db,
    profileInputSchema.parse({
      demographics: { dob: "1992-03-04", category: "cat:sc", domicile_region: "reg:kerala" },
      professional: { years_of_experience: 0, skills: ["Go"] },
    }),
  );
  const { jobId } = await createJob(
    t.db,
    jobInputSchema.parse({
      sector_type: "PRIVATE",
      organization: "Acme",
      title: "Engineer",
      description_text: "Build services.",
    }),
  );
  await storeEmbedding(t.db, { kind: "profile" }, vector(0), "nomic-embed-text");
  await storeEmbedding(t.db, { kind: "job", id: jobId }, vector(0), "nomic-embed-text");
  return jobId;
}
const scoreOf = async (jobId: string) =>
  (await t.db.select().from(applications).where(eq(applications.jobId, jobId)))[0]?.fitScore;

it("fit_score scores the jobs, and is safe to run twice", async () => {
  const jobId = await scoredSetup();
  await saveAiOverrides(t.db, { mode: "ollama" });
  await handlers.fit_score?.execute({}, ctx());
  await handlers.fit_score?.execute({}, ctx());
  expect(await scoreOf(jobId)).toBe(100);
});

it("fit_score does nothing when AI was turned off while the task waited", async () => {
  const jobId = await scoredSetup();
  await handlers.fit_score?.execute({}, ctx());
  expect(await scoreOf(jobId)).toBeNull();
});

it("fit_score rejects a payload it does not expect", async () => {
  await expect(handlers.fit_score?.execute("nope", ctx())).rejects.toThrow(/Invalid payload/);
});
