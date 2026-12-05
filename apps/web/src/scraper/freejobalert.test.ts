import { describe, expect, it } from "vitest";
import { openingTitle, readArticle, readSitemap } from "./freejobalert";

// Invented text in the shape of the site's pages (ADR 0013).

const entry = (loc: string, title: string, date = "2027-03-01T10:30:00+05:30") => `
  <url>
    <loc>${loc}</loc>
    <news:news>
      <news:publication><news:name>Example</news:name></news:publication>
      <news:publication_date>${date}</news:publication_date>
      <news:title>${title}</news:title>
    </news:news>
  </url>`;

const sitemap = (...entries: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="x" xmlns:news="y">${entries.join("")}</urlset>`;

const ARTICLE = "https://www.freejobalert.com/articles/northvale-clerk-1";

describe("readSitemap", () => {
  it("reads each article's address, title and date", () => {
    expect(
      readSitemap(sitemap(entry(ARTICLE, "Water &amp; Power Clerk &#8211; Apply Online"))),
    ).toEqual([
      {
        url: ARTICLE,
        title: "Water & Power Clerk – Apply Online",
        publishedAt: Date.parse("2027-03-01T05:00:00Z"),
      },
    ]);
  });

  it("cuts a headline to a short line", () => {
    const long = `Clerk${" - apply ".repeat(100_000)}\n end`;
    const [found] = readSitemap(sitemap(entry(ARTICLE, long)));
    expect(found?.title.length).toBeLessThanOrEqual(300);
    expect(openingTitle(found?.title as string)).toContain("Clerk");
  });

  it("leaves out anything that is not an article on the site", () => {
    const others = [
      "http://www.freejobalert.com/articles/a",
      "https://www.freejobalert.com.example.org/articles/a",
      "https://user@www.freejobalert.com/articles/a",
      "https://www.freejobalert.com:8443/articles/a",
      "https://www.freejobalert.com/api/a",
      "https://www.freejobalert.com/articles/../api/a",
      "http://127.0.0.1/articles/a",
      "not an address",
    ];
    expect(readSitemap(sitemap(...others.map((url) => entry(url, "Clerk"))))).toEqual([]);
  });

  it("refuses a DTD and a file that is not a sitemap", () => {
    const bomb = '<?xml version="1.0"?><!DOCTYPE urlset [<!ENTITY a "b">]><urlset></urlset>';
    expect(() => readSitemap(bomb)).toThrow("DTD");
    expect(() => readSitemap("<html><body>Busy</body></html>")).toThrow("not a sitemap");
  });
});

describe("openingTitle", () => {
  it.each([
    ["Northvale Clerk Recruitment 2027 – Apply Online", "Northvale Clerk Recruitment 2027"],
    [
      "Northvale Clerk Recruitment 2027 - Apply Online for 110 Posts",
      "Northvale Clerk Recruitment 2027",
    ],
    ["NWB Recruitment 2027 – Walkin", "NWB Recruitment 2027"],
    ["NWB Recruitment 2027 – Walk-in for 1 Vacancy", "NWB Recruitment 2027"],
    [
      "NWB Recruitment 2027 – Walkin for 5 Pharmacist, Nurse Posts",
      "NWB Recruitment 2027 – 5 Pharmacist, Nurse Posts",
    ],
    [
      "Northvale Sports Quota 2027 – Apply for 13 Tax Assistant Posts",
      "Northvale Sports Quota 2027 – 13 Tax Assistant Posts",
    ],
    [
      "NPSC Junior Engineer - Grade II Recruitment 2027 – Apply Offline",
      "NPSC Junior Engineer - Grade II Recruitment 2027",
    ],
  ])("cleans %s", (title, expected) => expect(openingTitle(title)).toBe(expected));

  it.each([
    "NPSC Clerk Answer Key 2027 Out - Download PDF",
    "NPSC Clerk Result 2027 – Check Merit List",
    "How to apply online for a clerk post",
  ])("passes over %s", (title) => expect(openingTitle(title)).toBeNull());
});

const posting = {
  "@context": "https://schema.org",
  "@type": "JobPosting",
  title: "NWB Pharmacist Recruitment 2027 – Apply Online for 3 Posts",
  hiringOrganization: { "@type": "Organization", name: "Northvale Water &amp; Power Board" },
  identifier: { "@type": "PropertyValue", name: "Example", value: "SITE-1001" },
  validThrough: "2027-03-31T23:59:59+05:30",
  datePosted: "2027-03-01T10:00:00+05:30",
  description: "The whole of a long article.",
};

const page = (...blocks: unknown[]) => `<!DOCTYPE html><html><head>
  <meta name="description" content="Not this one">
  <meta property="og:description" content="Northvale Water and Power Board (NWB) has 3 posts &gt; apply by 31 March. It&#039;s open." />
  <script>var x = "<script>";</script>
  ${blocks.map((block) => `<script type="application/ld+json">${JSON.stringify(block)}</script>`).join("\n")}
  </head><body></body></html>`;

describe("readArticle", () => {
  it("takes the fields from the posting and the description from the page's summary", () => {
    expect(readArticle(page({ "@type": "BreadcrumbList" }, posting))).toEqual({
      title: "Pharmacist",
      organization: "Northvale Water & Power Board",
      deadline_on: "2027-03-31",
      description_text:
        "Northvale Water and Power Board (NWB) has 3 posts > apply by 31 March. It's open.",
      vacancies: undefined,
      work_model: undefined,
    });
  });

  it.each([
    ["Northvale Water & Power Board Clerk Recruitment 2027 – Apply Online", "Clerk"],
    ["NWB Recruitment 2027 – Walkin for 5 Nurse, Clerk Posts", "5 Nurse, Clerk Posts"],
    ["NPSC SI Recruitment 2027 Notification Out for 16 Posts - Apply Online", "NPSC SI"],
    ["Clerk Notification 2027 Out for 6 Posts - Apply Online", "Clerk"],
    ["Eastmere Clerk Recruitment 2027 – Apply Online", "Eastmere Clerk"],
    // Only the employer's name would be left.
    ["NWB Recruitment 2027 – Apply Online", "NWB Recruitment 2027"],
    ["Northvale Water Recruitment 2027 – Apply Online", "Northvale Water Recruitment 2027"],
  ])("names the post in %s", (title, expected) => {
    expect(readArticle(page({ ...posting, title }))?.title).toBe(expected);
  });

  it("keeps an opening that gives no last date", () => {
    const { validThrough, ...open } = posting;
    expect(readArticle(page(open))).not.toHaveProperty("deadline_on");
  });

  it("leaves out a number or reference that is neither text nor a number", () => {
    // JSON can name these keys, and converting such an object throws.
    const odd = { toString: 1, valueOf: 1 };
    const read = readArticle(
      page({ ...posting, totalJobOpenings: odd, identifier: { value: odd } }),
    );
    expect(read).toMatchObject({ title: "Pharmacist", vacancies: undefined });
  });

  it("gives nothing for a page without exactly one posting", () => {
    expect(readArticle(page({ "@type": "NewsArticle" }))).toBeNull();
    expect(readArticle(page(posting, posting))).toBeNull();
    expect(readArticle("<html></html>")).toBeNull();
  });

  it("is not stalled by a page of unfinished tags", () => {
    const bad = `${"<script ".repeat(100_000)}${'<meta content="'.repeat(100_000)}`;
    expect(readArticle(bad)).toBeNull();
  });
});
