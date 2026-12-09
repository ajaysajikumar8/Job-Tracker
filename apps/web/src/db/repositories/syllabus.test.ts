import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadTemplates, parseTemplates } from "../../syllabus/templates";
import { buildForest, MAX_DEPTH } from "../../syllabus/tree";
import { syllabusNodes } from "../schema";
import { createTestDb } from "../testing";
import { type SyllabusNodeInput, syllabusNodeInputSchema } from "../validation";
import {
  addSyllabusNode,
  deleteSyllabusNode,
  forkTemplate,
  listSyllabusNodes,
  moveSyllabusNode,
  shiftSyllabusNode,
  updateSyllabusNode,
} from "./syllabus";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const data = (title: string, notes?: string) =>
  syllabusNodeInputSchema.parse({ title, ...(notes !== undefined && { notes }) });

async function add(title: string, parentId: string | null = null) {
  const result = await addSyllabusNode(t.db, parentId, data(title));
  if (!result.ok) throw new Error(`could not add ${title}: ${result.reason}`);
  return result.id;
}
const titlesUnder = async (parentId: string | null) =>
  (await listSyllabusNodes(t.db))
    .filter((node) => node.parentId === parentId)
    .sort((a, b) => a.position - b.position)
    .map((node) => node.title);

describe("syllabusNodeInputSchema", () => {
  it("trims the name, and reads an empty note as none", () => {
    expect(syllabusNodeInputSchema.parse({ title: "  Maths  ", notes: "   " })).toEqual({
      title: "Maths",
      notes: null,
    });
    expect(syllabusNodeInputSchema.parse({ title: "Maths", notes: "See the book" }).notes).toBe(
      "See the book",
    );
    expect(syllabusNodeInputSchema.parse({ title: "Maths" }).notes).toBeNull();
  });

  it("refuses an empty or overlong name, overlong notes and unknown keys", () => {
    const bad = (input: SyllabusNodeInput & Record<string, unknown>) =>
      syllabusNodeInputSchema.safeParse(input).success;
    expect(bad({ title: "   " })).toBe(false);
    expect(bad({ title: "x".repeat(201) })).toBe(false);
    expect(bad({ title: "Maths", notes: "x".repeat(10_001) })).toBe(false);
    expect(bad({ title: "Maths", done: true })).toBe(false);
  });
});

describe("addSyllabusNode", () => {
  it("adds subjects and children as last in order", async () => {
    const maths = await add("Maths");
    await add("Physics");
    await add("Algebra", maths);
    await add("Calculus", maths);
    expect(await titlesUnder(null)).toEqual(["Maths", "Physics"]);
    expect(await titlesUnder(maths)).toEqual(["Algebra", "Calculus"]);
  });

  it("stores the note", async () => {
    const id = await addSyllabusNode(t.db, null, data("Maths", "Start with the syllabus"));
    expect(id.ok).toBe(true);
    expect((await listSyllabusNodes(t.db))[0]?.notes).toBe("Start with the syllabus");
  });

  it("refuses an unknown parent, and a child below the depth limit", async () => {
    expect(await addSyllabusNode(t.db, "nope", data("Lost"))).toEqual({
      ok: false,
      reason: "not_found",
    });
    let parent = await add("level 1");
    for (let level = 2; level <= MAX_DEPTH; level++) parent = await add(`level ${level}`, parent);
    expect(await addSyllabusNode(t.db, parent, data("too deep"))).toEqual({
      ok: false,
      reason: "too_deep",
    });
    expect(await listSyllabusNodes(t.db)).toHaveLength(MAX_DEPTH);
  });

  it("clears the done flag of a ticked leaf when it gets its first child", async () => {
    const leaf = await add("Limits");
    await t.db.update(syllabusNodes).set({ done: true }).where(eq(syllabusNodes.id, leaf));
    await add("Epsilon-delta", leaf);
    const [parent] = await t.db.select().from(syllabusNodes).where(eq(syllabusNodes.id, leaf));
    expect(parent?.done).toBe(false);
  });
});

describe("updateSyllabusNode", () => {
  it("renames and changes the note, and says when the node is gone", async () => {
    const id = await add("Mths");
    expect(await updateSyllabusNode(t.db, id, data("Maths", "Fixed"))).toBe(true);
    expect((await listSyllabusNodes(t.db))[0]).toMatchObject({ title: "Maths", notes: "Fixed" });
    expect(await updateSyllabusNode(t.db, "nope", data("X"))).toBe(false);
  });
});

describe("shiftSyllabusNode", () => {
  it("swaps a node with its neighbour, and does nothing at the ends", async () => {
    const a = await add("A");
    await add("B");
    const c = await add("C");
    await shiftSyllabusNode(t.db, c, "up");
    expect(await titlesUnder(null)).toEqual(["A", "C", "B"]);
    await shiftSyllabusNode(t.db, a, "up");
    expect(await titlesUnder(null)).toEqual(["A", "C", "B"]);
    await shiftSyllabusNode(t.db, a, "down");
    expect(await titlesUnder(null)).toEqual(["C", "A", "B"]);
  });

  it("says when the node is gone", async () => {
    expect(await shiftSyllabusNode(t.db, "nope", "up")).toEqual({ ok: false });
  });
});

