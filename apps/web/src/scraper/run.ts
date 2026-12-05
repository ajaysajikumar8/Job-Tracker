import { ingestToBacklog, knownSourceUrls } from "../db/repositories/backlog";
import type { Executor } from "../db/repositories/executor";
import {
  getScraperRun,
  getScraperSettings,
  SCRAPER_RUN,
  setSetting,
} from "../db/repositories/settings";
import type { ScraperRun } from "../db/validation";
import { normalizeSourceUrl } from "../jobs/intake";
import { skillsNamedIn } from "../jobs/skills-in-text";
import { localDate } from "../jobs/table";
import { createFetcher, type FetcherOptions, FetchFailed, RunStopped } from "./fetcher";
import { ORIGIN, openingTitle, readArticle, readSitemap, SITEMAP_URL } from "./freejobalert";

export const SCRAPE_SOURCE = "scrape_source";

const HOUR = 3_600_000;
const MAX_ERROR_LENGTH = 300;

/**
 * At most one run a day (ADR 0013): a new calendar day and at least 20 hours after the last
 * finished run. A source that keeps failing waits one more day each time, up to three.
 */
export function isDue(last: ScraperRun | undefined, now: number) {
  if (!last) return true;
  const extraDays = Math.min(Math.max(last.failures, 1), 3) - 1;
  return (
    now - last.finishedAt >= (20 + 24 * extraDays) * HOUR &&
    localDate(new Date(now)) !== localDate(new Date(last.finishedAt)) &&
    now >= (last.holdUntil ?? 0)
  );
}

export type ScrapeOptions = Omit<FetcherOptions, "origin"> & {
  db: Executor;
  /** Another origin only in tests. Stored addresses are the real site's either way. */
  origin?: string;
};

const noCounts = (): ScraperRun["counts"] => ({
  listed: 0,
  openings: 0,
  matched: 0,
  opened: 0,
  left: 0,
  failed: 0,
  noPosting: 0,
  expired: 0,
  created: 0,
  restored: 0,
  updated: 0,
  unchanged: 0,
  ignored: 0,
  invalid: 0,
});

async function collect(options: ScrapeOptions, keywords: string[], counts: ScraperRun["counts"]) {
  const { db, origin = ORIGIN, now = Date.now } = options;
  const fetcher = createFetcher({ ...options, origin });
  const get = (address: string) => {
    const { pathname, search } = new URL(address);
    return fetcher.get(origin + pathname + search);
  };

  const entries = readSitemap(await get(SITEMAP_URL));
  const openings = entries.filter((entry) => openingTitle(entry.title) !== null);
  const matched = openings.filter((entry) => skillsNamedIn(entry.title, keywords).length > 0);
  const known = await knownSourceUrls(db);
  // Oldest first: what a run leaves over is still listed for the next one.
  const fresh = matched
    .filter((entry) => !known.has(normalizeSourceUrl(entry.url) ?? ""))
    .sort((a, b) => a.publishedAt - b.publishedAt);
  Object.assign(counts, {
    listed: entries.length,
    openings: openings.length,
    matched: matched.length,
    left: fresh.length,
  });

  /** Why the last article that gave nothing did so. */
  let failure = "";
  for (const entry of fresh) {
    let html: string | null = null;
    try {
      html = await get(entry.url);
    } catch (error) {
      if (error instanceof RunStopped && error.reason !== "site") {
        return { stoppedBy: error.reason, failure };
      }
      if (!(error instanceof FetchFailed)) throw error;
      counts.failed++;
      failure = error.message;
    }
    counts.opened++;
    counts.left--;
    if (html === null) continue;
    const candidate = readArticle(html);
    if (!candidate) {
      counts.noPosting++;
      continue;
    }
    if (candidate.deadline_on && candidate.deadline_on < localDate(new Date(now()))) {
      counts.expired++;
      continue;
    }
    const result = await ingestToBacklog(
      db,
      { sourceType: "SCRAPER", sourceUrl: entry.url, candidate },
      now(),
    );
    counts[result.status]++;
  }
  return { stoppedBy: "done" as const, failure };
}

/**
 * One run, recorded when it ends. Null when the scraper is off, has no keywords or is not due, and
 * then nothing is requested. Throws only when the worker is shutting down, recording nothing.
 */
export async function runScraper(options: ScrapeOptions): Promise<ScraperRun | null> {
  const { db, signal, now = Date.now } = options;
  const settings = await getScraperSettings(db);
  if (!settings?.enabled || settings.keywords.length === 0) return null;
  const last = await getScraperRun(db);
  if (!isDue(last, now())) return null;

  const counts = noCounts();
  let stoppedBy: ScraperRun["stoppedBy"] = "done";
  let error: string | null = null;
  let holdUntil: number | null = null;
  try {
    const collected = await collect(options, settings.keywords, counts);
    stoppedBy = collected.stoppedBy;
    if (counts.failed > 0 && counts.failed === counts.opened) {
      error = `No article could be fetched. ${collected.failure}`;
    }
  } catch (thrown) {
    signal.throwIfAborted();
    stoppedBy = thrown instanceof RunStopped ? thrown.reason : "error";
    holdUntil = thrown instanceof RunStopped ? thrown.holdUntil : null;
    error = (thrown instanceof Error ? thrown.message : String(thrown)).slice(0, MAX_ERROR_LENGTH);
  }
  const finishedAt = now();
  const run: ScraperRun = {
    finishedAt,
    lastOkAt: error === null ? finishedAt : (last?.lastOkAt ?? null),
    error,
    failures: error === null ? 0 : (last?.failures ?? 0) + 1,
    holdUntil,
    stoppedBy,
    counts,
  };
  await setSetting(db, SCRAPER_RUN, run, finishedAt);
  return run;
}
