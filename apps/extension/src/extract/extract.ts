import type { BacklogCandidate } from "@jat/shared/clip";
import { fromJsonLd } from "./jsonld";
import { fromLinkedIn, isLinkedIn } from "./linkedin";
import { fromNaukri, isNaukri } from "./naukri";
import { fromPage } from "./page";

const present = (candidate: BacklogCandidate): BacklogCandidate =>
  Object.fromEntries(Object.entries(candidate).filter(([, value]) => value !== undefined));

/** Reads a job from a page: structured data first, the page itself for whatever that leaves out. */
export function extract(doc: Document, timeZone: string): BacklogCandidate {
  const structured = present(fromJsonLd(doc, timeZone));
  const generic = present(fromPage(doc));
  // LinkedIn's whole page is not the posting: keep only the title from the generic reader.
  const linkedin = isLinkedIn(doc);
  const naukri = isNaukri(doc);
  const page =
    linkedin && Object.keys(structured).length === 0
      ? { ...(generic.title ? { title: generic.title } : {}), ...present(fromLinkedIn(doc)) }
      : generic;
  if (naukri) {
    // Naukri's `validThrough` is an automatic expiry, not a closing date (see naukri.ts).
    for (const field of ["deadline_on", "deadline_time"] as const) {
      delete structured[field];
      delete page[field];
    }
  }
  // A time belongs to its date: do not put the page's date beside the structured data's time.
  if (structured.deadline_on) delete page.deadline_on;
  // Both list private-sector jobs.
  const sector = linkedin || naukri ? { sector_type: "PRIVATE" as const } : {};
  return { ...sector, ...page, ...structured, ...(naukri ? present(fromNaukri(doc)) : {}) };
}
