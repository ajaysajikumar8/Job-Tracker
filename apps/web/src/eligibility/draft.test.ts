import { describe, expect, it } from "vitest";
import { eligibilityCriteriaSchema } from "../db/validation";
import {
  type CriteriaDraft,
  criteriaToDraft,
  draftToCriteria,
  enableAge,
  hasCriteria,
  uncoveredOwnKeys,
} from "./draft";
import { AGE_BOUND_MANUAL_CHECK } from "./entry";
import { evaluate } from "./evaluate";
import type { EligibilityCriteria, EligibilityProfile, Lookups } from "./types";

const blank = (): CriteriaDraft => criteriaToDraft(null);
const withAge = (patch: Partial<CriteriaDraft> = {}): CriteriaDraft => ({
  ...blank(),
  ageEnabled: true,
  asOn: "2026-01-01",
  general: { mode: "not_above", value: "30" },
  ...patch,
});
const run = (draft: CriteriaDraft) => {
  const result = draftToCriteria(draft);
  if (result.criteria)
    expect(eligibilityCriteriaSchema.safeParse(result.criteria).success).toBe(true);
  return result;
};
const maxOf = (draft: CriteriaDraft) => run(draft).criteria?.age?.max;

describe("each phrasing stores the right number", () => {
  it.each([
    ["not_above", "30", 30],
    ["years", "30", 30],
    ["below", "30", 29],
    ["below", "1", 0],
    ["not_above", "0", 0],
    ["not_above", " 45 ", 45],
    ["born_on_or_after", "1995-01-02", 30], // 30 on 2026-01-01
    ["born_on_or_after", "1996-01-02", 29],
  ] as const)("General limit, %s %j stores %i", (mode, value, expected) => {
    expect(maxOf(withAge({ general: { mode, value } }))).toBe(expected);
  });

  it.each([
    ["not_above", "33", 33],
    ["below", "33", 32],
    ["years", "33", 33],
    ["born_on_or_after", "1992-01-02", 33],
  ] as const)("a category row, %s %j stores %i", (mode, value, expected) => {
    const result = run(
      withAge({ rows: [{ category: "cat:obc", flags: [], limit: { mode, value } }] }),
    );
    expect(result.criteria?.age?.limits).toEqual([{ category: "cat:obc", max: expected }]);
  });
});

describe("the age block", () => {
  it("is left out when age is switched off, whatever is typed", () => {
    const result = run(withAge({ ageEnabled: false, general: { mode: "years", value: "oops" } }));
    expect(result.criteria).toEqual({ schema_version: 1 });
    expect(result.errors).toEqual({});
  });

  it.each(["", "  ", "abc", "3e1", "-5", "30.5", "1000", "0x10"])(
    "rejects %j as the General limit, and never stores 0",
    (value) => {
      const result = run(withAge({ general: { mode: "not_above", value } }));
      expect(result.errors["age.general"]).toBe("Enter a whole number of years");
      expect(result.criteria).toBeNull();
    },
  );

  it("rejects a limit above 100 and 'below 0'", () => {
    expect(
      run(withAge({ general: { mode: "years", value: "101" } })).errors["age.general"],
    ).toMatch(/up to 100/);
    expect(run(withAge({ general: { mode: "below", value: "0" } })).errors["age.general"]).toMatch(
      /not possible/,
    );
  });

  it("needs a real cutoff date", () => {
    for (const asOn of ["", "2026-02-30", "01/01/2026"]) {
      expect(run(withAge({ asOn })).errors["age.asOn"]).toBe("Set the cutoff date");
    }
  });

  it("keeps the recorded basis, and omits it when there was none", () => {
    expect(run(withAge({ basis: "last_date" })).criteria?.age?.as_on_basis).toBe("last_date");
    expect(run(withAge()).criteria?.age).not.toHaveProperty("as_on_basis");
  });

  describe("minimum age", () => {
    it("is omitted when empty and kept when 0", () => {
      expect(run(withAge()).criteria?.age).not.toHaveProperty("min");
      expect(run(withAge({ min: { mode: "years", value: "0" } })).criteria?.age?.min).toBe(0);
    });

    it("converts 'born on or before' on the cutoff", () => {
      const result = run(withAge({ min: { mode: "born_on_or_before", value: "2008-01-01" } }));
      expect(result.criteria?.age?.min).toBe(18);
    });

    it("rejects a bad number, a bad date, a value above 100 and a minimum above the maximum", () => {
      expect(run(withAge({ min: { mode: "years", value: "x" } })).errors["age.min"]).toBe(
        "Enter a whole number of years",
      );
      expect(run(withAge({ min: { mode: "years", value: "101" } })).errors["age.min"]).toMatch(
        /up to 100/,
      );
      expect(
        run(withAge({ min: { mode: "born_on_or_before", value: "soon" } })).errors["age.min"],
      ).toBe("Enter the date as YYYY-MM-DD");
      expect(run(withAge({ min: { mode: "years", value: "31" } })).errors["age.min"]).toBe(
        "The minimum age is above the maximum",
      );
    });
  });

  describe("limit rows", () => {
    it("stores the category, the flags, or both, and nothing else", () => {
      const result = run(
        withAge({
          rows: [
            { category: "cat:obc", flags: [], limit: { mode: "years", value: "33" } },
            { category: "", flags: ["special:pwbd"], limit: { mode: "years", value: "40" } },
            { category: "cat:obc", flags: ["special:pwbd"], limit: { mode: "years", value: "43" } },
          ],
        }),
      );
      expect(result.criteria?.age?.limits).toEqual([
        { category: "cat:obc", max: 33 },
        { flags: ["special:pwbd"], max: 40 },
        { category: "cat:obc", flags: ["special:pwbd"], max: 43 },
      ]);
    });

    it("rejects a row for nobody, and a row with a bad number, by row", () => {
      const result = run(
        withAge({
          rows: [
            { category: "cat:obc", flags: [], limit: { mode: "years", value: "33" } },
            { category: "", flags: [], limit: { mode: "years", value: "" } },
          ],
        }),
      );
      expect(result.errors).toEqual({
        "age.rows.1": "Enter a whole number of years",
        "age.rows.1.who": "Choose a category or a status for this limit",
      });
    });
  });
});

