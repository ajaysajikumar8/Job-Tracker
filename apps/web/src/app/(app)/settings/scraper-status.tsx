import Link from "next/link";
import { Chip } from "../../../components/ui/status-chip";
import { nextDueAt, type ScrapeTask, scrapeState } from "../../../db/repositories/scraper";
import {
  needsKeywords,
  type ScraperRun,
  type ScraperSource,
  SOURCE_LABELS,
} from "../../../db/validation";

const when = (at: number) => new Date(at).toLocaleString();
const sameWords = (a: string[], b: string[]) =>
  a
    .map((word) => word.toLowerCase())
    .sort()
    .join("\n") ===
  b
    .map((word) => word.toLowerCase())
    .sort()
    .join("\n");

const OFF =
  "Off. Nothing is fetched until it is switched on, has a place to look and, for most places, a keyword.";

function found({ counts }: ScraperRun) {
  const unreadable = counts.noPosting + counts.invalid + counts.failed;
  return [
    `${counts.listed} posts listed`,
    `${counts.matched} of ${counts.openings} openings matched`,
    `${counts.created} added`,
    counts.expired > 0 && `${counts.expired} already closed`,
    unreadable > 0 && `${unreadable} could not be read`,
    counts.left > 0 && `${counts.left} left for the next run`,
  ]
    .filter(Boolean)
    .join(" · ");
}

type Row = {
  source: ScraperSource;
  last: ScraperRun | undefined;
  /** When this source's own request to wait ends, if it still applies. */
  held: number | null;
};

type Props = {
  runs: Row[];
  latest: Partial<Record<ScraperSource, ScrapeTask>>;
  on: boolean;
  /** The saved keywords. */
  keywords: string[];
  now: number;
};

/** How the last run in each place went, what is happening now, and when the next may start (ADR 0014, 0018). */
export function ScraperRuns({ runs, latest, on, keywords, now }: Props) {
  if (runs.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h2 className="font-mono text-label tracking-widest text-ink-3 uppercase">Runs</h2>
      <ul className="flex flex-col border-b border-ink">
        {runs.map((row) => (
          <SourceRuns
            key={row.source}
            row={row}
            task={latest[row.source]}
            {...{ latest, on, keywords, now }}
          />
        ))}
      </ul>
    </div>
  );
}

function SourceRuns({
  row: { source, last, held },
  task,
  latest,
  on,
  keywords,
  now,
}: Omit<Props, "runs"> & { row: Row; task: ScrapeTask | undefined }) {
  const state = scrapeState(source, latest, now);
  const next = nextDueAt(last);
  // A run that failed after recording itself leaves the same error on both; only another is new.
  const taskError =
    task?.status === "failed" &&
    task.lastError &&
    task.lastError !== last?.error &&
    task.updatedAt > (last?.finishedAt ?? 0)
      ? task.lastError
      : null;
  const searched = last && last.keywords.length > 0 ? last.keywords.join(", ") : null;
  const nextLine = state
    ? null
    : !on
      ? OFF
      : keywords.length === 0 && needsKeywords(source)
        ? "Needs a keyword before it can run."
        : !last
          ? "Not run yet. The first run starts within an hour while the app runs."
          : next > now
            ? `The next run can start after ${when(next)}.`
            : "The next run starts within an hour while the app runs.";
  return (
    <li className="flex flex-col gap-1 border-t border-ink py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{SOURCE_LABELS[source]}</span>
        {state && <Chip tone={state.tone}>{state.label}</Chip>}
      </div>
      {last && <p className="font-mono text-small text-ink-2">Last run {when(last.finishedAt)}</p>}
      {last && last.counts.listed > 0 && (
        <p className="font-mono text-small text-ink-2">{found(last)}</p>
      )}
      {last && last.counts.listed === 0 && !last.error && (
        <p className="font-mono text-small text-ink-2">
          Nothing listed{searched ? ` for: ${searched}` : ""}
        </p>
      )}
      {last && last.counts.listed > 0 && searched && (
        <p className="font-mono text-small text-ink-2">
          Searched for: {searched}
          {!sameWords(last.keywords, keywords) && " (your keywords have changed since)"}
        </p>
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
      {taskError && (
        <p role="alert" className="text-body font-semibold wrap-break-word text-bad">
          {taskError.startsWith("Not run:") ? taskError : `The last run failed: ${taskError}`}
        </p>
      )}
      {held !== null && (
        <p className="text-small text-ink-2">
          {SOURCE_LABELS[source]} asked us to wait until {when(held)}.
        </p>
      )}
      {nextLine && <p className="text-small text-ink-2">{nextLine}</p>}
    </li>
  );
}
