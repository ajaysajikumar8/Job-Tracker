import type { BacklogCandidate } from "@jat/shared/clip";
import { onlyPosting, postingFields } from "@jat/shared/job-posting";
import { htmlToText } from "./fields";

/** What the page's schema.org `JobPosting` says. */
export function fromJsonLd(doc: Document, timeZone: string): BacklogCandidate {
  const posting = onlyPosting(
    [...doc.querySelectorAll('script[type="application/ld+json"]')].map(
      (script) => script.textContent ?? "",
    ),
  );
  if (!posting) return {};
  return {
    ...postingFields(posting, timeZone),
    description_text:
      typeof posting.description === "string" ? htmlToText(posting.description) : undefined,
  };
}