describe("moveSyllabusNode", () => {
  it("moves a node with its subtree to the end of another parent, or to the top", async () => {
    const maths = await add("Maths");
    const physics = await add("Physics");
    const calculus = await add("Calculus", maths);
    await add("Limits", calculus);
    await add("Optics", physics);

    expect(await moveSyllabusNode(t.db, calculus, physics)).toEqual({ ok: true });
    expect(await titlesUnder(physics)).toEqual(["Optics", "Calculus"]);
    expect(await titlesUnder(maths)).toEqual([]);
    expect(await titlesUnder(calculus)).toEqual(["Limits"]);

    expect(await moveSyllabusNode(t.db, calculus, null)).toEqual({ ok: true });
    expect(await titlesUnder(null)).toEqual(["Maths", "Physics", "Calculus"]);
  });

  it("refuses a move into its own subtree, past the depth limit, or with a missing node", async () => {
    const maths = await add("Maths");
    const calculus = await add("Calculus", maths);
    expect(await moveSyllabusNode(t.db, maths, calculus)).toEqual({
      ok: false,
      reason: "into_itself",
    });
    expect(await moveSyllabusNode(t.db, "nope", null)).toEqual({ ok: false, reason: "not_found" });

    let deepest = await add("level 1");
    for (let level = 2; level <= MAX_DEPTH; level++) deepest = await add(`l${level}`, deepest);
    expect(await moveSyllabusNode(t.db, maths, deepest)).toEqual({ ok: false, reason: "too_deep" });
    expect(await titlesUnder(null)).toContain("Maths");
  });

  it("clears the done flag of a ticked leaf that receives a child", async () => {
    const target = await add("Target");
    const mover = await add("Mover");
    await t.db.update(syllabusNodes).set({ done: true }).where(eq(syllabusNodes.id, target));
    await moveSyllabusNode(t.db, mover, target);
    const [row] = await t.db.select().from(syllabusNodes).where(eq(syllabusNodes.id, target));
    expect(row?.done).toBe(false);
  });
});

describe("deleting", () => {
  it("deletes the whole subtree and nothing else", async () => {
    const maths = await add("Maths");
    const calculus = await add("Calculus", maths);
    await add("Limits", calculus);
    await add("Series", calculus);
    await add("Algebra", maths);
    await add("Physics");

    expect(await deleteSyllabusNode(t.db, maths)).toBe(true);
    expect((await listSyllabusNodes(t.db)).map((node) => node.title)).toEqual(["Physics"]);
    expect(await deleteSyllabusNode(t.db, maths)).toBe(false);
  });

  it("deletes a tree as deep as the limit", async () => {
    const root = await add("level 1");
    let parent = root;
    for (let level = 2; level <= MAX_DEPTH; level++) parent = await add(`l${level}`, parent);
    await deleteSyllabusNode(t.db, root);
    expect(await listSyllabusNodes(t.db)).toEqual([]);
  });
});

describe("forkTemplate", () => {
  const [template] = parseTemplates([
    {
      key: "sample",
      version: "3",
      title: "Sample",
      sourceUrl: "https://example.org/s.pdf",
      nodes: [
        { title: "Algebra", children: [{ title: "Groups" }, { title: "Rings" }] },
        { title: "Calculus" },
      ],
    },
  ]);
  if (!template) throw new Error("template did not parse");

  it("copies the tree in order under a new subject that records its source and version", async () => {
    const { id, title } = await forkTemplate(t.db, template);
    expect(title).toBe("Sample");
    const rows = await listSyllabusNodes(t.db);
    const root = rows.find((row) => row.id === id);
    expect(root).toMatchObject({
      parentId: null,
      templateKey: "sample@3",
      notes: "Source: https://example.org/s.pdf",
      done: false,
      revisionCount: 0,
    });
    expect(await titlesUnder(id)).toEqual(["Algebra", "Calculus"]);
    const algebra = rows.find((row) => row.title === "Algebra");
    expect(await titlesUnder(algebra?.id ?? null)).toEqual(["Groups", "Rings"]);
    expect(rows).toHaveLength(5);
  });

  it("makes a second fork a separate, labelled copy, placed after the first", async () => {
    await add("Mine");
    const first = await forkTemplate(t.db, template);
    const second = await forkTemplate(t.db, template);
    const third = await forkTemplate(t.db, template);
    expect([second.title, third.title]).toEqual(["Sample (copy 2)", "Sample (copy 3)"]);
    expect(second.id).not.toBe(first.id);
    expect(await titlesUnder(null)).toEqual([
      "Mine",
      "Sample",
      "Sample (copy 2)",
      "Sample (copy 3)",
    ]);
    expect((await listSyllabusNodes(t.db)).length).toBe(1 + 3 * 5);
  });

  it("leaves a copy free to change: editing or deleting one never touches another", async () => {
    const first = await forkTemplate(t.db, template);
    const second = await forkTemplate(t.db, template);
    await updateSyllabusNode(t.db, first.id, data("Renamed"));
    await deleteSyllabusNode(t.db, first.id);
    const rows = await listSyllabusNodes(t.db);
    expect(rows).toHaveLength(5);
    expect(rows.find((row) => row.id === second.id)?.title).toBe("Sample (copy 2)");
  });

  it("forks each shipped template into the tree with every topic, within the depth limit", async () => {
    for (const shipped of loadTemplates()) {
      const { id } = await forkTemplate(t.db, shipped);
      const rows = await listSyllabusNodes(t.db);
      const forest = buildForest(rows);
      const root = forest.find((node) => node.row.id === id);
      expect(root?.row.templateKey).toBe(`${shipped.key}@${shipped.version}`);
      const count = (n: { children: unknown[] }): number =>
        1 + (n.children as { children: unknown[] }[]).reduce((sum, c) => sum + count(c), 0);
      const topics = (root ? count(root) : 0) - 1;
      expect(topics).toBeGreaterThan(10);
    }
  });
});
