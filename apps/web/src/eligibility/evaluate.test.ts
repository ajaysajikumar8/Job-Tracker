import { describe, expect, it } from "vitest";
import { eligibilityCriteriaSchema, eligibilityResultSchema } from "../db/validation";
import { ENGINE_VERSION, evaluate } from "./evaluate";
import type {
  CheckName,
  EligibilityCriteria,
  EligibilityProfile,
  EligibilityResult,
  Lookups,
} from "./types";

const lookups: Lookups = {
  levelRank: new Map([
    ["lvl:10th", 1],
    ["lvl:12th", 2],
    ["lvl:diploma", 3],
    ["lvl:bachelor", 4],
    ["lvl:master", 5],
    ["lvl:doctorate", 6],
  ]),
  disciplineParent: new Map<string, string | null>([
    ["disc:engineering", null],
    ["disc:cs", "disc:engineering"],
    ["disc:it", "disc:engineering"],
    ["disc:mechanical", "disc:engineering"],
    ["disc:science", null],
    ["disc:physics", "disc:science"],
    ["disc:loop_a", "disc:loop_b"], // a cycle in custom rows must not hang the engine
    ["disc:loop_b", "disc:loop_a"],
  ]),
};

const fullProfile: EligibilityProfile = {
  dob: "1994-06-15",
  category: "cat:obc",
  flags: [],
  domicile_region: "reg:kerala",
  qualifications: [
    {
      level: "lvl:bachelor",
      discipline: "disc:cs",
      status: "completed",
      completed_on: "2016-06-30",
    },
  ],
};

const asOn = "2026-01-01";
const criteria = (parts: Omit<EligibilityCriteria, "schema_version">): EligibilityCriteria => ({
  schema_version: 1,
  ...parts,
});
const age = (
  max: number,
  extra: Partial<NonNullable<EligibilityCriteria["age"]>> = {},
): NonNullable<EligibilityCriteria["age"]> => ({ max, as_on: asOn, ...extra });

/** Runs the engine and checks the input and output against the stored-JSON Zod schemas. */
function run(profile: EligibilityProfile, c: EligibilityCriteria | null): EligibilityResult {
  if (c) expect(eligibilityCriteriaSchema.safeParse(c).success).toBe(true);
  const result = evaluate(profile, c, lookups);
  expect(eligibilityResultSchema.safeParse(result).success).toBe(true);
  return result;
}

const check = (result: EligibilityResult, name: CheckName) => {
  const found = result.checks.find((c) => c.check === name);
  if (!found) throw new Error(`no ${name} check`);
  return found;
};

describe("worked examples (ADR 0010)", () => {
  it("1: OBC row lifts the limit, so age 31 passes", () => {
    const result = run(
      fullProfile,
      criteria({ age: age(30, { limits: [{ category: "cat:obc", max: 33 }] }) }),
    );
    expect(check(result, "age")).toMatchObject({
      status: "pass",
      detail: { age: 31, effective_max: 33, matched_rows: 1 },
    });
    expect(result.status).toBe("eligible");
  });

  it("2: no OBC row, so age 31 fails against 30", () => {
    const result = run(fullProfile, criteria({ age: age(30) }));
    expect(check(result, "age")).toMatchObject({ status: "fail", code: "AGE_ABOVE_MAX" });
    expect(result.status).toBe("ineligible");
    expect(result.warnings).toEqual([]);
  });

  it("3: birthday on the cutoff passes", () => {
    const result = run({ ...fullProfile, dob: "1996-01-01" }, criteria({ age: age(30) }));
    expect(check(result, "age")).toMatchObject({ status: "pass", detail: { age: 30 } });
  });

  it("4: one year older fails", () => {
    const result = run({ ...fullProfile, dob: "1995-01-01" }, criteria({ age: age(30) }));
    expect(check(result, "age")).toMatchObject({ status: "fail", detail: { age: 31 } });
  });

  it("5: OBC and disability, age 42: highest row wins, fails with the combined-row warning", () => {
    const result = run(
      { ...fullProfile, dob: "1983-06-15", flags: ["special:pwbd"] },
      criteria({
        age: age(30, {
          limits: [
            { category: "cat:obc", max: 33 },
            { flags: ["special:pwbd"], max: 40 },
          ],
        }),
      }),
    );
    expect(check(result, "age")).toMatchObject({
      status: "fail",
      detail: { age: 42, effective_max: 40, matched_rows: 2 },
    });
    expect(result.warnings).toEqual([
      "Several age limits matched you; check whether the notification gives a combined one.",
    ]);
  });

  it("6: a 29 February birth on 28 February passes with the leap-day warning", () => {
    const result = run(
      { ...fullProfile, dob: "2000-02-29" },
      criteria({ age: { max: 30, as_on: "2026-02-28" } }),
    );
    expect(check(result, "age")).toMatchObject({ status: "pass", detail: { age: 25 } });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("29 February");
  });

  it("7: a degree in progress needs info without allow_final_year", () => {
    const result = run(
      { ...fullProfile, qualifications: [{ level: "lvl:bachelor", status: "pursuing" }] },
      criteria({ qualifications: { options: [{ min_level: "lvl:bachelor" }] } }),
    );
    expect(check(result, "qualification")).toMatchObject({
      status: "needs_info",
      code: "QUAL_NOT_COMPLETED",
    });
    expect(result.status).toBe("needs_info");
  });

  it("8: no date of birth needs info for any job with an age block", () => {
    const result = run({ ...fullProfile, dob: undefined }, criteria({ age: age(60) }));
    expect(check(result, "age")).toMatchObject({ status: "needs_info", code: "AGE_DOB_MISSING" });
    expect(result.status).toBe("needs_info");
  });
});

