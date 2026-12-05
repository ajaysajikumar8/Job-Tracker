import type { BacklogCandidate } from "@jat/shared/clip";
import { line, onlyPosting, postingFields } from "@jat/shared/job-posting";
import { CLIP_LIMITS } from "@jat/shared/limits";

// Reading FreeJobAlert's news sitemap and articles (ADR 0014). Pure: fetching is the caller's job.
// The text is the site's: patterns run over a whole page stop at the next "<", and the others only
// over short text, so that a bad page cannot stall them.

const HOST = "www.freejobalert.com";
export const ORIGIN = `https://${HOST}`;
export const SITEMAP_URL = `${ORIGIN}/google-news-sitemap.xml`;
const TIME_ZONE = "Asia/Kolkata";

export type SitemapEntry = { url: string; title: string; publishedAt: number };

const ENTITIES: Partial<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
};

const decoded = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, name: string) => {
    if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = Number(name.slice(1).replace(/^x/i, "0x"));
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

function tagText(xml: string, name: string) {
  const open = xml.indexOf(`<${name}>`);
  const close = xml.indexOf(`</${name}>`, open);
  return open < 0 || close < 0 ? "" : decoded(xml.slice(open + name.length + 2, close)).trim();
}

function isArticle(address: string) {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return (
    url.protocol === "https:" &&
    url.host === HOST &&
    !url.username &&
    !url.password &&
    url.pathname.startsWith("/articles/")
  );
}

/** The articles a news sitemap lists. Only its few flat fields are read, and never a DTD. */
export function readSitemap(xml: string): SitemapEntry[] {
  if (/<!(DOCTYPE|ENTITY)/i.test(xml)) throw new Error("The sitemap declares a DTD.");
  if (!/<urlset[\s>]/.test(xml)) throw new Error("The file is not a sitemap.");
  return xml.split("</url>").flatMap((chunk) => {
    const start = chunk.lastIndexOf("<url>");
    if (start < 0) return [];
    const entry = chunk.slice(start);
    const url = tagText(entry, "loc");
    // Cut before anything matches it: a headline of megabytes would hold the worker for minutes.
    const title = line(tagText(entry, "news:title"), CLIP_LIMITS.title);
    if (!title || !isArticle(url)) return [];
    return [{ url, title, publishedAt: Date.parse(tagText(entry, "news:publication_date")) || 0 }];
  });
}

const CALL_TO_APPLY = /\s[–—-]\s+(?:apply(?:\s+(?:online|offline))?|walk-?\s?in)\b(.*)$/i;
const ONLY_A_COUNT = /^(?:\s*for\s+\d+\s+(?:posts?|vacanc(?:y|ies)))?\s*$/i;

/**
 * The title of an opening without its call to apply; the post names that follow it are kept. Null
 * for anything else the site publishes, such as results, admit cards and answer keys.
 */
export function openingTitle(title: string): string | null {
  const found = CALL_TO_APPLY.exec(title);
  if (!found) return null;
  const head = title.slice(0, found.index).trim();
  const rest = found[1] as string;
  if (ONLY_A_COUNT.test(rest)) return head;
  return `${head} – ${rest.replace(/^\s*for\s+/i, "").trim()}`;
}

const YEARS_ROUND =
  /\s+(?:recruitment|notification)\s+20\d\d(?:\s+notification)?(?:\s+out(?:\s+for\s+\d+\s+posts?)?)?(?=\s|$)/i;

/**
 * The post without "Recruitment 2027", and without a leading employer name that the page itself
 * gives, so that it reads like the same job typed or clipped. The title is left whole when that
 * would leave only the name.
 */
function postTitle(title: string, names: string[]) {
  const post = title.replace(YEARS_ROUND, "");
  const start = `${post.toLowerCase()} `;
  if (names.some((name) => `${name.toLowerCase()} `.startsWith(start))) return title;
  const lead = names.find((name) => start.startsWith(`${name.toLowerCase()} `));
  return lead ? post.slice(lead.length).replace(/^[\s,–—-]+/, "") : post;
}

function jsonLdBlocks(html: string) {
  return html.split(/<\/script\s*>/i).flatMap((chunk) => {
    for (const tag of chunk.matchAll(/<script\b([^<>]*)>/gi)) {
      if (/\btype\s*=\s*["']?application\/ld\+json/i.test(tag[1] as string))
        return [chunk.slice(tag.index + tag[0].length)];
    }
    return [];
  });
}

/** The page's own short summary, from its `og:description`. */
function summary(html: string) {
  for (const tag of html.matchAll(/<meta\b((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>/gi)) {
    const attributes = tag[1] as string;
    if (!/\bproperty\s*=\s*["']og:description["']/i.test(attributes)) continue;
    const content = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
    return line(decoded(content?.[1] ?? content?.[2] ?? ""), CLIP_LIMITS.description);
  }
  return undefined;
}

/**
 * An article as a Backlog candidate, or null when it carries no `JobPosting`. The article text is
 * not kept (ADR 0013).
 */
export function readArticle(html: string): BacklogCandidate | null {
  const posting = onlyPosting(jsonLdBlocks(html));
  if (!posting) return null;
  // The identifier is the site's own article number, and the time of day is always end of day.
  const { reference, deadline_time, title, organization, ...fields } = postingFields(
    posting,
    TIME_ZONE,
  );
  const heading = title && decoded(title);
  const employer = organization && decoded(organization);
  const description = summary(html);
  // The summary opens with the employer and, in brackets, the short form its titles use.
  const shortForm = /\(([^()]{2,60})\)/.exec(description?.slice(0, 250) ?? "")?.[1];
  return {
    ...fields,
    title:
      heading &&
      postTitle(
        openingTitle(heading) ?? heading,
        [employer, shortForm].filter((name) => !!name) as string[],
      ),
    organization: employer,
    description_text: description,
  };
}