describe("date-bound limits", () => {
  const born = (value: string, extra: Partial<CriteriaDraft> = {}) =>
    withAge({ general: { mode: "born_on_or_after", value }, ...extra });

  it("stores an aligned date with no confirmation and no manual check", () => {
    const result = run(born("1995-01-02"));
    expect(result.misaligned).toEqual([]);
    expect(result.criteria?.age?.max).toBe(30);
    expect(result.criteria).not.toHaveProperty("manual_checks");
  });

  it("asks for confirmation of a misaligned date and shows what the number admits", () => {
    const result = run(born("1995-03-01"));
    expect(result.criteria).toBeNull();
    expect(result.errors["age.confirm"]).toBeDefined();
    expect(result.misaligned).toEqual([
      { path: "age.general", typed: "1995-03-01", boundary: "1995-01-02", years: 30 },
    ]);
    expect(result.stored["age.general"]).toBe(30);
  });

  it("stores it once confirmed, with the manual check added once", () => {
    const first = draftToCriteria(born("1995-03-01"));
    const confirmed = born("1995-03-01", { confirmedBounds: first.signature });
    const result = run(confirmed);
    expect(result.criteria?.age?.max).toBe(30);
    expect(result.criteria?.manual_checks).toEqual([AGE_BOUND_MANUAL_CHECK]);

    const again = run({ ...confirmed, manualChecks: [AGE_BOUND_MANUAL_CHECK, "Height 165 cm"] });
    expect(again.criteria?.manual_checks).toEqual([AGE_BOUND_MANUAL_CHECK, "Height 165 cm"]);
  });

  it("a confirmation does not carry over to a different misaligned date", () => {
    const first = draftToCriteria(born("1995-03-01"));
    const stale = run(born("1995-04-01", { confirmedBounds: first.signature }));
    expect(stale.criteria).toBeNull();
    expect(stale.errors["age.confirm"]).toBeDefined();
  });

  it("a confirmation does not cover a second misaligned bound added later", () => {
    const first = draftToCriteria(born("1995-03-01"));
    const withMin = born("1995-03-01", {
      confirmedBounds: first.signature,
      min: { mode: "born_on_or_before", value: "2007-06-30" },
    });
    const result = run(withMin);
    expect(result.misaligned.map((m) => m.path)).toEqual(["age.general", "age.min"]);
    expect(result.criteria).toBeNull();
  });

  it("handles misaligned rows and minimums through the same confirmation", () => {
    const draft = withAge({
      min: { mode: "born_on_or_before", value: "2007-06-30" },
      rows: [
        {
          category: "cat:obc",
          flags: [],
          limit: { mode: "born_on_or_after", value: "1992-05-01" },
        },
      ],
    });
    const { signature, misaligned } = draftToCriteria(draft);
    expect(misaligned.map((m) => m.path)).toEqual(["age.min", "age.rows.0"]);
    const result = run({ ...draft, confirmedBounds: signature });
    expect(result.criteria?.age).toMatchObject({
      min: 18,
      limits: [{ category: "cat:obc", max: 33 }],
    });
  });

  it("gives a field error, never a throw, for a bad date, no cutoff, or a birth after the cutoff", () => {
    expect(run(born("1995/01/02")).errors["age.general"]).toBe("Enter the date as YYYY-MM-DD");
    expect(run(born("1995-01-02", { asOn: "" })).errors["age.general"]).toBe(
      "Set the cutoff date first",
    );
    expect(run(born("2027-01-01")).errors["age.general"]).toBe(
      "The birth date is after the cutoff date",
    );
    const minAfter = run(withAge({ min: { mode: "born_on_or_before", value: "2027-01-01" } }));
    expect(minAfter.errors["age.min"]).toBe("The birth date is after the cutoff date");
    const minNoCutoff = run(
      withAge({ asOn: "", min: { mode: "born_on_or_before", value: "2008-01-01" } }),
    );
    expect(minNoCutoff.errors["age.min"]).toBe("Set the cutoff date first");
  });
});

