import { completedYears, leapDayRuleApplies } from "./dates";
import type {
  AgeLimit,
  CheckName,
  CheckResult,
  EligibilityCriteria,
  EligibilityProfile,
  EligibilityResult,
  EligibilityStatus,
  Lookups,
  QualificationOption,
} from "./types";

/** Bump when a rule changes: the worker then recomputes every verdict on its next start. */
export const ENGINE_VERSION = 1;

type Criteria = EligibilityCriteria | null | undefined;

const notApplicable = (check: CheckName, code: string, message: string): CheckResult => ({
  check,
  status: "not_applicable",
  code,
  message,
});

// ── Age ────────────────────────────────────────────────────────────────────

function flagsHeld(row: AgeLimit, profile: EligibilityProfile): boolean {
  return (row.flags ?? []).every((flag) => profile.flags?.includes(flag) ?? false);
}

function rowMatches(row: AgeLimit, profile: EligibilityProfile): boolean {
  const categoryHeld = row.category === undefined || row.category === profile.category;
  return categoryHeld && flagsHeld(row, profile);
}

function checkAge(
  profile: EligibilityProfile,
  criteria: Criteria,
  warnings: string[],
): CheckResult {
  const age = criteria?.age;
  if (!age) return notApplicable("age", "AGE_NOT_REQUIRED", "The job sets no age limit.");
  if (profile.dob === undefined) {
    return {
      check: "age",
      status: "needs_info",
      code: "AGE_DOB_MISSING",
      message: "Add your date of birth to check the age limit.",
    };
  }

  const years = completedYears(profile.dob, age.as_on);
  if (leapDayRuleApplies(profile.dob, age.as_on)) {
    warnings.push(
      "Your birthday is 29 February; it is counted as 1 March in a non-leap year. Notifications differ, so check this one.",
    );
  }

  const rows = age.limits ?? [];
  const matched = rows.filter((row) => rowMatches(row, profile));
  const effectiveMax = Math.max(age.max, ...matched.map((row) => row.max));
  const detail = {
    age: years,
    effective_max: effectiveMax,
    matched_rows: matched.length,
    as_on: age.as_on,
  };

  if (years < (age.min ?? 0)) {
    return {
      check: "age",
      status: "fail",
      code: "AGE_BELOW_MIN",
      message: `Age ${years} on ${age.as_on} is below the minimum of ${age.min ?? 0}.`,
      detail,
    };
  }
  if (years <= effectiveMax) {
    return {
      check: "age",
      status: "pass",
      code: "AGE_OK",
      message: `Age ${years} on ${age.as_on} is within the limit of ${effectiveMax}.`,
      detail,
    };
  }

  // Above the limit. Without a category, a row for some category might still have admitted them.
  if (profile.category === undefined) {
    const unknownRows = rows.filter((row) => row.category !== undefined && flagsHeld(row, profile));
    if (years <= Math.max(...unknownRows.map((row) => row.max))) {
      return {
        check: "age",
        status: "needs_info",
        code: "AGE_CATEGORY_MISSING",
        message: `Age ${years} is above the general limit of ${effectiveMax}. Add your category to see whether a relaxation applies.`,
        detail,
      };
    }
  }
  if (matched.length > 1) {
    warnings.push(
      "Several age limits matched you; check whether the notification gives a combined one.",
    );
  }
  return {
    check: "age",
    status: "fail",
    code: "AGE_ABOVE_MAX",
    message: `Age ${years} on ${age.as_on} is above the limit of ${effectiveMax}.`,
    detail,
  };
}

// ── Qualification ──────────────────────────────────────────────────────────

type Verdict = {
  status: "pass" | "needs_info" | "fail";
  code: string;
  reason: string;
  warning?: string;
};

/** True when `key` is one of `listed` or sits below one of them. The visited set guards a cycle in custom rows. */
function isWithin(key: string, listed: readonly string[], parents: Lookups["disciplineParent"]) {
  const visited = new Set<string>();
  let current: string | null | undefined = key;
  while (current != null && !visited.has(current)) {
    if (listed.includes(current)) return true;
    visited.add(current);
    current = parents.get(current);
  }
  return false;
}

function judge(
  qualification: NonNullable<EligibilityProfile["qualifications"]>[number],
  option: QualificationOption,
  lookups: Lookups,
): Verdict {
  const held = lookups.levelRank.get(qualification.level);
  const needed = lookups.levelRank.get(option.min_level);
  if (held === undefined || needed === undefined) {
    return {
      status: "needs_info",
      code: "QUAL_LEVEL_UNKNOWN",
      reason: "a qualification level is not recognised, so it cannot be compared",
    };
  }
  if (held < needed) {
    return { status: "fail", code: "QUAL_LEVEL_TOO_LOW", reason: "level below the minimum" };
  }

  const disciplines = option.disciplines ?? [];
  if (disciplines.length > 0) {
    if (qualification.discipline === undefined) {
      return {
        status: "needs_info",
        code: "QUAL_DISCIPLINE_MISSING",
        reason: "the discipline of your qualification is missing",
      };
    }
    if (!isWithin(qualification.discipline, disciplines, lookups.disciplineParent)) {
      return lookups.disciplineParent.has(qualification.discipline)
        ? { status: "fail", code: "QUAL_DISCIPLINE_MISMATCH", reason: "discipline not accepted" }
        : {
            status: "needs_info",
            code: "QUAL_DISCIPLINE_UNKNOWN",
            reason: "the discipline is not recognised, so it cannot be compared",
          };
    }
  }

  if (qualification.status === "pursuing") {
    return option.allow_final_year
      ? {
          status: "pass",
          code: "QUAL_FINAL_YEAR_OK",
          reason: "final-year candidate",
          warning: "Final-year candidate; confirm the notification's terms.",
        }
      : {
          status: "needs_info",
          code: "QUAL_NOT_COMPLETED",
          reason:
            "degree not yet completed, and the notification does not say final-year candidates may apply",
        };
  }
  if (option.must_be_completed_by !== undefined) {
    if (qualification.completed_on === undefined) {
      return {
        status: "needs_info",
        code: "QUAL_COMPLETION_DATE_MISSING",
        reason: "the completion date of your qualification is missing",
      };
    }
    if (qualification.completed_on > option.must_be_completed_by) {
      return {
        status: "fail",
        code: "QUAL_COMPLETED_TOO_LATE",
        reason: `completed after ${option.must_be_completed_by}`,
      };
    }
  }
  return { status: "pass", code: "QUAL_OK", reason: "meets an accepted option" };
}

