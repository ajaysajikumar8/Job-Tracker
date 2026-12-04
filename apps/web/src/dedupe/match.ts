import { normalizeSourceUrl } from "../jobs/intake";
import { daysUntil } from "../jobs/table";

// Which Backlog items look like a job already waiting or already tracked (P2-M2). Pure and without
// AI (decision D6). It compares the rows it is given; choosing them is the caller's job.

export type MatchRow = {
  id: string;
  kind: "backlog" | "posting";
  organization: string | null;
  title: string | null;
  deadlineOn: string | null;
  sourceUrl: string | null;
};

export type DuplicatePair = {
  /** Always a Backlog item: duplicates among tracked jobs are out of scope. */
  a: string;
  b: string;
  level: "likely" | "possible";
  reason: string;
};

const ORGANIZATION_THRESHOLD = 0.8;
const TITLE_THRESHOLD = 0.75;
/** How alike the words that two organisation names do not share must be, to be one name misspelt. */
const SPELLING_THRESHOLD = 0.75;
/** Last dates further apart than this belong to different recruitment cycles. */
const SAME_CYCLE_DAYS = 30;

const IGNORED_WORDS = new Set(["pvt", "private", "ltd", "limited", "the", "of"]);
const LEVEL_ALIASES: Partial<Record<string, string>> = {
  jr: "junior",
  sr: "senior",
  asst: "assistant",
  dy: "deputy",
};
const LEVEL_WORDS = new Set(
  "junior senior assistant deputy associate additional joint chief principal head lead trainee apprentice intern".split(
    " ",
  ),
);
const ROMAN_NUMERAL = /^(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/;
const GRADED = new Set(["grade", "group", "class", "scale", "level"]);

/** Lower-case words without punctuation. Marks are kept: Indic vowel signs are part of a word. */
const words = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word !== "" && !IGNORED_WORDS.has(word));

type Text = { words: Set<string>; bigrams: Map<string, number>; size: number };

function prepareText(list: string[]): Text {
  const bigrams = new Map<string, number>();
  let size = 0;
  for (const word of list) {
    const letters = [...word];
    const count = Math.max(letters.length - 1, 1);
    for (let i = 0; i < count; i++) {
      const pair = letters.slice(i, i + 2).join("");
      bigrams.set(pair, (bigrams.get(pair) ?? 0) + 1);
      size++;
    }
  }
  return { words: new Set(list), bigrams, size };
}

/** The higher of the Dice coefficient over letter pairs and over whole words; 0 for empty text. */
function similarity(a: Text, b: Text) {
  if (a.size === 0 || b.size === 0) return 0;
  let pairs = 0;
  for (const [pair, count] of a.bigrams) pairs += Math.min(count, b.bigrams.get(pair) ?? 0);
  let shared = 0;
  for (const word of a.words) if (b.words.has(word)) shared++;
  return Math.max((2 * pairs) / (a.size + b.size), (2 * shared) / (a.words.size + b.words.size));
}

/** What tells two openings apart however alike the rest of their titles is. */
function titleMarks(title: string) {
  const all = words(title).map((word) => LEVEL_ALIASES[word] ?? word);
  const levels = all.filter(
    (word, i) =>
      LEVEL_WORDS.has(word) ||
      ROMAN_NUMERAL.test(word) ||
      (word.length === 1 && GRADED.has(all[i - 1] ?? "")),
  );
  const bracketed = [...title.matchAll(/[([{]([^)\]}]*)[)\]}]/g)].flatMap((m) =>
    words(m[1] as string),
  );
  return {
    levels: new Set(levels),
    bracketed: new Set(bracketed),
    numbers: new Set(all.filter((word) => /\p{N}/u.test(word))),
  };
}

const within = (a: Set<string>, b: Set<string>) => [...a].every((value) => b.has(value));
/** Both name something, and neither says only part of what the other says. */
const conflict = (a: Set<string>, b: Set<string>) => !within(a, b) && !within(b, a);

/** A level word counts even on one side only; brackets and numbers only when they contradict. */
function toldApart(a: ReturnType<typeof titleMarks>, b: ReturnType<typeof titleMarks>) {
  return (
    !(within(a.levels, b.levels) && within(b.levels, a.levels)) ||
    conflict(a.bracketed, b.bracketed) ||
    conflict(a.numbers, b.numbers)
  );
}

function prepareName(organization: string) {
  const list = words(organization);
  return { key: list.join(" "), text: prepareText(list) };
}

const prepareDetails = ({ title, sourceUrl }: MatchRow) => ({
  title: prepareText(words(title ?? "")),
  marks: titleMarks(title ?? ""),
  address: sourceUrl === null ? null : normalizeSourceUrl(sourceUrl),
});

