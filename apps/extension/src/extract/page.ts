import type { BacklogCandidate } from "@jat/shared/clip";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { textDeadline } from "./dates";
import { block, line } from "./fields";

const meta = (doc: Document, name: string) =>
  doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute("content");

/**
 * What can be read without structured data: a title from the meta tags or the heading, the main
 * text, and a deadline the text states. The organisation is not guessed: a job board's site name is
 * not the employer, and an empty field is safer than a wrong one.
 */
export function fromPage(doc: Document): BacklogCandidate {
  const headings = doc.querySelectorAll("h1");
  const heading = headings.length === 1 ? headings[0]?.textContent : undefined;
  const main = doc.querySelector<HTMLElement>('main, article, [role="main"]') ?? doc.body;
  // biome-ignore lint/performance/useDomNodeTextContent: only what the user can see; hidden text is not part of the notice.
  const text = block(main?.innerText ?? "");
  return {
    title:
      line(meta(doc, "og:title"), CLIP_LIMITS.title) ??
      line(heading, CLIP_LIMITS.title) ??
      line(doc.title, CLIP_LIMITS.title),
    description_text: text,
    ...(text ? textDeadline(text) : undefined),
  };
}
