import type { BacklogCandidate } from "@jat/shared/clip";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { isoDeadline } from "./dates";
import { htmlToText, line } from "./fields";

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function postingsIn(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(postingsIn);
  if (!isNode(value)) return [];
  const types = [value["@type"]].flat();
  return [...(types.includes("JobPosting") ? [value] : []), ...postingsIn(value["@graph"])];
}

/** The page's one JSON-LD posting. A page listing several is not guessed between. */
function findPosting(doc: Document): Node | undefined {
  const found = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap(
    (script) => {
      try {
        return postingsIn(JSON.parse(script.textContent ?? ""));
      } catch {
        return []; // one broken block does not spoil the others
      }
    },
  );
  return found.length === 1 ? found[0] : undefined;
}

const named = (value: unknown, key: "name" | "value"): unknown =>
  isNode(value) ? value[key] : value;

/** What a schema.org `JobPosting` says. `datePosted` is not a deadline and is ignored. */
export function fromJsonLd(doc: Document, timeZone: string): BacklogCandidate {
  const posting = findPosting(doc);
  if (!posting) return {};
  const openings = Number(posting.totalJobOpenings);
  const identifier = [posting.identifier].flat()[0];
  return {
    title: line(posting.title, CLIP_LIMITS.title),
    organization: line(
      named([posting.hiringOrganization].flat()[0], "name"),
      CLIP_LIMITS.organization,
    ),
    description_text:
      typeof posting.description === "string" ? htmlToText(posting.description) : undefined,
    reference: line(String(named(identifier, "value") ?? ""), CLIP_LIMITS.reference),
    work_model: [posting.jobLocationType].flat().includes("TELECOMMUTE") ? "remote" : undefined,
    vacancies:
      Number.isInteger(openings) && openings > 0 && openings <= CLIP_LIMITS.vacancies
        ? openings
        : undefined,
    ...isoDeadline(posting.validThrough, timeZone),
  };
}