describe("age", () => {
  it("is not applicable without an age block", () => {
    expect(check(run(fullProfile, criteria({})), "age").status).toBe("not_applicable");
  });

  it("applies the minimum age and the born-after-cutoff case", () => {
    const young = { ...fullProfile, dob: "2010-01-01" };
    const result = run(young, criteria({ age: age(30, { min: 18 }) }));
    expect(check(result, "age")).toMatchObject({ status: "fail", code: "AGE_BELOW_MIN" });
    const unborn = run({ ...fullProfile, dob: "2026-06-01" }, criteria({ age: age(30) }));
    expect(check(unborn, "age")).toMatchObject({ status: "fail", code: "AGE_BELOW_MIN" });
  });

  it("passes exactly at the minimum", () => {
    const result = run(
      { ...fullProfile, dob: "2008-01-01" },
      criteria({ age: age(30, { min: 18 }) }),
    );
    expect(check(result, "age").status).toBe("pass");
  });

  it("does not warn when only one limit row plus the general limit matched", () => {
    const result = run(
      { ...fullProfile, dob: "1980-01-01" },
      criteria({ age: age(30, { limits: [{ category: "cat:obc", max: 33 }] }) }),
    );
    expect(check(result, "age").status).toBe("fail");
    expect(result.warnings).toEqual([]);
  });

  it("ignores rows for another category and rows whose flags the profile lacks", () => {
    const result = run(
      fullProfile,
      criteria({
        age: age(30, {
          limits: [
            { category: "cat:sc", max: 35 },
            { flags: ["special:pwbd"], max: 40 },
            { category: "cat:obc", flags: ["special:pwbd"], max: 45 },
          ],
        }),
      }),
    );
    expect(check(result, "age")).toMatchObject({
      status: "fail",
      detail: { effective_max: 30, matched_rows: 0 },
    });
  });

  it("a row with neither category nor flags matches everyone", () => {
    const result = run(fullProfile, criteria({ age: age(30, { limits: [{ max: 32 }] }) }));
    expect(check(result, "age")).toMatchObject({ status: "pass", detail: { effective_max: 32 } });
  });

  it("matches a row whose flags are all held", () => {
    const result = run(
      { ...fullProfile, flags: ["special:pwbd", "special:ex_serviceman"] },
      criteria({
        age: age(30, { limits: [{ flags: ["special:pwbd", "special:ex_serviceman"], max: 40 }] }),
      }),
    );
    expect(check(result, "age")).toMatchObject({ status: "pass", detail: { matched_rows: 1 } });
  });

  it("matches flag rows when the profile has no flags field", () => {
    const { flags: _flags, ...noFlags } = fullProfile;
    const result = run(
      noFlags,
      criteria({ age: age(30, { limits: [{ flags: ["special:pwbd"], max: 40 }] }) }),
    );
    expect(check(result, "age")).toMatchObject({ status: "fail", detail: { matched_rows: 0 } });
  });

  describe("with no category on the profile", () => {
    const noCategory = { ...fullProfile, category: undefined };
    const limits = [{ category: "cat:obc", max: 33 }];

    it("passes when the general limit already admits them", () => {
      const result = run(
        { ...noCategory, dob: "1999-01-01" },
        criteria({ age: age(30, { limits }) }),
      );
      expect(check(result, "age").status).toBe("pass");
    });

    it("needs info when a category row could admit them", () => {
      const result = run(noCategory, criteria({ age: age(30, { limits }) }));
      expect(check(result, "age")).toMatchObject({
        status: "needs_info",
        code: "AGE_CATEGORY_MISSING",
      });
      expect(result.status).toBe("needs_info");
    });

    it("fails when no row could admit them", () => {
      const result = run(
        { ...noCategory, dob: "1980-01-01" },
        criteria({ age: age(30, { limits }) }),
      );
      expect(check(result, "age").status).toBe("fail");
    });

    it("fails when there are no category rows at all", () => {
      expect(check(run(noCategory, criteria({ age: age(30) })), "age").status).toBe("fail");
    });

    it("ignores a category row whose flags the profile lacks", () => {
      const result = run(
        noCategory,
        criteria({
          age: age(30, { limits: [{ category: "cat:obc", flags: ["special:pwbd"], max: 40 }] }),
        }),
      );
      expect(check(result, "age").status).toBe("fail");
    });
  });

  it("never puts the raw date of birth in the result", () => {
    const result = run(fullProfile, criteria({ age: age(30) }));
    expect(JSON.stringify(result)).not.toContain("1994-06-15");
  });
});

