// Dates are plain `YYYY-MM-DD` strings and are never turned into `Date` objects, so the verdict
// cannot depend on the machine's timezone (ADR 0010, "Age calculation").

export type PlainDate = { year: number; month: number; day: number };

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function formatDate({ year, month, day }: PlainDate): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${String(year).padStart(4, "0")}-${two(month)}-${two(day)}`;
}

/** The calendar day after `date`. */
export function nextDay({ year, month, day }: PlainDate): PlainDate {
  if (day < daysInMonth(year, month)) return { year, month, day: day + 1 };
  return month === 12 ? { year: year + 1, month: 1, day: 1 } : { year, month: month + 1, day: 1 };
}

/** Throws on anything that is not a real calendar date: a bad date must never read as a pass. */
export function parseDate(value: string): PlainDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new RangeError("Expected a date as YYYY-MM-DD");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError("Not a real calendar date");
  }
  return { year, month, day };
}

/** True when the person was born on 29 February. */
export function isLeapDayBirth(dob: PlainDate): boolean {
  return dob.month === 2 && dob.day === 29;
}

/**
 * Completed years on `asOn`. A 29 February birthday falls on 1 March in non-leap years. Negative
 * when the person was born after `asOn`.
 */
export function completedYears(dob: string, asOn: string): number {
  const birth = parseDate(dob);
  const cutoff = parseDate(asOn);
  const onLeapDayShift = isLeapDayBirth(birth) && !isLeapYear(cutoff.year);
  const birthdayMonth = onLeapDayShift ? 3 : birth.month;
  const birthdayDay = onLeapDayShift ? 1 : birth.day;
  const birthdayReached =
    cutoff.month > birthdayMonth || (cutoff.month === birthdayMonth && cutoff.day >= birthdayDay);
  return cutoff.year - birth.year - (birthdayReached ? 0 : 1);
}

/** True when the 1 March rule changes the age: a 29 February birthday, cutoff on 28 February of a non-leap year. */
export function leapDayRuleApplies(dob: string, asOn: string): boolean {
  const cutoff = parseDate(asOn);
  return (
    isLeapDayBirth(parseDate(dob)) &&
    !isLeapYear(cutoff.year) &&
    cutoff.month === 2 &&
    cutoff.day === 28
  );
}