describe("the other sections", () => {
  it("maps qualification options, leaving out what is empty or false", () => {
    const result = run({
      ...blank(),
      options: [
        { minLevel: "lvl:bachelor", disciplines: [], mustBeCompletedBy: "", allowFinalYear: false },
        {
          minLevel: "lvl:master",
          disciplines: ["disc:cs"],
          mustBeCompletedBy: "2026-06-30",
          allowFinalYear: true,
        },
      ],
    });
    expect(result.criteria?.qualifications).toEqual({
      options: [
        { min_level: "lvl:bachelor" },
        {
          min_level: "lvl:master",
          disciplines: ["disc:cs"],
          must_be_completed_by: "2026-06-30",
          allow_final_year: true,
        },
      ],
    });
  });

  it("requires a level and a real completion date for each option", () => {
    const result = run({
      ...blank(),
      options: [
        { minLevel: "", disciplines: [], mustBeCompletedBy: "30/06/2026", allowFinalYear: false },
      ],
    });
    expect(result.errors).toEqual({
      "options.0.minLevel": "Choose a level",
      "options.0.mustBeCompletedBy": "Enter the date as YYYY-MM-DD",
    });
  });

  it("maps domicile and categories, and trims and drops empty manual checks", () => {
    const result = run({
      ...blank(),
      domicileRegions: ["reg:kerala"],
      allowedCategories: ["cat:sc", "special:ex_serviceman"],
      manualChecks: ["  Height 165 cm ", "", "   "],
    });
    expect(result.criteria).toEqual({
      schema_version: 1,
      domicile: { allowed_regions: ["reg:kerala"] },
      allowed_categories: ["cat:sc", "special:ex_serviceman"],
      manual_checks: ["Height 165 cm"],
    });
  });

  it("an empty draft is valid criteria with nothing in it", () => {
    expect(run(blank()).criteria).toEqual({ schema_version: 1 });
  });
});

describe("the form round trip", () => {
  const samples: Record<string, EligibilityCriteria> = {
    nothing: { schema_version: 1 },
    "age with the General limit only": {
      schema_version: 1,
      age: { max: 30, as_on: "2026-01-01" },
    },
    "everything, with a combined category and status row": {
      schema_version: 1,
      age: {
        min: 18,
        max: 30,
        limits: [
          { category: "cat:obc", max: 33 },
          { flags: ["special:pwbd"], max: 40 },
          { category: "cat:obc", flags: ["special:pwbd"], max: 43 },
        ],
        as_on: "2026-03-15",
        as_on_basis: "last_date",
      },
      qualifications: {
        options: [
          {
            min_level: "lvl:bachelor",
            disciplines: ["disc:cs", "disc:it"],
            allow_final_year: true,
          },
          { min_level: "lvl:master", must_be_completed_by: "2026-06-30" },
        ],
      },
      domicile: { allowed_regions: ["reg:kerala", "reg:tamil_nadu"] },
      allowed_categories: ["cat:sc", "special:ex_serviceman"],
      manual_checks: ["Height 165 cm", AGE_BOUND_MANUAL_CHECK],
    },
    "a basis that was never recorded": {
      schema_version: 1,
      age: { max: 35, as_on: "2025-01-01" },
      manual_checks: ["Experience 2 years"],
    },
  };

  it.each(Object.entries(samples))(
    "%s comes back identical, key order included",
    (_name, criteria) => {
      expect(eligibilityCriteriaSchema.safeParse(criteria).success).toBe(true);
      const back = draftToCriteria(criteriaToDraft(criteria)).criteria;
      expect(back).toEqual(criteria);
      expect(JSON.stringify(back)).toBe(JSON.stringify(criteria));
    },
  );

  it("starts every draft with nothing confirmed", () => {
    expect(criteriaToDraft(samples.nothing).confirmedBounds).toBe("");
  });

  it("does not double the age-bound manual check when a confirmed draft is saved again", () => {
    const first = draftToCriteria(
      withAge({ general: { mode: "born_on_or_after", value: "1995-03-01" } }),
    );
    const draft = withAge({
      general: { mode: "born_on_or_after", value: "1995-03-01" },
      confirmedBounds: first.signature,
    });
    const saved = run(draft).criteria;
    const reopened = criteriaToDraft(saved);
    expect(run(reopened).criteria).toEqual(saved);
    expect(saved?.manual_checks).toEqual([AGE_BOUND_MANUAL_CHECK]);
  });
});

