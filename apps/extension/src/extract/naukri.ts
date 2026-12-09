import type { BacklogCandidate } from "@jat/shared/clip";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { block } from "./fields";

/**
 * Naukri's job pages carry structured data, but it has no work model or opening count, and its
 * `validThrough` is an automatic expiry (the posting date plus 90 days), not a closing date. The
 * job header (`#job_header`) shows the first two. Its structured description is only the first
 * paragraph; the page's job description section also holds the role details and the key skills.
 * A field that is not there is left out.
 */
export const isNaukri = (doc: Document) => /(^|\.)naukri\.com$/.test(doc.location?.hostname ?? "");

const WORK_MODELS: Record<string, BacklogCandidate["work_model"]> = {
  remote: "remote",
  hybrid: "hybrid",
  "work from office": "onsite",
};

/** The job description section: its text and role details, then the key skills chips, which run together as text. */
function description(doc: Document): string | undefined {
  const section = doc.querySelector('section[class*="job-desc-container"]');
  if (!section) return undefined;
  const parts = [...section.children].filter(
    (child) =>
      !/match-score|key-skill|footer/.test(child.getAttribute("class") ?? "") &&
      child.textContent?.trim() !== "Job description",
  );
  const text = parts
    // biome-ignore lint/performance/useDomNodeTextContent: only what the user can see.
    .map((part) => (part as HTMLElement).innerText.trim())
    .join("\n\n")
    // The page's "read more" link only expands text that is already there.
    .replace(/\s*\n\s*read more\s*$/i, "");
  const skills = [...(section.querySelector('[class*="key-skill"]')?.querySelectorAll("*") ?? [])]
    .filter((e) => e.children.length === 0 && !e.closest('[class*="heading"], [class*="legend"]'))
    .map((e) => e.textContent?.trim())
    .filter(Boolean);
  return block(skills.length ? `${text}\n\nKey Skills: ${skills.join(", ")}` : text);
}

export function fromNaukri(doc: Document): BacklogCandidate {
  const header = doc.getElementById("job_header");
  const label = header?.querySelector('[class*="wfhmode"]')?.textContent?.trim().toLowerCase();
  const openings = [...(header?.querySelectorAll("label") ?? [])].find(
    (l) => l.textContent?.trim() === "Openings:",
  )?.nextElementSibling?.textContent;
  const count = /^\d+$/.test(openings?.trim() ?? "") ? Number(openings) : 0;
  return {
    description_text: description(doc),
    work_model: WORK_MODELS[label ?? ""],
    vacancies: count > 0 && count <= CLIP_LIMITS.vacancies ? count : undefined,
  };
}
