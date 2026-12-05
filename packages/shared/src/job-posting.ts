import type { BacklogCandidate } from "./clip";
import { CLIP_LIMITS } from "./limits";

// Reading a schema.org `JobPosting`, shared by the clipper and the scraper. It takes strings, not a
// DOM, and imports no Zod, so the clipper's injected script stays small.

export type PostingNode = Record<string, unknown>;

export type Deadline = { deadline_on: string; deadline_time?: string };

const pad = (n: number) => String(n).padStart(2, "0");

export function cut(text: string, max: number): string | undefined {
  // Never leave half of a surrogate pair at the end.
  const short = text
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  return short === "" ? undefined : short;
}

/** One line: trimmed, inner whitespace collapsed, cut to `max`. Undefined when nothing is left. */
export function line(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return cut(value.replace(/\s+/g, " ").trim(), max);
}

export function calendarDate(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real && year >= 2000 && year <= 2100 ? `${year}-${pad(month)}-${pad(day)}` : undefined;
}

/**
 * A JSON-LD `validThrough`. With a time zone offset it is an instant, shown as the date and time in
 * `timeZone`; without one it is already local to the posting and is kept as written.
 */
export function isoDeadline(value: unknown, timeZone: string): Deadline | undefined {
  if (typeof value !== "string") return undefined;
  const match =
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{2}):(\d{2})[\d:.]*\s*(Z|[+-]\d{2}:?\d{2})?)?/i.exec(
      value.trim(),
    );
  if (!match) return undefined;
  const [, y, m, d, hour, minute, offset] = match;
  const on = calendarDate(Number(y), Number(m), Number(d));
  if (!on) return undefined;
  if (hour === undefined || Number(hour) > 23 || Number(minute) > 59) return { deadline_on: on };
  if (!offset) return { deadline_on: on, deadline_time: `${hour}:${minute}` };
  const zone =
    offset.toUpperCase() === "Z" ? "Z" : offset.replace(/^([+-]\d{2}):?(\d{2})$/, "$1:$2");
  const instant = new Date(`${on}T${hour}:${minute}:00${zone}`);
  if (Number.isNaN(instant.getTime())) return { deadline_on: on };
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return {
    deadline_on: `${parts.year}-${parts.month}-${parts.day}`,
    deadline_time: `${parts.hour}:${parts.minute}`,
  };
}

const isNode = (value: unknown): value is PostingNode =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function postingsIn(value: unknown): PostingNode[] {
  if (Array.isArray(value)) return value.flatMap(postingsIn);
  if (!isNode(value)) return [];
  const types = [value["@type"]].flat();
  return [...(types.includes("JobPosting") ? [value] : []), ...postingsIn(value["@graph"])];
}

/** The one posting among a page's JSON-LD blocks. A page listing several is not guessed between. */
export function onlyPosting(blocks: string[]): PostingNode | undefined {
  const found = blocks.flatMap((block) => {
    try {
      return postingsIn(JSON.parse(block));
    } catch {
      return []; // one broken block does not spoil the others
    }
  });
  return found.length === 1 ? found[0] : undefined;
}

const named = (value: unknown, key: "name" | "value"): unknown =>
  isNode(value) ? value[key] : value;

/** Only text or a number: converting anything else from a stranger's page can throw. */
const plain = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? value : undefined;

/**
 * What the posting says, except its description, which each reader turns into text itself.
 * `datePosted` is not a deadline and is ignored.
 */
export function postingFields(posting: PostingNode, timeZone: string): BacklogCandidate {
  const openings = Number(plain(posting.totalJobOpenings));
  const identifier = [posting.identifier].flat()[0];
  return {
    title: line(posting.title, CLIP_LIMITS.title),
    organization: line(
      named([posting.hiringOrganization].flat()[0], "name"),
      CLIP_LIMITS.organization,
    ),
    reference: line(String(plain(named(identifier, "value")) ?? ""), CLIP_LIMITS.reference),
    work_model: [posting.jobLocationType].flat().includes("TELECOMMUTE") ? "remote" : undefined,
    vacancies:
      Number.isInteger(openings) && openings > 0 && openings <= CLIP_LIMITS.vacancies
        ? openings
        : undefined,
    ...isoDeadline(posting.validThrough, timeZone),
  };
}