describe("qualification", () => {
  const withOptions = (...options: NonNullable<EligibilityCriteria["qualifications"]>["options"]) =>
    criteria({ qualifications: { options } });
  const held = (
    ...qualifications: NonNullable<EligibilityProfile["qualifications"]>
  ): EligibilityProfile => ({ ...fullProfile, qualifications });

  it("is not applicable without options, or with an empty list", () => {
    expect(check(run(fullProfile, criteria({})), "qualification").status).toBe("not_applicable");
    expect(check(run(fullProfile, withOptions()), "qualification").status).toBe("not_applicable");
  });

  it("needs info when the profile has no qualifications", () => {
    const { qualifications: _q, ...none } = fullProfile;
    for (const profile of [none, held()]) {
      expect(
        check(run(profile, withOptions({ min_level: "lvl:bachelor" })), "qualification"),
      ).toMatchObject({
        status: "needs_info",
        code: "QUAL_PROFILE_MISSING",
      });
    }
  });

  it("passes a completed degree of a higher level in any discipline", () => {
    const result = run(
      held({ level: "lvl:master", discipline: "disc:physics", status: "completed" }),
      withOptions({ min_level: "lvl:bachelor" }),
    );
    expect(check(result, "qualification")).toMatchObject({ status: "pass", code: "QUAL_OK" });
  });

  it("treats an empty discipline list as any discipline", () => {
    const result = run(
      held({ level: "lvl:bachelor", status: "completed" }),
      withOptions({ min_level: "lvl:bachelor", disciplines: [] }),
    );
    expect(check(result, "qualification").status).toBe("pass");
  });

  it("fails a level below the minimum", () => {
    const result = run(
      held({ level: "lvl:diploma", status: "completed" }),
      withOptions({ min_level: "lvl:bachelor" }),
    );
    expect(check(result, "qualification")).toMatchObject({
      status: "fail",
      code: "QUAL_NOT_MET",
      detail: { reasons: ["QUAL_LEVEL_TOO_LOW"] },
    });
    expect(check(result, "qualification").message).toContain("level below the minimum");
  });

  it("matches a discipline listed directly or through its parent", () => {
    for (const disciplines of [["disc:cs"], ["disc:engineering"]]) {
      const result = run(fullProfile, withOptions({ min_level: "lvl:bachelor", disciplines }));
      expect(check(result, "qualification").status).toBe("pass");
    }
  });

  it("fails a discipline outside the listed ones", () => {
    const result = run(
      fullProfile,
      withOptions({ min_level: "lvl:bachelor", disciplines: ["disc:mechanical"] }),
    );
    expect(check(result, "qualification")).toMatchObject({
      status: "fail",
      detail: { reasons: ["QUAL_DISCIPLINE_MISMATCH"] },
    });
  });

  it("needs info when the discipline is missing, or unknown to the tree", () => {
    const options = withOptions({ min_level: "lvl:bachelor", disciplines: ["disc:engineering"] });
    expect(
      check(run(held({ level: "lvl:bachelor", status: "completed" }), options), "qualification"),
    ).toMatchObject({ status: "needs_info", code: "QUAL_DISCIPLINE_MISSING" });
    expect(
      check(
        run(
          held({ level: "lvl:bachelor", discipline: "disc:newer_release", status: "completed" }),
          options,
        ),
        "qualification",
      ),
    ).toMatchObject({ status: "needs_info", code: "QUAL_DISCIPLINE_UNKNOWN" });
  });

  it("terminates on a cycle in the discipline tree", () => {
    const result = run(
      held({ level: "lvl:bachelor", discipline: "disc:loop_a", status: "completed" }),
      withOptions({ min_level: "lvl:bachelor", disciplines: ["disc:engineering"] }),
    );
    expect(check(result, "qualification").status).toBe("fail");
  });

  it("needs info for a level the lookups do not know, on either side", () => {
    expect(
      check(
        run(
          held({ level: "lvl:newer", status: "completed" }),
          withOptions({ min_level: "lvl:bachelor" }),
        ),
        "qualification",
      ),
    ).toMatchObject({ status: "needs_info", code: "QUAL_LEVEL_UNKNOWN" });
    expect(
      check(run(fullProfile, withOptions({ min_level: "lvl:newer" })), "qualification").code,
    ).toBe("QUAL_LEVEL_UNKNOWN");
  });

  describe("completion date", () => {
    const options = withOptions({ min_level: "lvl:bachelor", must_be_completed_by: "2026-01-01" });

    it("passes on or before the date, fails after it", () => {
      for (const [completed_on, status] of [
        ["2026-01-01", "pass"],
        ["2025-12-31", "pass"],
        ["2026-01-02", "fail"],
      ] as const) {
        const result = run(
          held({ level: "lvl:bachelor", status: "completed", completed_on }),
          options,
        );
        expect(check(result, "qualification").status).toBe(status);
      }
      expect(
        check(
          run(
            held({ level: "lvl:bachelor", status: "completed", completed_on: "2026-06-30" }),
            options,
          ),
          "qualification",
        ).message,
      ).toContain("completed after 2026-01-01");
    });

    it("needs info when the completion date is missing", () => {
      const result = run(held({ level: "lvl:bachelor", status: "completed" }), options);
      expect(check(result, "qualification")).toMatchObject({
        status: "needs_info",
        code: "QUAL_COMPLETION_DATE_MISSING",
      });
    });

    it("does not need a completion date when the option sets no deadline", () => {
      const result = run(
        held({ level: "lvl:bachelor", status: "completed" }),
        withOptions({ min_level: "lvl:bachelor" }),
      );
      expect(check(result, "qualification").status).toBe("pass");
    });
  });

  it("passes a final-year candidate with a warning when the option allows it", () => {
    const result = run(
      held({ level: "lvl:bachelor", status: "pursuing" }),
      withOptions({ min_level: "lvl:bachelor", allow_final_year: true }),
    );
    expect(check(result, "qualification")).toMatchObject({
      status: "pass",
      code: "QUAL_FINAL_YEAR_OK",
    });
    expect(result.warnings).toEqual(["Final-year candidate; confirm the notification's terms."]);
  });

  describe("several options and qualifications", () => {
    const completedCs = {
      level: "lvl:bachelor",
      discipline: "disc:cs",
      status: "completed",
      completed_on: "2016-06-30",
    } as const;

    it("a clean pass beats a final-year pass and adds no warning", () => {
      const result = run(
        held({ level: "lvl:bachelor", discipline: "disc:cs", status: "pursuing" }, completedCs),
        withOptions({ min_level: "lvl:bachelor", allow_final_year: true }),
      );
      expect(check(result, "qualification").code).toBe("QUAL_OK");
      expect(result.warnings).toEqual([]);
    });

    it("any one satisfied option is enough", () => {
      const result = run(
        held(completedCs),
        withOptions(
          { min_level: "lvl:master" },
          { min_level: "lvl:bachelor", disciplines: ["disc:engineering"] },
        ),
      );
      expect(check(result, "qualification").status).toBe("pass");
    });

    it("a pass beats needs_info, and needs_info beats fail", () => {
      const lacksDiscipline = { level: "lvl:bachelor", status: "completed" } as const;
      const lowLevel = { level: "lvl:12th", status: "completed" } as const;
      const options = withOptions({ min_level: "lvl:bachelor", disciplines: ["disc:engineering"] });
      expect(check(run(held(lacksDiscipline, completedCs), options), "qualification").status).toBe(
        "pass",
      );
      expect(check(run(held(lowLevel, lacksDiscipline), options), "qualification").status).toBe(
        "needs_info",
      );
    });

    it("joins distinct failure reasons without repeating them", () => {
      const result = run(
        held(
          { level: "lvl:12th", status: "completed" },
          { level: "lvl:diploma", status: "completed" },
        ),
        withOptions({ min_level: "lvl:bachelor" }),
      );
      const message = check(result, "qualification").message;
      expect(message.match(/level below the minimum/g)).toHaveLength(1);
    });
  });
});

