import { describe, expect, it } from "vitest";
import { addJob, emptyState, moveJob } from "./records";
import { type JobFields, type LocalState, liveJobs } from "./schema";
import { closingNext, followUpsDue, searchJobs } from "./view";

const today = "2026-03-10";
const make = (rows: [string, Partial<JobFields>][]) =>
  rows.reduce<LocalState>(
    (state, [id, over], i) =>
      addJob(
        state,
        {
          organisation: `Org ${id}`,
          title: `Role ${id}`,
          sector: "PRIVATE",
          link: "",
          deadlineOn: null,
          followUpOn: null,
          notes: "",
          ...over,
        },
        1000 + i,
        id,
      ),
    emptyState(),
  );

const ids = (jobs: { id: string }[]) => jobs.map((job) => job.id);
const all = { query: "", stage: "all", sector: "all" } as const;

describe("closingNext", () => {
  it("lists jobs not yet applied to, soonest first, without passed or missing dates", () => {
    let state = make([
      ["late", { deadlineOn: "2026-04-01" }],
      ["soon", { deadlineOn: "2026-03-10" }],
      ["gone", { deadlineOn: "2026-03-09" }],
      ["none", {}],
      ["done", { deadlineOn: "2026-03-12" }],
    ]);
    state = moveJob(state, "done", "APPLIED", null, 2000);
    expect(ids(closingNext(liveJobs(state), today))).toEqual(["soon", "late"]);
  });
});

describe("followUpsDue", () => {
  it("lists due follow-ups of either sector, oldest first, not rejected ones", () => {
    let state = make([
      ["today", { followUpOn: "2026-03-10", sector: "GOVERNMENT" }],
      ["old", { followUpOn: "2026-03-01" }],
      ["later", { followUpOn: "2026-03-11" }],
      ["closed", { followUpOn: "2026-03-01" }],
    ]);
    state = moveJob(state, "closed", "REJECTED", "withdrawn", 2000);
    expect(ids(followUpsDue(liveJobs(state), today))).toEqual(["old", "today"]);
  });
});

describe("searchJobs", () => {
  const state = make([
    ["passed", { deadlineOn: "2026-03-01" }],
    ["none", { notes: "Referral from Priya" }],
    ["open", { deadlineOn: "2026-03-20", sector: "GOVERNMENT" }],
  ]);

  it("orders open deadlines first, then undated, then passed", () => {
    expect(ids(searchJobs(liveJobs(state), all, today))).toEqual(["open", "none", "passed"]);
  });

  it("searches organisation, role and notes, ignoring case", () => {
    expect(ids(searchJobs(liveJobs(state), { ...all, query: "priya" }, today))).toEqual(["none"]);
    expect(ids(searchJobs(liveJobs(state), { ...all, query: "ORG OPEN" }, today))).toEqual([
      "open",
    ]);
  });

  it("filters by sector and stage", () => {
    const government = { ...all, sector: "GOVERNMENT" } as const;
    expect(ids(searchJobs(liveJobs(state), government, today))).toEqual(["open"]);
    expect(searchJobs(liveJobs(state), { ...all, stage: "OFFER" }, today)).toEqual([]);
  });
});
