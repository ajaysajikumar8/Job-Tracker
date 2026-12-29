import { describe, expect, it } from "vitest";
import { addJob, emptyState } from "./records";
import { readState, UnreadableStateError } from "./schema";

const fields = {
  organisation: "Acme",
  title: "Engineer",
  sector: "PRIVATE",
  link: "",
  deadlineOn: null,
  followUpOn: null,
  notes: "",
} as const;

const failure = (stored: unknown) => {
  try {
    readState(stored);
  } catch (error) {
    return error;
  }
  throw new Error("read without failing");
};

describe("reading what is stored", () => {
  it("returns good data", () => {
    const state = addJob(emptyState(), fields, 1000);
    expect(readState(state)).toEqual(state);
  });

  it("calls damaged data damaged, in plain words", () => {
    for (const stored of [{ nonsense: true }, "text", null, { ...emptyState(), records: [{}] }]) {
      const error = failure(stored);
      expect(error).toBeInstanceOf(UnreadableStateError);
      expect(error).toMatchObject({ newer: false });
      expect((error as Error).message).not.toContain("{");
    }
  });

  it("knows data from a newer version from damaged data", () => {
    expect(failure({ ...emptyState(), version: 2, more: 1 })).toMatchObject({ newer: true });
  });
});
