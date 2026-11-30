import { describe, expect, it } from "vitest";
import { availableTransitions, canTransition, isReopen, STAGE_LABELS } from "./lifecycle";

describe("availableTransitions", () => {
  it("moves forward along the line, may skip stages, and may be rejected", () => {
    expect(availableTransitions("DISCOVERED")).toEqual([
      "APPLIED",
      "ASSESSMENT",
      "INTERVIEW",
      "OFFER",
      "REJECTED",
    ]);
    expect(availableTransitions("INTERVIEW")).toEqual(["OFFER", "REJECTED"]);
    expect(availableTransitions("OFFER")).toEqual(["REJECTED"]);
  });

  it("lets a rejected application reopen to any stage, but not to rejected again", () => {
    expect(availableTransitions("REJECTED")).toEqual([
      "DISCOVERED",
      "APPLIED",
      "ASSESSMENT",
      "INTERVIEW",
      "OFFER",
    ]);
  });

  it("has no moves for BACKLOG or an unknown stage", () => {
    expect(availableTransitions("BACKLOG")).toEqual([]);
    expect(availableTransitions("NOPE")).toEqual([]);
  });
});

describe("canTransition and isReopen", () => {
  it.each([
    ["DISCOVERED", "APPLIED", true],
    ["DISCOVERED", "OFFER", true],
    ["APPLIED", "DISCOVERED", false],
    ["APPLIED", "APPLIED", false],
    ["INTERVIEW", "REJECTED", true],
    ["REJECTED", "REJECTED", false],
    ["REJECTED", "INTERVIEW", true],
    ["BACKLOG", "APPLIED", false],
    ["APPLIED", "BACKLOG", false],
  ])("%s to %s: %s", (from, to, expected) => {
    expect(canTransition(from, to)).toBe(expected);
  });

  it("calls only a move out of REJECTED a reopen", () => {
    expect(isReopen("REJECTED", "APPLIED")).toBe(true);
    expect(isReopen("APPLIED", "REJECTED")).toBe(false);
    expect(isReopen("APPLIED", "INTERVIEW")).toBe(false);
  });

  it("has a label for every stage a person can move to", () => {
    expect(Object.keys(STAGE_LABELS)).toHaveLength(6);
  });
});
