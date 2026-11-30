import { parseDate } from "./dates";
import {
  AGE_BOUND_MANUAL_CHECK,
  type AsOnBasis,
  maxFromEarliestBirth,
  minFromLatestBirth,
  normaliseMaxAge,
} from "./entry";
import type { EligibilityCriteria } from "./types";

// The job form edits a "draft": everything as the user typed it. These pure functions turn a draft
// into the stored criteria (ADR 0010) and back, with a message for every field that is wrong.
// `criteriaToDraft` then `draftToCriteria` must give back the same criteria, or saving an unchanged
// form would look like an edit (M7 writes a history row per changed field).

export type MaxMode = "not_above" | "below" | "years" | "born_on_or_after";
export type MinMode = "years" | "born_on_or_before";
export type LimitDraft = { mode: MaxMode; value: string };
export type MinDraft = { mode: MinMode; value: string };
/** A limit for one category and/or status. `category` is "" for none. */
export type LimitRowDraft = { category: string; flags: string[]; limit: LimitDraft };
export type OptionDraft = {
  minLevel: string;
  disciplines: string[];
  mustBeCompletedBy: string;
  allowFinalYear: boolean;
};

export type CriteriaDraft = {
  ageEnabled: boolean;
  /** How the cutoff was chosen. Left unset for criteria that never recorded it. */
  basis?: AsOnBasis;
  asOn: string;
  general: LimitDraft;
  /** An empty value means no minimum age. */
  min: MinDraft;
  rows: LimitRowDraft[];
  options: OptionDraft[];
  domicileRegions: string[];
  allowedCategories: string[];
  manualChecks: string[];
  /** The `signature` of the misaligned birth dates the user confirmed. Any change to a date invalidates it. */
  confirmedBounds: string;
};

export type Misaligned = {
  path: string;
  typed: string;
  /** The birth date the stored age actually admits. */
  boundary: string;
  years: number;
};

export type DraftResult = {
  /** Null while there are errors. */
  criteria: EligibilityCriteria | null;
  /** Messages by field path, for example `age.general`, `age.rows.1`, `options.0.minLevel`. */
  errors: Record<string, string>;
  /** Birth-date bounds whose age number admits more people than the date did. */
  misaligned: Misaligned[];
  /** Identifies the current misaligned bounds; the user confirms by storing it in `confirmedBounds`. */
  signature: string;
  /** The age each valid limit field is stored as, by path, for the preview next to the field. */
  stored: Record<string, number>;
};

const DIGITS = /^\d{1,3}$/;
const MAX_AGE = 100;
/** The "General / Unreserved" category needs no row of its own: the General limit is its limit. */
const GENERAL_CATEGORY = "cat:gen";

const NUMBER_ERROR = "Enter a whole number of years";
const DATE_ERROR = "Enter the date as YYYY-MM-DD";

function isPlainDate(value: string): boolean {
  try {
    parseDate(value);
    return true;
  } catch {
    return false;
  }
}

type Converted = { years: number; misaligned?: Omit<Misaligned, "path"> } | { error: string };

function wholeYears(value: string): Converted {
  if (!DIGITS.test(value)) return { error: NUMBER_ERROR };
  return { years: Number(value) };
}

function convertMax(limit: LimitDraft, asOn: string | undefined): Converted {
  const value = limit.value.trim();
  if (limit.mode === "born_on_or_after") {
    if (!isPlainDate(value)) return { error: DATE_ERROR };
    if (asOn === undefined) return { error: "Set the cutoff date first" };
    try {
      const { years, boundary, aligned } = maxFromEarliestBirth(value, asOn);
      return aligned ? { years } : { years, misaligned: { typed: value, boundary, years } };
    } catch {
      return { error: "The birth date is after the cutoff date" };
    }
  }
  const whole = wholeYears(value);
  if ("error" in whole) return whole;
  if (whole.years > MAX_AGE) return { error: `Enter a limit up to ${MAX_AGE}` };
  if (limit.mode === "below" && whole.years === 0) return { error: "“Below 0” is not possible" };
  return { years: normaliseMaxAge(limit.mode, whole.years) };
}

function convertMin(min: MinDraft, asOn: string | undefined): Converted {
  const value = min.value.trim();
  if (min.mode === "born_on_or_before") {
    if (!isPlainDate(value)) return { error: DATE_ERROR };
    if (asOn === undefined) return { error: "Set the cutoff date first" };
    try {
      const { years, boundary, aligned } = minFromLatestBirth(value, asOn);
      return aligned ? { years } : { years, misaligned: { typed: value, boundary, years } };
    } catch {
      return { error: "The birth date is after the cutoff date" };
    }
  }
  const whole = wholeYears(value);
  if ("error" in whole) return whole;
  return whole.years > MAX_AGE ? { error: `Enter a minimum up to ${MAX_AGE}` } : whole;
}

type AgeBlock = NonNullable<EligibilityCriteria["age"]>;

