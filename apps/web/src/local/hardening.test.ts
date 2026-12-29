import { describe, expect, it } from "vitest";
import { mergeRecords } from "./merge";
import {
  addJob,
  deleteJob,
  editJob,
  emptyState,
  followedUp,
  moveJob,
  restore,
  seed,
} from "./records";
import { sampleJobs } from "./sample";
import {
  isJob,
  type JobFields,
  jobFieldsSchema,
  type LocalState,
  liveJobs,
  MAX_JOBS,
  readState,
  salvage,
  stateSchema,
} from "./schema";
import { aheadOfClock, backupDue } from "./view";

const day = 86_400_000;
const fields: JobFields = {
  organisation: "Acme",
  title: "Engineer",
  sector: "PRIVATE",
  link: "",
  deadlineOn: null,
  followUpOn: "2026-01-01",
  notes: "",
};
const base = addJob(emptyState(), fields, 1000, "a");
const merged = (x: LocalState, y: LocalState) => mergeRecords(x.records, y.records).records;

describe("merge keeps what each side changed", () => {
  const notes = editJob(base, "a", { notes: "call them" }, 2000);

  it("a later stage move does not erase notes", () => {
    const moved = moveJob(base, "a", "APPLIED", null, 3000);
    for (const [x, y] of [
      [notes, moved],
      [moved, notes],
    ] as const) {
      expect(merged(x, y)[0]).toMatchObject({ notes: "call them", stage: "APPLIED" });
    }
  });

  it("nor does Done", () => {
    expect(merged(notes, followedUp(base, "a", 3000))[0]).toMatchObject({
      notes: "call them",
      followUpOn: null,
    });
  });

  it("keeps edits to different fields", () => {
    const title = editJob(base, "a", { title: "Lead" }, 3000);
    expect(merged(notes, title)[0]).toMatchObject({ notes: "call them", title: "Lead" });
  });

  it("lets a deletion win over any edit", () => {
    const gone = deleteJob(base, "a", 1500);
    const later = editJob(base, "a", { notes: "late" }, 9000);
    for (const [x, y] of [
      [gone, later],
      [later, gone],
    ] as const) {
      expect(merged(x, y)[0]).toHaveProperty("deletedAt");
    }
    expect(mergeRecords(gone.records, later.records).deletedHere).toBe(1);
  });

  it("gives one answer for three devices in any order", () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const act = (state: LocalState) => {
      const now = 2000 + random(5);
      if (random(6) === 0) return restore(state, base.records, now);
      if (!liveJobs(state).length) return state;
      const pick = random(5);
      if (pick === 0) return deleteJob(state, "a", now);
      if (pick === 1) return editJob(state, "a", { notes: `n${random(3)}` }, now);
      if (pick === 2) return editJob(state, "a", { title: `t${random(3)}` }, now);
      if (pick === 3) return followedUp(state, "a", now);
      const stage = liveJobs(state)[0]?.stage;
      return stage === "DISCOVERED" ? moveJob(state, "a", "APPLIED", null, now) : state;
    };
    const join = (x: LocalState, y: LocalState) => ({ ...x, records: merged(x, y) });
    for (let run = 0; run < 2000; run++) {
      const [a, b, c] = [act(act(base)), act(act(base)), act(act(base))] as const;
      const results = [
        join(join(a, b), c),
        join(join(c, a), b),
        join(a, join(b, c)),
        join(join(b, c), a),
      ].map((state) => state.records);
      // A restore can drop what a deleted copy held, so only its presence must agree there.
      const alive = (records: LocalState["records"]) => records.map(isJob);
      for (const other of results) expect(alive(other)).toEqual(alive(results[0] ?? []));
      expect(mergeRecords(results[0] ?? [], c.records).records).toEqual(results[0]);
    }
  });
});

describe("limits", () => {
  const full = (live: number, gone: number): LocalState => ({
    ...base,
    records: [
      ...Array.from({ length: live }, (_, i) => ({ ...liveJobs(base)[0]!, id: `j${i}` })),
      ...Array.from({ length: gone }, (_, i) => ({ id: `g${i}`, updatedAt: 1, deletedAt: 1 })),
    ],
  });

  it("does not count deleted jobs", () => {
    expect(liveJobs(addJob(full(0, MAX_JOBS), fields, 2000))).toHaveLength(1);
  });

  it("says why when full", () => {
    expect(() => addJob(full(MAX_JOBS, 0), fields, 2000)).toThrow(/5,000 applications/);
  });
});

