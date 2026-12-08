// Seats per category for a government job (P3-M4). Pure: no database, no clock.

export type VacancyBreakdown = Record<string, number>;

/**
 * Only the main reservation categories (General, EWS, OBC, SC, ST) share out the total. PwBD and
 * Ex-serviceman seats are horizontal: they sit inside those rows, so adding them would count twice.
 */
export const isAdditive = (key: string) => key.startsWith("cat:");

/** The general (unreserved) seats, open to every candidate. */
export const OPEN_CATEGORY = "cat:gen";

/** What to store: an empty breakdown is the same as none. */
export function normalizeBreakdown(
  breakdown: VacancyBreakdown | null | undefined,
): VacancyBreakdown | null {
  return breakdown && Object.keys(breakdown).length > 0 ? breakdown : null;
}

export type BreakdownCheck =
  | { status: "none" }
  | { status: "no_total"; sum: number }
  | { status: "matches"; sum: number }
  /** `difference` is the sum minus the total: positive means the rows add up to more. */
  | { status: "mismatch"; sum: number; difference: number };

/** Whether the category rows add up to the job's total. A mismatch is reported, never corrected. */
export function checkBreakdown(
  total: number | null | undefined,
  breakdown: VacancyBreakdown | null | undefined,
): BreakdownCheck {
  const entries = Object.entries(breakdown ?? {});
  if (entries.length === 0) return { status: "none" };
  const sum = entries.filter(([key]) => isAdditive(key)).reduce((acc, [, seats]) => acc + seats, 0);
  if (total === null || total === undefined) return { status: "no_total", sum };
  return sum === total
    ? { status: "matches", sum }
    : { status: "mismatch", sum, difference: sum - total };
}

export type SeatsForYou = {
  /** Seats in the user's own category, or null when the breakdown does not list it. */
  yours: number | null;
  /** General seats, which every candidate may compete for, or null when not listed. */
  open: number | null;
};

/** The seats a candidate in `category` can compete for. Null when there is no breakdown or category. */
export function seatsForYou(
  breakdown: VacancyBreakdown | null | undefined,
  category: string | null | undefined,
): SeatsForYou | null {
  if (!breakdown || !category) return null;
  return { yours: breakdown[category] ?? null, open: breakdown[OPEN_CATEGORY] ?? null };
}

/** The form's text boxes: one string per category key, blank when nothing was entered. */
export type BreakdownDraft = Record<string, string>;

export const draftFromBreakdown = (
  breakdown: VacancyBreakdown | null | undefined,
): BreakdownDraft =>
  Object.fromEntries(Object.entries(breakdown ?? {}).map(([key, seats]) => [key, String(seats)]));

const MAX_SEATS = 10_000_000;

/** Blank boxes are left out. `invalid` names the boxes that do not hold a whole number of seats. */
export function breakdownFromDraft(draft: BreakdownDraft): {
  breakdown: VacancyBreakdown;
  invalid: string[];
} {
  const breakdown: VacancyBreakdown = {};
  const invalid: string[] = [];
  for (const [key, raw] of Object.entries(draft)) {
    const text = raw.trim();
    if (text === "") continue;
    if (/^\d+$/.test(text) && Number(text) <= MAX_SEATS) breakdown[key] = Number(text);
    else invalid.push(key);
  }
  return { breakdown, invalid };
}

/** The live line under the form's boxes, for example "Sum 480 · total 500 · 20 short". */
export function breakdownSummary(check: BreakdownCheck, total: number | null | undefined): string {
  switch (check.status) {
    case "none":
      return "";
    case "no_total":
      return `Sum ${check.sum} · no total entered`;
    case "matches":
      return `Sum ${check.sum} · matches the total`;
    default: {
      const gap = Math.abs(check.difference);
      return `Sum ${check.sum} · total ${total} · ${gap} ${check.difference > 0 ? "over" : "short"}`;
    }
  }
}

/** Sort order for category rows: the user's own, then General, the other main ones, then horizontal. */
export function categoryRank(key: string, own?: string | null): number {
  if (key === own) return 0;
  if (key === OPEN_CATEGORY) return 1;
  return isAdditive(key) ? 2 : 3;
}

/** What the Government tab shows in its "For you" cell. */
export type ForYou = { main: string; sub?: string };

export function forYouCell(
  breakdown: VacancyBreakdown | null | undefined,
  category: string | null | undefined,
): ForYou | null {
  if (!breakdown) return null;
  const seats = seatsForYou(breakdown, category);
  if (!seats) return { main: "—", sub: "no category in your profile" };
  const main = seats.yours === null ? "—" : String(seats.yours);
  // A general candidate's seats are the open seats: show the number once.
  if (category === OPEN_CATEGORY) return { main, sub: "general" };
  return { main, sub: seats.open === null ? undefined : `+ ${seats.open} general` };
}
