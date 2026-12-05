import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "../testing";
import { jobInputSchema, stageChangeInputSchema } from "../validation";
import { saveAiOverrides } from "./ai-config";
import { changeStage } from "./applications";
import { createJob } from "./jobs";
import { addFocusSkills } from "./profile";
import { getSkillGap, storeJobSkills } from "./skills";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

async function job(sector: "GOVERNMENT" | "PRIVATE", skills: string[]) {
  const created = await createJob(
    t.db,
    jobInputSchema.parse({ sector_type: sector, organization: "Org", title: skills.join(" ") }),
  );
  await storeJobSkills(t.db, created.jobId, skills, {
    provider: "test",
    model: "test",
    promptVersion: "skills-v1",
  });
  return created;
}

describe("getSkillGap", () => {
  it("counts private jobs that are not rejected", async () => {
    await saveAiOverrides(t.db, { mode: "ollama" });
    await job("PRIVATE", ["Docker"]);
    await job("GOVERNMENT", ["Typing"]);
    const closed = await job("PRIVATE", ["Kafka"]);
    await changeStage(
      t.db,
      closed.applicationId,
      stageChangeInputSchema.parse({ to: "REJECTED", rejection_reason: "rejected" }),
    );

    expect(await getSkillGap(t.db)).toEqual({
      aiOff: false,
      tracked: 1,
      jobs: 1,
      focus: [],
      next: [{ skill: "Docker", asked: 1, beside: null }],
    });
  });

  it("with AI off uses no stored skills, and still lists the focus skills", async () => {
    await job("PRIVATE", ["Docker"]);
    await addFocusSkills(t.db, ["SQL"]);

    expect(await getSkillGap(t.db)).toEqual({
      aiOff: true,
      tracked: 1,
      jobs: 0,
      focus: [{ skill: "SQL", asked: 0, beside: null }],
      next: [],
    });
  });
});
