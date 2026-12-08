import { describe, expect, it } from "vitest";
import {
  buildForest,
  canAddChild,
  checkMove,
  MAX_DEPTH,
  nextPosition,
  pathOptions,
  shift,
  subtreeIds,
  type TreeRow,
} from "./tree";

const row = (id: string, parentId: string | null, position = 0, done = false): TreeRow => ({
  id,
  parentId,
  position,
  done,
});

//  maths
//   ├─ algebra (done)
//   └─ calculus
//        ├─ limits (done)
//        └─ series
//  physics
const rows = [
  row("maths", null, 0),
  row("physics", null, 1),
  row("calculus", "maths", 1),
  row("algebra", "maths", 0, true),
  row("series", "calculus", 1),
  row("limits", "calculus", 0, true),
];

const chain = (length: number) =>
  Array.from({ length }, (_, i) => row(`n${i}`, i === 0 ? null : `n${i - 1}`));

describe("buildForest", () => {
  it("orders siblings by position and derives each node's figures from its leaves", () => {
    const [maths, physics] = buildForest(rows);
    expect(maths?.row.id).toBe("maths");
    expect(physics?.row.id).toBe("physics");
    expect(maths?.children.map((node) => node.row.id)).toEqual(["algebra", "calculus"]);
    expect(maths).toMatchObject({ leaves: 3, doneLeaves: 2 });
    expect(physics).toMatchObject({ leaves: 1, doneLeaves: 0 });
  });

  it("ignores a parent's own done flag once it has children", () => {
    const [root] = buildForest([row("a", null, 0, true), row("b", "a", 0, false)]);
    expect(root).toMatchObject({ leaves: 1, doneLeaves: 0 });
  });

  it("breaks position ties by id so the order is stable", () => {
    const [first] = buildForest([row("b", null, 0), row("a", null, 0)]);
    expect(first?.row.id).toBe("a");
  });

  it("leaves out a row whose parent is missing and a cycle, instead of failing", () => {
    const forest = buildForest([
      row("root", null),
      row("lost", "gone"),
      row("x", "y"),
      row("y", "x"),
    ]);
    expect(forest.map((node) => node.row.id)).toEqual(["root"]);
  });

  it("stops at the depth limit", () => {
    let node = buildForest(chain(MAX_DEPTH + 3))[0];
    let depth = 1;
    while (node?.children[0]) {
      node = node.children[0];
      depth++;
    }
    expect(depth).toBe(MAX_DEPTH);
  });

  it("is empty for no rows", () => {
    expect(buildForest([])).toEqual([]);
  });
});

describe("subtreeIds", () => {
  it("lists the node and everything below it, parents first", () => {
    expect(subtreeIds(rows, "maths")).toEqual(["maths", "algebra", "calculus", "limits", "series"]);
    expect(subtreeIds(rows, "series")).toEqual(["series"]);
  });

  it("is empty for an unknown id and survives a cycle", () => {
    expect(subtreeIds(rows, "nope")).toEqual([]);
    expect(subtreeIds([row("x", "y"), row("y", "x")], "x")).toEqual(["x", "y"]);
  });
});

describe("checkMove", () => {
  it("allows a move to another parent, or to the top", () => {
    expect(checkMove(rows, "series", "physics")).toEqual({ ok: true });
    expect(checkMove(rows, "limits", null)).toEqual({ ok: true });
  });

  it("refuses a move into the node itself or its own subtree", () => {
    expect(checkMove(rows, "maths", "maths")).toEqual({ ok: false, reason: "into_itself" });
    expect(checkMove(rows, "maths", "limits")).toEqual({ ok: false, reason: "into_itself" });
  });

  it("refuses an unknown node or parent", () => {
    expect(checkMove(rows, "nope", null)).toEqual({ ok: false, reason: "not_found" });
    expect(checkMove(rows, "maths", "nope")).toEqual({ ok: false, reason: "not_found" });
  });

  it("counts the whole subtree against the depth limit", () => {
    const deep = [...chain(MAX_DEPTH - 1), row("other", null), row("leaf", "other")];
    // `other` and `leaf` are two levels; under the last chain node they would end at MAX_DEPTH + 1.
    expect(checkMove(deep, "other", `n${MAX_DEPTH - 2}`)).toEqual({
      ok: false,
      reason: "too_deep",
    });
    // A single leaf fits exactly at the limit.
    expect(checkMove(deep, "leaf", `n${MAX_DEPTH - 2}`)).toEqual({ ok: true });
  });
});

