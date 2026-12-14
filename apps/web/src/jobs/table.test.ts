import { describe, expect, it } from "vitest";
import {
  DEFAULT_STATE,
  daysUntil,
  deadlineLabel,
  eligibilityRank,
  filterRows,
  isFiltered,
  localDate,
  parseTableState,
  stageRank,
  type TableRow,
  type TableState,
  tableStateToSearch,
} from "./table";

const today = "2026-03-10";
const row = (id: string, extra: Partial<TableRow> = {}): TableRow => ({
  id,
  organization: "Kerala PSC",
  title: "Junior Assistant",
  deadlineOn: null,
  vacancies: null,
  recruiterName: null,
  fitScore: null,
  fitStale: false,
  enteredAt: null,
  stage: "DISCOVERED",
  eligibilityStatus: "not_evaluated",
  ...extra,
});
const state = (patch: Partial<TableState>): TableState => ({ ...DEFAULT_STATE, ...patch });
const ids = (rows: TableRow[]) => rows.map((r) => r.id);

describe("URL state", () => {
  const parse = (query: string) => parseTableState(new URLSearchParams(query));

  it("starts from the defaults and writes an empty query for them", () => {
    expect(parse("")).toEqual(DEFAULT_STATE);
    expect(tableStateToSearch(DEFAULT_STATE)).toBe("");
  });

  it("round-trips a full state", () => {
    const full = state({
      q: "clerk",
      stage: "APPLIED",
      deadline: "soon",
      eligibility: "eligible",
      sort: "title",
      dir: "desc",
      page: 3,
      size: 25,
    });
    expect(parse(tableStateToSearch(full))).toEqual(full);
  });

  it("falls back to defaults for unknown or malformed values", () => {
    expect(parse("stage=DONE&deadline=never&eligibility=maybe&sort=colour&dir=up&page=-2")).toEqual(
      DEFAULT_STATE,
    );
    expect(parse("page=1.5").page).toBe(1);
    expect(parse("page=abc").page).toBe(1);
  });

  it("accepts only the offered page sizes", () => {
    expect(parse("size=100").size).toBe(100);
    for (const size of ["0", "30", "99999", "abc"]) {
      expect(parse(`size=${size}`).size).toBe(50);
    }
  });

  it("caps the search text", () => {
    expect(parse(`q=${"a".repeat(500)}`).q).toHaveLength(100);
  });
});

describe("dates", () => {
  it("formats the local date with padding", () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(localDate(new Date(2026, 11, 31, 0, 1))).toBe("2026-12-31");
  });

  it("counts whole days between plain dates, across month and leap-year ends", () => {
    expect(daysUntil("2026-03-10", today)).toBe(0);
    expect(daysUntil("2026-03-11", today)).toBe(1);
    expect(daysUntil("2026-03-09", today)).toBe(-1);
    expect(daysUntil("2026-04-10", today)).toBe(31);
    expect(daysUntil("2024-03-01", "2024-02-28")).toBe(2);
  });

  it("labels a deadline", () => {
    expect(deadlineLabel(null, today)).toBe("No deadline");
    expect(deadlineLabel("2026-03-01", today)).toBe("closed");
    expect(deadlineLabel("2026-03-10", today)).toBe("today");
    expect(deadlineLabel("2026-03-11", today)).toBe("tomorrow");
    expect(deadlineLabel("2026-03-25", today)).toBe("in 15 days");
  });
});

describe("filterRows", () => {
  const rows = [
    row("none"),
    row("past", { deadlineOn: "2026-03-01", stage: "REJECTED", eligibilityStatus: "ineligible" }),
    row("today", { deadlineOn: "2026-03-10", stage: "APPLIED", eligibilityStatus: "eligible" }),
    row("week", { deadlineOn: "2026-03-17", title: "Staff Nurse", organization: "AIIMS" }),
    row("later", { deadlineOn: "2026-03-18", eligibilityStatus: "needs_info" }),
  ];

  it("keeps everything with the default state", () => {
    expect(ids(filterRows(rows, DEFAULT_STATE, today))).toEqual([
      "none",
      "past",
      "today",
      "week",
      "later",
    ]);
  });

  it("searches title and organisation, ignoring case and surrounding spaces", () => {
    expect(ids(filterRows(rows, state({ q: " nurse " }), today))).toEqual(["week"]);
    expect(ids(filterRows(rows, state({ q: "aiims" }), today))).toEqual(["week"]);
    expect(ids(filterRows(rows, state({ q: "zzz" }), today))).toEqual([]);
  });

  it("filters by stage and by eligibility", () => {
    expect(ids(filterRows(rows, state({ stage: "APPLIED" }), today))).toEqual(["today"]);
    expect(ids(filterRows(rows, state({ eligibility: "needs_info" }), today))).toEqual(["later"]);
  });

  it("filters by deadline: open keeps undated, soon is 0 to 7 days, closed needs a past date", () => {
    expect(ids(filterRows(rows, state({ deadline: "open" }), today))).toEqual([
      "none",
      "today",
      "week",
      "later",
    ]);
    expect(ids(filterRows(rows, state({ deadline: "soon" }), today))).toEqual(["today", "week"]);
    expect(ids(filterRows(rows, state({ deadline: "closed" }), today))).toEqual(["past"]);
  });

  it("combines filters", () => {
    expect(ids(filterRows(rows, state({ deadline: "open", stage: "DISCOVERED" }), today))).toEqual([
      "none",
      "week",
      "later",
    ]);
  });
});

describe("helpers", () => {
  it("knows when a filter is active", () => {
    expect(isFiltered(DEFAULT_STATE)).toBe(false);
    for (const patch of [
      { q: "a" },
      { stage: "APPLIED" },
      { deadline: "open" },
      { eligibility: "eligible" },
    ] as const) {
      expect(isFiltered(state(patch))).toBe(true);
    }
    expect(isFiltered(state({ sort: "title", dir: "desc", page: 4, size: 100 }))).toBe(false);
  });

  it("ranks stages along the lifecycle and eligibility from best to worst", () => {
    expect(stageRank("DISCOVERED")).toBeLessThan(stageRank("OFFER"));
    expect(stageRank("OFFER")).toBeLessThan(stageRank("REJECTED"));
    expect(eligibilityRank("eligible")).toBeLessThan(eligibilityRank("ineligible"));
  });
});
