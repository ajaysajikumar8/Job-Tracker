import { ingestToBacklog, knownSourceUrls } from "../db/repositories/backlog";
import type { Executor } from "../db/repositories/executor";
import { heldUntil, isDue, isScraperOn, retriesSoon } from "../db/repositories/scraper";
import {
  getScraperRun,
  getScraperSettings,
  scraperRunKey,
  setSetting,
} from "../db/repositories/settings";
import type { ScraperRun, ScraperSource } from "../db/validation";
import { normalizeSourceUrl } from "../jobs/intake";
import { skillsNamedIn } from "../jobs/skills-in-text";
import { localDate } from "../jobs/table";
import { createFetcher, type FetcherOptions, FetchFailed, RunStopped } from "./fetcher";
import { ORIGIN, openingTitle, readArticle, readSitemap, SITEMAP_URL } from "./freejobalert";
import {
  candidateOf,
  ORIGIN as HIMALAYAS_ORIGIN,
  isJobPage,
  readJobs,
  searchUrl,
} from "./himalayas";
import {
  jobPage,
  listUrl,
  readPage,
  ORIGIN as TECHNOPARK_ORIGIN,
  candidateOf as technoparkCandidate,
} from "./technopark";

const MAX_ERROR_LENGTH = 300;
/** A sitemap this long with no opening in it points to changed wording, not a quiet day. */
const MANY_POSTS = 20;

