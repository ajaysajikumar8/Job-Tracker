import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PageHeader } from "../../../../components/page-header";
import { Button } from "../../../../components/ui/button";
import { ErrorState } from "../../../../components/ui/data-states";
import { EligibilityChip, StageChip } from "../../../../components/ui/status-chip";
import { RefreshWhile } from "../../../../components/worker-wait";
import { WriteControls } from "../../../../components/write-controls";
import {
  loadJob,
  loadJobChain,
  loadJobDeletion,
  loadJobFit,
  loadJobHistory,
  loadJobPreparedness,
  loadJobSkills,
  loadLookups,
  loadProfile,
  loadSkillSuggestions,
  loadStageHistory,
  loadWorkingOnJob,
} from "../../../../db/repositories/bound";
import { isDemo } from "../../../../demo";
import { describeChange } from "../../../../jobs/fields";
import { safeHref } from "../../../../jobs/intake";
import { REJECTION_LABELS, STAGE_LABELS, type Stage } from "../../../../jobs/lifecycle";
import { DeleteJob } from "./delete-job";
import { FollowUpPanel } from "./follow-up-panel";
import { JobFit } from "./job-fit";
import { JobSkills } from "./job-skills";
import { OverridePanel } from "./override-panel";
import { PreparednessSection } from "./preparedness";
import { RepostButton } from "./repost-button";
import { StagePanel } from "./stage-panel";
import { VacancyBreakdownSection } from "./vacancy-breakdown";

export const metadata = { title: "Job · Job Application Tracker" };

