import { formatDate, parseDate } from "../eligibility/dates";
import type { Reminder } from "./reminders";
import { daysUntil, localDate } from "./table";

// Follow-up reminders for private applications waiting on a reply (PHASE-1-PLAN M7). Pure: the
// repository gathers the candidates, this decides which of them to remind about.

export type FollowUpCandidate = {
  applicationId: string;
  jobId: string;
  title: string;
  organization: string;
  stage: string;
  /** When the application entered its current stage (epoch ms). */
  enteredAt: number;
  lastContactAt: number | null;
  /** A snooze date set by "Followed up"; it replaces the default threshold. */
  nextActionDue: string | null;
  hasRecruiterContact: boolean;
  /** Follow-ups recorded since it entered this stage. */
  followUps: number;
};

export type FollowUpThresholds = {
  applied_days: number;
  assessment_days: number;
  cold_days: number;
};

/** More awaiting applications than this render as one line, so a backfill cannot flood the dashboard. */
export const FOLLOW_UP_CAP = 5;
/** After this many follow-ups the reminder suggests closing the application. */
export const SUGGEST_CLOSE_AFTER = 2;

function addDays(date: string, days: number): string {
  const { year, month, day } = parseDate(date);
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return formatDate({
    year: moved.getUTCFullYear(),
    month: moved.getUTCMonth() + 1,
    day: moved.getUTCDate(),
  });
}

/** A short stable id for a set of members, so a grouped reminder returns when the set changes. */
function signature(parts: string[]): string {
  let hash = 5381;
  for (const char of [...parts].sort().join("|")) hash = (hash * 33 + char.charCodeAt(0)) % 2 ** 32;
  return hash.toString(36);
}

const toItem = ({ applicationId, jobId, title, organization }: FollowUpCandidate) => ({
  applicationId,
  jobId,
  title,
  organization,
});

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function deriveFollowUps(
  candidates: FollowUpCandidate[],
  thresholds: FollowUpThresholds,
  now: number,
): Reminder[] {
  const today = localDate(new Date(now));
  const awaiting: { candidate: FollowUpCandidate; due: string; days: number }[] = [];
  const cold: FollowUpCandidate[] = [];

  for (const candidate of candidates) {
    const activityDate = localDate(
      new Date(Math.max(candidate.enteredAt, candidate.lastContactAt ?? 0)),
    );
    const days = daysUntil(today, activityDate);
    if (candidate.stage === "APPLIED" && !candidate.hasRecruiterContact) {
      // No one to follow up with: only the housekeeping line after a long silence.
      if (days >= thresholds.cold_days) cold.push(candidate);
      continue;
    }
    const threshold =
      candidate.stage === "APPLIED" ? thresholds.applied_days : thresholds.assessment_days;
    const due = candidate.nextActionDue ?? addDays(activityDate, threshold);
    if (due <= today) awaiting.push({ candidate, due, days });
  }
  awaiting.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));

  const reminders: Reminder[] = [];
  if (awaiting.length > FOLLOW_UP_CAP) {
    reminders.push({
      type: "followup_group",
      subject: "followups",
      triggerKey: signature(awaiting.map((a) => `${a.candidate.applicationId}@${a.due}`)),
      jobId: null,
      message: `${awaiting.length} applications awaiting reply.`,
      severity: "warn",
      items: awaiting.map((a) => toItem(a.candidate)),
    });
  } else {
    for (const { candidate, due, days } of awaiting) {
      const suggestion =
        candidate.followUps >= SUGGEST_CLOSE_AFTER
          ? ` You have followed up ${candidate.followUps} times; consider closing it as no response.`
          : "";
      reminders.push({
        type: "followup",
        subject: candidate.applicationId,
        triggerKey: due,
        jobId: candidate.jobId,
        message: `No reply from ${candidate.organization} in ${plural(days, "day", "days")}.${suggestion}`,
        severity: "warn",
      });
    }
  }

  if (cold.length > 0) {
    reminders.push({
      type: "cold_applications",
      subject: "cold",
      triggerKey: signature(cold.map((c) => c.applicationId)),
      jobId: null,
      message: `${plural(cold.length, "application", "applications")} with no response. Close them?`,
      severity: "warn",
      items: cold.map(toItem),
    });
  }
  return reminders;
}
