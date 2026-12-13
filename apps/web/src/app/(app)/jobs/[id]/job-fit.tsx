"use client";

import Link from "next/link";
import { useTransition } from "react";
import { ThinProfileNotice } from "../../../../components/jobs/thin-profile-notice";
import { Button } from "../../../../components/ui/button";
import { Chip } from "../../../../components/ui/status-chip";
import type { JobFitStatus } from "../../../../db/repositories/fit";
import { retryJobFitAction } from "../actions";

/** How well the profile matches this job. It is a ranking aid between jobs, not a percentage. */
export function JobFit({
  jobId,
  status,
  sample = false,
}: {
  jobId: string;
  status: JobFitStatus;
  /** The public demo: the score is a stored sample, not worked out from a profile. */
  sample?: boolean;
}) {
  const [pending, start] = useTransition();
  const { state, score, model, calibrated, stale, reason, thinProfile } = status;

  return (
    <section aria-labelledby="fit" className="flex flex-col gap-2">
      <h2 id="fit" className="font-display text-brand font-bold tracking-[-0.02em]">
        Fit
      </h2>
      {state === "scored" && score !== null && (
        <>
          <p className="flex flex-wrap items-baseline gap-3">
            <span className="font-mono text-title font-bold tabular-nums">{score.toFixed(0)}</span>
            {stale && <Chip tone="warn">Stale</Chip>}
          </p>
          {stale && (
            <p role="status" className="text-small text-ink-3">
              Made with an older formula or model. It is re-scored once its embeddings are up to
              date.
            </p>
          )}
          <p className="max-w-prose text-small text-ink-2">
            How close this job's topic is to your profile. It doesn't check required skills,
            experience, seniority or location, so read the requirements. A few points' difference
            means nothing.
          </p>
          {sample ? (
            <p className="text-small text-ink-3">
              A sample score, written by hand for this demo. The app works it out by comparing a job
              with your profile when you run it yourself.
            </p>
          ) : (
            <p className="text-small text-ink-3">
              Scored by <span className="font-mono">{model}</span>.
              {!calibrated && " This model has not been calibrated, so treat the number as rough."}
            </p>
          )}
        </>
      )}
      {state === "queued" && (
        <p role="status" className="text-small text-ink-3">
          Scoring is queued…{reason && <span className="font-mono"> ({reason})</span>}
        </p>
      )}
      {state === "failed" && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-small text-bad">
          <span>Could not score this job. {reason}</span>
          <Button loading={pending} onClick={() => start(() => retryJobFitAction(jobId))}>
            Try again
          </Button>
        </div>
      )}
      {state === "no_description" && (
        <p className="text-small text-ink-3">Add a description to this job to score it.</p>
      )}
      {state === "no_profile" && (
        <p className="text-small text-ink-3">
          Add a resume or skills on your{" "}
          <Link href="/profile" className="underline">
            profile
          </Link>{" "}
          to score jobs.
        </p>
      )}
      {state === "not_scored" && (
        <p className="text-small text-ink-3">
          Not scored yet. Its embeddings are not made: see{" "}
          <Link href="/settings/ai" className="underline">
            Settings
          </Link>
          .
        </p>
      )}
      {!sample && thinProfile && state !== "no_profile" && <ThinProfileNotice />}
    </section>
  );
}