describe("domicile", () => {
  const allowed = criteria({ domicile: { allowed_regions: ["reg:kerala", "reg:tamil_nadu"] } });

  it("passes an allowed region and fails another", () => {
    expect(check(run(fullProfile, allowed), "domicile")).toMatchObject({
      status: "pass",
      code: "DOMICILE_OK",
    });
    expect(
      check(run({ ...fullProfile, domicile_region: "reg:punjab" }, allowed), "domicile"),
    ).toMatchObject({ status: "fail", code: "DOMICILE_NOT_ALLOWED" });
  });

  it("needs info without a region on the profile", () => {
    expect(
      check(run({ ...fullProfile, domicile_region: undefined }, allowed), "domicile").code,
    ).toBe("DOMICILE_MISSING");
  });

  it("is not applicable without a rule or with an empty list", () => {
    expect(check(run(fullProfile, criteria({})), "domicile").status).toBe("not_applicable");
    expect(
      check(run(fullProfile, criteria({ domicile: { allowed_regions: [] } })), "domicile").status,
    ).toBe("not_applicable");
  });
});

describe("category", () => {
  const only = (...keys: string[]) => criteria({ allowed_categories: keys });

  it("passes when the category is allowed, fails when it is not", () => {
    expect(check(run(fullProfile, only("cat:obc", "cat:sc")), "category")).toMatchObject({
      status: "pass",
      code: "CATEGORY_OK",
    });
    expect(check(run(fullProfile, only("cat:sc")), "category")).toMatchObject({
      status: "fail",
      code: "CATEGORY_NOT_ALLOWED",
    });
  });

  it("passes on a held flag, such as a post reserved for ex-servicemen", () => {
    const result = run(
      { ...fullProfile, flags: ["special:ex_serviceman"] },
      only("special:ex_serviceman"),
    );
    expect(check(result, "category").status).toBe("pass");
  });

  it("needs info with no category and no matching flag, but passes on a matching flag alone", () => {
    const noCategory = { ...fullProfile, category: undefined };
    expect(check(run(noCategory, only("cat:obc")), "category").code).toBe("CATEGORY_MISSING");
    expect(
      check(run({ ...noCategory, flags: ["special:pwbd"] }, only("special:pwbd")), "category")
        .status,
    ).toBe("pass");
  });

  it("is not applicable when the list is absent or empty", () => {
    expect(check(run(fullProfile, criteria({})), "category").status).toBe("not_applicable");
    expect(check(run(fullProfile, only()), "category").status).toBe("not_applicable");
  });
});