describe("a final-year candidate", () => {
  const lookups: Lookups = {
    levelRank: new Map([["lvl:bachelor", 4]]),
    disciplineParent: new Map(),
  };
  const profile: EligibilityProfile = {
    qualifications: [{ level: "lvl:bachelor", status: "pursuing" }],
  };
  const option = (allowFinalYear: boolean) => ({
    ...blank(),
    options: [{ minLevel: "lvl:bachelor", disciplines: [], mustBeCompletedBy: "", allowFinalYear }],
  });

  it("without the checkbox, the stored criteria give needs_info", () => {
    const { criteria } = run(option(false));
    expect(evaluate(profile, criteria, lookups).checks[1]).toMatchObject({
      status: "needs_info",
      code: "QUAL_NOT_COMPLETED",
    });
  });

  it("with the checkbox, they pass with a warning", () => {
    const { criteria } = run(option(true));
    const result = evaluate(profile, criteria, lookups);
    expect(result.checks[1]?.status).toBe("pass");
    expect(result.warnings).toHaveLength(1);
  });
});

describe("uncoveredOwnKeys", () => {
  const row = (category: string, flags: string[] = []) => ({
    category,
    flags,
    limit: { mode: "years" as const, value: "33" },
  });

  it("lists the profile's category and statuses that no row covers", () => {
    const profile = { category: "cat:obc", flags: ["special:pwbd", "special:ex_serviceman"] };
    expect(uncoveredOwnKeys({ rows: [] }, profile)).toEqual([
      "cat:obc",
      "special:pwbd",
      "special:ex_serviceman",
    ]);
    expect(
      uncoveredOwnKeys({ rows: [row("cat:obc"), row("", ["special:pwbd"])] }, profile),
    ).toEqual(["special:ex_serviceman"]);
  });

  it("counts a combined row as covering both of its keys", () => {
    const profile = { category: "cat:obc", flags: ["special:pwbd"] };
    expect(uncoveredOwnKeys({ rows: [row("cat:obc", ["special:pwbd"])] }, profile)).toEqual([]);
  });

  it("does not ask about General, and handles a profile with nothing", () => {
    expect(uncoveredOwnKeys({ rows: [] }, { category: "cat:gen" })).toEqual([]);
    expect(uncoveredOwnKeys({ rows: [] }, {})).toEqual([]);
  });
});

describe("enableAge", () => {
  it("starts a new draft from the deadline when there is one", () => {
    expect(enableAge(blank(), "2026-03-15")).toMatchObject({
      ageEnabled: true,
      basis: "last_date",
      asOn: "2026-03-15",
    });
  });

  it("starts from a custom cutoff when there is no deadline yet", () => {
    expect(enableAge(blank(), undefined)).toMatchObject({
      ageEnabled: true,
      basis: "custom",
      asOn: "",
    });
  });

  it("leaves an existing cutoff or basis alone", () => {
    const existing = withAge({ ageEnabled: false, basis: "jan_1", asOn: "2026-01-01" });
    expect(enableAge(existing, "2026-03-15")).toMatchObject({ basis: "jan_1", asOn: "2026-01-01" });
    expect(enableAge({ ...blank(), basis: "custom" }, "2026-03-15")).toMatchObject({
      basis: "custom",
      asOn: "",
    });
  });
});

describe("hasCriteria", () => {
  it("is false for an empty draft and true once anything is set", () => {
    expect(hasCriteria(run(blank()).criteria as EligibilityCriteria)).toBe(false);
    expect(
      hasCriteria(run({ ...blank(), manualChecks: ["Height"] }).criteria as EligibilityCriteria),
    ).toBe(true);
    expect(hasCriteria(run(withAge()).criteria as EligibilityCriteria)).toBe(true);
  });
});
