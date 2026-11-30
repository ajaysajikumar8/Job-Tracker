import { describe, expect, it } from "vitest";
import {
  completedYears,
  daysInMonth,
  formatDate,
  isLeapYear,
  leapDayRuleApplies,
  nextDay,
  parseDate,
} from "./dates";

describe("calendar helpers", () => {
  it.each([
    [2000, true],
    [1900, false],
    [2024, true],
    [2026, false],
  ])("isLeapYear(%i) is %s", (year, expected) => {
    expect(isLeapYear(year)).toBe(expected);
  });

  it.each([
    [2026, 1, 31],
    [2026, 2, 28],
    [2024, 2, 29],
    [2026, 4, 30],
    [2026, 12, 31],
  ])("daysInMonth(%i, %i) is %i", (year, month, expected) => {
    expect(daysInMonth(year, month)).toBe(expected);
  });
});

describe("parseDate", () => {
  it("reads a plain date", () => {
    expect(parseDate("2026-01-31")).toEqual({ year: 2026, month: 1, day: 31 });
  });

  it.each(["2026-1-1", "26-01-01", "2026-01-01T00:00:00Z", "", "01-01-2026"])(
    "rejects the format %j",
    (value) => {
      expect(() => parseDate(value)).toThrow(RangeError);
    },
  );

  it.each(["2026-00-10", "2026-13-10", "2026-02-29", "2026-04-31", "2026-01-00"])(
    "rejects the impossible date %s",
    (value) => {
      expect(() => parseDate(value)).toThrow(RangeError);
    },
  );
});

describe("completedYears", () => {
  it.each([
    ["1994-06-15", "2026-01-01", 31],
    ["1996-01-01", "2026-01-01", 30], // birthday on the cutoff counts
    ["1995-12-31", "2026-01-01", 30],
    ["1995-01-01", "2026-01-01", 31],
    ["1996-01-02", "2026-01-01", 29], // one day short of the birthday
    ["2000-06-15", "2026-06-14", 25], // same month, day before the birthday
    ["2000-06-15", "2026-06-15", 26],
    ["2026-06-01", "2026-01-01", -1], // born after the cutoff
  ])("born %s, on %s: %i", (dob, asOn, expected) => {
    expect(completedYears(dob, asOn)).toBe(expected);
  });

  it("counts a 29 February birthday as 1 March in a non-leap year", () => {
    expect(completedYears("2000-02-29", "2026-02-28")).toBe(25);
    expect(completedYears("2000-02-29", "2026-03-01")).toBe(26);
  });

  it("keeps the real 29 February birthday in a leap year", () => {
    expect(completedYears("2000-02-29", "2024-02-28")).toBe(23);
    expect(completedYears("2000-02-29", "2024-02-29")).toBe(24);
  });

  it("throws on a bad date instead of returning NaN", () => {
    expect(() => completedYears("not-a-date", "2026-01-01")).toThrow(RangeError);
    expect(() => completedYears("2000-01-01", "2026-02-30")).toThrow(RangeError);
  });
});

describe("leapDayRuleApplies", () => {
  it("is true only for a leap-day birth on 28 February of a non-leap year", () => {
    expect(leapDayRuleApplies("2000-02-29", "2026-02-28")).toBe(true);
    expect(leapDayRuleApplies("2000-02-29", "2026-03-01")).toBe(false);
    expect(leapDayRuleApplies("2000-02-29", "2026-01-01")).toBe(false);
    expect(leapDayRuleApplies("2000-02-29", "2024-02-28")).toBe(false);
    expect(leapDayRuleApplies("2000-02-28", "2026-02-28")).toBe(false);
  });
});

describe("formatDate and nextDay", () => {
  it("pads to YYYY-MM-DD", () => {
    expect(formatDate({ year: 2026, month: 3, day: 7 })).toBe("2026-03-07");
    expect(formatDate({ year: 99, month: 12, day: 31 })).toBe("0099-12-31");
  });

  it.each([
    ["2026-01-31", "2026-02-01"],
    ["2026-02-28", "2026-03-01"],
    ["2024-02-28", "2024-02-29"],
    ["2024-02-29", "2024-03-01"],
    ["2026-04-15", "2026-04-16"],
    ["2026-12-31", "2027-01-01"],
  ])("the day after %s is %s", (from, expected) => {
    expect(formatDate(nextDay(parseDate(from)))).toBe(expected);
  });
});
