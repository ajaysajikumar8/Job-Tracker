import { createHash } from "node:crypto";
import type { BacklogCandidate } from "../db/validation";

// Pure helpers for the Backlog (P2-M1): one canonical form for a source URL and one hash for what a
// source said, so the same notification is recognised however it was reached.

const MAX_URL_LENGTH = 2000;
const TRACKING_PARAM = /^(utm_.*|fbclid|gclid|mc_cid|mc_eid|igshid)$/i;
/** `#/job/1` and `#!job` name a page on a single-page site; `#apply` only a place on one. */
const ROUTE_FRAGMENT = /^#[/!]\/*[^/]/;

function paramName(part: string) {
  const name = part.split("=", 1)[0] as string;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Drops tracking parameters and sorts the rest without re-encoding them: a server may care. */
function cleanQuery(search: string) {
  return search
    .slice(1)
    .split("&")
    .map((part) => ({ part, name: paramName(part) }))
    .filter(({ part, name }) => part !== "" && !TRACKING_PARAM.test(name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ part }) => part)
    .join("&");
}

/**
 * The URL a posting is known by: http(s) only, no credentials, no fragment unless it is a route, no
 * tracking parameters, remaining parameters sorted, no trailing slash. Null for anything that is not a
 * usable web address.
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
  url.hash = ROUTE_FRAGMENT.test(url.hash) ? url.hash.replace(/\/+$/, "") : "";
  const query = cleanQuery(url.search);
  url.search = query && `?${query}`;
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  const normalized = url.toString();
  // Encoding can make the address longer than what came in.
  return normalized.length > MAX_URL_LENGTH ? null : normalized;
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

// Stored as `v2:<everything>:<date>:<time>:<vacancies>`. The first digest covers all the source
// said; the short ones let a later clip tell which corrigendum field the source itself changed.
// `v1` hashes have only the first.
const HASH_VERSION = "v2";
const CORRIGENDUM_FIELDS = ["deadline_on", "deadline_time", "vacancies"] as const;

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const fieldDigest = (value: string | number | undefined) =>
  value === undefined ? "" : digest(value).slice(0, 16);

function fieldDigests(hash: string | undefined) {
  const parts = hash?.split(":").slice(2);
  return parts?.length === CORRIGENDUM_FIELDS.length ? parts : undefined;
}

/**
 * What a source said, as one value: a change in any field below is a changed notification. Pass the
 * hash it replaces, so a corrigendum field the source left out this time is still remembered.
 */
export function hashCandidate(c: BacklogCandidate, previous?: string): string {
  const everything = digest([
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
  ]);
  const [oldDate = "", oldTime = "", oldVacancies = ""] = fieldDigests(previous) ?? [];
  const date = fieldDigest(c.deadline_on) || oldDate;
  // A closing time belongs to its date, so a new date forgets the old time.
  const time = fieldDigest(c.deadline_time) || (date === oldDate ? oldTime : "");
  const vacancies = fieldDigest(c.vacancies) || oldVacancies;
  return [HASH_VERSION, everything, date, time, vacancies].join(":");
}

/** The part of a hash that covers everything the source said, the same in every version. */
export const contentDigest = (hash: string) => hash.split(":")[1] ?? hash;

/** Whether two hashes are of a source saying the same thing, whatever their version. */
export const sameSource = (a: string, b: string) => contentDigest(a) === contentDigest(b);

/**
 * The corrigendum fields the source gives now and had not given before. All it gives, when the old
 * hash cannot say.
 */
export function movedFields(c: BacklogCandidate, previous: string) {
  const before = fieldDigests(previous);
  return CORRIGENDUM_FIELDS.filter(
    (field, i) => c[field] !== undefined && fieldDigest(c[field]) !== before?.[i],
  );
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
