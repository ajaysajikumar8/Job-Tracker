import { desc, eq } from "drizzle-orm";
import { tasks } from "../schema";
import {
  runnableSources,
  SCRAPER_SOURCES,
  type ScraperRun,
  type ScraperSettings,
  type ScraperSource,
  SOURCE_LABELS,
} from "../validation";
import type { Executor } from "./executor";
import { getScraperRun, getScraperSettings } from "./settings";
import { enqueue } from "./tasks";

export const SCRAPE_SOURCE = "scrape_source";

const HOUR = 3_600_000;
const UNREACHABLE_RETRY_MS = 3 * HOUR;
/** After this many runs in a row with no answer, it looks like a block rather than being offline. */
const UNREACHABLE_RUNS = 4;

/** An unanswered run early enough in its streak to be tried again soon. */
export const retriesSoon = (stoppedBy: ScraperRun["stoppedBy"], unreachable: number) =>
  stoppedBy === "unreachable" && unreachable < UNREACHABLE_RUNS;

/** Off until switched on, given something to look for and somewhere to look (ADR 0014). */
export const isScraperOn = (settings: ScraperSettings | undefined): settings is ScraperSettings =>
  !!settings?.enabled && runnableSources(settings).length > 0;

/** One task per source, so a source's run is queued, kept apart and recorded on its own. */
const dedupeKeyFor = (source: ScraperSource) =>
  source === "freejobalert" ? SCRAPE_SOURCE : `${SCRAPE_SOURCE}:${source}`;

/**
 * The earliest next run: a new calendar day and at least 20 hours after the last one (ADR 0013). A
 * source that keeps failing waits one more day each time, up to three, and as long as it asked. A
 * run that got no answer at all is tried again in 3 hours, until the fourth in a row.
 */
export function nextDueAt(last: ScraperRun | undefined): number {
  if (!last) return 0;
  if (retriesSoon(last.stoppedBy, last.unreachable)) {
    return last.finishedAt + UNREACHABLE_RETRY_MS;
  }
  const extraDays = Math.min(Math.max(last.failures, 1), 3) - 1;
  const nextDay = new Date(last.finishedAt).setHours(24, 0, 0, 0);
  return Math.max(last.finishedAt + (20 + 24 * extraDays) * HOUR, nextDay, last.holdUntil ?? 0);
}

export const isDue = (last: ScraperRun | undefined, now: number) => now >= nextDueAt(last);

/** When a site's "wait" ends, if it is still running at `now`. A manual run waits for it, a day limit it skips. */
export const heldUntil = (last: ScraperRun | undefined, now: number, ignoreHold = false) =>
  !ignoreHold && last?.holdUntil && last.holdUntil > now ? last.holdUntil : null;

/** What the page needs of a source's latest task. */
export type ScrapeTask = {
  status: "queued" | "running" | "done" | "failed";
  createdAt: number;
  updatedAt: number;
  lastError: string | null;
};

const isActive = (task: ScrapeTask | undefined) =>
  task?.status === "queued" || task?.status === "running";

/** The latest task of each source. A source with none stored has no entry. */
export async function getScrapeTasks(
  db: Executor,
): Promise<Partial<Record<ScraperSource, ScrapeTask>>> {
  const rows = await db
    .select({
      status: tasks.status,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
      lastError: tasks.lastError,
      dedupeKey: tasks.dedupeKey,
    })
    .from(tasks)
    .where(eq(tasks.type, SCRAPE_SOURCE))
    .orderBy(desc(tasks.createdAt))
    .limit(50);
  const latest: Partial<Record<ScraperSource, ScrapeTask>> = {};
  for (const { dedupeKey, ...task } of rows) {
    const source = SCRAPER_SOURCES.find((one) => dedupeKeyFor(one) === dedupeKey);
    if (source && !latest[source]) latest[source] = task as ScrapeTask;
  }
  return latest;
}

/**
 * Queues a run for each selected source that is due and has none queued or going: a second run
 * begun while the first is still running would visit the site twice. Returns the sources queued.
 */
