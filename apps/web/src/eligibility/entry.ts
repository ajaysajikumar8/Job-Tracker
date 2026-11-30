import { completedYears, daysInMonth, formatDate, nextDay, parseDate } from "./dates";

// Pure helpers for the job form's age entry (ADR 0010 and its 2026-11-25 amendment). They turn
// what a notification says into the inclusive numbers and plain dates the engine stores.

// ── Wording ────────────────────────────────────────────────────────────────

export type AgeWording = "not_above" | "below" | "years";

/** "not above N" and "N years" mean N; "below N" means N - 1. The result is an inclusive limit. */
export function normaliseMaxAge(wording: AgeWording, n: number): number {
  const max = wording === "below" ? n - 1 : n;
  if (!Number.isInteger(n) || max < 0) throw new RangeError("Enter a whole number of years");
  return max;
}

// ── Cutoff date ────────────────────────────────────────────────────────────

export type AsOnBasis = "last_date" | "jan_1" | "custom";

/**
 * The `as_on` date a preset stands for, or undefined while its input is not filled in yet. Throws
 * on a malformed date.
 */
export function resolveAsOn(
  basis: AsOnBasis,
  input: { deadline?: string; year?: number; custom?: string },
): string | undefined {
  const date =
    basis === "last_date"
      ? input.deadline
      : basis === "jan_1"
        ? input.year === undefined
          ? undefined
          : formatDate({ year: input.year, month: 1, day: 1 })
        : input.custom;
  if (date !== undefined) parseDate(date);
  return date;
}

/**
 * True when the form should ask whether to move `as_on`. It must never move it silently. With no
 * cutoff chosen yet there is nothing to move, so it does not ask.
 */
export function shouldOfferAsOnUpdate(
  basis: AsOnBasis | undefined,
  asOn: string,
  newDeadline: string | undefined,
): boolean {
  return basis === "last_date" && asOn !== "" && newDeadline !== undefined && newDeadline !== asOn;
}

// ── Date-bound limits ──────────────────────────────────────────────────────

/** Added to `manual_checks` when the user confirms a misaligned date bound. */
export const AGE_BOUND_MANUAL_CHECK =
  "Age bound was given as a birth date; check borderline birth dates";

export type DateBoundConversion = {
  /** The inclusive age to store. */
  years: number;
  /** The birth date this age actually admits: the earliest for a maximum, the latest for a minimum. */
  boundary: string;
  /** True when `boundary` equals the typed date, so nothing is lost in the conversion. */
  aligned: boolean;
};

/** The same calendar day as `asOn` in `year`, using the day before when that year lacks it. */
function sameDayIn(year: number, asOn: string) {
  const cutoff = parseDate(asOn);
  return { year, month: cutoff.month, day: Math.min(cutoff.day, daysInMonth(year, cutoff.month)) };
}

function convert(typed: string, asOn: string, boundary: (years: number) => string) {
  const years = completedYears(typed, asOn);
  if (years < 0) throw new RangeError("The birth date is after the cutoff date");
  const stored = boundary(years);
  return { years, boundary: stored, aligned: stored === typed };
}

/** "Born not earlier than `earliestBirth`" as a maximum age on `asOn`. */
export function maxFromEarliestBirth(earliestBirth: string, asOn: string): DateBoundConversion {
  return convert(earliestBirth, asOn, (max) => {
    // Born on or before this day in the year (max + 1) years back means one year too old.
    const tooOld = sameDayIn(parseDate(asOn).year - (max + 1), asOn);
    return formatDate(nextDay(tooOld));
  });
}

/** "Born not later than `latestBirth`" as a minimum age on `asOn`. */
export function minFromLatestBirth(latestBirth: string, asOn: string): DateBoundConversion {
  return convert(latestBirth, asOn, (min) =>
    formatDate(sameDayIn(parseDate(asOn).year - min, asOn)),
  );
}
