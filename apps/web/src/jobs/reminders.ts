import type { ScheduledBackup, ScraperRun, ScraperSource } from "../db/validation";
import { parseDate } from "../eligibility/dates";
import type { DueSubject } from "../syllabus/revision";

// Reminders are derived from current data every time the dashboard loads, so a machine that was
// asleep never misses one. Only a dismissal is stored (PHASE-1-PLAN M7). Pure, so the rules are
// tested without a database. Times are local: this is a single-user, local-first app.

export const REMINDER_TYPES = [
  "deadline_24h",
  "verdict_changed",
  "cutoff_stale",
  "revision_due",
  "followup",
  "followup_group",
  "cold_applications",
  "backup_stale",
  "scheduled_backup_failed",
  "scraper_failed",
  "restore_done",
] as const;
export type ReminderType = (typeof REMINDER_TYPES)[number];

export type Reminder = {
  type: ReminderType;
  /** What the reminder is about: a job id or an application id. */
  subject: string;
  /** Changes when the reminder should come back, for example a new deadline. */
  triggerKey: string;
  /** The job to open, or null for a reminder that covers several. */
  jobId: string | null;
  message: string;
  severity: "bad" | "warn";
  /** Where "Open" goes, when it is not a job. */
  href?: string;
  actionLabel?: string;
  /** For a grouped reminder: the applications it covers. */
  items?: { applicationId: string; jobId: string; title: string; organization: string }[];
};

const HOUR_MS = 3_600_000;

/** The moment a posting closes, in local time. No time given means the end of that day. */
export function deadlineInstant(on: string, time: string | null): number {
  const { year, month, day } = parseDate(on);
  const [hours, minutes] = time === null ? [23, 59] : time.split(":").map(Number);
  return new Date(year, month - 1, day, hours, minutes, time === null ? 59 : 0).getTime();
}

type DeadlineJob = {
  jobId: string;
  title: string;
  organization: string;
  deadlineOn: string | null;
  deadlineTime: string | null;
};

/** A reminder when the deadline is still ahead and no more than 24 hours away. */
export function deadlineReminder(job: DeadlineJob, now: number): Reminder | undefined {
  if (job.deadlineOn === null) return undefined;
  const ms = deadlineInstant(job.deadlineOn, job.deadlineTime) - now;
  if (ms < 0 || ms > 24 * HOUR_MS) return undefined;
  const hours = Math.max(1, Math.ceil(ms / HOUR_MS));
  return {
    type: "deadline_24h",
    subject: job.jobId,
    triggerKey: `${job.deadlineOn}T${job.deadlineTime ?? "end"}`,
    jobId: job.jobId,
    message: `${job.title} at ${job.organization} closes in ${hours} ${hours === 1 ? "hour" : "hours"}.`,
    severity: "bad",
  };
}

const STATUS_LABELS: Record<string, string> = {
  eligible: "Eligible",
  needs_info: "Needs info",
  ineligible: "Ineligible",
  not_evaluated: "Not checked",
};

type VerdictChange = {
  applicationId: string;
  jobId: string;
  title: string;
  organization: string;
  previousStatus: string;
  status: string;
  reason: string | null;
  changedAt: number;
};

export function verdictReminder(change: VerdictChange): Reminder {
  const label = (status: string) => STATUS_LABELS[status] ?? status;
  const reason = change.reason ? ` ${change.reason}` : "";
  return {
    type: "verdict_changed",
    subject: change.applicationId,
    triggerKey: String(change.changedAt),
    jobId: change.jobId,
    message: `${change.title} at ${change.organization}: eligibility changed from ${label(change.previousStatus)} to ${label(change.status)}.${reason}`,
    severity: "warn",
  };
}

export type StaleCutoff = {
  applicationId: string;
  jobId: string;
  title: string;
  organization: string;
  deadlineOn: string;
  asOn: string;
};

/**
 * A cutoff that is meant to follow the last date but does not: something other than the form moved
 * the deadline (a corrigendum or a later notice, ADR 0010 amendment 2026-12-07). `as_on` is never
 * moved silently, so the user is asked to look. Keyed on both dates, a dismissal lasts until one moves.
 */
export function cutoffReminder(stale: StaleCutoff): Reminder {
  return {
    type: "cutoff_stale",
    subject: stale.applicationId,
    triggerKey: `${stale.deadlineOn}|${stale.asOn}`,
    jobId: stale.jobId,
    href: `/jobs/${stale.jobId}/edit`,
    actionLabel: "Check cutoff",
    severity: "warn",
    message: `${stale.title} at ${stale.organization}: the last date is now ${stale.deadlineOn}, but ages are counted on ${stale.asOn}. Check the cutoff date.`,
  };
}

