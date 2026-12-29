import { and, count, eq, inArray, sql } from "drizzle-orm";
import { deriveFollowUps, type FollowUpCandidate } from "../../jobs/followups";
import {
  backupReminder,
  cutoffReminder,
  deadlineInstant,
  deadlineReminder,
  dismissalKey,
  type Reminder,
  restoreReminder,
  revisionReminder,
  scheduledBackupReminder,
  scraperReminder,
  verdictReminder,
} from "../../jobs/reminders";
import type { Preparedness } from "../../syllabus/score";
import { applications, jobPostings, reminderDismissals } from "../schema";
import { type ReminderDismissalInput, runnableSources, SOURCE_LABELS } from "../validation";
import { aiResultsVisible, getAiConfig } from "./ai-config";
import { listStaleCutoffs, listVerdictChanges } from "./eligibility";
import type { Executor } from "./executor";
import { listPreparedness } from "./preparedness";
import { listDueSubjects } from "./revision";
import { isScraperOn } from "./scraper";
import {
  getFollowUpThresholds,
  getLastRestore,
  getScheduledBackup,
  getScraperRun,
  getScraperSettings,
} from "./settings";

export type DashboardJob = {
  jobId: string;
  title: string;
  organization: string;
  sector: "GOVERNMENT" | "PRIVATE";
  deadlineOn: string | null;
  deadlineTime: string | null;
  /** The user's override if there is one, else the engine's verdict. */
  eligibility: string;
  fitScore: number | null;
};

export type Dashboard = {
  counts: {
    total: number;
    byStage: Record<string, number>;
    bySector: Record<"GOVERNMENT" | "PRIVATE", number>;
  };
  /** The next three deadlines among jobs not yet applied to. */
  upcoming: DashboardJob[];
  /**
   * The best of each sector that is still open and not applied to: the eligible government job the
   * learner is readiest for, and the private one with the highest fit. Never ranked against each
   * other, since the two numbers measure different things.
   */
  bestGovernment: (DashboardJob & { preparedness: Preparedness | null }) | null;
  bestPrivate: DashboardJob | null;
  reminders: Reminder[];
};

const UPCOMING = 3;

/**
 * Everything the dashboard shows, from current data. Reminders are derived here on every load, so
 * a sleeping machine never misses one; only dismissals are stored.
 */
/** A warning for each selected source whose last run failed. */
async function scraperReminders(db: Executor) {
  const settings = await getScraperSettings(db);
  const on = isScraperOn(settings);
  const found = await Promise.all(
    (settings?.sources ?? []).map(async (source) =>
      scraperReminder(
        source,
        SOURCE_LABELS[source],
        await getScraperRun(db, source),
        on && runnableSources(settings).includes(source),
      ),
    ),
  );
  return found.flatMap((reminder) => reminder ?? []);
}

