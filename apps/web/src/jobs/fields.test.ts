import { describe, expect, it } from "vitest";
import { canonical, describeChange } from "./fields";

describe("canonical", () => {
  it("ignores object key order, at any depth", () => {
    expect(canonical({ a: 1, b: { d: [1, { y: 1, x: 2 }], c: null } })).toBe(
      canonical({ b: { c: null, d: [1, { x: 2, y: 1 }] }, a: 1 }),
    );
  });

  it("tells different values apart and treats undefined as null", () => {
    expect(canonical("2026-03-15")).not.toBe(canonical("2026-03-16"));
    expect(canonical([1, 2])).not.toBe(canonical([2, 1]));
    expect(canonical(undefined)).toBe(canonical(null));
    expect(canonical(5)).toBe("5");
  });
});

describe("describeChange", () => {
  it("describes a change, a first value and a removal", () => {
    expect(describeChange("deadline_on", '"2026-03-15"', '"2026-04-15"')).toBe(
      "Last date to apply changed from 2026-03-15 to 2026-04-15",
    );
    expect(describeChange("vacancies", null, "12")).toBe("Vacancies set to 12");
    expect(describeChange("vacancies", "12", null)).toBe("Vacancies removed (was 12)");
  });

  it("describes long fields without their values", () => {
    expect(describeChange("eligibility_criteria", '{"a":1}', '{"a":2}')).toBe(
      "Eligibility criteria changed",
    );
  });

  it("falls back to the field name for one it does not know", () => {
    expect(describeChange("old_field", '"a"', '"b"')).toBe("old_field changed from a to b");
  });
});
