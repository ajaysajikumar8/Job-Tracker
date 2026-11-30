import { describe, expect, it } from "vitest";
import { calibrationFor, cosineSimilarity, FIT_VERSION, fitFromCosine } from "./fit";

describe("cosineSimilarity", () => {
  it("is 1 for the same direction at any length, 0 for orthogonal, -1 for opposite", () => {
    expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 5])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 1], [-1, -1])).toBeCloseTo(-1);
  });

  it("is 0, not NaN, when a vector has no length", () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});

describe("fitFromCosine", () => {
  const model = "nomic-embed-text";

  it("maps the floor to 0 and the ceiling to 100, and clamps beyond them", () => {
    expect(fitFromCosine(0.4, model)).toBe(0);
    expect(fitFromCosine(0.75, model)).toBe(100);
    expect(fitFromCosine(0.1, model)).toBe(0);
    expect(fitFromCosine(-1, model)).toBe(0);
    expect(fitFromCosine(1, model)).toBe(100);
  });

  it("is straight in between, to one decimal, and never falls as similarity rises", () => {
    expect(fitFromCosine(0.575, model)).toBe(50);
    let previous = -1;
    for (let cosine = 0.3; cosine <= 0.9; cosine += 0.01) {
      const score = fitFromCosine(cosine, model);
      expect(score).toBeGreaterThanOrEqual(previous);
      previous = score;
    }
  });
});

describe("calibrationFor", () => {
  it("knows nomic-embed-text, with or without a tag", () => {
    expect(calibrationFor("nomic-embed-text").calibrated).toBe(true);
    expect(calibrationFor("nomic-embed-text:latest").calibrated).toBe(true);
  });

  it("uses the default for any other model and says it was not measured", () => {
    const other = calibrationFor("embeddinggemma");
    expect(other.calibrated).toBe(false);
    expect(other).toMatchObject({ floor: 0.4, ceiling: 0.75 });
  });

  it("has a version to bump when a calibration changes", () => {
    expect(FIT_VERSION).toBe("fit-1");
  });
});