const POLL_MS = 3000;

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  let data: Awaited<ReturnType<typeof load>>;
  try {
    data = await load(id);
  } catch {
    return (
      <>
        <PageHeader label="Job" title="Job" />
        <ErrorState>The job could not be read.</ErrorState>
      </>
    );
  }
  const {
    job,
    deletion,
    history,
    stages,
    chain,
    skills,
    fit,
    working,
    profile,
    skillOptions,
    lookups,
    preparedness,
  } = data;
  if (!job || !deletion) notFound();

  const government = job.sector === "GOVERNMENT";
  const listHref = government ? "/government" : "/private";
  const { application } = job;
  const href = job.sourceUrl ? safeHref(job.sourceUrl) : null; // a restore does not recheck links
  const rows: [string, React.ReactNode][] = [
    ["Stage", <StageChip key="stage" stage={application.stage} />],
    [
      "Last date to apply",
      job.deadlineOn ? (
        <span className="font-mono">
          {job.deadlineOn}
          {job.deadlineTime ? ` ${job.deadlineTime}` : ""}
        </span>
      ) : (
        "Not set"
      ),
    ],
    [
      "Vacancies",
      job.vacancies === null ? "Not set" : <span className="font-mono">{job.vacancies}</span>,
    ],
    ["Work model", job.workModel ?? "Not specified"],
    [
      "Notification",
      job.sourceUrl ? (
        href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline break-all"
          >
            {job.sourceUrl}
          </a>
        ) : (
          <span className="break-all">{job.sourceUrl}</span>
        )
      ) : (
        "No link"
      ),
    ],
  ];

  return (
    <>
      <RefreshWhile active={working} ms={POLL_MS} />
      <PageHeader
        label={government ? "Government" : "Private / IT"}
        title={job.title}
        description={job.organization}
        action={
          <WriteControls>
            <div className="flex gap-3">
              {isDemo() ? (
                <Button disabled>Edit</Button>
              ) : (
                <Button asChild>
                  <Link href={`/jobs/${job.id}/edit`}>Edit</Link>
                </Button>
              )}
              <DeleteJob
                jobId={job.id}
                organization={job.organization}
                title={job.title}
                stageChanges={deletion.stageChanges}
                postingChanges={deletion.postingChanges}
                backHref={listHref}
              />
            </div>
          </WriteControls>
        }
      />
      <div className="flex max-w-3xl flex-col gap-8">
        <dl className="border-t border-ink">
          {rows.map(([term, value]) => (
            <div
              key={term}
              className="grid gap-1 border-b border-line py-3 sm:grid-cols-[13rem_1fr] sm:gap-8"
            >
              <dt className="text-table font-semibold text-ink-2">{term}</dt>
              <dd className="text-body">{value}</dd>
            </div>
          ))}
        </dl>

        {job.vacancyBreakdown && (
          <VacancyBreakdownSection
            jobId={job.id}
            breakdown={job.vacancyBreakdown}
            total={job.vacancies}
            categories={lookups.categories}
            own={profile?.demographics?.category}
            readOnly={isDemo()}
          />
        )}

        {(chain.earlier.length > 0 || chain.next) && (
          <section aria-labelledby="attempts" className="flex flex-col gap-3">
            <h2 id="attempts" className="font-display text-brand font-bold tracking-[-0.02em]">
              Attempts at this role
            </h2>
            <ol className="flex flex-col gap-2">
              {chain.earlier.map((attempt, index) => (
                <li key={attempt.jobId} className="border-l-2 border-ink pl-4 text-body">
                  <span className="font-mono text-label tracking-widest text-ink-3 uppercase">
                    Attempt {index + 1}
                  </span>
                  <br />
                  <Link href={`/jobs/${attempt.jobId}`} className="font-semibold underline">
                    {attempt.title}
                  </Link>{" "}
                  at {attempt.organization}: {STAGE_LABELS[attempt.stage as Stage] ?? attempt.stage}
                  {attempt.rejectionReason && ` (${REJECTION_LABELS[attempt.rejectionReason]})`}
                </li>
              ))}
              <li className="border-l-2 border-ink pl-4 text-body">
                <span className="font-mono text-label tracking-widest text-ink-3 uppercase">
                  Attempt {chain.earlier.length + 1} (this one)
                </span>
              </li>
            </ol>
            {chain.next && (
              <p className="text-body">
                Applied for again:{" "}
                <Link href={`/jobs/${chain.next}`} className="font-semibold underline">
                  open the newer posting
                </Link>
                .
              </p>
            )}
          </section>
        )}

        {application.stage === "REJECTED" && !chain.next && (
          <WriteControls>
            <RepostButton jobId={job.id} />
          </WriteControls>
        )}

        <section aria-labelledby="progress" className="flex flex-col gap-4">
          <h2 id="progress" className="font-display text-title font-bold tracking-[-0.03em]">
            Progress
          </h2>
          <WriteControls>
            <StagePanel
              jobId={job.id}
              applicationId={application.id}
              stage={application.stage}
              knownSkills={[...(skills?.skills ?? []), ...(profile?.professional?.skills ?? [])]}
              skillOptions={skillOptions}
              focusSkills={profile?.focusSkills ?? []}
            />
          </WriteControls>
          <ol className="flex flex-col gap-3">
            {stages.map((row) => (
              <li key={`${row.changedAt}:${row.toStage}`} className="border-l-2 border-ink pl-4">
                <time
                  className="font-mono text-label tracking-widest text-ink-3 uppercase"
                  dateTime={new Date(row.changedAt).toISOString()}
                >
                  {new Date(row.changedAt).toLocaleString()}
                </time>
                <p className="text-body">
                  {row.fromStage === row.toStage ? (
                    <strong>Followed up</strong>
                  ) : (
                    <>
                      {row.fromStage
                        ? `${STAGE_LABELS[row.fromStage as Stage] ?? row.fromStage} → `
                        : ""}
                      <strong>{STAGE_LABELS[row.toStage as Stage] ?? row.toStage}</strong>
                      {row.rejectionReason && ` (${REJECTION_LABELS[row.rejectionReason]})`}
                    </>
                  )}
                </p>
                {row.note && <p className="text-body text-ink-2">{row.note}</p>}
              </li>
            ))}
          </ol>
        </section>

        {!government && (
          <section aria-labelledby="followup" className="flex flex-col gap-4">
            <h2 id="followup" className="font-display text-title font-bold tracking-[-0.03em]">
              Recruiter and follow-up
            </h2>
            <WriteControls>
              <FollowUpPanel
                jobId={job.id}
                applicationId={application.id}
                recruiterName={application.recruiterName}
                recruiterContact={application.recruiterContact}
                lastContactAt={application.lastContactAt}
                nextActionDue={application.nextActionDue}
                waiting={["APPLIED", "ASSESSMENT", "INTERVIEW"].includes(application.stage)}
              />
            </WriteControls>
          </section>
        )}

        {government && (
          <section aria-labelledby="eligibility" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id="eligibility" className="font-display text-title font-bold tracking-[-0.03em]">
                Eligibility
              </h2>
              <EligibilityChip status={application.override ?? application.eligibilityStatus} />
              {application.override && <span className="text-small text-ink-2">your override</span>}
            </div>
            <p className="text-small text-ink-2">
              Checked against the criteria you entered, not an official decision.
              {job.sourceUrl && " Compare with the notification above."}
            </p>
            {job.criteriaUnreadable && (
              <p role="alert" className="text-body font-semibold text-bad">
                The saved criteria could not be read, so no check was made.
              </p>
            )}
            {application.result && (
              <ul className="flex flex-col gap-2">
                {application.result.checks
                  .filter((c) => c.status !== "not_applicable")
                  .map((c) => (
                    <li
                      key={c.check}
                      className="flex flex-wrap items-baseline gap-x-3 border-b border-line pb-2"
                    >
                      <span className="w-28 font-mono text-label tracking-widest text-ink-3 uppercase">
                        {c.check}
                      </span>
                      <EligibilityChip
                        status={
                          c.status === "pass"
                            ? "eligible"
                            : c.status === "fail"
                              ? "ineligible"
                              : "needs_info"
                        }
                      />
                      <span className="min-w-0 flex-1 text-body">{c.message}</span>
                    </li>
                  ))}
              </ul>
            )}
            {application.result?.checks.some((c) => c.status === "needs_info") && (
              <p className="text-body">
                Some data is missing.{" "}
                <Link href="/profile" className="font-semibold underline">
                  Complete your profile
                </Link>{" "}
                or the criteria to get a definite answer.
              </p>
            )}
            {application.result && application.result.warnings.length > 0 && (
              <ul className="flex flex-col gap-1 rounded-sm border border-warn bg-warn-bg p-4 text-body text-warn">
                {application.result.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            {application.result && application.result.manual_checks.length > 0 && (
              <div>
                <h3 className="font-mono text-label tracking-widest text-ink-3 uppercase">
                  Check these yourself
                </h3>
                <ul className="mt-1 list-disc pl-5 text-body">
                  {application.result.manual_checks.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
            )}
            {job.criteriaNote && (
              <p className="text-body">
                <span className="font-semibold">Notes on the criteria:</span> {job.criteriaNote}
              </p>
            )}
            <WriteControls>
              <OverridePanel
                jobId={job.id}
                applicationId={application.id}
                override={application.override}
                note={application.overrideNote}
              />
            </WriteControls>
          </section>
        )}

        {government && (
          <PreparednessSection
            jobId={job.id}
            current={preparedness.current}
            choices={preparedness.choices}
          />
        )}

        {history.length > 0 && (
          <section aria-labelledby="changes" className="flex flex-col gap-3">
            <h2 id="changes" className="font-display text-brand font-bold tracking-[-0.02em]">
              Changes to this posting
            </h2>
            <p className="text-small text-ink-2">
              Corrigenda and edits, newest first. Deadlines often move, so check the notification.
            </p>
            {history.map((group) => (
              <div key={group.changedAt} className="border-l-2 border-ink pl-4">
                <time
                  className="font-mono text-label tracking-widest text-ink-3 uppercase"
                  dateTime={new Date(group.changedAt).toISOString()}
                >
                  {new Date(group.changedAt).toLocaleString()}
                </time>
                <ul className="mt-1 flex flex-col gap-1 text-body">
                  {group.rows.map((row) => (
                    <li key={row.field}>{describeChange(row.field, row.oldValue, row.newValue)}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}

        {fit && <JobFit jobId={job.id} status={fit} sample={isDemo()} />}
        {skills && (
          <JobSkills
            jobId={job.id}
            status={skills}
            own={profile?.professional?.skills ?? []}
            sample={isDemo()}
          />
        )}

        {job.descriptionText && (
          <section className="flex flex-col gap-2">
            <h2 className="font-display text-brand font-bold tracking-[-0.02em]">Description</h2>
            <p className="max-w-prose whitespace-pre-wrap text-body">{job.descriptionText}</p>
          </section>
        )}
      </div>
    </>
  );
}

async function load(id: string) {
  const [job, deletion, changes, chain, skills, fit, profile, skillOptions, lookups, preparedness] =
    await Promise.all([
      loadJob(id),
      loadJobDeletion(id),
      loadJobHistory(id),
      loadJobChain(id),
      loadJobSkills(id),
      loadJobFit(id),
      loadProfile(),
      loadSkillSuggestions(),
      loadLookups(),
      loadJobPreparedness(id),
    ]);
  const stages = job ? await loadStageHistory(job.application.id) : [];
  // Only a page that shows AI results has anything for the worker to change.
  const working = fit !== null && !isDemo() && (await loadWorkingOnJob(id));
  // Rows of one save share a timestamp: show them together.
  const history = changes.reduce<{ changedAt: number; rows: typeof changes }[]>((groups, row) => {
    const last = groups.at(-1);
    if (last?.changedAt === row.changedAt) last.rows.push(row);
    else groups.push({ changedAt: row.changedAt, rows: [row] });
    return groups;
  }, []);
  return {
    job,
    deletion,
    history,
    stages,
    chain,
    skills,
    fit,
    working,
    profile,
    skillOptions,
    lookups,
    preparedness,
  };
}
