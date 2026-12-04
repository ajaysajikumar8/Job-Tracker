import { createHash } from "node:crypto";
import type { BacklogCandidate } from "../db/validation";

// Pure helpers for the Backlog (P2-M1): one canonical form for a source URL and one hash for what a
// source said, so the same notification is recognised however it was reached.

const MAX_URL_LENGTH = 2000;
const TRACKING_PARAM = /^(utm_.*|fbclid|gclid|mc_cid|mc_eid|igshid)$/i;

/**
 * The URL a posting is known by: http(s) only, no credentials or fragment, no tracking parameters,
 * remaining parameters sorted, no trailing slash. Null for anything that is not a usable web address.
 */
export function normalizeSourceUrl(raw: string): string | null {
  if (raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.username = "";
  url.password = "";
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString();
}

/** Trims every text field and drops the ones left blank, so "" and a missing field mean the same. */
export function trimCandidate(raw: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(raw).flatMap(([key, value]) => {
    if (typeof value !== "string") return [[key, value]];
    const text = value.trim();
    return text === "" ? [] : [[key, text]];
  });
  return Object.fromEntries(entries);
}

const collapse = (text: string | undefined) => text?.replace(/\s+/g, " ").trim() ?? null;

// Bump when the fields below change, so an old hash never looks like a changed notification by luck.
const HASH_VERSION = "v1";

/** What a source said, as one value: a change in any field below is a changed notification. */
export function hashCandidate(c: BacklogCandidate): string {
  const fields = [
    c.sector_type ?? null,
    collapse(c.organization),
    collapse(c.title),
    c.work_model ?? null,
    c.vacancies ?? null,
    c.deadline_on ?? null,
    c.deadline_time ?? null,
    collapse(c.description_text),
    collapse(c.reference),
    c.other_dates?.map((d) => [collapse(d.label), d.on]) ?? null,
  ];
  const digest = createHash("sha256").update(JSON.stringify(fields)).digest("hex");
  return `${HASH_VERSION}:${digest}`;
}

/** The address to link to: only http(s), so a stored value can never become a `javascript:` link. */
export function safeHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

/** The site a posting came from, for a short label. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
