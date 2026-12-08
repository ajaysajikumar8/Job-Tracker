import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { revisionLog, syllabusNodes } from "../schema";
import { createTestDb } from "../testing";
import { syllabusNodeInputSchema } from "../validation";
import {
  getUndoableRevision,
  KEEP_REVISIONS,
  listDueSubjects,
  reviseTopics,
  setTopicDone,
  undoLatestRevision,
} from "./revision";
import { addSyllabusNode } from "./syllabus";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const day = (d: number) => new Date(2026, 11, d, 12, 0); // December 2026, noon, local

async function add(title: string, parentId: string | null = null) {
  const result = await addSyllabusNode(t.db, parentId, syllabusNodeInputSchema.parse({ title }));
  if (!result.ok) throw new Error(result.reason);
  return result.id;
}
const get = async (id: string) =>
  (await t.db.select().from(syllabusNodes).where(eq(syllabusNodes.id, id)))[0];

describe("setTopicDone", () => {
  it("ticks a topic and schedules the first revision for the next day", async () => {
    const id = await add("Limits");
    expect(await setTopicDone(t.db, id, true, day(1))).toEqual({ ok: true });
    expect(await get(id)).toMatchObject({ done: true, dueOn: "2026-12-02", revisionCount: 0 });
  });

  it("unticks: clears the due date and keeps the count, and re-ticking continues the ladder", async () => {
    const id = await add("Limits");
    await setTopicDone(t.db, id, true, day(1));
    await reviseTopics(t.db, id, day(2));
    await reviseTopics(t.db, id, day(5));
    expect(await get(id)).toMatchObject({ revisionCount: 2, dueOn: "2026-12-12" });

    await setTopicDone(t.db, id, false, day(6));
    expect(await get(id)).toMatchObject({ done: false, dueOn: null, revisionCount: 2 });
    await setTopicDone(t.db, id, true, day(10));
    expect(await get(id)).toMatchObject({ done: true, dueOn: "2026-12-17", revisionCount: 2 });
  });

  it("leaves a topic that is already in that state as it is", async () => {
    const id = await add("Limits");
    await setTopicDone(t.db, id, true, day(1));
    await setTopicDone(t.db, id, true, day(20));
    expect((await get(id))?.dueOn).toBe("2026-12-02");
  });

  it("refuses a topic with children and one that does not exist", async () => {
    const parent = await add("Calculus");
    await add("Limits", parent);
    expect(await setTopicDone(t.db, parent, true)).toEqual({ ok: false, reason: "not_a_leaf" });
    expect(await setTopicDone(t.db, "nope", true)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("reviseTopics", () => {
  async function maths() {
    const subject = await add("Maths");
    const a = await add("Algebra", subject);
    const b = await add("Calculus", subject);
    const c = await add("Limits", b);
    const d = await add("Series", b);
    return { subject, a, b, c, d };
  }

  it("revises one ticked topic: count up, next step on the ladder, one log row", async () => {
    const { a } = await maths();
    await setTopicDone(t.db, a, true, day(1));
    expect(await reviseTopics(t.db, a, day(2))).toEqual({ ok: true, revised: 1, skipped: 0 });
    expect(await get(a)).toMatchObject({ revisionCount: 1, dueOn: "2026-12-05" });
    expect(await t.db.select().from(revisionLog)).toHaveLength(1);
  });

  it("revises every ticked topic below a node, skips the rest, and counts both", async () => {
    const { subject, a, c, d } = await maths();
    await setTopicDone(t.db, a, true, day(1));
    await setTopicDone(t.db, c, true, day(1));
    expect(await reviseTopics(t.db, subject, day(3))).toEqual({ ok: true, revised: 2, skipped: 1 });
    expect(await get(a)).toMatchObject({ revisionCount: 1, dueOn: "2026-12-06" });
    expect(await get(c)).toMatchObject({ revisionCount: 1, dueOn: "2026-12-06" });
    expect(await get(d)).toMatchObject({ revisionCount: 0, done: false, dueOn: null });
  });

  it("schedules a late revision from today, not from the missed date", async () => {
    const { a } = await maths();
    await setTopicDone(t.db, a, true, day(1)); // due 2 December
    await reviseTopics(t.db, a, day(20));
    expect((await get(a))?.dueOn).toBe("2026-12-23");
  });

  it("changes nothing and logs nothing when no topic is ticked, or the node is missing", async () => {
    const { subject } = await maths();
    expect(await reviseTopics(t.db, subject, day(2))).toEqual({ ok: true, revised: 0, skipped: 3 });
    expect(await reviseTopics(t.db, "nope", day(2))).toEqual({ ok: false, reason: "not_found" });
    expect(await t.db.select().from(revisionLog)).toEqual([]);
  });

  it("keeps only the newest log rows", async () => {
    const { a } = await maths();
    await setTopicDone(t.db, a, true, day(1));
    for (let i = 0; i < KEEP_REVISIONS + 5; i++) await reviseTopics(t.db, a, day(2));
    expect(await t.db.select().from(revisionLog)).toHaveLength(KEEP_REVISIONS);
  });
});

describe("undoLatestRevision", () => {
  async function revised() {
    const subject = await add("Maths");
    const a = await add("Algebra", subject);
    const b = await add("Calculus", subject);
    await setTopicDone(t.db, a, true, day(1));
    await setTopicDone(t.db, b, true, day(1));
    await reviseTopics(t.db, subject, day(3));
    return { subject, a, b };
  }

  it("puts back each topic's count and due date and says how many", async () => {
    const { subject, a, b } = await revised();
    expect(await getUndoableRevision(t.db)).toMatchObject({ topics: 2 });
    expect(await undoLatestRevision(t.db, day(4))).toEqual({ ok: true, restored: 2, skipped: 0 });
    for (const id of [a, b]) {
      expect(await get(id)).toMatchObject({ revisionCount: 0, dueOn: "2026-12-02" });
    }
    expect(await getUndoableRevision(t.db)).toBeUndefined();
    expect(await get(subject)).toMatchObject({ revisionCount: 0 });
  });

  it("reverses only the latest, one step at a time, and says when there is nothing left", async () => {
    const { subject, a } = await revised();
    await reviseTopics(t.db, a, day(5));
    expect(await get(a)).toMatchObject({ revisionCount: 2 });
    await undoLatestRevision(t.db, day(6));
    expect(await get(a)).toMatchObject({ revisionCount: 1 });
    await undoLatestRevision(t.db, day(6));
    expect(await get(a)).toMatchObject({ revisionCount: 0 });
    expect(await undoLatestRevision(t.db, day(6))).toEqual({ ok: false, reason: "nothing" });
    expect(await get(subject)).toBeDefined();
  });

  it("leaves a topic changed since alone and counts it as skipped", async () => {
    const { a, b, subject } = await revised();
    await reviseTopics(t.db, a, day(5)); // a is at 2 now; this is the latest row
    await undoLatestRevision(t.db, day(6)); // back to 1
    await reviseTopics(t.db, subject, day(7)); // a and b are at 2 and 2 again
    await reviseTopics(t.db, b, day(8)); // b is at 3, the latest row only touched b
    await t.db.update(syllabusNodes).set({ revisionCount: 9 }).where(eq(syllabusNodes.id, b));
    expect(await undoLatestRevision(t.db, day(9))).toEqual({ ok: true, restored: 0, skipped: 1 });
    expect((await get(b))?.revisionCount).toBe(9);
  });

  it("keeps the due date empty for a topic unticked since", async () => {
    const { a, subject } = await revised();
    await setTopicDone(t.db, a, false, day(4));
    await undoLatestRevision(t.db, day(5));
    expect(await get(a)).toMatchObject({ done: false, revisionCount: 0, dueOn: null });
    expect(await get(subject)).toBeDefined();
  });

  it("is gone when the node it was for is deleted", async () => {
    const { subject } = await revised();
    await t.db.delete(syllabusNodes).where(eq(syllabusNodes.id, subject));
    expect(await getUndoableRevision(t.db)).toBeUndefined();
  });
});

describe("listDueSubjects", () => {
  it("lists the subjects with ticked topics due today, as of the given day", async () => {
    const maths = await add("Maths");
    const a = await add("Algebra", maths);
    await setTopicDone(t.db, a, true, day(1)); // due 2 December
    expect(await listDueSubjects(t.db, day(1))).toEqual([]);
    expect(await listDueSubjects(t.db, day(2))).toEqual([
      { rootId: maths, title: "Maths", due: 1, latestDue: "2026-12-02" },
    ]);
  });
});