/**
 * Rows ready to compare. Many name the same organisation, and most are never compared, so a name is
 * read once and a title and address only when needed.
 */
function prepare(rows: MatchRow[]) {
  const names = new Map<string, ReturnType<typeof prepareName>>();
  return rows.map((row, index) => {
    const organization = row.organization ?? "";
    let name = names.get(organization);
    if (!name) {
      name = prepareName(organization);
      names.set(organization, name);
    }
    let details: ReturnType<typeof prepareDetails> | undefined;
    return {
      row,
      index,
      name,
      day: row.deadlineOn === null ? null : daysUntil(row.deadlineOn, "1970-01-01"),
      details: () => {
        details ??= prepareDetails(row);
        return details;
      },
    };
  });
}
type Prepared = ReturnType<typeof prepare>[number];

const alike = (score: number, what: string) =>
  score === 1 ? `same ${what}` : `${what} ${Math.floor(score * 100)}% alike`;

function compare(a: Prepared, b: Prepared, organization: number): DuplicatePair | undefined {
  const apart = a.day === null || b.day === null ? null : Math.abs(a.day - b.day);
  if (apart !== null && apart > SAME_CYCLE_DAYS) return undefined;
  const [mine, theirs] = [a.details(), b.details()];
  if (mine.address !== null && mine.address === theirs.address) return undefined;
  if (toldApart(mine.marks, theirs.marks)) return undefined;
  const title = similarity(mine.title, theirs.title);
  if (title < TITLE_THRESHOLD) return undefined;
  const dates =
    apart === null
      ? "a last date is missing"
      : apart === 0
        ? "same last date"
        : `last dates ${apart} ${apart === 1 ? "day" : "days"} apart`;
  return {
    a: a.row.id,
    b: b.row.id,
    level: apart === null || apart === 0 ? "likely" : "possible",
    reason: `${alike(organization, "organisation")}, ${alike(title, "title")}, ${dates}`,
  };
}

/**
 * Whether each name has words of its own that are not spellings of the other's. "Public Service
 * Commission" is most of many names, so the score alone cannot tell whose commission it is. Words on
 * one side only, such as a country added to a company, do not count.
 */
function namedApart(a: Text, b: Text) {
  const own = [...a.words].filter((word) => !b.words.has(word));
  const theirs = [...b.words].filter((word) => !a.words.has(word));
  if (own.length === 0 || theirs.length === 0) return false;
  const numbered = (list: string[]) => list.some((word) => /\p{N}/u.test(word));
  if (numbered(own) && numbered(theirs)) return true;
  return similarity(prepareText(own), prepareText(theirs)) < SPELLING_THRESHOLD;
}

/** Rows by organisation name, and for any name the ones close enough to it. */
function organizations(rows: Prepared[]) {
  const byName = new Map<string, Prepared[]>();
  const byWord = new Map<string, Set<string>>();
  for (const row of rows) {
    const { key, text } = row.name;
    const named = byName.get(key);
    if (named) named.push(row);
    else byName.set(key, [row]);
    for (const word of text.words) {
      const names = byWord.get(word);
      if (names) names.add(key);
      else byWord.set(word, new Set([key]));
    }
  }
  const known = new Map<string, { score: number; rows: Prepared[] }[]>();
  return ({ name }: Prepared) => {
    let close = known.get(name.key);
    if (!close) {
      const sharing = new Set([...name.text.words].flatMap((w) => [...(byWord.get(w) ?? [])]));
      close = [...sharing].flatMap((key) => {
        const group = byName.get(key) as Prepared[];
        const other = (group[0] as Prepared).name.text;
        // Asked first: it settles most names, and costs less than the score.
        if (namedApart(name.text, other)) return [];
        const score = similarity(name.text, other);
        return score < ORGANIZATION_THRESHOLD ? [] : [{ score, rows: group }];
      });
      known.set(name.key, close);
    }
    return close;
  };
}

/**
 * Every pair that involves a Backlog item and looks like one opening twice. Only rows that share a
 * word of the organisation are compared, so a row without an organisation is never flagged.
 */
export function findDuplicatePairs(rows: MatchRow[]): DuplicatePair[] {
  const prepared = prepare(rows);
  const closeTo = organizations(prepared);
  const pairs: DuplicatePair[] = [];
  for (const item of prepared) {
    if (item.row.kind !== "backlog") continue;
    for (const { score, rows: others } of closeTo(item)) {
      for (const other of others) {
        // Two Backlog items are paired once, from the earlier one.
        if (other.row.kind === "backlog" && other.index <= item.index) continue;
        const pair = compare(item, other, score);
        if (pair) pairs.push(pair);
      }
    }
  }
  return pairs;
}