export async function requestScrape(db: Executor, now = Date.now()): Promise<ScraperSource[]> {
  const settings = await getScraperSettings(db);
  if (!isScraperOn(settings)) return [];
  const latest = await getScrapeTasks(db);
  const queued: ScraperSource[] = [];
  for (const source of runnableSources(settings)) {
    if (isActive(latest[source]) || !isDue(await getScraperRun(db, source), now)) continue;
    const added = await enqueue(
      db,
      { type: SCRAPE_SOURCE, payload: { source }, dedupeKey: dedupeKeyFor(source) },
      now,
    );
    if (added) queued.push(source);
  }
  return queued;
}

export type ManualScrape =
  | { status: "queued"; sources: ScraperSource[] }
  | { status: "off" | "busy" | "held" };

/**
 * A run the user asked for, in every selected source: it skips the daily limit, not a site's
 * request to wait (ADR 0013). A source with a run already queued or going is left out. "held"
 * means every source that could have run was asked to wait.
 */
export async function requestManualScrape(
  db: Executor,
  ignoreHold = false,
  now = Date.now(),
): Promise<ManualScrape> {
  const settings = await getScraperSettings(db);
  if (!isScraperOn(settings)) return { status: "off" };
  const latest = await getScrapeTasks(db);
  const sources: ScraperSource[] = [];
  let busy = 0;
  let held = 0;
  for (const source of runnableSources(settings)) {
    if (isActive(latest[source])) {
      busy++;
    } else if (heldUntil(await getScraperRun(db, source), now, ignoreHold) !== null) {
      held++;
    } else {
      const payload = { source, manual: true, ignoreHold };
      const added = await enqueue(
        db,
        { type: SCRAPE_SOURCE, payload, dedupeKey: dedupeKeyFor(source) },
        now,
      );
      if (added) sources.push(source);
    }
  }
  if (sources.length > 0) return { status: "queued", sources };
  return { status: busy > 0 ? "busy" : held > 0 ? "held" : "off" };
}

/**
 * Why a run the user asked for did not happen, for the task to end with. Null when there is no
 * such reason, which is the case of an automatic run that was simply not due.
 */
export async function whyNotRun(
  db: Executor,
  source: ScraperSource,
  ignoreHold: boolean,
  now = Date.now(),
): Promise<string | null> {
  const settings = await getScraperSettings(db);
  if (!isScraperOn(settings)) return "the scraper is switched off, or has no place it can look in.";
  if (!settings.sources.includes(source)) return `${SOURCE_LABELS[source]} is no longer selected.`;
  if (!runnableSources(settings).includes(source)) {
    return `${SOURCE_LABELS[source]} needs a keyword.`;
  }
  const until = heldUntil(await getScraperRun(db, source), now, ignoreHold);
  return until === null
    ? null
    : `${SOURCE_LABELS[source]} asked us to wait until ${new Date(until).toLocaleString()}.`;
}

/** What a source's block says while a run for it is active: null when none is. */
export type ScrapeState = { tone: "neutral" | "warn"; label: string } | null;

export const STALLED_AFTER_MS = 20_000;

/**
 * A queued run is waiting for another source's run when one is going, and for the worker only when
 * none is and it has waited long enough that no worker is probably running.
 */
export function scrapeState(
  source: ScraperSource,
  latest: Partial<Record<ScraperSource, ScrapeTask>>,
  now: number,
): ScrapeState {
  const task = latest[source];
  if (task?.status === "running") return { tone: "neutral", label: "Running" };
  if (task?.status !== "queued") return null;
  const other = SCRAPER_SOURCES.find((one) => one !== source && latest[one]?.status === "running");
  if (other) return { tone: "neutral", label: `Queued, after ${SOURCE_LABELS[other]}` };
  if (now - task.createdAt > STALLED_AFTER_MS)
    return { tone: "warn", label: "Waiting for the worker" };
  return { tone: "neutral", label: "Queued" };
}

/** Whether a queued run has waited so long with nothing running that no worker is probably going. */
export const isStalled = (latest: Partial<Record<ScraperSource, ScrapeTask>>, now: number) =>
  SCRAPER_SOURCES.some(
    (source) => scrapeState(source, latest, now)?.label === "Waiting for the worker",
  );

/** Whether any source has a run queued or going. */
export const anyActive = (latest: Partial<Record<ScraperSource, ScrapeTask>>) =>
  SCRAPER_SOURCES.some((source) => isActive(latest[source]));
