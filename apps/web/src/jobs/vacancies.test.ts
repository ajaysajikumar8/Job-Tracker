import { describe, expect, it } from "vitest";
import {
  breakdownFromDraft,
  breakdownSummary,
  categoryRank,
  checkBreakdown,
  draftFromBreakdown,
  forYouCell,
  isAdditive,
  normalizeBreakdown,
  seatsForYou,
} from "./vacancies";

const full = { "cat:gen": 200, "cat:ews": 50, "cat:obc": 130, "cat:sc": 80, "cat:st": 40 };

describe("checkBreakdown", () => {
  it("matches when the main categories add up to the total", () => {
    expect(checkBreakdown(500, full)).toEqual({ status: "matches", sum: 500 });
  });

  it("does not add horizontal categories into the sum", () => {
    const withSpecial = { ...full, "special:pwbd": 25, "special:ex_serviceman": 50 };
    expect(checkBreakdown(500, withSpecial)).toEqual({ status: "matches", sum: 500 });
  });

  it("reports a mismatch with the difference, positive when the rows add up to more", () => {
    expect(checkBreakdown(480, full)).toEqual({ status: "mismatch", sum: 500, difference: 20 });
    expect(checkBreakdown(520, full)).toEqual({ status: "mismatch", sum: 500, difference: -20 });
  });

  it("says so when there is no total to check against", () => {
    expect(checkBreakdown(null, full)).toEqual({ status: "no_total", sum: 500 });
    expect(checkBreakdown(undefined, full)).toEqual({ status: "no_total", sum: 500 });
  });

  it("is none for an empty or missing breakdown, even with a total", () => {
    expect(checkBreakdown(500, {})).toEqual({ status: "none" });
    expect(checkBreakdown(500, null)).toEqual({ status: "none" });
    expect(checkBreakdown(500, undefined)).toEqual({ status: "none" });
  });

  it("treats zero seats as a real entry", () => {
    expect(checkBreakdown(0, { "cat:gen": 0 })).toEqual({ status: "matches", sum: 0 });
  });

  it("reports a breakdown with only horizontal rows as a mismatch against a positive total", () => {
    expect(checkBreakdown(10, { "special:pwbd": 3 })).toEqual({
      status: "mismatch",
      sum: 0,
      difference: -10,
    });
  });
});

describe("isAdditive", () => {
  it.each([
    ["cat:gen", true],
    ["cat:obc", true],
    ["special:pwbd", false],
    ["special:ex_serviceman", false],
  ])("%s is %s", (key, expected) => expect(isAdditive(key)).toBe(expected));
});

describe("normalizeBreakdown", () => {
  it("turns an empty or missing breakdown into null and keeps a real one", () => {
    expect(normalizeBreakdown({})).toBeNull();
    expect(normalizeBreakdown(null)).toBeNull();
    expect(normalizeBreakdown(undefined)).toBeNull();
    expect(normalizeBreakdown(full)).toBe(full);
  });
});

describe("seatsForYou", () => {
  it("gives the user's category and the open seats", () => {
    expect(seatsForYou(full, "cat:obc")).toEqual({ yours: 130, open: 200 });
  });

  it("gives null for a category the breakdown does not list, and keeps the open seats", () => {
    expect(seatsForYou({ "cat:gen": 10, "cat:sc": 5 }, "cat:obc")).toEqual({
      yours: null,
      open: 10,
    });
  });

  it("gives the same figure twice for a general candidate", () => {
    expect(seatsForYou(full, "cat:gen")).toEqual({ yours: 200, open: 200 });
  });

  it("is null without a breakdown or a category", () => {
    expect(seatsForYou(null, "cat:obc")).toBeNull();
    expect(seatsForYou(full, null)).toBeNull();
  });
});

describe("the form's boxes", () => {
  it("round-trips a breakdown, keeping zero", () => {
    const breakdown = { "cat:gen": 12, "cat:st": 0 };
    expect(breakdownFromDraft(draftFromBreakdown(breakdown))).toEqual({
      breakdown,
      invalid: [],
    });
    expect(draftFromBreakdown(null)).toEqual({});
  });

  it("leaves blank boxes out", () => {
    expect(breakdownFromDraft({ "cat:gen": " 5 ", "cat:obc": "", "cat:sc": "  " })).toEqual({
      breakdown: { "cat:gen": 5 },
      invalid: [],
    });
  });

  it.each(["-1", "1.5", "1e3", "abc", "10000001"])("refuses %s", (text) => {
    expect(breakdownFromDraft({ "cat:gen": text })).toEqual({
      breakdown: {},
      invalid: ["cat:gen"],
    });
  });
});

describe("breakdownSummary", () => {
  const line = (total: number | undefined, breakdown: Record<string, number>) =>
    breakdownSummary(checkBreakdown(total, breakdown), total);

  it("says how far the sum is from the total", () => {
    expect(line(500, { "cat:gen": 480 })).toBe("Sum 480 · total 500 · 20 short");
    expect(line(500, { "cat:gen": 520 })).toBe("Sum 520 · total 500 · 20 over");
    expect(line(500, { "cat:gen": 500 })).toBe("Sum 500 · matches the total");
    expect(line(undefined, { "cat:gen": 5 })).toBe("Sum 5 · no total entered");
    expect(line(500, {})).toBe("");
  });
});

describe("categoryRank", () => {
  it("puts the user's category first, then General, the main ones and the horizontal ones", () => {
    const keys = ["special:pwbd", "cat:sc", "cat:gen", "cat:obc"];
    expect(keys.sort((a, b) => categoryRank(a, "cat:obc") - categoryRank(b, "cat:obc"))).toEqual([
      "cat:obc",
      "cat:gen",
      "cat:sc",
      "special:pwbd",
    ]);
  });
});

describe("forYouCell", () => {
  const breakdown = { "cat:gen": 200, "cat:obc": 130 };

  it("shows the user's seats with the general seats beside them", () => {
    expect(forYouCell(breakdown, "cat:obc")).toEqual({ main: "130", sub: "+ 200 general" });
  });

  it("shows a general candidate's number once", () => {
    expect(forYouCell(breakdown, "cat:gen")).toEqual({ main: "200", sub: "general" });
  });

  it("dashes a category the breakdown does not list", () => {
    expect(forYouCell(breakdown, "cat:sc")).toEqual({ main: "—", sub: "+ 200 general" });
    expect(forYouCell({ "cat:st": 1 }, "cat:sc")).toEqual({ main: "—", sub: undefined });
  });

  it("asks for a category, and is null without a breakdown", () => {
    expect(forYouCell(breakdown, undefined)).toEqual({
      main: "—",
      sub: "no category in your profile",
    });
    expect(forYouCell(null, "cat:obc")).toBeNull();
  });
});
