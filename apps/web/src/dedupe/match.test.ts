import { describe, expect, it } from "vitest";
import { LABELLED_PAIRS, type LabelledPair } from "./labelled-pairs";
import { findDuplicatePairs, type MatchRow } from "./match";

const row = (over: Partial<MatchRow> & Pick<MatchRow, "id">): MatchRow => ({
  kind: "backlog",
  organization: "Northvale Water Board",
  title: "Pump Operator",
  deadlineOn: "2027-03-15",
  sourceUrl: `https://jobs.example.test/${over.id}`,
  ...over,
});

function match({ a, b }: LabelledPair) {
  const of = (id: string, [organization, title, deadlineOn]: LabelledPair["a"]) =>
    row({ id, organization, title, deadlineOn });
  return findDuplicatePairs([of("a", a), { ...of("b", b), kind: "posting" }])[0];
}

describe("accuracy on the labelled pairs", () => {
  const results = LABELLED_PAIRS.map((pair) => ({ ...pair, found: match(pair) }));
  const flagged = results.filter((r) => r.found);
  const right = flagged.filter((r) => r.duplicate);
  const duplicates = results.filter((r) => r.duplicate);

  it("meets the targets: precision 90% and recall 80%", () => {
    expect(results.length).toBeGreaterThanOrEqual(30);
    expect(right.length / flagged.length).toBeGreaterThanOrEqual(0.9);
    expect(right.length / duplicates.length).toBeGreaterThanOrEqual(0.8);
  });

  // Written down so that a change in behaviour is seen, not only a fall below the targets.
  it("gets exactly these wrong", () => {
    const wrong = results.filter((r) => r.duplicate !== Boolean(r.found)).map((r) => r.note);
    expect(wrong).toEqual([
      // Missed.
      "advertising words in the title",
      "organisation as initials",
      "organisation not read",
      // Flagged, though they differ.
      "discipline in a long title",
    ]);
  });
});

describe("which rows are paired", () => {
  it("pairs Backlog items with each other once, and never two tracked jobs", () => {
    expect(findDuplicatePairs([row({ id: "1" }), row({ id: "2" })])).toMatchObject([
      { a: "1", b: "2", level: "likely" },
    ]);
    expect(
      findDuplicatePairs([row({ id: "1", kind: "posting" }), row({ id: "2", kind: "posting" })]),
    ).toEqual([]);
  });

  it("puts the Backlog item first, wherever the tracked job comes", () => {
    const pairs = findDuplicatePairs([row({ id: "job", kind: "posting" }), row({ id: "item" })]);
    expect(pairs).toMatchObject([{ a: "item", b: "job" }]);
  });

  it("never pairs two rows with one address, however it is written", () => {
    const url = "https://jobs.example.test/9";
    expect(
      findDuplicatePairs([
        row({ id: "1", sourceUrl: url }),
        row({ id: "2", kind: "posting", sourceUrl: `${url}/?utm_source=x` }),
      ]),
    ).toEqual([]);
    expect(
      findDuplicatePairs([
        row({ id: "1", sourceUrl: null }),
        row({ id: "2", kind: "posting", sourceUrl: null }),
      ]),
    ).toHaveLength(1);
  });

  it("does not match text that is only punctuation", () => {
    expect(
      findDuplicatePairs([row({ id: "1", title: "--" }), row({ id: "2", title: "--" })]),
    ).toEqual([]);
  });

  it("says why", () => {
    const pairs = findDuplicatePairs([
      row({ id: "1" }),
      row({ id: "2", title: "Pump Operator Recruitment", deadlineOn: "2027-03-16" }),
    ]);
    expect(pairs).toMatchObject([
      { level: "possible", reason: "same organisation, title 80% alike, last dates 1 day apart" },
    ]);
  });
});

describe("speed", () => {
  it("compares 200 items with 10,000 jobs in under a second, all sharing a word", () => {
    const roles = ["Clerk", "Engineer", "Officer", "Nurse", "Driver", "Analyst", "Inspector"];
    const make = (i: number, kind: MatchRow["kind"]) =>
      row({
        id: `${kind}-${i}`,
        kind,
        organization: `District ${(i * 7) % 500} Service Commission`,
        title: `${roles[i % roles.length]} ${roles[(i * 3) % roles.length]}`,
        deadlineOn: i % 4 === 0 ? null : `2027-0${(i % 9) + 1}-15`,
      });
    const rows = [
      ...Array.from({ length: 200 }, (_, i) => make(i, "backlog")),
      ...Array.from({ length: 10_000 }, (_, i) => make(i, "posting")),
    ];
    const time = () => {
      const started = performance.now();
      findDuplicatePairs(rows);
      return performance.now() - started;
    };
    // The best of three after a warm-up: other test files share the machine.
    time();
    expect(Math.min(time(), time(), time())).toBeLessThan(1000);
  });
});
