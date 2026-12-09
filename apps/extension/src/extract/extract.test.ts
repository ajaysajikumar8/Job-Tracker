// @vitest-environment happy-dom
import { backlogCandidateSchema } from "@jat/shared/clip";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { describe, expect, it } from "vitest";
import { extract } from "./extract";
import governmentNotice from "./fixtures/government-notice.html?raw";
import jobBoard from "./fixtures/job-board.html?raw";
import linkedin from "./fixtures/linkedin-search.html?raw";
import listing from "./fixtures/listing.html?raw";
import naukri from "./fixtures/naukri-job.html?raw";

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

const happy = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;

/** Reads a page as if it were open at `url`. */
function readAt(url: string, html: string) {
  happy.setURL(url);
  try {
    return read(html);
  } finally {
    happy.setURL("about:blank");
  }
}

describe("a LinkedIn job page", () => {
  const read_ = (html: string) =>
    readAt("https://www.linkedin.com/jobs/search-results/?currentJobId=1", html);

  it("takes the title, the company and only the description, not the whole page", () => {
    const candidate = read_(linkedin);
    expect(candidate.title).toBe("Software Engineer – Full Stack @Kochi");
    expect(candidate.organization).toBe("Example Labs");
    expect(candidate.sector_type).toBe("PRIVATE");
    expect(candidate.work_model).toBe("onsite");
    expect(candidate.description_text).toContain("Build APIs in TypeScript.");
    expect(candidate.description_text).toContain("Own services end to end");
    for (const other of ["About the job", "Determine your fit", "blurb", "Medical", "… more"]) {
      expect(candidate.description_text).not.toContain(other);
    }
    expect(candidate.deadline_on).toBeUndefined();
  });

  it("keeps the whole description when it holds an ellipsis and 'more' of its own", () => {
    const candidate = read_(linkedin.replace("Review code", "Learn … more about us"));
    expect(candidate.description_text).toContain("Learn … more about us");
    expect(candidate.description_text).toContain("Join a small team.");
    expect(candidate.description_text).not.toMatch(/… more$/);
  });

  it.each([
    ["Hybrid", "hybrid"],
    ["Remote", "remote"],
  ])("reads a %s chip", (label, model) => {
    expect(read_(linkedin.replace(">On-site<", `>${label}<`)).work_model).toBe(model);
  });

  it("does not take the work model from the job list or from the description", () => {
    const candidate = read_(
      linkedin.replace('<span class="makpill">On-site</span>', "").replace("Review code", "Remote"),
    );
    expect(candidate.work_model).toBeUndefined();
    expect(candidate.description_text).toContain("Remote");
  });

  it("falls back to the tab title for the company, and leaves the description out without its heading", () => {
    const candidate = read_(
      linkedin
        .replace('aria-label="Company, Example Labs."', "")
        .replace("About the job</h2>", "Overview</h2>"),
    );
    expect(candidate.organization).toBe("Example Labs");
    expect(candidate.description_text).toBeUndefined();
  });
});

describe("a Naukri job page", () => {
  const read_ = (html: string) => readAt("https://www.naukri.com/job-listings-example-1", html);

  it("takes the structured data, the header's work model and openings, and no deadline", () => {
    expect(read_(naukri)).toEqual({
      sector_type: "PRIVATE",
      title: "Fullstack Developer",
      organization: "Example Staffing",
      description_text: [
        "Build web applications.",
        "",
        "Role: Product Engineer",
        "Industry Type: IT Services & Consulting",
        "Education",
        "UG: B.Tech / B.E.",
        "",
        "Key Skills: Fullstack Development, Node.js, React.js",
      ].join("\n"),
      reference: "081226000001",
      work_model: "remote",
      vacancies: 2,
    });
  });

  it("keeps the structured description when the page has no job description section", () => {
    const candidate = read_(naukri.replace("styles_job-desc-container__x", "styles_other__x"));
    expect(candidate.description_text).toBe("Build web applications.");
  });

  it.each([
    ["Hybrid", "hybrid"],
    ["Work from office", "onsite"],
  ])("reads a %s label", (label, model) => {
    expect(read_(naukri.replace(">Remote<", `>${label}<`)).work_model).toBe(model);
  });

  it("leaves the work model empty when the header has no label, and ignores a label elsewhere", () => {
    const candidate = read_(
      naukri.replace('<span class="styles_jhc__wfhmode-link__x">Remote</span>', ""),
    );
    expect(candidate.work_model).toBeUndefined();
  });

  it("leaves the openings empty when they are not a plain number", () => {
    expect(read_(naukri.replace("<span>2</span>", "<span>100+</span>")).vacancies).toBeUndefined();
  });

  it("does not take a deadline from the text of the page either", () => {
    expect(
      read_(naukri.replace("Apply to this job", "Last date to apply: 05/03/2027")),
    ).not.toHaveProperty("deadline_on");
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
