import Link from "next/link";
import { nextDueAt } from "../../../db/repositories/scraper";
import type { ScraperRun } from "../../../db/validation";

const when = (at: number) => new Date(at).toLocaleString();

function found({ counts }: ScraperRun) {
  const unreadable = counts.noPosting + counts.invalid + counts.failed;
  return [
    `${counts.listed} posts listed`,
    `${counts.matched} matched your keywords`,
    `${counts.created} added`,
    counts.expired > 0 && `${counts.expired} already closed`,
    unreadable > 0 && `${unreadable} could not be read`,
    counts.left > 0 && `${counts.left} left for the next run`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** How the last run went and when the next one may start (ADR 0014). */
export function ScraperStatus({
  on,
  last,
  running,
  now,
}: {
  on: boolean;
  last: ScraperRun | undefined;
  running: boolean;
  now: number;
}) {
  const next = nextDueAt(last);
  return (
    <div className="flex flex-col gap-1">
      <h3 className="font-mono text-label tracking-widest text-ink-3 uppercase">Runs</h3>
      <p className="font-mono text-small text-ink-2">
        {last ? `Last run ${when(last.finishedAt)}` : "No run yet"}
      </p>
      {last && last.counts.listed > 0 && (
        <p className="font-mono text-small text-ink-2">{found(last)}</p>
      )}
      {last && last.counts.created > 0 && (
        <Link href="/backlog" className="self-start text-body font-semibold underline">
          Review the Backlog
        </Link>
      )}
      {last?.error && (
        <p role="alert" className="text-body font-semibold wrap-break-word text-bad">
          The last run failed: {last.error}
        </p>
      )}
      {!running && (
        <p className="text-small text-ink-2">
          {!on
            ? "Off. Nothing is fetched until it is switched on and has a keyword."
            : next > now
              ? `The next run can start after ${when(next)}.`
              : "The next run starts within an hour while the app runs."}
        </p>
      )}
    </div>
  );
}
