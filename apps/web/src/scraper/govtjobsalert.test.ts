import { describe, expect, it } from "vitest";
import { candidateOf, type GovtJobsAlertPost, lastDate, readPosts } from "./govtjobsalert";

// Invented notices (ADR 0013).

const post = (
  meta: Partial<GovtJobsAlertPost["meta"]> = {},
  title?: string,
): GovtJobsAlertPost => ({
  link: "https://govtjobsalert.in/nwb-clerk/",
  title: { rendered: title ?? "Northvale Water Board Recruitment 2027 &#8211; 1,200 Posts" },
  modified: "2027-03-09T10:00:00",
  meta: {
    post_type: "Job Post",
    short_title: "Water Board Clerk &amp; More",
    vacancy: "1,200",
    last_date: "05/04/2027",
    government: "State",
    state_name: ["Kerala"],
    qualification_specialization: ["Graduate Jobs", "10th Pass Jobs"],
    ...meta,
  },
});

describe("GovtJobsAlert", () => {
  it("makes a government item from a post's fields", () => {
    expect(candidateOf(post())).toEqual({
      sector_type: "GOVERNMENT",
      organization: "Northvale Water Board",
      title: "Water Board Clerk & More",
      vacancies: 1200,
      deadline_on: "2027-04-05",
      description_text:
        "Northvale Water Board Recruitment 2027 – 1,200 Posts\nState government.\nState: Kerala.\nQualification: Graduate, 10th Pass.",
    });
  });

  it("leaves out what the post does not say", () => {
    const item = candidateOf(
      post({ short_title: "", vacancy: "Various", last_date: "" }, "NWB State Exam 2027"),
    );
    expect(item).toMatchObject({ title: "NWB State Exam 2027", organization: undefined });
    expect(item).not.toHaveProperty("vacancies");
    expect(item).not.toHaveProperty("deadline_on");
    expect(lastDate(post({ last_date: "31/02/2027" }))).toBeUndefined();
  });

  it("counts unreadable entries and rejects a reply that is not a list", () => {
    const other = { ...post(), link: "https://example.com/x" };
    expect(readPosts(JSON.stringify([post(), other, {}]))).toMatchObject({
      posts: [post()],
      invalid: 2,
    });
    expect(() => readPosts('{"code":"rest_no_route"}')).toThrow("may have changed");
  });
});
