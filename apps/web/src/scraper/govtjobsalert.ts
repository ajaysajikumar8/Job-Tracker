import type { BacklogCandidate } from "@jat/shared/clip";
import { calendarDate, cut, line } from "@jat/shared/job-posting";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { z } from "zod";

// Reading GovtJobsAlert's posts through its WordPress API (ADR 0018). Pure: fetching is the
// caller's job. The fields under `meta` are the site's own and undocumented, so an entry of another
// shape is counted as unreadable. The article text is never asked for.

const HOST = "govtjobsalert.in";
export const ORIGIN = `https://${HOST}`;
export const PAGE_SIZE = 100;

const FIELDS = [
  "link",
  "title.rendered",
  "modified",
  ...[
    "post_type",
    "short_title",
    "vacancy",
    "last_date",
    "government",
    "state_name",
    "qualification_specialization",
  ].map((name) => `meta.${name}`),
].join(",");

/** Posts changed since the day given (`YYYY-MM-DD`), newest change first. */
export const listUrl = (page: number, since: string) =>
  `${ORIGIN}/wp-json/wp/v2/posts?per_page=${PAGE_SIZE}&page=${page}&orderby=modified&modified_after=${since}T00:00:00&_fields=${FIELDS}`;

const words = z.array(z.string()).catch([]);

const postSchema = z.object({
  link: z.string().startsWith(`${ORIGIN}/`),
  title: z.object({ rendered: z.string() }),
  modified: z.string().regex(/^\d{4}-\d{2}-\d{2}T/),
  meta: z.object({
    post_type: z.string(),
    short_title: z.string().catch(""),
    vacancy: z.string().catch(""),
    last_date: z.string(),
    government: z.string().catch(""),
    state_name: words,
    qualification_specialization: words,
  }),
});
export type GovtJobsAlertPost = z.infer<typeof postSchema>;

/** The posts on a page, and how many entries could not be read. */
export function readPosts(body: string) {
  let entries: unknown[];
  try {
    entries = z.array(z.unknown()).parse(JSON.parse(body));
  } catch {
    throw new Error("The reply is not a list of posts. The site may have changed.");
  }
  const read = entries.map((entry) => postSchema.safeParse(entry));
  return {
    posts: read.flatMap((one) => (one.success ? [one.data] : [])),
    invalid: read.filter((one) => !one.success).length,
  };
}

/** Results, admit cards and answer keys are posts too. */
export const isJob = (post: GovtJobsAlertPost) => post.meta.post_type === "Job Post";

/** The site writes `dd/mm/yyyy`, or nothing. */
export function lastDate(post: GovtJobsAlertPost): string | undefined {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(post.meta.last_date.trim());
  return match ? calendarDate(Number(match[3]), Number(match[2]), Number(match[1])) : undefined;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };

const decode = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|(amp|lt|gt|quot|nbsp));/g, (all, code: string, name: string) => {
    if (!code) return ENTITIES[name] as string;
    return Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : all;
  });

export function candidateOf(post: GovtJobsAlertPost): BacklogCandidate {
  const { meta } = post;
  const heading = decode(post.title.rendered);
  // The site has no employer field: its headings read "<employer> Recruitment 2027 – …". One that
  // does not is left without an employer, for the user to fill in.
  const employer = /^(.+?)\s+Recruitment\b/.exec(heading)?.[1];
  const count = meta.vacancy.replaceAll(",", "").trim();
  const vacancies =
    /^\d+$/.test(count) && Number(count) <= CLIP_LIMITS.vacancies ? Number(count) : undefined;
  const deadline = lastDate(post);
  const qualifications = meta.qualification_specialization
    .map((one) => one.replace(/ Jobs$/, ""))
    .join(", ");
  return {
    sector_type: "GOVERNMENT",
    organization: line(employer, CLIP_LIMITS.organization),
    title: line(decode(meta.short_title) || heading, CLIP_LIMITS.title),
    ...(vacancies !== undefined && { vacancies }),
    ...(deadline && { deadline_on: deadline }),
    description_text: cut(
      [
        heading,
        meta.government && `${meta.government} government.`,
        meta.state_name.length > 0 && `State: ${meta.state_name.join(", ")}.`,
        qualifications && `Qualification: ${qualifications}.`,
      ]
        .filter(Boolean)
        .join("\n"),
      CLIP_LIMITS.description,
    ),
  };
}
