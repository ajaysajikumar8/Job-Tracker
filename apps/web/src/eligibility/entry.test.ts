import { describe, expect, it } from "vitest";
import { completedYears } from "./dates";
import {
  AGE_BOUND_MANUAL_CHECK,
  maxFromEarliestBirth,
  minFromLatestBirth,
  normaliseMaxAge,
  resolveAsOn,
  shouldOfferAsOnUpdate,
} from "./entry";

describe("normaliseMaxAge", () => {
  it.each([
    ["not_above", 30, 30],
    ["years", 30, 30],
    ["below", 30, 29],
    ["below", 1, 0],
    ["not_above", 0, 0],
  ] as const)("%s %i stores %i", (wording, n, expected) => {
    expect(normaliseMaxAge(wording, n)).toBe(expected);
  });

  it.each([
    ["below", 0],
    ["not_above", -1],
    ["years", 30.5],
    ["years", Number.NaN],
  ] as const)("rejects %s %s", (wording, n) => {
    expect(() => normaliseMaxAge(wording, n)).toThrow(RangeError);
  });
});

describe("resolveAsOn", () => {
  it("uses the deadline for last_date, and waits while there is none", () => {
    expect(resolveAsOn("last_date", { deadline: "2026-03-15" })).toBe("2026-03-15");
    expect(resolveAsOn("last_date", {})).toBeUndefined();
  });

  it("uses 1 January of the year for jan_1, and waits while there is no year", () => {
    expect(resolveAsOn("jan_1", { year: 2026 })).toBe("2026-01-01");
    expect(resolveAsOn("jan_1", {})).toBeUndefined();
  });

  it("uses the typed date for custom, and waits while there is none", () => {
    expect(resolveAsOn("custom", { custom: "2025-07-01" })).toBe("2025-07-01");
    expect(resolveAsOn("custom", {})).toBeUndefined();
  });

  it("throws on a malformed or impossible date", () => {
    expect(() => resolveAsOn("custom", { custom: "2026-02-30" })).toThrow(RangeError);
    expect(() => resolveAsOn("last_date", { deadline: "15/03/2026" })).toThrow(RangeError);
    expect(() => resolveAsOn("jan_1", { year: 20260 })).toThrow(RangeError);
  });
});

describe("shouldOfferAsOnUpdate", () => {
  it("asks only for last_date when the deadline moved", () => {
    expect(shouldOfferAsOnUpdate("last_date", "2026-03-15", "2026-04-15")).toBe(true);
  });

  it.each([
    ["last_date", "2026-03-15", "2026-03-15"], // unchanged
    ["last_date", "2026-03-15", undefined], // deadline removed: nothing to offer
    ["last_date", "", "2026-04-15"], // no cutoff chosen yet: nothing to move
    ["jan_1", "2026-01-01", "2026-04-15"],
    ["custom", "2025-07-01", "2026-04-15"],
    [undefined, "2025-07-01", "2026-04-15"],
  ] as const)("does not ask for %s, as_on %s, new deadline %s", (basis, asOn, deadline) => {
    expect(shouldOfferAsOnUpdate(basis, asOn, deadline)).toBe(false);
  });
});

describe("date-bound limits", () => {
  it("converts an aligned maximum: born on or after 1995-01-02 is 30 on 2026-01-01", () => {
    expect(maxFromEarliestBirth("1995-01-02", "2026-01-01")).toEqual({
      years: 30,
      boundary: "1995-01-02",
      aligned: true,
    });
  });

  it("flags a misaligned maximum and shows the date the number really admits", () => {
    expect(maxFromEarliestBirth("1995-03-01", "2026-01-01")).toEqual({
      years: 30,
      boundary: "1995-01-02",
      aligned: false,
    });
  });

  it("converts an aligned minimum: born on or before 2008-01-01 is 18 on 2026-01-01", () => {
    expect(minFromLatestBirth("2008-01-01", "2026-01-01")).toEqual({
      years: 18,
      boundary: "2008-01-01",
      aligned: true,
    });
  });

  it("flags a misaligned minimum", () => {
    expect(minFromLatestBirth("2007-06-30", "2026-01-01")).toEqual({
      years: 18,
      boundary: "2008-01-01",
      aligned: false,
    });
  });

  it("handles a cutoff on 29 February and a birth on 29 February", () => {
    // 2024-02-29 cutoff, limit 30: one year too old if born on or before 1993-02-28.
    expect(maxFromEarliestBirth("1993-03-01", "2024-02-29")).toMatchObject({
      years: 30,
      aligned: true,
    });
    // A 29 February birth is counted as 1 March in non-leap years, so 1996-02-29 is the earliest
    // admitted for a 29-year limit on 2026-02-28.
    expect(maxFromEarliestBirth("1996-02-29", "2026-02-28")).toMatchObject({
      years: 29,
      boundary: "1996-02-29",
      aligned: true,
    });
  });

  it("rejects a birth date after the cutoff", () => {
    expect(() => maxFromEarliestBirth("2027-01-01", "2026-01-01")).toThrow(RangeError);
    expect(() => minFromLatestBirth("2027-01-01", "2026-01-01")).toThrow(RangeError);
  });

  it("names the manual check the form appends after a confirmed misaligned bound", () => {
    expect(AGE_BOUND_MANUAL_CHECK).toBe(
      "Age bound was given as a birth date; check borderline birth dates",
    );
  });
});

// Every birth date over several years, against cutoffs around the leap-day edges. The stored
// number must admit exactly the people the boundary says, as the engine's own age function sees it.
function* days(from: string, to: string) {
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) {
    yield new Date(t).toISOString().slice(0, 10);
  }
}
const shift = (date: string, by: number) =>
  new Date(Date.parse(date) + by * 86_400_000).toISOString().slice(0, 10);
const cutoffs = [
  "2026-01-01",
  "2026-02-28",
  "2026-03-01",
  "2024-02-28",
  "2024-02-29",
  "2025-12-31",
];

describe("round trip against the engine's age function", () => {
  it.each(cutoffs)("maximum, cutoff %s", (asOn) => {
    for (const typed of days("1990-01-01", "1997-12-31")) {
      const { years, boundary, aligned } = maxFromEarliestBirth(typed, asOn);
      expect(years).toBe(completedYears(typed, asOn));
      expect(completedYears(boundary, asOn)).toBe(years); // admitted
      expect(completedYears(shift(boundary, -1), asOn)).toBe(years + 1); // one day earlier is too old
      expect(boundary <= typed).toBe(true);
      expect(aligned).toBe(boundary === typed);
    }
  });

  it.each(cutoffs)("minimum, cutoff %s", (asOn) => {
    for (const typed of days("2003-01-01", "2010-12-31")) {
      const { years, boundary, aligned } = minFromLatestBirth(typed, asOn);
      expect(years).toBe(completedYears(typed, asOn));
      expect(completedYears(boundary, asOn)).toBe(years); // admitted
      expect(completedYears(shift(boundary, 1), asOn)).toBe(years - 1); // one day later is too young
      expect(boundary >= typed).toBe(true);
      expect(aligned).toBe(boundary === typed);
    }
  });
});