describe("aggregation", () => {
  it("is not_evaluated with no criteria, null criteria, or only not-applicable checks", () => {
    for (const c of [null, criteria({}), criteria({ manual_checks: ["Height 165 cm"] })]) {
      const result = run(fullProfile, c);
      expect(result.status).toBe("not_evaluated");
      expect(result.checks.map((x) => x.check)).toEqual([
        "age",
        "qualification",
        "domicile",
        "category",
      ]);
    }
  });

  it("an empty profile never gives eligible", () => {
    const result = run(
      {},
      criteria({
        age: age(30),
        qualifications: { options: [{ min_level: "lvl:bachelor" }] },
        domicile: { allowed_regions: ["reg:kerala"] },
        allowed_categories: ["cat:obc"],
      }),
    );
    expect(result.status).toBe("needs_info");
    expect(result.checks.every((c) => c.status === "needs_info")).toBe(true);
  });

  it("a failure beats needs_info and every failing reason is listed in order", () => {
    const result = run(
      { ...fullProfile, domicile_region: "reg:punjab", qualifications: undefined },
      criteria({
        age: age(30),
        qualifications: { options: [{ min_level: "lvl:bachelor" }] },
        domicile: { allowed_regions: ["reg:kerala"] },
      }),
    );
    expect(result.status).toBe("ineligible");
    expect(result.checks.filter((c) => c.status === "fail").map((c) => c.check)).toEqual([
      "age",
      "domicile",
    ]);
  });

  it("is eligible when every applicable check passes, and carries manual checks and the version", () => {
    const result = run(
      fullProfile,
      criteria({
        age: age(35),
        qualifications: { options: [{ min_level: "lvl:bachelor" }] },
        domicile: { allowed_regions: ["reg:kerala"] },
        allowed_categories: ["cat:obc"],
        manual_checks: ["Height 165 cm"],
      }),
    );
    expect(result.status).toBe("eligible");
    expect(result.manual_checks).toEqual(["Height 165 cm"]);
    expect(result.engine_version).toBe(ENGINE_VERSION);
  });

  it("throws on a malformed date instead of passing", () => {
    expect(() =>
      evaluate({ ...fullProfile, dob: "15-06-1994" }, criteria({ age: age(30) }), lookups),
    ).toThrow(RangeError);
  });
});
