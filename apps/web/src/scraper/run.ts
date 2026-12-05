import { ingestToBacklog, knownSourceUrls } from "../db/repositories/backlog";
import type { Executor } from "../db/repositories/executor";
import { isDue, isScraperOn, retriesSoon } from "../db/repositories/scraper";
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

const MAX_ERROR_LENGTH = 300;
/** A sitemap this long with no opening in it points to changed wording, not a quiet day. */
const MANY_POSTS = 20;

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

/** Why a run that went through still points to a broken scraper. Never judged by what matched. */
function breakage(counts: ScraperRun["counts"]) {
  const { listed, openings, opened, noPosting, invalid } = counts;
  if (listed === 0) return "The sitemap listed no articles. The site may have changed.";
  if (listed >= MANY_POSTS && openings === 0) {
    return `None of the ${listed} posts listed looks like an opening. The site may have changed how it words titles.`;
  }
  const unreadable = noPosting + invalid;
  if (opened >= 3 && unreadable * 2 > opened) {
    return `${unreadable} of the ${opened} articles opened could not be read. The site may have changed its pages.`;
  }
  return null;
}

async function collect(
  options: ScrapeOptions,
  fetcher: ReturnType<typeof createFetcher>,
  keywords: string[],
  counts: ScraperRun["counts"],
) {
  const { db, origin = ORIGIN, now = Date.now } = options;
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
  if (!isScraperOn(settings)) return null;
  const last = await getScraperRun(db);
  if (!isDue(last, now())) return null;

  const counts = noCounts();
  const fetcher = createFetcher({ ...options, origin: options.origin ?? ORIGIN });
  let stoppedBy: ScraperRun["stoppedBy"] = "done";
  let error: string | null = null;
  let holdUntil: number | null = null;
  try {
    const collected = await collect(options, fetcher, settings.keywords, counts);
    stoppedBy = collected.stoppedBy;
    error =
      counts.failed > 0 && counts.failed === counts.opened
        ? `No article could be fetched. ${collected.failure}`
        : breakage(counts);
  } catch (thrown) {
    signal.throwIfAborted();
    stoppedBy = thrown instanceof RunStopped ? thrown.reason : "error";
    holdUntil = thrown instanceof RunStopped ? thrown.holdUntil : null;
    error = (thrown instanceof Error ? thrown.message : String(thrown)).slice(0, MAX_ERROR_LENGTH);
    if (thrown instanceof RunStopped && !fetcher.answered()) {
      stoppedBy = "unreachable";
      error = "The site could not be reached.";
    }
  }
  const unreachable = stoppedBy === "unreachable" ? (last?.unreachable ?? 0) + 1 : 0;
  const finishedAt = now();
  const run: ScraperRun = {
    finishedAt,
    lastOkAt: error === null ? finishedAt : (last?.lastOkAt ?? null),
    error,
    // Being offline for a while says nothing about the source, so it adds to no back-off.
    failures:
      error === null ? 0 : (last?.failures ?? 0) + (retriesSoon(stoppedBy, unreachable) ? 0 : 1),
    unreachable,
    holdUntil,
    stoppedBy,
    counts,
  };
  await setSetting(db, SCRAPER_RUN, run, finishedAt);
  return run;
}
