import { describe, expect, it } from "vitest";
import {
  hashCandidate,
  hostOf,
  movedFields,
  normalizeSourceUrl,
  safeHref,
  sameSource,
  trimCandidate,
} from "./intake";

describe("normalizeSourceUrl", () => {
  it("makes the same page the same address", () => {
    const forms = [
      "https://Jobs.Example.test/post/12/",
      "https://jobs.example.test/post/12#apply",
      "https://jobs.example.test/post/12?utm_source=mail&fbclid=abc",
      "  https://jobs.example.test:443/post/12  ",
    ];
    for (const form of forms)
      expect(normalizeSourceUrl(form)).toBe("https://jobs.example.test/post/12");
  });

  it("keeps the parameters that identify the page, in a fixed order", () => {
    expect(normalizeSourceUrl("https://x.test/view?id=7&lang=en")).toBe(
      normalizeSourceUrl("https://x.test/view?lang=en&id=7"),
    );
    expect(normalizeSourceUrl("https://x.test/view?id=7")).not.toBe(
      normalizeSourceUrl("https://x.test/view?id=8"),
    );
  });

  it("keeps a fragment that is a route, so two jobs stay two", () => {
    expect(normalizeSourceUrl("https://x.test/#/job/1/")).toBe("https://x.test/#/job/1");
    expect(normalizeSourceUrl("https://x.test/#!job/2")).toBe("https://x.test/#!job/2");
    for (const empty of ["#", "#/", "#!", "#!/", "#top"])
      expect(normalizeSourceUrl(`https://x.test/a${empty}`)).toBe("https://x.test/a");
  });

  it("leaves the encoding of the query alone", () => {
    for (const url of [
      "https://x.test/index.php?/jobs/123",
      "https://x.test/view?abc123",
      "https://x.test/view?q=a%20b+c&r=%2F",
    ])
      expect(normalizeSourceUrl(url)).toBe(url);
    expect(normalizeSourceUrl("https://x.test/v?b=2&&utm%5Fsource=m&a=1")).toBe(
      "https://x.test/v?a=1&b=2",
    );
  });

  it("refuses an address that is too long once encoded", () => {
    expect(normalizeSourceUrl(`https://x.test/${"न".repeat(300)}`)).toBeNull();
  });

  it("drops credentials and keeps the root as a slash", () => {
    expect(normalizeSourceUrl("https://user:pw@x.test")).toBe("https://x.test/");
  });

  it("refuses anything that is not a web address", () => {
    for (const bad of [
      "",
      "not a url",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "ftp://x.test/a",
    ])
      expect(normalizeSourceUrl(bad)).toBeNull();
    expect(normalizeSourceUrl(`https://x.test/${"a".repeat(2000)}`)).toBeNull();
  });
});

describe("trimCandidate", () => {
  it("trims text and treats blank as missing", () => {
    expect(trimCandidate({ title: "  Clerk ", organization: "   ", vacancies: 0 })).toEqual({
      title: "Clerk",
      vacancies: 0,
    });
  });
});

describe("hashCandidate", () => {
  const base = { organization: "Org", title: "Clerk", deadline_on: "2027-03-15" };

  it("is the same for the same notification, whatever the spacing", () => {
    expect(hashCandidate(base)).toBe(hashCandidate({ ...base, title: "Clerk  " }));
    expect(hashCandidate({ ...base, description_text: "a  b\n c" })).toBe(
      hashCandidate({ ...base, description_text: "a b c" }),
    );
  });

  it("changes when any field a person would notice changes", () => {
    const hash = hashCandidate(base);
    expect(hashCandidate({ ...base, deadline_on: "2027-04-15" })).not.toBe(hash);
    expect(hashCandidate({ ...base, title: "Senior Clerk" })).not.toBe(hash);
    expect(hashCandidate({ ...base, vacancies: 10 })).not.toBe(hash);
    expect(hashCandidate({ ...base, description_text: "new" })).not.toBe(hash);
  });

  it("carries a version, and covers the reference and the other dates", () => {
    const hash = hashCandidate(base);
    expect(hash).toMatch(/^v2:[0-9a-f]{64}:[0-9a-f]{16}::$/);
    expect(hashCandidate({ ...base, reference: "Advt. 12/2027" })).not.toBe(hash);
    const dates = [{ label: "Exam", on: "2027-06-01" }];
    expect(hashCandidate({ ...base, other_dates: dates })).not.toBe(hash);
    expect(hashCandidate({ ...base, other_dates: [{ label: "Exam", on: "2027-06-02" }] })).not.toBe(
      hashCandidate({ ...base, other_dates: dates }),
    );
  });

  it("does not mix up an empty field with a field that holds the next one's value", () => {
    expect(hashCandidate({ title: "A" })).not.toBe(hashCandidate({ organization: "A" }));
  });
});

describe("comparing two hashes", () => {
  const base = { title: "Clerk", deadline_on: "2027-03-15", deadline_time: "17:00", vacancies: 5 };
  const hash = hashCandidate(base);
  const v1 = `v1:${hash.split(":")[1]}`;

  it("knows the same source across versions", () => {
    expect(sameSource(v1, hash)).toBe(true);
    expect(sameSource(v1, hashCandidate({ ...base, vacancies: 6 }))).toBe(false);
  });

  it("names only the corrigendum fields the source changed", () => {
    expect(movedFields({ ...base, title: "Other" }, hash)).toEqual([]);
    expect(movedFields({ ...base, vacancies: 6 }, hash)).toEqual(["vacancies"]);
    expect(movedFields(base, v1)).toEqual(["deadline_on", "deadline_time", "vacancies"]);
  });

  it("remembers a field the source left out, but not a time once the date moved", () => {
    const without = hashCandidate({ title: "Clerk" }, hash);
    expect(movedFields(base, without)).toEqual([]);
    const moved = hashCandidate({ title: "Clerk", deadline_on: "2027-04-30" }, hash);
    expect(movedFields({ ...base, deadline_on: "2027-04-30" }, moved)).toEqual(["deadline_time"]);
  });
});

describe("safeHref and hostOf", () => {
  it("links only web addresses", () => {
    expect(safeHref("https://x.test/a")).toBe("https://x.test/a");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
  });

  it("names the site, without www", () => {
    expect(hostOf("https://www.jobs.example.test/a?b=1")).toBe("jobs.example.test");
    expect(hostOf("not a url")).toBe("not a url");
  });
});
