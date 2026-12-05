import { desc, eq } from "drizzle-orm";
import { tasks } from "../schema";
import type { ScraperRun, ScraperSettings } from "../validation";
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

/** Off until switched on and given something to look for (ADR 0014). */
export const isScraperOn = (settings: ScraperSettings | undefined): settings is ScraperSettings =>
  !!settings?.enabled && settings.keywords.length > 0;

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

/** Queues a run when the scraper is on and one is due. */
export async function requestScrape(db: Executor, now = Date.now()): Promise<boolean> {
  if (!isScraperOn(await getScraperSettings(db))) return false;
  if (!isDue(await getScraperRun(db), now)) return false;
  return enqueue(db, { type: SCRAPE_SOURCE, payload: {}, dedupeKey: SCRAPE_SOURCE }, now);
}

export async function getScrapeTask(db: Executor) {
  const [row] = await db
    .select({ status: tasks.status, createdAt: tasks.createdAt })
    .from(tasks)
    .where(eq(tasks.type, SCRAPE_SOURCE))
    .orderBy(desc(tasks.createdAt))
    .limit(1);
  return row ?? null;
}