describe("canAddChild", () => {
  it("allows a new root and a child above the limit, and refuses one below it", () => {
    expect(canAddChild(rows, null)).toBe(true);
    expect(canAddChild(rows, "physics")).toBe(true);
    expect(canAddChild(chain(MAX_DEPTH), `n${MAX_DEPTH - 1}`)).toBe(false);
    expect(canAddChild(chain(MAX_DEPTH), `n${MAX_DEPTH - 2}`)).toBe(true);
    expect(canAddChild(rows, "nope")).toBe(false);
  });
});

describe("nextPosition", () => {
  it("is one after the last sibling, or 0 for the first", () => {
    expect(nextPosition(rows, "maths")).toBe(2);
    expect(nextPosition(rows, null)).toBe(2);
    expect(nextPosition(rows, "physics")).toBe(0);
  });
});

describe("shift", () => {
  it("swaps with the neighbour and returns only what changed", () => {
    expect(shift(rows, "calculus", "up")).toEqual([
      { id: "calculus", position: 0 },
      { id: "algebra", position: 1 },
    ]);
    expect(shift(rows, "algebra", "down")).toEqual([
      { id: "calculus", position: 0 },
      { id: "algebra", position: 1 },
    ]);
  });

  it("renumbers siblings that share a position or have gaps", () => {
    const messy = [row("a", null, 5), row("b", null, 5), row("c", null, 9)];
    expect(shift(messy, "c", "up")).toEqual([
      { id: "a", position: 0 },
      { id: "c", position: 1 },
      { id: "b", position: 2 },
    ]);
  });

  it("does nothing at either end or for an unknown node", () => {
    expect(shift(rows, "algebra", "up")).toEqual([]);
    expect(shift(rows, "calculus", "down")).toEqual([]);
    expect(shift(rows, "nope", "up")).toEqual([]);
  });
});

describe("a 2,000-node tree", () => {
  // 13 subjects of 5 topics of 5 sub-topics of 5 leaves, cut to 2,000 rows (parents come first).
  const all: TreeRow[] = [];
  for (let s = 0; s < 13; s++) {
    all.push(row(`s${s}`, null, s));
    for (let t = 0; t < 5; t++) {
      all.push(row(`s${s}t${t}`, `s${s}`, t));
      for (let u = 0; u < 5; u++) {
        all.push(row(`s${s}t${t}u${u}`, `s${s}t${t}`, u));
        for (let v = 0; v < 5; v++) {
          all.push(row(`s${s}t${t}u${u}v${v}`, `s${s}t${t}u${u}`, v, v % 2 === 0));
        }
      }
    }
  }

  const big = all.slice(0, 2000);

  it("builds, counts and checks a move correctly, and quickly", () => {
    expect(big.length).toBe(2000);
    const started = performance.now();
    const forest = buildForest(big);
    const fits = checkMove(big, "s0", "s7t4u4");
    const cycle = checkMove(big, "s0", "s0t4u4v0");
    const ids = subtreeIds(big, "s0");
    const elapsed = performance.now() - started;

    expect(forest).toHaveLength(13);
    const leaves = forest.reduce((sum, node) => sum + node.leaves, 0);
    const bottom = big.filter((r) => r.id.includes("v")).length;
    expect(leaves).toBe(bottom);
    expect(fits).toEqual({ ok: true });
    expect(cycle).toEqual({ ok: false, reason: "into_itself" });
    expect(ids[0]).toBe("s0");
    expect(elapsed).toBeLessThan(1000);
  });
});

describe("pathOptions", () => {
  const titled = rows.map((r) => ({ ...r, title: r.id }));

  it("lists every node with its path, in tree order", () => {
    expect(pathOptions(buildForest(titled))).toEqual([
      { value: "maths", label: "maths" },
      { value: "algebra", label: "maths › algebra" },
      { value: "calculus", label: "maths › calculus" },
      { value: "limits", label: "maths › calculus › limits" },
      { value: "series", label: "maths › calculus › series" },
      { value: "physics", label: "physics" },
    ]);
  });

  it("leaves out the excluded nodes and everything under them", () => {
    const exclude = new Set(subtreeIds(titled, "calculus"));
    expect(pathOptions(buildForest(titled), exclude).map((o) => o.value)).toEqual([
      "maths",
      "algebra",
      "physics",
    ]);
  });
});
