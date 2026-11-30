import { describe, expect, it } from "vitest";
import { loadSeedData, parseSeedData, type SeedData } from "./data";

const valid = (): SeedData => ({
  categories: [{ key: "cat:a", label: "A", kind: "reservation" }],
  regions: [{ key: "reg:x", name: "X", kind: "state" }],
  qualificationLevels: [{ key: "lvl:one", rank: 1, label: "One" }],
  disciplines: [
    { key: "disc:root", name: "Root", parentKey: null },
    { key: "disc:child", name: "Child", parentKey: "disc:root" },
  ],
});

describe("shipped seed files", () => {
  it("pass validation", () => {
    const data = loadSeedData();
    expect(data.categories).toHaveLength(7);
    expect(data.regions).toHaveLength(36);
    expect(data.qualificationLevels).toHaveLength(6);
    expect(data.disciplines.length).toBeGreaterThan(0);
  });

  it("list 28 states and 8 union territories", () => {
    const { regions } = loadSeedData();
    expect(regions.filter((r) => r.kind === "state")).toHaveLength(28);
    expect(regions.filter((r) => r.kind === "union_territory")).toHaveLength(8);
  });

  it("rank the qualification ladder in the ADR's order", () => {
    const { qualificationLevels } = loadSeedData();
    const ordered = [...qualificationLevels].sort((a, b) => a.rank - b.rank).map((l) => l.key);
    expect(ordered).toEqual([
      "lvl:10th",
      "lvl:12th",
      "lvl:diploma",
      "lvl:bachelor",
      "lvl:master",
      "lvl:doctorate",
    ]);
  });
});

describe("parseSeedData", () => {
  it("accepts valid data", () => {
    expect(() => parseSeedData(valid())).not.toThrow();
  });

  it("rejects a duplicate key", () => {
    const data = valid();
    data.categories.push({ key: "cat:a", label: "Again", kind: "reservation" });
    expect(() => parseSeedData(data)).toThrow(/duplicate key cat:a/);
  });

  it("rejects the reserved custom: prefix", () => {
    const data = valid();
    data.regions.push({ key: "custom:abc", name: "Mine", kind: "state" });
    expect(() => parseSeedData(data)).toThrow();
  });

  it("rejects a key from the wrong table's namespace", () => {
    const data = valid();
    data.categories.push({ key: "reg:oops", label: "Oops", kind: "reservation" });
    expect(() => parseSeedData(data)).toThrow();
  });

  it("rejects an unknown parent key", () => {
    const data = valid();
    data.disciplines.push({ key: "disc:orphan", name: "Orphan", parentKey: "disc:missing" });
    expect(() => parseSeedData(data)).toThrow(/unknown parent disc:missing/);
  });

  it("rejects a parent cycle", () => {
    const data = valid();
    data.disciplines = [
      { key: "disc:a", name: "A", parentKey: "disc:b" },
      { key: "disc:b", name: "B", parentKey: "disc:a" },
    ];
    expect(() => parseSeedData(data)).toThrow(/parent cycle/);
  });

  it("rejects a repeated rank", () => {
    const data = valid();
    data.qualificationLevels.push({ key: "lvl:two", rank: 1, label: "Two" });
    expect(() => parseSeedData(data)).toThrow(/repeats rank 1/);
  });

  it("rejects missing required fields", () => {
    const data = valid() as unknown as { categories: Record<string, unknown>[] };
    data.categories = [{ key: "cat:a", kind: "reservation" }];
    expect(() => parseSeedData(data)).toThrow();
  });
});