describe("what a field accepts", () => {
  const error = (over: Partial<JobFields>) =>
    jobFieldsSchema.safeParse({ ...fields, ...over }).error?.issues[0]?.message;

  it("wants a four-digit year in range", () => {
    for (const deadlineOn of ["0026-01-01", "20260-01-01"]) {
      expect(error({ deadlineOn })).toMatch(/year/);
    }
    expect(error({ deadlineOn: "2027-03-01" })).toBeUndefined();
  });

  it("checks links", () => {
    expect(error({ link: `https://example.com/${"a".repeat(2000)}` })).toMatch(/under 2,000/);
    for (const link of ["https://a b.com", "https://.", "https://nodot"]) {
      expect(error({ link })).toMatch(/web address/);
    }
    for (const link of ["https://example.com/a?b=1", "http://कंपनी.भारत/jobs"]) {
      expect(error({ link })).toBeUndefined();
    }
  });

  it("refuses a name nobody can see, and keeps joiners", () => {
    expect(error({ organisation: "\u200b\u200b" })).toBe("Enter the organisation");
    expect(error({ organisation: "ക\u200dമ്പനി" })).toBeUndefined();
  });

  it("refuses a key that is not a key", () => {
    expect(stateSchema.safeParse({ ...base, recoveryKey: "short" }).success).toBe(false);
  });
});

describe("the backup reminder", () => {
  const exported = { ...base, lastExportAt: 10 * day, exportedChanges: base.changes };

  it("follows changes, not clocks", () => {
    expect(backupDue(exported, 30 * day)).toBe(false);
    const older = addJob(exported, fields, 5, "old");
    expect(backupDue(older, 30 * day)).toBe(true);
    expect(backupDue(older, 11 * day)).toBe(false);
  });

  it("does not trust an export time in the future", () => {
    expect(backupDue(addJob(exported, fields, 5, "b"), day)).toBe(true);
  });

  it("ignores samples, and a job added and deleted before any export", () => {
    expect(backupDue(seed(emptyState(), 1), 30 * day)).toBe(false);
    expect(backupDue(deleteJob(base, "a", 2000), 30 * day)).toBe(false);
  });

  it("notices a file from a clock that is ahead", () => {
    expect(aheadOfClock(base.records, 1000)).toBe(false);
    expect(aheadOfClock(addJob(base, fields, day, "b").records, 1000)).toBe(true);
  });
});

describe("damaged data", () => {
  it("keeps the records that can still be read", () => {
    const broken = { ...base, records: [...base.records, { id: "bad" }], recoveryKey: 5 };
    expect(() => readState(broken)).toThrow();
    const kept = salvage(broken);
    expect(kept && readState(kept).records.filter(isJob)).toHaveLength(1);
    expect(salvage({ records: "no" })).toBeNull();
  });
});

describe("sample dates", () => {
  it("are whole calendar days across a clock change", () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    const [first] = sampleJobs(new Date(2030, 2, 9, 23, 30).getTime());
    process.env.TZ = zone;
    expect(first?.deadlineOn).toBe("2030-03-11");
  });
});

describe("a job restored with Replace", () => {
  const gone = deleteJob(base, "a", 2000);

  it("survives a later merge with a device that still has the deletion", () => {
    const back = restore(gone, base.records, 3000);
    const worked = editJob(back, "a", { notes: "a month of work" }, 4000);
    for (const [x, y] of [
      [worked, gone],
      [gone, worked],
    ] as const) {
      expect(merged(x, y)[0]).toMatchObject({ notes: "a month of work" });
    }
  });

  it("also when restored on a device that never saw the deletion, or by a slow clock", () => {
    for (const back of [
      restore(emptyState(), base.records, 3000),
      restore(gone, base.records, 5),
    ]) {
      expect(merged(back, gone)[0]).not.toHaveProperty("deletedAt");
    }
  });

  it("can be deleted again", () => {
    const again = deleteJob(restore(gone, base.records, 3000), "a", 3500);
    expect(merged(again, restore(gone, base.records, 3000))[0]).toHaveProperty("deletedAt");
  });
});

describe("links", () => {
  const ok = (link: string) => jobFieldsSchema.safeParse({ ...fields, link }).success;

  it("need the two slashes, or they would open a page of this site", () => {
    for (const link of ["http:example.com", "https:example.com", "https:/x.com"]) {
      expect(ok(link)).toBe(false);
    }
  });

  it("may have a space after the host, or be on this computer", () => {
    expect(ok("https://x.com/a b")).toBe(true);
    expect(ok("http://localhost:3000/jobs")).toBe(true);
  });
});
