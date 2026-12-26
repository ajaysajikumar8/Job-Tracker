import { describe, expect, it } from "vitest";
import { scoreSyllabus } from "./score";
import { buildForest } from "./tree";

type Topic = { done?: boolean; revisions?: number; dueOn?: string };

const row = (id: string, parentId: string | null, position: number, topic: Topic = {}) => ({
  id,
  parentId,
  position,
  title: id,
  done: topic.done ?? false,
  revisionCount: topic.revisions ?? 0,
  dueOn: topic.dueOn ?? null,
});

/** A subject "s" whose leaves are the given topics, named t0, t1, … */
const subject = (...topics: Topic[]) => {
  const [root] = buildForest([
    row("s", null, 0),
    ...topics.map((topic, i) => row(`t${i}`, "s", i, topic)),
  ]);
  if (!root) throw new Error("no root");
  return scoreSyllabus(root);
};

describe("scoreSyllabus", () => {
  it("is null without topics, not zero", () => {
    expect(subject()).toBeNull();
  });

  it("is zero before anything is ticked", () => {
    expect(subject({}, {})).toMatchObject({ topics: 2, done: 0, coverage: 0, score: 0 });
  });

  it("is full when every topic is ticked and revised three times or more", () => {
    expect(subject({ done: true, revisions: 3 }, { done: true, revisions: 9 })).toMatchObject({
      coverage: 100,
      confidence: 100,
      score: 100,
      weakest: [],
    });
  });

  it("gives coverage and confidence equal weight", () => {
    const full = { done: true, revisions: 3 };
    const ticked = { done: true };
    expect(subject(full, full, full, ticked, ticked, ticked, {}, {}, {}, {})).toMatchObject({
      coverage: 60,
      confidence: 30,
      score: 45,
    });
  });

  it("ignores the revisions a topic kept after being unticked", () => {
    expect(subject({ revisions: 3 })).toMatchObject({ confidence: 0, score: 0 });
  });

  it("lists unticked topics first, then the least revised, then the earliest due", () => {
    const found = subject(
      { done: true, revisions: 2, dueOn: "2026-01-01" },
      { done: true, revisions: 1, dueOn: "2026-03-01" },
      {},
      { done: true, revisions: 1, dueOn: "2026-02-01" },
      { done: true, revisions: 3 },
      {},
    );
    expect(found?.weakest.map((t) => t.id)).toEqual(["t2", "t5", "t3", "t1", "t0"]);
  });

  it("counts only the leaves, under any depth, and names them by their path", () => {
    const [root] = buildForest([
      row("GATE", null, 0),
      row("CS", "GATE", 0, { done: true }),
      row("Graphs", "CS", 0, { done: true }),
      row("Trees", "CS", 1),
      row("Aptitude", "GATE", 1),
    ]);
    const found = root && scoreSyllabus(root);
    expect(found).toMatchObject({ topics: 3, done: 1, coverage: 33 });
    expect(found?.weakest.map((t) => t.path)).toEqual(["CS › Trees", "Aptitude", "CS › Graphs"]);
  });
});
