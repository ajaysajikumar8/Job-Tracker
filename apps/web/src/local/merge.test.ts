import { describe, expect, it } from "vitest";
import { mergeRecords } from "./merge";
import { addJob, deleteJob, editJob, emptyState, moveJob, seed } from "./records";
import type { JobFields } from "./schema";

const fields: JobFields = {
  organisation: "Acme",
  title: "Engineer",
  sector: "PRIVATE",
  link: "",
  deadlineOn: null,
  followUpOn: null,
  notes: "",
};
const base = addJob(emptyState(), fields, 1000, "a");

describe("mergeRecords", () => {
  it("adds what only the other side has and keeps what only this side has", () => {
    const other = addJob(emptyState(), fields, 1000, "b");
    const { records, added } = mergeRecords(base.records, other.records);
    expect(records.map((r) => r.id).sort()).toEqual(["a", "b"]);
    expect(added).toBe(1);
  });

  it("takes the newer edit, from either side", () => {
    const newer = editJob(base, "a", { ...fields, title: "New" }, 2000);
    for (const [left, right] of [
      [base, newer],
      [newer, base],
    ]) {
      const [record] = mergeRecords(left?.records ?? [], right?.records ?? []).records;
      expect(record).toMatchObject({ title: "New" });
    }
  });

  it("removes a job deleted on the other side", () => {
    const deleted = deleteJob(base, "a", 2000);
    expect(mergeRecords(base.records, deleted.records)).toMatchObject({ removed: 1 });
    expect(mergeRecords(base.records, deleted.records).records[0]).toHaveProperty("deletedAt");
  });

  it("keeps both sides' history", () => {
    const here = moveJob(base, "a", "APPLIED", null, 2000);
    const there = moveJob(base, "a", "INTERVIEW", null, 3000);
    const [record] = mergeRecords(here.records, there.records).records;
    expect(record && "history" in record && record.history.map((h) => h.to)).toEqual([
      "DISCOVERED",
      "APPLIED",
      "INTERVIEW",
    ]);
  });

  it("keeps a stage change when the other side edited text later", () => {
    const moved = moveJob(base, "a", "APPLIED", null, 2000);
    const edited = editJob(base, "a", { notes: "later note" }, 3000);
    for (const [left, right] of [
      [moved, edited],
      [edited, moved],
    ]) {
      const [record] = mergeRecords(left?.records ?? [], right?.records ?? []).records;
      expect(record).toMatchObject({ stage: "APPLIED", notes: "later note" });
    }
  });

  it("gives the same result whichever side is merged first", () => {
    const x = editJob(base, "a", { ...fields, title: "X" }, 2000);
    const y = editJob(base, "a", { ...fields, title: "Y" }, 2000);
    expect(mergeRecords(x.records, y.records).records).toEqual(
      mergeRecords(y.records, x.records).records,
    );
  });

  it("counts nothing when both sides are the same", () => {
    expect(mergeRecords(base.records, base.records)).toMatchObject({
      added: 0,
      updated: 0,
      removed: 0,
    });
  });

  it("never takes sample jobs from the other side", () => {
    const sample = seed(emptyState(), 1000);
    expect(mergeRecords(base.records, sample.records).records).toHaveLength(1);
  });
});
