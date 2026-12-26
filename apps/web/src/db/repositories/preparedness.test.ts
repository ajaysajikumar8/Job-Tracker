import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedLookups } from "../seed/seed";
import { createTestDb } from "../testing";
import { jobInputSchema, syllabusNodeInputSchema } from "../validation";
import { changeStage } from "./applications";
import { createJob, repostJob } from "./jobs";
import { getJobPreparedness, listPreparedness, setJobSyllabus } from "./preparedness";
import { setTopicDone } from "./revision";
import { addSyllabusNode, deleteSyllabusNode, moveSyllabusNode } from "./syllabus";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
});
afterEach(() => t.cleanup());

const job = (sector: "GOVERNMENT" | "PRIVATE" = "GOVERNMENT") =>
  createJob(
    t.db,
    jobInputSchema.parse({ sector_type: sector, organization: "Org", title: "Post" }),
  );

async function node(title: string, parentId: string | null = null) {
  const added = await addSyllabusNode(t.db, parentId, syllabusNodeInputSchema.parse({ title }));
  if (!added.ok) throw new Error(added.reason);
  return added.id;
}

describe("preparedness", () => {
  it("scores a job from its subject's ticks", async () => {
    const subject = await node("Maths");
    const first = await node("Sets", subject);
    await node("Logic", subject);
    await setTopicDone(t.db, first, true);
    const { jobId } = await job();
    expect(await setJobSyllabus(t.db, jobId, subject)).toBe(true);

    expect((await listPreparedness(t.db)).get(jobId)).toMatchObject({
      title: "Maths",
      subjectId: subject,
      result: { topics: 2, done: 1, coverage: 50, confidence: 0, score: 25 },
    });
  });

  it("links only a government job, and only to a subject", async () => {
    const subject = await node("Maths");
    const topic = await node("Sets", subject);
    const government = await job();
    const other = await job("PRIVATE");

    expect(await setJobSyllabus(t.db, government.jobId, topic)).toBe(false);
    expect(await setJobSyllabus(t.db, government.jobId, "nothing")).toBe(false);
    expect(await setJobSyllabus(t.db, other.jobId, subject)).toBe(false);
    expect(await setJobSyllabus(t.db, "nothing", subject)).toBe(false);
    expect(await listPreparedness(t.db)).toEqual(new Map());
  });

  it("has no result for a subject without topics, and no entry once it is deleted", async () => {
    const subject = await node("Empty");
    const { jobId } = await job();
    await setJobSyllabus(t.db, jobId, subject);
    expect((await getJobPreparedness(t.db, jobId)).current?.result).toBeNull();

    await deleteSyllabusNode(t.db, subject);
    expect(await getJobPreparedness(t.db, jobId)).toEqual({ current: null, choices: [] });
  });

  it("keeps scoring a linked subject that was moved under another", async () => {
    const outer = await node("GATE");
    const subject = await node("Maths");
    await node("Sets", subject);
    const { jobId } = await job();
    await setJobSyllabus(t.db, jobId, subject);
    await moveSyllabusNode(t.db, subject, outer);

    const found = await getJobPreparedness(t.db, jobId);
    expect(found.current).toMatchObject({ subjectId: outer, result: { topics: 1 } });
    expect(found.choices.map((c) => c.label)).toEqual(["GATE", "Maths"]);
  });

  it("is copied when the job is applied for again", async () => {
    const subject = await node("Maths");
    const { jobId, applicationId } = await job();
    await setJobSyllabus(t.db, jobId, subject);
    await changeStage(t.db, applicationId, { to: "REJECTED", rejection_reason: "withdrawn" });
    const again = await repostJob(t.db, jobId);
    if (!again.ok) throw new Error(again.reason);
    expect((await listPreparedness(t.db)).get(again.jobId)?.title).toBe("Maths");
  });
});