/**
 * Topics of one subject that are due for revision (ADR 0017). Keyed on the latest due date, so a
 * dismissal holds until something newly falls due.
 */
export function revisionReminder(subject: DueSubject): Reminder {
  const topics = subject.due === 1 ? "1 topic is" : `${subject.due} topics are`;
  return {
    type: "revision_due",
    subject: subject.rootId,
    triggerKey: subject.latestDue,
    jobId: null,
    href: "/learn",
    actionLabel: "Open",
    severity: "warn",
    message: `${subject.title}: ${topics} due for revision.`,
  };
}

export const dismissalKey = (type: string, subject: string, triggerKey: string) =>
  `${type}|${subject}|${triggerKey}`;

const DAY_MS = 86_400_000;
/** A backup older than this is stale. */
export const BACKUP_STALE_DAYS = 30;
/** How long the notice after a restore stays on the dashboard. */
export const RESTORE_NOTICE_DAYS = 14;

/** Shown while the last automatic backup into the current folder is a failure (ADR 0011). */
export function scheduledBackupReminder(
  last: ScheduledBackup | undefined,
  folder: string | undefined,
): Reminder | undefined {
  if (!folder || last?.folder !== folder || last.lastError === null) return undefined;
  return {
    type: "scheduled_backup_failed",
    subject: "backup",
    // Keyed on the attempt, so a dismissed warning returns when the retry fails too.
    triggerKey: String(last.lastAttemptAt),
    jobId: null,
    href: "/settings/backups",
    actionLabel: "Open Backups",
    severity: "bad",
    message: `The scheduled backup failed: ${last.lastError}`,
  };
}

/** Shown while the scraper is on and a source's last run failed (ADR 0014). */
export function scraperReminder(
  source: ScraperSource,
  label: string,
  last: ScraperRun | undefined,
  on: boolean,
): Reminder | undefined {
  if (!on || !last?.error) return undefined;
  const unreachable = last.stoppedBy === "unreachable";
  return {
    type: "scraper_failed",
    // FreeJobAlert's keeps the subject it had, so a warning already dismissed stays dismissed.
    subject: source === "freejobalert" ? "scraper" : `scraper:${source}`,
    // Retries while offline are one situation: dismissed once, until a run succeeds again.
    triggerKey: unreachable ? `unreachable-${last.lastOkAt}` : String(last.finishedAt),
    jobId: null,
    href: "/settings/scraper",
    actionLabel: "Open Job scraper",
    severity: unreachable ? "warn" : "bad",
    message: `The job scraper's last run in ${label} failed: ${last.error}`,
  };
}

/** Reminds when there has never been a backup, or the last one is more than 30 days old. */
export function backupReminder(lastBackupAt: number | null, now: number): Reminder | undefined {
  const base = {
    type: "backup_stale",
    subject: "backup",
    jobId: null,
    href: "/settings/backups",
    actionLabel: "Back up now",
    severity: "warn",
  } as const;
  if (lastBackupAt === null) {
    return {
      ...base,
      triggerKey: "never",
      message: "You have never backed up. A backup is the only way back if this computer fails.",
    };
  }
  const days = Math.floor((now - lastBackupAt) / DAY_MS);
  if (days <= BACKUP_STALE_DAYS) return undefined;
  // Keyed on the backup it is about, so a new backup that goes stale again reminds again.
  return {
    ...base,
    triggerKey: String(lastBackupAt),
    message: `Your last backup was ${days} days ago.`,
  };
}

export type LastRestore = { at: number; backup_created_at: string; pre_restore: string | null };

/**
 * A short notice after a restore, with where the previous data went. `needsApiKey` is true when the
 * restored settings use your own AI provider but no key is saved: a backup never holds the key.
 */
export function restoreReminder(
  restore: LastRestore | null,
  now: number,
  needsApiKey = false,
): Reminder | undefined {
  if (!restore || now - restore.at > RESTORE_NOTICE_DAYS * DAY_MS) return undefined;
  const made = restore.backup_created_at.slice(0, 10);
  const saved = restore.pre_restore
    ? ` What was here before is saved as ${restore.pre_restore} (see Settings → Restore).`
    : "";
  const key = needsApiKey
    ? " Your API key is not stored in backups: enter it again in Settings → AI."
    : "";
  return {
    type: "restore_done",
    subject: "restore",
    triggerKey: String(restore.at),
    jobId: null,
    href: "/settings/restore",
    actionLabel: "Open Restore",
    message: `Your data was restored from a backup made on ${made}.${saved}${key} If you use the browser clipper, pair it again in Settings → Browser clipper.`,
    severity: "warn",
  };
}
