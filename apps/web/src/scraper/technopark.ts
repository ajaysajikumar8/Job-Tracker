import type { BacklogCandidate } from "@jat/shared/clip";
import { line } from "@jat/shared/job-posting";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { z } from "zod";

// Reading Technopark's job list (ADR 0018). Pure: fetching is the caller's job. The page at
// /job-search loads its jobs from this JSON address, which is the site's own and not a documented
// API, so a reply of another shape fails the run instead of being guessed at. Only the fields the
// list gives are kept: the contact details on a job's own page are not.

const HOST = "technopark.in";
export const ORIGIN = `https://${HOST}`;

/** One page of the whole list, 20 jobs, as the page itself asks for it. */
export const listUrl = (page: number) => `${ORIGIN}/api/paginated-jobs?page=${page}&search=&type=`;

/** A job's own page, which is the address kept for it. */
export const jobPage = (id: number) => `${ORIGIN}/job-details/${id}`;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const jobSchema = z.object({
  id: z.number().int().positive(),
  job_title: z.string(),
  company: z.object({ company: z.string() }).nullish(),
  closing_date: day.nullish(),
  is_walk_in: z.union([z.boolean(), z.number()]).nullish(),
  walk_in_start_date: day.nullish(),
  walk_in_start_time: z.string().nullish(),
  walk_in_end_time: z.string().nullish(),
});
export type TechnoparkJob = z.infer<typeof jobSchema>;

const pageSchema = z.object({
  current_page: z.number().int(),
  last_page: z.number().int(),
  data: z.array(z.unknown()),
});

/** The jobs on a page, how many entries could not be read, and where the page sits in the list. */
export function readPage(body: string) {
  let page: z.infer<typeof pageSchema>;
  try {
    page = pageSchema.parse(JSON.parse(body));
  } catch {
    throw new Error("The reply is not a list of jobs. The site may have changed.");
  }
  const read = page.data.map((entry) => jobSchema.safeParse(entry));
  return {
    jobs: read.flatMap((one) => (one.success ? [one.data] : [])),
    invalid: read.filter((one) => !one.success).length,
    currentPage: page.current_page,
    lastPage: page.last_page,
  };
}

/** "Walk-in drive on 2027-03-19, 10:00 to 13:00." The Backlog shows the description, not other dates. */
function walkIn(job: TechnoparkJob) {
  if (!job.is_walk_in || !job.walk_in_start_date) return undefined;
  const { walk_in_start_time: from, walk_in_end_time: to } = job;
  const times = from && to ? `, ${from.slice(0, 5)} to ${to.slice(0, 5)}` : "";
  return `Walk-in drive on ${job.walk_in_start_date}${times}.`;
}

export function candidateOf(job: TechnoparkJob): BacklogCandidate {
  return {
    sector_type: "PRIVATE",
    organization: line(job.company?.company, CLIP_LIMITS.organization),
    title: line(job.job_title, CLIP_LIMITS.title),
    work_model: "onsite",
    ...(job.closing_date && { deadline_on: job.closing_date }),
    description_text: [walkIn(job), "Based at Technopark, Thiruvananthapuram."]
      .filter(Boolean)
      .join(" "),
  };
}