export type ScrapeOptions = Omit<FetcherOptions, "origin"> & {
  db: Executor;
  /** Another origin only in tests. Stored addresses are the real site's either way. */
  origin?: string;
  /** Which source to look in. */
  source: ScraperSource;
  /** The user asked for this run: only a site's request to wait can stop it, not the daily limit. */
  manual?: { ignoreHold: boolean };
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
function freeJobAlertBreakage(counts: ScraperRun["counts"]) {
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

type Collector = (
  options: ScrapeOptions,
  fetcher: ReturnType<typeof createFetcher>,
  keywords: string[],
  counts: ScraperRun["counts"],
) => Promise<{ stoppedBy: ScraperRun["stoppedBy"]; failure: string }>;

/** What differs between sources: where they are, how they are read, what a broken one looks like. */
const SOURCES: Record<
  ScraperSource,
  {
    origin: string;
    collect: Collector;
    breakage: (counts: ScraperRun["counts"]) => string | null;
    /** What `opened` counts, for "no … could be fetched". */
    fetched: string;
  }
> = {
  freejobalert: {
    origin: ORIGIN,
    collect: collectFreeJobAlert,
    breakage: freeJobAlertBreakage,
    fetched: "article",
  },
  // Nothing found is not a sign of breakage here: a keyword that no job names is an ordinary day.
  // Only a reply that is not a job list stops a run (readJobs).
  himalayas: {
    origin: HIMALAYAS_ORIGIN,
    collect: collectHimalayas,
    breakage: () => null,
    fetched: "search",
  },
  // The whole list is read and matched here, so no keyword leaves this computer. A list with no
  // job in it is not a quiet day: it means the front end changed.
  technopark: {
    origin: TECHNOPARK_ORIGIN,
    collect: collectTechnopark,
    breakage: ({ listed }) =>
      listed === 0 ? "The list held no jobs. The site may have changed." : null,
    fetched: "page",
  },
};

async function collectFreeJobAlert(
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

/** Every page of the list, oldest last; a job is kept when a keyword is a whole word in its title or company. */
async function collectTechnopark(
  options: ScrapeOptions,
  fetcher: ReturnType<typeof createFetcher>,
  keywords: string[],
  counts: ScraperRun["counts"],
) {
  const { db, origin = TECHNOPARK_ORIGIN, now = Date.now } = options;
  const today = localDate(new Date(now()));
  const seen = new Set<number>();
  for (let page = 1; ; page++) {
    let body: string;
    try {
      const { pathname, search } = new URL(listUrl(page));
      body = await fetcher.get(origin + pathname + search);
    } catch (error) {
      if (error instanceof RunStopped && error.reason !== "site") {
        return { stoppedBy: error.reason, failure: "" };
      }
      if (!(error instanceof FetchFailed)) throw error;
      // The jobs of the pages before it are kept; the rest wait for the next run.
      counts.opened++;
      counts.failed++;
      return { stoppedBy: "done" as const, failure: error.message };
    }
    counts.opened++;
    const { jobs, invalid, currentPage, lastPage } = readPage(body);
    counts.invalid += invalid;
    for (const job of jobs) {
      // A job added while the pages are read moves the others down one place.
      if (seen.has(job.id)) continue;
      seen.add(job.id);
      counts.listed++;
      counts.openings++;
      if (skillsNamedIn(`${job.job_title} ${job.company?.company ?? ""}`, keywords).length === 0) {
        continue;
      }
      counts.matched++;
      if (job.closing_date && job.closing_date < today) {
        counts.expired++;
        continue;
      }
      const result = await ingestToBacklog(
        db,
        { sourceType: "SCRAPER", sourceUrl: jobPage(job.id), candidate: technoparkCandidate(job) },
        now(),
      );
      counts[result.status]++;
    }
    if (currentPage >= lastPage || jobs.length + invalid === 0) {
      return { stoppedBy: "done" as const, failure: "" };
    }
  }
}

/** One search a keyword. The site does the matching, so every job it returns counts as matched. */
async function collectHimalayas(
  options: ScrapeOptions,
  fetcher: ReturnType<typeof createFetcher>,
  keywords: string[],
  counts: ScraperRun["counts"],
) {
  const { db, origin = HIMALAYAS_ORIGIN, now = Date.now } = options;
  const seen = new Set<string>();
  let failure = "";
  for (const keyword of keywords) {
    let body: string;
    try {
      const { pathname, search } = new URL(searchUrl(keyword));
      body = await fetcher.get(origin + pathname + search);
    } catch (error) {
      if (error instanceof RunStopped && error.reason !== "site") {
        return { stoppedBy: error.reason, failure };
      }
      if (!(error instanceof FetchFailed)) throw error;
      counts.opened++;
      counts.failed++;
      failure = error.message;
      continue;
    }
    counts.opened++;
    const { jobs, invalid } = readJobs(body);
    counts.invalid += invalid;
    for (const job of jobs) {
      // The same job answers several keywords.
      if (seen.has(job.guid)) continue;
      seen.add(job.guid);
      counts.listed++;
      counts.openings++;
      counts.matched++;
      if (!isJobPage(job.applicationLink)) {
        counts.invalid++;
        continue;
      }
      if (job.expiryDate && job.expiryDate * 1000 < now()) {
        counts.expired++;
        continue;
      }
      const result = await ingestToBacklog(
        db,
        { sourceType: "SCRAPER", sourceUrl: job.applicationLink, candidate: candidateOf(job) },
        now(),
      );
      counts[result.status]++;
    }
  }
  return { stoppedBy: "done" as const, failure };
}

/**
 * One run, recorded when it ends. Null when the scraper is off, has no keywords or is not due (a
 * manual run is not due only while the site asked us to wait), and
 * then nothing is requested. Throws only when the worker is shutting down, recording nothing.
 */
export async function runScraper(options: ScrapeOptions): Promise<ScraperRun | null> {
  const { db, signal, now = Date.now, manual, source } = options;
  const settings = await getScraperSettings(db);
  if (!isScraperOn(settings) || !settings.sources.includes(source)) return null;
  const { origin, collect, breakage, fetched } = SOURCES[source];
  const last = await getScraperRun(db, source);
  const blocked = manual ? heldUntil(last, now(), manual.ignoreHold) !== null : !isDue(last, now());
  if (blocked) return null;

  const counts = noCounts();
  const fetcher = createFetcher({ ...options, origin: options.origin ?? origin });
  let stoppedBy: ScraperRun["stoppedBy"] = "done";
  let error: string | null = null;
  let holdUntil: number | null = null;
  try {
    const collected = await collect(options, fetcher, settings.keywords, counts);
    stoppedBy = collected.stoppedBy;
    error =
      counts.failed > 0 && counts.failed === counts.opened
        ? `No ${fetched} could be fetched. ${collected.failure}`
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
    keywords: settings.keywords,
    stoppedBy,
    counts,
  };
  await setSetting(db, scraperRunKey(source), run, finishedAt);
  return run;
}
