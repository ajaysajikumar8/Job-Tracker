import {
  isJob,
  type LocalJob,
  type LocalRecord,
  type LocalState,
  type SECTORS,
  type STAGES,
} from "./schema";

// What the screen shows, worked out from the jobs. Dates are `YYYY-MM-DD`, so text order is date order.

/** Not applied to yet and the last date is still ahead, soonest first. */
export const closingNext = (jobs: LocalJob[], today: string) =>
  jobs
    .filter((job) => job.stage === "DISCOVERED" && job.deadlineOn && job.deadlineOn >= today)
    .sort((a, b) => (a.deadlineOn ?? "").localeCompare(b.deadlineOn ?? ""));

export const followUpsDue = (jobs: LocalJob[], today: string) =>
  jobs
    .filter((job) => job.stage !== "REJECTED" && job.followUpOn && job.followUpOn <= today)
    .sort((a, b) => (a.followUpOn ?? "").localeCompare(b.followUpOn ?? ""));

export type Filters = {
  query: string;
  stage: "all" | (typeof STAGES)[number];
  sector: "all" | (typeof SECTORS)[number];
};

/** Open deadlines first, then no date, then passed ones (most recent first). */
function byDeadline(today: string) {
  const group = ({ deadlineOn }: LocalJob) =>
    deadlineOn === null ? 1 : deadlineOn >= today ? 0 : 2;
  return (a: LocalJob, b: LocalJob) => {
    const order = group(a) - group(b);
    if (order !== 0) return order;
    const dates = (a.deadlineOn ?? "").localeCompare(b.deadlineOn ?? "");
    return (group(a) === 2 ? -dates : dates) || b.updatedAt - a.updatedAt;
  };
}

export function searchJobs(jobs: LocalJob[], filters: Filters, today: string): LocalJob[] {
  const query = filters.query.trim().toLowerCase();
  return jobs
    .filter(
      (job) =>
        (filters.stage === "all" || job.stage === filters.stage) &&
        (filters.sector === "all" || job.sector === filters.sector) &&
        `${job.organisation} ${job.title} ${job.notes}`.toLowerCase().includes(query),
    )
    .sort(byDeadline(today));
}

const BACKUP_AFTER_MS = 7 * 86_400_000;

/** Something of the user's own is not in a confirmed export: never exported, or not for a week. */
export function backupDue(state: LocalState, now: number) {
  const { records, changes, exportedChanges, lastExportAt } = state;
  if (lastExportAt === null) return records.some((record) => isJob(record) && !record.sample);
  return (
    changes !== exportedChanges && (now - lastExportAt >= BACKUP_AFTER_MS || lastExportAt > now)
  );
}

/** A change stamped well after now means a device with a wrong clock, which skews a merge. */
export const aheadOfClock = (records: LocalRecord[], now: number) =>
  records.some((record) => record.updatedAt > now + 5 * 60_000);
