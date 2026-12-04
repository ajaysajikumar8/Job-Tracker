// Deadlines as the app stores them: a calendar date and, when the source gives one, a local time.

export type Deadline = { deadline_on: string; deadline_time?: string };

const pad = (n: number) => String(n).padStart(2, "0");

function calendarDate(year: number, month: number, day: number): string | undefined {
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

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const DATE = [
  "\\d{4}-\\d{2}-\\d{2}",
  "\\d{1,2}[./-]\\d{1,2}[./-]\\d{4}",
  `\\d{1,2}(?:st|nd|rd|th)?[\\s-]+${MONTH}[\\s,-]+\\d{4}`,
  `${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}`,
].join("|");

// The label must be about applying, and the date must follow it directly, so that "last date for
// payment of fee" or an exam date is not taken for the deadline.
const LABEL = [
  "last date(?:\\s+(?:to|for|of)\\s+(?:apply(?:ing)?(?:\\s+online)?|(?:the\\s+)?(?:online\\s+)?(?:submission|receipt)\\s+of\\s+(?:online\\s+)?applications?(?:\\s+forms?)?|(?:online\\s+)?(?:applications?|registration)(?:\\s+online)?))?",
  "closing date(?:\\s+(?:for|of)\\s+applications?)?",
  "apply\\s+(?:online\\s+)?(?:by|before|on or before)",
  "applications?\\s+deadline",
].join("|");

const LABELLED = new RegExp(`(?:${LABEL})\\s*(?:is\\b)?\\s*[:\\-–—|]*\\s*(${DATE})`, "gi");

/** One written date. Numbers alone are read day first, as Indian notices write them. */
function writtenDate(text: string): string | undefined {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return calendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numbers = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text);
  if (numbers) return calendarDate(Number(numbers[3]), Number(numbers[2]), Number(numbers[1]));
  const day = /^(\d{1,2})/.exec(text)?.[1] ?? /[a-z.]+\s+(\d{1,2})/i.exec(text)?.[1];
  const month = MONTHS.indexOf(
    /[a-z]{3}/i.exec(text.replace(/\d+(st|nd|rd|th)/i, ""))?.[0]?.toLowerCase() ?? "",
  );
  const year = /(\d{4})$/.exec(text)?.[1];
  return day && month >= 0 && year ? calendarDate(Number(year), month + 1, Number(day)) : undefined;
}

/** The deadline a notice states in words. Undefined when it states none, or more than one. */
export function textDeadline(text: string): Deadline | undefined {
  const found = new Set<string>();
  for (const match of text.matchAll(LABELLED)) {
    const on = writtenDate(match[1] as string);
    if (on) found.add(on);
  }
  const [only] = found;
  return found.size === 1 && only ? { deadline_on: only } : undefined;
}
