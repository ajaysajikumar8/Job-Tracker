import { describe, expect, it } from "vitest";
import { candidateOf, isJobPage, readJobs, searchUrl } from "./himalayas";

// Invented jobs (ADR 0013): the shape of the real reply, none of its text.
const job = (extra: Record<string, unknown> = {}) => ({
  title: "Frontend Engineer (React)",
  companyName: "Example Works",
  excerpt: "Build  screens\nfor   our product.",
  expiryDate: Date.parse("2027-04-01T12:00:00") / 1000,
  applicationLink:
    "https://himalayas.app/companies/example-works/jobs/frontend-engineer?utm_source=api",
  guid: "https://himalayas.app/companies/example-works/jobs/frontend-engineer",
  description: "<div>Long HTML that is never kept</div>",
  ...extra,
});

describe("searchUrl", () => {
  it("asks for the newest page for India, one keyword at a time", () => {
    expect(searchUrl("Software Engineer")).toBe(
      "https://himalayas.app/jobs/api/search?q=Software+Engineer&country=IN&sort=recent",
    );
    expect(searchUrl("C++&x=1")).not.toContain("&x=1");
  });
});

describe("readJobs", () => {
  it("reads the jobs and counts the entries that cannot be read", () => {
    const { jobs, invalid } = readJobs(
      JSON.stringify({ jobs: [job(), { title: 5 }, job({ guid: "b" })] }),
    );
    expect(jobs.map((one) => one.guid)).toEqual([job().guid, "b"]);
    expect(invalid).toBe(1);
  });

  it("reads an empty list", () => {
    expect(readJobs('{"jobs":[]}')).toEqual({ jobs: [], invalid: 0 });
  });

  it("refuses a reply that is not a job list, saying the site may have changed", () => {
    for (const body of ["<html>blocked</html>", "[]", '{"jobs":"none"}', "{}"]) {
      expect(() => readJobs(body)).toThrow(/may have changed/);
    }
  });
});

describe("isJobPage", () => {
  it("accepts only a job on Himalayas itself", () => {
    expect(isJobPage(job().applicationLink)).toBe(true);
    expect(isJobPage("http://himalayas.app/companies/a/jobs/b")).toBe(false);
    expect(isJobPage("https://himalayas.app.evil.example/companies/a/jobs/b")).toBe(false);
    expect(isJobPage("https://user@himalayas.app/companies/a/jobs/b")).toBe(false);
    expect(isJobPage("https://himalayas.app/apply")).toBe(false);
    expect(isJobPage("javascript:alert(1)")).toBe(false);
    expect(isJobPage("not an address")).toBe(false);
  });
});

describe("candidateOf", () => {
  it("makes a remote private-sector candidate from the short excerpt, never the description", () => {
    const candidate = candidateOf(readJobs(JSON.stringify({ jobs: [job()] })).jobs[0] as never);
    expect(candidate).toEqual({
      sector_type: "PRIVATE",
      organization: "Example Works",
      title: "Frontend Engineer (React)",
      work_model: "remote",
      deadline_on: "2027-04-01",
      description_text: "Build screens for our product.",
    });
  });

  it("reads a job whose excerpt or expiry is null, as one without them", () => {
    const { jobs, invalid } = readJobs(
      JSON.stringify({ jobs: [job({ excerpt: null, expiryDate: null })] }),
    );
    expect(invalid).toBe(0);
    const candidate = candidateOf(jobs[0] as never);
    expect(candidate).not.toHaveProperty("deadline_on");
    expect(candidate.description_text).toBeUndefined();
  });

  it("leaves the deadline out when the job has no expiry, and bounds the excerpt", () => {
    const { jobs } = readJobs(
      JSON.stringify({ jobs: [job({ expiryDate: undefined, excerpt: "x".repeat(5000) })] }),
    );
    const candidate = candidateOf(jobs[0] as never);
    expect(candidate).not.toHaveProperty("deadline_on");
    expect(candidate.description_text?.length).toBeLessThanOrEqual(600);
  });
});
