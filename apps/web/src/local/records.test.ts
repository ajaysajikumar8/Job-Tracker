import { describe, expect, it } from "vitest";
import {
  addJob,
  clearSample,
  deleteJob,
  editJob,
  emptyState,
  followedUp,
  moveJob,
  resetSample,
  seed,
} from "./records";
import { sampleJobs } from "./sample";
import { type JobFields, jobFieldsSchema, liveJobs, stateSchema } from "./schema";

const NOW = Date.parse("2026-03-10T10:00:00Z");
const fields: JobFields = {
  organisation: "Acme",
  title: "Engineer",
  sector: "PRIVATE",
  link: "https://example.com/job",
  deadlineOn: "2026-03-20",
  followUpOn: null,
  notes: "",
};

const one = () => addJob(emptyState(), fields, NOW, "a");

describe("jobs", () => {
  it("adds a job at Discovered with its first history entry", () => {
    const [job] = liveJobs(one());
    expect(job).toMatchObject({ id: "a", stage: "DISCOVERED", updatedAt: NOW, sample: false });
    expect(job?.history).toMatchObject([{ from: null, to: "DISCOVERED", at: NOW }]);
  });

  it("validates fields, trimming text and refusing a script link", () => {
    expect(() => addJob(emptyState(), { ...fields, organisation: "  " }, NOW)).toThrow();
    expect(() => addJob(emptyState(), { ...fields, link: "javascript:alert(1)" }, NOW)).toThrow();
    expect(() => addJob(emptyState(), { ...fields, deadlineOn: "2026-02-30" }, NOW)).toThrow();
    const [job] = liveJobs(addJob(emptyState(), { ...fields, title: "  Dev  ", link: "" }, NOW));
    expect(job?.title).toBe("Dev");
  });

  it.each(["javascript:alert(1)", "not a link"])("explains what a link should be: %s", (link) => {
    const result = jobFieldsSchema.safeParse({ ...fields, link });
    expect(result.error?.issues[0]?.message).toBe("Enter a web address starting with https://");
  });

  it("never keeps a field it does not know, such as a date of birth", () => {
    const extra = { ...fields, dob: "2000-01-01" } as JobFields;
    expect(() => addJob(emptyState(), extra, NOW)).toThrow();
  });

  it("edits a job and always moves updatedAt forward, even with a slow clock", () => {
    const state = editJob(one(), "a", { ...fields, title: "Lead" }, NOW - 5000);
    expect(liveJobs(state)[0]).toMatchObject({ title: "Lead", updatedAt: NOW + 1 });
  });

  it("moves along the stages and records each move", () => {
    const state = moveJob(one(), "a", "APPLIED", null, NOW + 10);
    const [job] = liveJobs(state);
    expect(job?.stage).toBe("APPLIED");
    expect(job?.history.at(-1)).toMatchObject({ from: "DISCOVERED", to: "APPLIED" });
  });

  it("refuses a move backwards, and a rejection without a reason", () => {
    const applied = moveJob(one(), "a", "APPLIED", null, NOW + 1);
    expect(() => moveJob(applied, "a", "DISCOVERED", null, NOW + 2)).toThrow();
    expect(() => moveJob(applied, "a", "REJECTED", null, NOW + 2)).toThrow();
    const rejected = moveJob(applied, "a", "REJECTED", "no_response", NOW + 2);
    expect(liveJobs(rejected)[0]?.rejectionReason).toBe("no_response");
    const reopened = moveJob(rejected, "a", "INTERVIEW", null, NOW + 3);
    expect(liveJobs(reopened)[0]?.rejectionReason).toBeNull();
  });

  it("deletes to a marker that holds none of the contents", () => {
    const state = deleteJob(one(), "a", NOW + 1);
    expect(liveJobs(state)).toEqual([]);
    expect(state.records).toEqual([{ id: "a", updatedAt: NOW + 1, deletedAt: NOW + 1 }]);
  });

  it("clears a follow-up date once done", () => {
    const due = addJob(emptyState(), { ...fields, followUpOn: "2026-03-09" }, NOW, "a");
    expect(liveJobs(followedUp(due, "a", NOW + 1))[0]?.followUpOn).toBeNull();
  });

  it("says so when the job is gone", () => {
    expect(() => editJob(deleteJob(one(), "a", NOW), "a", fields, NOW)).toThrow(/no longer/);
  });
});

describe("changes that must not undo others", () => {
  it("writes only the fields that were changed", () => {
    const elsewhere = editJob(one(), "a", { notes: "from the other tab" }, NOW + 1);
    const state = editJob(elsewhere, "a", { title: "Lead" }, NOW + 2);
    expect(liveJobs(state)[0]).toMatchObject({ title: "Lead", notes: "from the other tab" });
  });

  it("stamps a stage change on its own", () => {
    const moved = moveJob(one(), "a", "APPLIED", null, NOW + 10);
    const edited = editJob(moved, "a", { notes: "n" }, NOW + 20);
    expect(liveJobs(edited)[0]).toMatchObject({ stageAt: NOW + 10, updatedAt: NOW + 20 });
  });

  it("refuses a record past the limit in plain words", () => {
    const [job] = liveJobs(one());
    const full = { ...emptyState(), records: Array(5000).fill(job) };
    expect(() => addJob(full, fields, NOW)).toThrow(/at most 5,000/);
  });
});

describe("sample data", () => {
  it("is seeded once, only on a device that has never opened the app", () => {
    const first = seed(emptyState(), NOW);
    expect(liveJobs(first).length).toBe(sampleJobs(NOW).length);
    expect(liveJobs(first).every((job) => job.sample)).toBe(true);
    expect(seed(first, NOW + 1)).toBe(first);
    expect(seed(clearSample(first), NOW + 1).records).toEqual([]);
  });

  it("is cleared without markers, keeping what the user added", () => {
    const state = addJob(seed(emptyState(), NOW), fields, NOW, "mine");
    expect(clearSample(state).records.map((r) => r.id)).toEqual(["mine"]);
  });

  it("can be reset without touching the user's own jobs", () => {
    const seeded = addJob(seed(emptyState(), NOW), fields, NOW, "mine");
    const first = liveJobs(seeded)[0];
    const reset = resetSample(deleteJob(seeded, first?.id ?? "", NOW + 1), NOW + 2);
    expect(liveJobs(reset).length).toBe(sampleJobs(NOW).length + 1);
  });

  it("removes a deleted sample job outright, so no marker is left behind", () => {
    const seeded = seed(emptyState(), NOW);
    const id = liveJobs(seeded)[0]?.id ?? "";
    expect(deleteJob(seeded, id, NOW + 1).records.some((r) => r.id === id)).toBe(false);
  });

  it("makes an edited sample job the user's own", () => {
    const seeded = seed(emptyState(), NOW);
    const id = liveJobs(seeded)[0]?.id ?? "";
    const state = clearSample(editJob(seeded, id, { title: "Real role" }, NOW + 1));
    expect(liveJobs(state)).toMatchObject([{ title: "Real role", sample: false }]);
  });

  it("never gives two devices the same sample id", () => {
    const ids = (state: ReturnType<typeof emptyState>) => liveJobs(state).map((job) => job.id);
    const other = ids(seed(emptyState(), NOW));
    expect(ids(seed(emptyState(), NOW)).filter((id) => other.includes(id))).toEqual([]);
  });

  it("is valid against the stored schema", () => {
    expect(() => stateSchema.parse(seed(emptyState(), NOW))).not.toThrow();
  });
});
