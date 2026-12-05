// @vitest-environment happy-dom
import { backlogCandidateSchema } from "@jat/shared/clip";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { describe, expect, it } from "vitest";
import { extract } from "./extract";
import governmentNotice from "./fixtures/government-notice.html?raw";
import jobBoard from "./fixtures/job-board.html?raw";
import listing from "./fixtures/listing.html?raw";

function read(html: string, timeZone = "Asia/Kolkata") {
  const page = new DOMParser().parseFromString(html, "text/html");
  document.head.innerHTML = page.head.innerHTML;
  document.body.innerHTML = page.body.innerHTML;
  const candidate = extract(document, timeZone);
  // Whatever is read must be something the app accepts.
  expect(backlogCandidateSchema.parse(candidate)).toEqual(candidate);
  return candidate;
}

const ld = (posting: object) =>
  `<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", ...posting })}</script>`;

describe("a government notice without structured data", () => {
  const candidate = read(governmentNotice);

  it("gets the title, the text and the application deadline, not the fee or exam dates", () => {
    expect(candidate.title).toBe("Recruitment of Junior Engineer (Civil), Advt. No. 12/2027");
    expect(candidate.deadline_on).toBe("2027-03-05");
    expect(candidate.description_text).toContain("invites online applications for 45 posts");
    expect(candidate.description_text).not.toContain("Contact");
  });

  it("leaves what it cannot be sure of: organisation, sector, vacancies, reference", () => {
    expect(Object.keys(candidate).sort()).toEqual(["deadline_on", "description_text", "title"]);
  });
});

describe("a job board with structured data", () => {
  it("reads the posting from the graph, past a broken block", () => {
    expect(read(jobBoard)).toEqual({
      title: "Backend Developer",
      organization: "Example Labs",
      description_text: "Build APIs.\nTypeScript\nSQL",
      reference: "EL-204",
      work_model: "remote",
      vacancies: 3,
      deadline_on: "2027-03-16",
      deadline_time: "10:29",
    });
  });

  it("shows the deadline in the reader's time zone", () => {
    expect(read(jobBoard, "America/New_York")).toMatchObject({
      deadline_on: "2027-03-16",
      deadline_time: "00:59",
    });
  });
});

describe("a page listing several jobs", () => {
  it("guesses neither a posting, an organisation nor a deadline", () => {
    const candidate = read(listing);
    expect(candidate.title).toBe("Open roles at Example Labs");
    expect(candidate.organization).toBeUndefined();
    expect(candidate.deadline_on).toBeUndefined();
  });
});

describe("a description of unfinished tags", () => {
  it("does not stall the reading", () => {
    const data = { "@type": "JobPosting", title: "Clerk", description: "<br ".repeat(60_000) };
    const doc = new DOMParser().parseFromString(
      `<script type="application/ld+json">${JSON.stringify(data)}</script>`,
      "text/html",
    );
    const started = performance.now();
    expect(extract(doc, "Asia/Kolkata").title).toBe("Clerk");
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("awkward structured data", () => {
  it("takes an organisation given as text and a description sent escaped", () => {
    const candidate = read(
      ld({
        title: "Clerk",
        hiringOrganization: "Example Office",
        description: "&lt;p&gt;Filing &amp;amp; records&lt;/p&gt;",
        validThrough: "2027-04-01",
        identifier: "A-1",
      }),
    );
    expect(candidate).toMatchObject({
      organization: "Example Office",
      description_text: "Filing & records",
      deadline_on: "2027-04-01",
      reference: "A-1",
    });
    expect(candidate.deadline_time).toBeUndefined();
  });

  it("cuts long fields to what the app accepts", () => {
    const candidate = read(
      ld({
        title: "t".repeat(900),
        hiringOrganization: "o".repeat(900),
        description: "d".repeat(80_000),
        identifier: "r".repeat(900),
        totalJobOpenings: 1e12,
      }),
    );
    expect(candidate.title).toHaveLength(CLIP_LIMITS.title);
    expect(candidate.organization).toHaveLength(CLIP_LIMITS.organization);
    expect(candidate.description_text).toHaveLength(CLIP_LIMITS.description);
    expect(candidate.reference).toHaveLength(CLIP_LIMITS.reference);
    expect(candidate.vacancies).toBeUndefined();
  });

  it("returns nothing for an empty page", () => {
    expect(read("<title></title>")).toEqual({});
  });
});
