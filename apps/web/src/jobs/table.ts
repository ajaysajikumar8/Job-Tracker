import { parseDate } from "../eligibility/dates";
import { STAGE_LINE } from "./lifecycle";
import type { ForYou } from "./vacancies";

// State and filtering for the applications table (PHASE-1-PLAN M7). Pure, so the URL handling and
// the filters are tested without a browser. Rows are filtered here; TanStack Table sorts and pages.

export type TableRow = {
  id: string;
  organization: string;
  title: string;
  deadlineOn: string | null;
  vacancies: number | null;
  /** The "For you" cell of a government job; null when no seats by category were entered. */
  forYou?: ForYou | null;
  /** The linked syllabus's figures (ADR 0019); null when there is nothing to measure. */
  preparedness?: { score: number; coverage: number; confidence: number } | null;
  recruiterName: string | null;
  fitScore: number | null;
  fitStale: boolean;
  enteredAt: number | null;
  stage: string;
  eligibilityStatus: string;
};

export const PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 50;

export const SORT_KEYS = [
  "title",
  "organization",
  "deadline",
  "stage",
  "eligibility",
  "vacancies",
  "recruiter",
  "waiting",
  "fit",
  "ready",
] as const;
export const DEADLINE_FILTERS = ["all", "open", "soon", "closed"] as const;
export const STAGES = [...STAGE_LINE, "REJECTED"] as const;
export const ELIGIBILITY_STATUSES = [
  "eligible",
  "needs_info",
  "ineligible",
  "not_evaluated",
] as const;

export type TableState = {
  q: string;
  stage: string;
  deadline: (typeof DEADLINE_FILTERS)[number];
  eligibility: string;
  sort: (typeof SORT_KEYS)[number];
  dir: "asc" | "desc";
  page: number;
  size: number;
};

export const DEFAULT_STATE: TableState = {
  q: "",
  stage: "all",
  deadline: "all",
  eligibility: "all",
  sort: "deadline",
  dir: "asc",
  page: 1,
  size: DEFAULT_PAGE_SIZE,
};

const oneOf = <T extends string>(allowed: readonly T[], value: string | null, fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

/** Reads the table state from a URL. Anything unknown or malformed falls back to its default. */
export function parseTableState(params: { get(key: string): string | null }): TableState {
  const page = Number(params.get("page"));
  const size = Number(params.get("size"));
  return {
    q: (params.get("q") ?? "").slice(0, 100),
    stage: oneOf(["all", ...STAGES], params.get("stage"), "all"),
    deadline: oneOf(DEADLINE_FILTERS, params.get("deadline"), "all"),
    eligibility: oneOf(["all", ...ELIGIBILITY_STATUSES], params.get("eligibility"), "all"),
    sort: oneOf(SORT_KEYS, params.get("sort"), DEFAULT_STATE.sort),
    dir: oneOf(["asc", "desc"] as const, params.get("dir"), DEFAULT_STATE.dir),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    size: PAGE_SIZES.find((allowed) => allowed === size) ?? DEFAULT_PAGE_SIZE,
  };
}

/** The query string for a state: only values that differ from the default, so a clean URL is empty. */
export function tableStateToSearch(state: TableState): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(DEFAULT_STATE) as (keyof TableState)[]) {
    if (state[key] !== DEFAULT_STATE[key]) params.set(key, String(state[key]));
  }
  return params.toString();
}

/** The local calendar date as YYYY-MM-DD. */
export function localDate(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

const DAY_MS = 86_400_000;

/** Whole days from `today` to `date` (negative when `date` has passed). Both are plain YYYY-MM-DD dates. */
export function daysUntil(date: string, today: string): number {
  const to = parseDate(date);
  const from = parseDate(today);
  return Math.round(
    (Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) /
      DAY_MS,
  );
}

export function deadlineLabel(deadlineOn: string | null, today: string): string {
  if (deadlineOn === null) return "No deadline";
  const days = daysUntil(deadlineOn, today);
  if (days < 0) return "closed";
  if (days === 0) return "today";
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

const SOON_DAYS = 7;

export function filterRows(rows: TableRow[], state: TableState, today: string): TableRow[] {
  const query = state.q.trim().toLowerCase();
  return rows.filter((row) => {
    if (query && !`${row.title} ${row.organization}`.toLowerCase().includes(query)) return false;
    if (state.stage !== "all" && row.stage !== state.stage) return false;
    if (state.eligibility !== "all" && row.eligibilityStatus !== state.eligibility) return false;
    if (state.deadline === "all") return true;
    const days = row.deadlineOn === null ? null : daysUntil(row.deadlineOn, today);
    if (state.deadline === "closed") return days !== null && days < 0;
    if (state.deadline === "open") return days === null || days >= 0;
    return days !== null && days >= 0 && days <= SOON_DAYS;
  });
}

export const isFiltered = (state: TableState) =>
  state.q !== "" ||
  state.stage !== "all" ||
  state.deadline !== "all" ||
  state.eligibility !== "all";

const STAGE_ORDER: string[] = [...STAGES];
const ELIGIBILITY_ORDER: string[] = [...ELIGIBILITY_STATUSES];
export const stageRank = (stage: string) => STAGE_ORDER.indexOf(stage);
export const eligibilityRank = (status: string) => ELIGIBILITY_ORDER.indexOf(status);
