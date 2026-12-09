import { describe, expect, it } from "vitest";
import { candidateOf, jobPage, listUrl, readPage } from "./technopark";

// Invented jobs (ADR 0013): the shape of the real reply, none of its text.
const job = (extra: Record<string, unknown> = {}) => ({
  id: 101,
  job_title: "Java Developer",
  company: { id: 1, company: "Example Soft Pvt Ltd", logo: "/x.png" },
  closing_date: "2027-03-20",
  is_walk_in: 0,
  walk_in_start_date: null,
  contact_email: "never-kept@example.invalid",
  ...extra,
});
const page = (jobs: unknown[], current = 1, last = 1) =>
  JSON.stringify({ current_page: current, last_page: last, data: jobs, total: jobs.length });

describe("addresses", () => {
  it("asks for the whole list a page at a time, as the page does, and keeps a job's own page", () => {
    expect(listUrl(3)).toBe("https://technopark.in/api/paginated-jobs?page=3&search=&type=");
    expect(jobPage(101)).toBe("https://technopark.in/job-details/101");
  });
});

describe("readPage", () => {
  it("reads the jobs, the place in the list and the entries that cannot be read", () => {
    const read = readPage(page([job(), { id: "x" }, job({ id: 102, company: null })], 2, 5));
    expect(read.jobs.map((one) => one.id)).toEqual([101, 102]);
    expect(read).toMatchObject({ invalid: 1, currentPage: 2, lastPage: 5 });
  });

  it("refuses a reply that is not a job list, saying the site may have changed", () => {
    for (const body of [
      "<html>login</html>",
      "[]",
      '{"data":[]}',
      '{"current_page":1,"last_page":1}',
    ]) {
      expect(() => readPage(body)).toThrow(/may have changed/);
    }
  });
});

describe("candidateOf", () => {
  it("makes an on-site private candidate that keeps no contact detail", () => {
    const [read] = readPage(page([job()])).jobs;
    const candidate = candidateOf(read as never);
    expect(candidate).toEqual({
      sector_type: "PRIVATE",
      organization: "Example Soft Pvt Ltd",
      title: "Java Developer",
      work_model: "onsite",
      deadline_on: "2027-03-20",
      description_text: "Based at Technopark, Thiruvananthapuram.",
    });
    expect(JSON.stringify(candidate)).not.toContain("example.invalid");
  });

  it("puts a walk-in drive's day and hours in the description, where the Backlog shows it", () => {
    const walkIn = job({
      is_walk_in: 1,
      walk_in_start_date: "2027-03-19",
      walk_in_start_time: "10:00:00",
      walk_in_end_time: "13:00:00",
    });
    const [read] = readPage(page([walkIn])).jobs;
    const candidate = candidateOf(read as never);
    expect(candidate.description_text).toBe(
      "Walk-in drive on 2027-03-19, 10:00 to 13:00. Based at Technopark, Thiruvananthapuram.",
    );
    expect(candidate).not.toHaveProperty("other_dates");
  });

  it("copes with a job that has no company or closing date", () => {
    const [read] = readPage(page([job({ company: null, closing_date: null })])).jobs;
    const candidate = candidateOf(read as never);
    expect(candidate.organization).toBeUndefined();
    expect(candidate).not.toHaveProperty("deadline_on");
  });
});
