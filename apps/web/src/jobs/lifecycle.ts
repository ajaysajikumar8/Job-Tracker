// Application stages (PHASE-1-PLAN M7). Pure, so the rules are testable without a database.
// BACKLOG exists in the stage list but is never used: waiting items live in `backlog_items` (ADR 0004 amendment, 2026-12-01).

export const STAGE_LINE = ["DISCOVERED", "APPLIED", "ASSESSMENT", "INTERVIEW", "OFFER"] as const;
export type LineStage = (typeof STAGE_LINE)[number];
export type Stage = LineStage | "REJECTED";

/**
 * Where an application may move next. Forward along the line, skipping stages (an assessment is
 * optional), or to REJECTED from any open stage. A rejected application can be reopened to any
 * stage: recruiters sometimes reply weeks later, and the user knows where it stands now.
 */
export function availableTransitions(from: string): Stage[] {
  if (from === "REJECTED") return [...STAGE_LINE];
  const index = STAGE_LINE.indexOf(from as LineStage);
  if (index === -1) return [];
  return [...STAGE_LINE.slice(index + 1), "REJECTED"];
}

export const canTransition = (from: string, to: string) =>
  availableTransitions(from).includes(to as Stage);

export const isReopen = (from: string, to: string) => from === "REJECTED" && to !== "REJECTED";

export const STAGE_LABELS: Record<Stage, string> = {
  DISCOVERED: "Discovered",
  APPLIED: "Applied",
  ASSESSMENT: "Assessment",
  INTERVIEW: "Interview",
  OFFER: "Offer",
  REJECTED: "Rejected",
};

export const REJECTION_LABELS = {
  rejected: "Rejected by them",
  no_response: "No response",
  withdrawn: "Withdrawn by me",
} as const;
