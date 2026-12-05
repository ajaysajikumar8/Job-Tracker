import { calendarDate, type Deadline } from "@jat/shared/job-posting";

// Deadlines as the app stores them: a calendar date and, when the source gives one, a local time.

export { type Deadline, isoDeadline } from "@jat/shared/job-posting";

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