export function draftToCriteria(draft: CriteriaDraft): DraftResult {
  const errors: Record<string, string> = {};
  const misaligned: Misaligned[] = [];
  const stored: Record<string, number> = {};
  const asOn = isPlainDate(draft.asOn) ? draft.asOn : undefined;

  const take = (path: string, converted: Converted): number | undefined => {
    if ("error" in converted) {
      errors[path] = converted.error;
      return undefined;
    }
    stored[path] = converted.years;
    if (converted.misaligned) misaligned.push({ path, ...converted.misaligned });
    return converted.years;
  };

  let age: AgeBlock | undefined;
  if (draft.ageEnabled) {
    if (asOn === undefined) errors["age.asOn"] = "Set the cutoff date";
    const max = take("age.general", convertMax(draft.general, asOn));
    const min =
      draft.min.value.trim() === "" ? undefined : take("age.min", convertMin(draft.min, asOn));
    if (min !== undefined && max !== undefined && min > max) {
      errors["age.min"] = "The minimum age is above the maximum";
    }

    const limits = draft.rows.flatMap((row, index) => {
      const rowMax = take(`age.rows.${index}`, convertMax(row.limit, asOn));
      if (row.category === "" && row.flags.length === 0) {
        errors[`age.rows.${index}.who`] = "Choose a category or a status for this limit";
      }
      if (rowMax === undefined) return [];
      return [
        {
          ...(row.category !== "" && { category: row.category }),
          ...(row.flags.length > 0 && { flags: row.flags }),
          max: rowMax,
        },
      ];
    });

    if (asOn !== undefined && max !== undefined) {
      age = {
        ...(min !== undefined && { min }),
        max,
        ...(limits.length > 0 && { limits }),
        as_on: asOn,
        ...(draft.basis !== undefined && { as_on_basis: draft.basis }),
      };
    }
  }

  const signature = misaligned.map((m) => `${m.path}:${m.typed}:${m.boundary}`).join("|");
  const confirmed = signature !== "" && draft.confirmedBounds === signature;
  if (signature !== "" && !confirmed) {
    errors["age.confirm"] = "Confirm the stored limits, or change the birth dates";
  }

  draft.options.forEach((option, index) => {
    if (option.minLevel === "") errors[`options.${index}.minLevel`] = "Choose a level";
    if (option.mustBeCompletedBy !== "" && !isPlainDate(option.mustBeCompletedBy)) {
      errors[`options.${index}.mustBeCompletedBy`] = DATE_ERROR;
    }
  });

  const manualChecks = draft.manualChecks.map((line) => line.trim()).filter((line) => line !== "");
  if (confirmed && !manualChecks.includes(AGE_BOUND_MANUAL_CHECK)) {
    manualChecks.push(AGE_BOUND_MANUAL_CHECK);
  }

  const criteria: EligibilityCriteria = {
    schema_version: 1,
    ...(age && { age }),
    ...(draft.options.length > 0 && {
      qualifications: {
        options: draft.options.map((option) => ({
          min_level: option.minLevel,
          ...(option.disciplines.length > 0 && { disciplines: option.disciplines }),
          ...(option.mustBeCompletedBy !== "" && {
            must_be_completed_by: option.mustBeCompletedBy,
          }),
          ...(option.allowFinalYear && { allow_final_year: true }),
        })),
      },
    }),
    ...(draft.domicileRegions.length > 0 && {
      domicile: { allowed_regions: draft.domicileRegions },
    }),
    ...(draft.allowedCategories.length > 0 && { allowed_categories: draft.allowedCategories }),
    ...(manualChecks.length > 0 && { manual_checks: manualChecks }),
  };

  return {
    criteria: Object.keys(errors).length === 0 ? criteria : null,
    errors,
    misaligned,
    signature,
    stored,
  };
}

export function criteriaToDraft(criteria: EligibilityCriteria | null | undefined): CriteriaDraft {
  const age = criteria?.age;
  return {
    ageEnabled: age !== undefined,
    ...(age?.as_on_basis !== undefined && { basis: age.as_on_basis }),
    asOn: age?.as_on ?? "",
    general: { mode: "not_above", value: age ? String(age.max) : "" },
    min: { mode: "years", value: age?.min === undefined ? "" : String(age.min) },
    rows: (age?.limits ?? []).map((limit) => ({
      category: limit.category ?? "",
      flags: limit.flags ?? [],
      limit: { mode: "not_above", value: String(limit.max) },
    })),
    options: (criteria?.qualifications?.options ?? []).map((option) => ({
      minLevel: option.min_level,
      disciplines: option.disciplines ?? [],
      mustBeCompletedBy: option.must_be_completed_by ?? "",
      allowFinalYear: option.allow_final_year ?? false,
    })),
    domicileRegions: criteria?.domicile?.allowed_regions ?? [],
    allowedCategories: criteria?.allowed_categories ?? [],
    manualChecks: criteria?.manual_checks ?? [],
    confirmedBounds: "",
  };
}

/**
 * The profile's own category and statuses that no limit row covers yet. The form asks about each:
 * "does the notification give you a different limit?" Leaving it out means no relaxation.
 */
export function uncoveredOwnKeys(
  draft: Pick<CriteriaDraft, "rows">,
  profile: { category?: string; flags?: string[] },
): string[] {
  const own = [profile.category, ...(profile.flags ?? [])].filter(
    (key): key is string => key !== undefined && key !== GENERAL_CATEGORY,
  );
  return own.filter(
    (key) => !draft.rows.some((row) => row.category === key || row.flags.includes(key)),
  );
}

/**
 * Switches the age block on. A new draft starts from the job's deadline when there is one, so the
 * form never shows a cutoff choice that nothing backs. An existing cutoff is left alone.
 */
export function enableAge(draft: CriteriaDraft, deadline: string | undefined): CriteriaDraft {
  if (draft.asOn !== "" || draft.basis !== undefined) return { ...draft, ageEnabled: true };
  return {
    ...draft,
    ageEnabled: true,
    basis: deadline ? "last_date" : "custom",
    asOn: deadline ?? "",
  };
}

/** False for criteria with nothing in them: such a job is stored with no criteria at all. */
export function hasCriteria(criteria: EligibilityCriteria): boolean {
  return Object.keys(criteria).length > 1;
}
