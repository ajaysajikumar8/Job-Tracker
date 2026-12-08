import { describe, expect, it } from "vitest";
import { addDays, dueSubjects, nextDueOn, type RevisionRow } from "./revision";

describe("addDays", () => {
  it.each([
    ["2026-12-07", 1, "2026-12-08"],
    ["2026-12-30", 3, "2027-01-02"],
    ["2026-02-27", 3, "2026-03-02"],
    ["2028-02-27", 3, "2028-03-01"], // a leap year
    ["2026-12-07", 21, "2026-12-28"],
    ["2026-12-07", 0, "2026-12-07"],
  ])("%s plus %i days is %s", (from, days, to) => {
    expect(addDays(from, days)).toBe(to);
  });

  it("refuses a date that is not real", () => {
    expect(() => addDays("2026-02-30", 1)).toThrow();
  });
});

describe("nextDueOn", () => {
  it("climbs the ladder 1, 3, 7, 21 and stays at 21", () => {
    const gaps = [0, 1, 2, 3, 4, 10].map((count) => {
      const due = nextDueOn("2026-12-01", count);
      return Number(due.slice(8)) - 1;
    });
    expect(gaps).toEqual([1, 3, 7, 21, 21, 21]);
  });

  it("treats a negative count as the start", () => {
    expect(nextDueOn("2026-12-01", -2)).toBe("2026-12-02");
  });
});

describe("dueSubjects", () => {
  const row = (
    id: string,
    parentId: string | null,
    extra: Partial<RevisionRow> = {},
  ): RevisionRow => ({
    id,
    parentId,
    position: 0,
    title: id,
    done: false,
    dueOn: null,
    ...extra,
  });
  const today = "2026-12-07";

  const rows = [
    row("maths", null, { position: 0 }),
    row("calculus", "maths"),
    row("limits", "calculus", { done: true, dueOn: "2026-12-05" }),
    row("series", "calculus", { done: true, dueOn: "2026-12-07" }),
    row("algebra", "maths", { done: true, dueOn: "2026-12-09" }),
    row("physics", null, { position: 1 }),
    row("optics", "physics", { done: true, dueOn: "2026-12-01" }),
    row("untouched", "physics", { done: false, dueOn: "2026-12-01" }),
    row("history", null, { position: 2, done: true, dueOn: "2026-12-01" }),
  ];

  it("counts due ticked topics per subject, with the latest due date as the key", () => {
    expect(dueSubjects(rows, today)).toEqual([
      { rootId: "maths", title: "maths", due: 2, latestDue: "2026-12-07" },
      { rootId: "physics", title: "physics", due: 1, latestDue: "2026-12-01" },
      { rootId: "history", title: "history", due: 1, latestDue: "2026-12-01" },
    ]);
  });

  it("counts a topic due today and not one due tomorrow", () => {
    expect(dueSubjects(rows, "2026-12-06")[0]).toMatchObject({ due: 1, latestDue: "2026-12-05" });
    expect(dueSubjects(rows, "2026-12-04")).toEqual([
      { rootId: "physics", title: "physics", due: 1, latestDue: "2026-12-01" },
      { rootId: "history", title: "history", due: 1, latestDue: "2026-12-01" },
    ]);
  });

  it("ignores a parent's own flags and a topic that is not ticked", () => {
    const parentOnly = [
      row("a", null, { done: true, dueOn: "2026-12-01" }),
      row("b", "a", { done: false }),
    ];
    expect(dueSubjects(parentOnly, today)).toEqual([]);
  });

  it("is empty when nothing is due", () => {
    expect(dueSubjects([], today)).toEqual([]);
    expect(dueSubjects(rows, "2026-11-01")).toEqual([]);
  });
});
