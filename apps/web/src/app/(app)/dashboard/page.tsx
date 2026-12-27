import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { listBackups } from "../../../backup/files";
import { PreparednessFigures } from "../../../components/jobs/preparedness-figures";
import { PageHeader } from "../../../components/page-header";
import { NextSkillPanel } from "../../../components/skills/next-skill-panel";
import { Button } from "../../../components/ui/button";
import { Empty, ErrorState, Loading } from "../../../components/ui/data-states";
import { EligibilityChip } from "../../../components/ui/status-chip";
import { WriteControls } from "../../../components/write-controls";
import { dataDir } from "../../../data-dir";
import { loadDashboard } from "../../../db/repositories/bound";
import type { DashboardJob } from "../../../db/repositories/dashboard";
import { isDemo } from "../../../demo";
import { STAGE_LABELS, STAGE_LINE, type Stage } from "../../../jobs/lifecycle";
import { deadlineLabel, localDate } from "../../../jobs/table";
import type { Preparedness } from "../../../syllabus/score";
import { ReminderList } from "./reminder-list";

export const metadata = { title: "Dashboard · Job Application Tracker" };

export default async function DashboardPage() {
  await connection();
  return (
    <>
      <PageHeader
        label="Overview"
        title="Dashboard"
        description="Deadlines, eligibility and progress at a glance."
      />
      <Suspense fallback={<Loading label="Loading the dashboard" />}>
        <Content />
      </Suspense>
    </>
  );
}

const heading = "font-mono text-label tracking-widest text-ink-3 uppercase";

async function Content() {
  let data: Awaited<ReturnType<typeof loadDashboard>>;
  try {
    data = await loadDashboard(
      isDemo() ? undefined : ((await listBackups(dataDir()))[0]?.createdAt ?? null),
    );
  } catch {
    return <ErrorState>The dashboard could not be read.</ErrorState>;
  }
  if (data.counts.total === 0) {
    return (
      <Empty
        title="Nothing tracked yet"
        action={
          <Button asChild variant="accent">
            <Link href="/jobs/new?sector=GOVERNMENT">Add your first job</Link>
          </Button>
        }
      >
        Deadlines, eligibility results and application progress will show up here once you add your
        profile and your first job.
      </Empty>
    );
  }

  const today = localDate();
  const stages = [...STAGE_LINE, "REJECTED"] as const;
  const biggest = Math.max(1, ...stages.map((stage) => data.counts.byStage[stage] ?? 0));

  // A section with nothing to show is left out.
  const attention = data.reminders.length > 0 && (
    <section aria-labelledby="reminders" className="flex flex-col gap-4">
      <h2 id="reminders" className="font-display text-title font-bold tracking-[-0.03em]">
        Needs attention
      </h2>
      <WriteControls>
        <ReminderList reminders={data.reminders} />
      </WriteControls>
    </section>
  );
  const closing = data.upcoming.length > 0 && (
    <section aria-labelledby="upcoming" className="flex flex-col gap-3">
      <h2 id="upcoming" className="font-display text-title font-bold tracking-[-0.03em]">
        Closing next
      </h2>
      <ol className="border-t border-ink">
        {data.upcoming.map((job) => (
          <li key={job.jobId} className="border-b border-line">
            <Link
              href={`/jobs/${job.jobId}`}
              className="transition-ui flex flex-wrap items-baseline gap-x-4 px-2 py-3 no-underline hover:bg-surface-2"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body font-semibold">{job.title}</span>
                <span className="block text-small text-ink-2">{job.organization}</span>
              </span>
              <span className="font-mono text-table tabular-nums">
                {job.deadlineOn}
                <span className="block text-caption text-ink-3">
                  {deadlineLabel(job.deadlineOn, today)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
  const standing = (
    <section aria-labelledby="progress" className="flex flex-col gap-3">
      <h2 id="progress" className="font-display text-title font-bold tracking-[-0.03em]">
        Where things stand
      </h2>
      <ul className="border-t border-ink">
        {stages.map((stage) => {
          const n = data.counts.byStage[stage] ?? 0;
          return (
            <li key={stage} className="flex items-center gap-3 border-b border-line py-2">
              <span className={`${heading} w-28`}>{STAGE_LABELS[stage as Stage]}</span>
              <span aria-hidden="true" className="h-1.5 flex-1 bg-surface-2">
                <span
                  className="block h-full bg-ink"
                  style={{ width: `${(n / biggest) * 100}%` }}
                />
              </span>
              <span className="w-8 text-right font-mono text-table tabular-nums">{n}</span>
            </li>
          );
        })}
      </ul>
      <p className="font-mono text-small text-ink-2">
        {data.counts.bySector.GOVERNMENT} government · {data.counts.bySector.PRIVATE} private
      </p>
    </section>
  );
  const best = [data.bestGovernment, data.bestPrivate].flatMap((job) => job ?? []);
  const bestMatch = best.length > 0 && (
    <section aria-labelledby="best" className="flex flex-col gap-3">
      <h2 id="best" className="font-display text-title font-bold tracking-[-0.03em]">
        Best match right now
      </h2>
      {best.map((job) => (
        <BestMatch key={job.jobId} job={job} today={today} />
      ))}
    </section>
  );

  // What to act on goes in the wide column, most urgent first; the counts sit beside it.
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[7fr_5fr]">
      <div className="flex min-w-0 flex-col gap-10">
        {attention}
        {closing}
        {bestMatch}
        <NextSkillPanel />
      </div>
      {standing}
    </div>
  );
}

function BestMatch({
  job,
  today,
}: {
  job: DashboardJob & { preparedness?: Preparedness | null };
  today: string;
}) {
  return (
    <Link
      href={`/jobs/${job.jobId}`}
      className="transition-ui flex flex-col gap-2 rounded-sm border border-ink p-4 no-underline hover:bg-surface-2"
    >
      <span className={heading}>{job.sector === "GOVERNMENT" ? "Government" : "Private / IT"}</span>
      <span className="text-brand font-semibold">{job.title}</span>
      <span className="text-small text-ink-2">{job.organization}</span>
      <span className="flex flex-wrap items-center gap-3">
        {job.sector === "GOVERNMENT" ? (
          <EligibilityChip status={job.eligibility} />
        ) : (
          <span className="w-full font-mono text-table tabular-nums">
            Fit {job.fitScore?.toFixed(0)} <span className="text-ink-3">· topic match only</span>
          </span>
        )}
        <span className="font-mono text-small text-ink-2">
          {job.deadlineOn
            ? `${job.deadlineOn}, ${deadlineLabel(job.deadlineOn, today)}`
            : "No deadline"}
        </span>
      </span>
      {job.preparedness && <PreparednessFigures {...job.preparedness} />}
    </Link>
  );
}