export async function getDashboard(
  db: Executor,
  now = new Date(),
  /**
   * `lastBackupAt`: when the newest file in `data/backups/` was made, or null for none; left out, no
   * backup reminder is made. `backupFolder`: where scheduled backups go, when they are on.
   */
  { lastBackupAt, backupFolder }: { lastBackupAt?: number | null; backupFolder?: string } = {},
): Promise<Dashboard> {
  const nowMs = now.getTime();

  const grouped = await db
    .select({
      stage: applications.lifecycleStage,
      sector: jobPostings.sectorType,
      n: count(),
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobId, jobPostings.id))
    .groupBy(applications.lifecycleStage, jobPostings.sectorType);
  const counts: Dashboard["counts"] = {
    total: 0,
    byStage: {},
    bySector: { GOVERNMENT: 0, PRIVATE: 0 },
  };
  for (const row of grouped) {
    counts.total += row.n;
    counts.byStage[row.stage] = (counts.byStage[row.stage] ?? 0) + row.n;
    counts.bySector[row.sector] += row.n;
  }

  // A deadline decides what is worth doing only for jobs not yet applied to. With AI off no fit is shown.
  const aiOn = await aiResultsVisible(db);
  const discovered = (
    await db
      .select({
        jobId: jobPostings.id,
        title: jobPostings.title,
        organization: jobPostings.organization,
        sector: jobPostings.sectorType,
        deadlineOn: jobPostings.deadlineOn,
        deadlineTime: jobPostings.deadlineTime,
        eligibility: sql<string>`coalesce(${applications.eligibilityOverride}, ${applications.eligibilityStatus})`,
        fitScore: applications.fitScore,
      })
      .from(applications)
      .innerJoin(jobPostings, eq(applications.jobId, jobPostings.id))
      .where(eq(applications.lifecycleStage, "DISCOVERED"))
  ).map((job) => ({
    ...job,
    fitScore: aiOn ? job.fitScore : null,
  }));

  const closesAt = (job: DashboardJob) =>
    job.deadlineOn === null
      ? Number.POSITIVE_INFINITY
      : deadlineInstant(job.deadlineOn, job.deadlineTime);
  const open = discovered
    .filter((job) => closesAt(job) >= nowMs)
    .sort((a, b) => closesAt(a) - closesAt(b));

  const upcoming = open.filter((job) => job.deadlineOn !== null).slice(0, UPCOMING);
  const bestPrivate =
    open
      .filter((job) => job.sector === "PRIVATE" && job.fitScore !== null)
      .sort((a, b) => (b.fitScore ?? 0) - (a.fitScore ?? 0))[0] ?? null;
  const preparedness = await listPreparedness(db);
  // The sort is stable, so without a score the job closing soonest stays first.
  const bestGovernment =
    open
      .filter((job) => job.sector === "GOVERNMENT" && job.eligibility === "eligible")
      .map((job) => ({ ...job, preparedness: preparedness.get(job.jobId)?.result ?? null }))
      .sort((a, b) => (b.preparedness?.score ?? -1) - (a.preparedness?.score ?? -1))[0] ?? null;

  const [
    dismissed,
    changes,
    staleCutoffs,
    dueSubjects,
    followUpCandidates,
    thresholds,
    lastRestore,
  ] = await Promise.all([
    db
      .select({
        type: reminderDismissals.type,
        subject: reminderDismissals.subject,
        triggerKey: reminderDismissals.triggerKey,
      })
      .from(reminderDismissals),
    listVerdictChanges(db),
    listStaleCutoffs(db),
    listDueSubjects(db, now),
    listFollowUpCandidates(db),
    getFollowUpThresholds(db),
    getLastRestore(db),
  ]);
  const hidden = new Set(dismissed.map((d) => dismissalKey(d.type, d.subject, d.triggerKey)));

  const deadlines = open.flatMap((job) => deadlineReminder(job, nowMs) ?? []);
  const verdicts = changes
    .filter((change) => change.stage !== "REJECTED")
    .map((change) => verdictReminder(change));
  const cutoffs = staleCutoffs.map(cutoffReminder);
  const revisions = dueSubjects.map(revisionReminder);
  const followUps = deriveFollowUps(followUpCandidates, thresholds, nowMs);
  // A backup never holds the API key, so a restored "your own provider" setting needs it entered again.
  const ai = lastRestore ? await getAiConfig(db) : undefined;
  const needsApiKey = ai?.mode === "byok" && ai.byokApiKey === undefined;
  const scheduled = await getScheduledBackup(db);
  // A scheduled backup counts too. Its date is stored, so the folder is never read here: a synced
  // or network folder can hang.
  const newest = Math.max(lastBackupAt ?? 0, scheduled?.lastOkAt ?? 0) || null;
  const notices = [
    lastBackupAt === undefined ? undefined : backupReminder(newest, nowMs),
    scheduledBackupReminder(scheduled, backupFolder),
    ...(await scraperReminders(db)),
    restoreReminder(lastRestore, nowMs, needsApiKey),
  ].flatMap((reminder) => reminder ?? []);
  const reminders = [
    ...deadlines,
    ...followUps,
    ...verdicts,
    ...cutoffs,
    ...revisions,
    ...notices,
  ].filter((r) => !hidden.has(dismissalKey(r.type, r.subject, r.triggerKey)));

  return { counts, upcoming, bestGovernment, bestPrivate, reminders };
}

/**
 * Private applications waiting for a reply. `enteredAt` is the latest real stage change, and
 * `followUps` counts the "Followed up" history rows since then (rows whose from and to stage match).
 */
async function listFollowUpCandidates(db: Executor): Promise<FollowUpCandidate[]> {
  const enteredAt = sql<number>`(select max(changed_at) from stage_history
    where application_id = ${applications.id} and (from_stage is null or from_stage <> to_stage))`;
  const rows = await db
    .select({
      applicationId: applications.id,
      jobId: jobPostings.id,
      title: jobPostings.title,
      organization: jobPostings.organization,
      stage: applications.lifecycleStage,
      enteredAt,
      lastContactAt: applications.lastContactAt,
      nextActionDue: applications.nextActionDue,
      recruiterContact: applications.recruiterContact,
      followUps: sql<number>`(select count(*) from stage_history
        where application_id = ${applications.id} and from_stage = to_stage and changed_at >= ${enteredAt})`,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobId, jobPostings.id))
    .where(
      and(
        eq(jobPostings.sectorType, "PRIVATE"),
        inArray(applications.lifecycleStage, ["APPLIED", "ASSESSMENT", "INTERVIEW"]),
      ),
    );
  return rows.map(({ recruiterContact, ...row }) => ({
    ...row,
    hasRecruiterContact: recruiterContact !== null && recruiterContact.trim() !== "",
  }));
}

/** Hides one reminder until its trigger key changes. Dismissing twice is harmless. */
export async function dismissReminder(db: Executor, input: ReminderDismissalInput) {
  await db
    .insert(reminderDismissals)
    .values({ type: input.type, subject: input.subject, triggerKey: input.trigger_key })
    .onConflictDoNothing();
}