function checkQualification(
  profile: EligibilityProfile,
  criteria: Criteria,
  lookups: Lookups,
  warnings: string[],
): CheckResult {
  const options = criteria?.qualifications?.options ?? [];
  if (options.length === 0) {
    return notApplicable("qualification", "QUAL_NOT_REQUIRED", "The job sets no qualification.");
  }
  const held = profile.qualifications ?? [];
  if (held.length === 0) {
    return {
      check: "qualification",
      status: "needs_info",
      code: "QUAL_PROFILE_MISSING",
      message: "Add your qualifications to check this job's requirement.",
    };
  }

  // Any option satisfied by any qualification is enough. A clean pass beats a final-year pass,
  // which beats not knowing, which beats a fail.
  const verdicts = options.flatMap((option) =>
    held.map((qualification) => judge(qualification, option, lookups)),
  );
  const best =
    verdicts.find((v) => v.status === "pass" && v.warning === undefined) ??
    verdicts.find((v) => v.status === "pass") ??
    verdicts.find((v) => v.status === "needs_info");
  if (best) {
    if (best.warning) warnings.push(best.warning);
    return {
      check: "qualification",
      status: best.status === "pass" ? "pass" : "needs_info",
      code: best.code,
      message: `Qualification: ${best.reason}.`,
    };
  }
  const reasons = [...new Set(verdicts.map((v) => v.reason))];
  return {
    check: "qualification",
    status: "fail",
    code: "QUAL_NOT_MET",
    message: `No qualification meets an accepted option: ${reasons.join("; ")}.`,
    detail: { reasons: [...new Set(verdicts.map((v) => v.code))] },
  };
}

// ── Domicile and category ──────────────────────────────────────────────────

function checkDomicile(profile: EligibilityProfile, criteria: Criteria): CheckResult {
  const allowed = criteria?.domicile?.allowed_regions ?? [];
  if (allowed.length === 0) {
    return notApplicable("domicile", "DOMICILE_NOT_REQUIRED", "The job has no domicile rule.");
  }
  if (profile.domicile_region === undefined) {
    return {
      check: "domicile",
      status: "needs_info",
      code: "DOMICILE_MISSING",
      message: "Add your state or union territory to check the domicile rule.",
    };
  }
  const ok = allowed.includes(profile.domicile_region);
  return {
    check: "domicile",
    status: ok ? "pass" : "fail",
    code: ok ? "DOMICILE_OK" : "DOMICILE_NOT_ALLOWED",
    message: ok
      ? "Your domicile is among the allowed regions."
      : "This job is open only to domiciles of certain regions, and yours is not among them.",
  };
}

/** A post reserved for a status such as ex-servicemen is open to the holder of that flag too. */
function checkCategory(profile: EligibilityProfile, criteria: Criteria): CheckResult {
  const allowed = criteria?.allowed_categories ?? [];
  if (allowed.length === 0) {
    return notApplicable("category", "CATEGORY_NOT_REQUIRED", "The job is open to all categories.");
  }
  const held = [profile.category, ...(profile.flags ?? [])];
  if (held.some((key) => key !== undefined && allowed.includes(key))) {
    return {
      check: "category",
      status: "pass",
      code: "CATEGORY_OK",
      message: "Your category or status is among those the job is open to.",
    };
  }
  if (profile.category === undefined) {
    return {
      check: "category",
      status: "needs_info",
      code: "CATEGORY_MISSING",
      message: "Add your category to check who this job is open to.",
    };
  }
  return {
    check: "category",
    status: "fail",
    code: "CATEGORY_NOT_ALLOWED",
    message: "This job is open only to certain categories, and yours is not among them.",
  };
}

// ── Aggregation ────────────────────────────────────────────────────────────

function aggregate(checks: CheckResult[]): EligibilityStatus {
  if (checks.some((c) => c.status === "fail")) return "ineligible";
  if (checks.some((c) => c.status === "needs_info")) return "needs_info";
  if (checks.every((c) => c.status === "not_applicable")) return "not_evaluated";
  return "eligible";
}

/**
 * Pure: plain objects in, a result out. Dates must be valid `YYYY-MM-DD` (the loader validates);
 * an invalid one throws rather than guess. The result never contains the raw date of birth.
 */
export function evaluate(
  profile: EligibilityProfile,
  criteria: Criteria,
  lookups: Lookups,
): EligibilityResult {
  const warnings: string[] = [];
  // The order is fixed: `ineligibility_reason` is the first failing message.
  const checks = [
    checkAge(profile, criteria, warnings),
    checkQualification(profile, criteria, lookups, warnings),
    checkDomicile(profile, criteria),
    checkCategory(profile, criteria),
  ];
  return {
    status: aggregate(checks),
    checks,
    manual_checks: criteria?.manual_checks ?? [],
    warnings,
    engine_version: ENGINE_VERSION,
  };
}
