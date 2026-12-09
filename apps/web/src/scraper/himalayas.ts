import type { BacklogCandidate } from "@jat/shared/clip";
import { line } from "@jat/shared/job-posting";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { z } from "zod";
import { localDate } from "../jobs/table";

// Reading Himalayas' public jobs API (ADR 0018). Pure: fetching is the caller's job. Its terms ask
// for a visible link to the job and for the supplied `applicationLink` on every Apply, so that
// address is the one kept. Only the short `excerpt` is kept, never the HTML `description`.

const HOST = "himalayas.app";
export const ORIGIN = `https://${HOST}`;
const SUMMARY_LENGTH = 600;

/**
 * One page, the 20 newest, for one keyword. A second page is not asked for: robots.txt disallows
 * `page=`. `country=IN` also brings worldwide jobs, and is this app's own assumption (ADR 0018).
 */
export const searchUrl = (keyword: string) =>
  `${ORIGIN}/jobs/api/search?${new URLSearchParams({ q: keyword, country: "IN", sort: "recent" })}`;

const jobSchema = z.object({
  title: z.string(),
  companyName: z.string(),
  excerpt: z.string().nullish(),
  /** Unix seconds: the latest the job stays listed. */
  expiryDate: z.number().nullish(),
  applicationLink: z.string(),
  guid: z.string(),
});
export type HimalayasJob = z.infer<typeof jobSchema>;

/** A job's page on Himalayas. The text is a third party's, and it ends up in a link. */
export function isJobPage(address: string) {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return (
    url.protocol === "https:" &&
    url.host === HOST &&
    !url.username &&
    !url.password &&
    url.pathname.startsWith("/companies/")
  );
}

/** The jobs in a reply, and how many entries could not be read. Throws when it is not a job list. */
export function readJobs(body: string): { jobs: HimalayasJob[]; invalid: number } {
  let entries: unknown[];
  try {
    entries = z.object({ jobs: z.array(z.unknown()) }).parse(JSON.parse(body)).jobs;
  } catch {
    throw new Error("The reply is not a list of jobs. The site may have changed.");
  }
  const read = entries.map((entry) => jobSchema.safeParse(entry));
  return {
    jobs: read.flatMap((one) => (one.success ? [one.data] : [])),
    invalid: read.filter((one) => !one.success).length,
  };
}

export function candidateOf(job: HimalayasJob): BacklogCandidate {
  return {
    sector_type: "PRIVATE",
    organization: line(job.companyName, CLIP_LIMITS.organization),
    title: line(job.title, CLIP_LIMITS.title),
    work_model: "remote",
    ...(job.expiryDate && { deadline_on: localDate(new Date(job.expiryDate * 1000)) }),
    description_text: line(job.excerpt, SUMMARY_LENGTH),
  };
}
