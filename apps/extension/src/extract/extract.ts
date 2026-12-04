import type { BacklogCandidate } from "@jat/shared/clip";
import { fromJsonLd } from "./jsonld";
import { fromPage } from "./page";

const present = (candidate: BacklogCandidate): BacklogCandidate =>
  Object.fromEntries(Object.entries(candidate).filter(([, value]) => value !== undefined));

/** Reads a job from a page: structured data first, the page itself for whatever that leaves out. */
export function extract(doc: Document, timeZone: string): BacklogCandidate {
  const structured = present(fromJsonLd(doc, timeZone));
  const page = present(fromPage(doc));
  // A time belongs to its date: do not put the page's date beside the structured data's time.
  if (structured.deadline_on) delete page.deadline_on;
  return { ...page, ...structured };
}
