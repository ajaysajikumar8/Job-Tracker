import { setTimeout as delay } from "node:timers/promises";
import { robotsRules } from "./robots";

// Every request a scrape makes goes through here, so the rules of ADR 0013 hold in one place. One
// fetcher serves one run, against one site.

const PRODUCT = "JobTrackerBot";
export const USER_AGENT = `${PRODUCT}/1.0`;

export const LIMITS = {
  gapMs: 5_000,
  maxRequests: 50,
  timeoutMs: 30_000,
  maxBytes: 5 * 1024 * 1024,
  /** The waits before the first and second retry of a network or server error. */
  retryWaitsMs: [10_000, 30_000],
  /** Under the 15 minutes after which the runner takes a task to be dead. */
  budgetMs: 10 * 60_000,
};

const MAX_REDIRECTS = 3;
const LONGEST_HOLD_MS = 7 * 86_400_000;

/** This address gave nothing; the run may go on. */
export class FetchFailed extends Error {
  override name = "FetchFailed";
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

/** No further request may be made in this run. */
export class RunStopped extends Error {
  override name = "RunStopped";
  constructor(
    message: string,
    readonly reason: "time" | "requests" | "site",
    /** When the site asked not to be visited before. */
    readonly holdUntil: number | null = null,
  ) {
    super(message);
  }
}

export type FetcherOptions = {
  origin: string;
  /** Aborted when the worker is shutting down; its reason is then thrown. */
  signal: AbortSignal;
  limits?: Partial<typeof LIMITS>;
  pause?: (ms: number, signal: AbortSignal) => Promise<unknown>;
  now?: () => number;
};

export function createFetcher(options: FetcherOptions) {
  const { origin, signal, now = Date.now } = options;
  const pause = options.pause ?? ((ms, stop) => delay(ms, undefined, { signal: stop }));
  const limits = { ...LIMITS, ...options.limits };
  /** The last moment a request may start and still end inside the run's budget. */
  const lastStart = now() + limits.budgetMs - limits.timeoutMs;
  let requests = 0;
  let refusals = 0;
  let readyAt = now();
  let rules: ((path: string) => boolean) | undefined;
  let answered = false;

  async function readCapped(response: Response) {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limits.maxBytes) {
        await reader.cancel();
        throw new FetchFailed("The answer is too large.", response.status);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  /** One request, spaced and counted. Status 0 stands for no answer. */
  async function once(url: URL) {
    signal.throwIfAborted();
    if (requests >= limits.maxRequests) {
      throw new RunStopped("The run reached its request limit.", "requests");
    }
    if (Math.max(readyAt, now()) > lastStart) {
      throw new RunStopped("The run reached its time limit.", "time");
    }
    if (readyAt > now()) await pause(readyAt - now(), signal).catch(() => {});
    signal.throwIfAborted();
    requests++;
    try {
      const response = await fetch(url, {
        redirect: "manual",
        headers: { "user-agent": USER_AGENT },
        signal: AbortSignal.any([signal, AbortSignal.timeout(limits.timeoutMs)]),
      });
      answered = true;
      const body = response.status === 200 ? await readCapped(response) : "";
      if (response.status !== 200) await response.body?.cancel();
      return { status: response.status, headers: response.headers, body };
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof FetchFailed) throw error;
      return { status: 0, headers: new Headers(), body: "" };
    } finally {
      readyAt = now() + limits.gapMs;
    }
  }

  function retryAfter(headers: Headers) {
    const value = headers.get("retry-after")?.trim();
    if (!value) return null;
    const until = /^\d+$/.test(value) ? now() + Number(value) * 1000 : Date.parse(value);
    return Number.isNaN(until) ? null : Math.min(until, now() + LONGEST_HOLD_MS);
  }

  /** One address, with its retries. */
  async function answer(url: URL) {
    for (let tries = 0; ; tries++) {
      const response = await once(url);
      const until = retryAfter(response.headers);
      const refused = response.status === 403 || response.status === 429;
      if (refused && ++refusals >= 2) {
        throw new RunStopped("The site refused twice (403 or 429).", "site", until);
      }
      if (until !== null) {
        if (until > lastStart) {
          throw new RunStopped("The site asked for a longer wait than a run has.", "site", until);
        }
        readyAt = Math.max(readyAt, until);
      }
      const passing = response.status === 0 || response.status >= 500;
      const wait = limits.retryWaitsMs[tries];
      if (!passing || wait === undefined) return response;
      readyAt = Math.max(readyAt, now() + wait);
    }
  }

  /** The text at an address on the site, following redirects only within it. */
  async function follow(address: string, allowed: (path: string) => boolean) {
    let url = new URL(address);
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      if (url.origin !== origin) throw new FetchFailed("The address is not on the site.");
      if (!allowed(url.pathname + url.search)) {
        throw new FetchFailed("robots.txt does not allow the address.");
      }
      const { status, headers, body } = await answer(url);
      if (status === 200) return body;
      const next = status >= 300 && status < 400 ? headers.get("location") : null;
      if (!next || !URL.canParse(next, url)) {
        throw new FetchFailed(
          status === 0 ? "The site did not answer." : `The site answered ${status}.`,
          status,
        );
      }
      url = new URL(next, url);
    }
    throw new FetchFailed("The address redirects too often.");
  }

  async function readRules() {
    try {
      return robotsRules(await follow(`${origin}/robots.txt`, () => true), PRODUCT);
    } catch (error) {
      if (!(error instanceof FetchFailed)) throw error;
      // RFC 9309: a 4xx means there are no rules; anything else means nothing may be fetched.
      if (error.status >= 400 && error.status < 500) return () => true;
      throw new RunStopped(`robots.txt could not be read. ${error.message}`, "site");
    }
  }

  return {
    /** Whether the site has given any answer at all in this run. */
    answered: () => answered,
    async get(address: string) {
      rules ??= await readRules();
      return follow(address, rules);
    },
  };
}
