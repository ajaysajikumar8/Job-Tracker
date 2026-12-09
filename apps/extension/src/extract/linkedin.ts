import type { BacklogCandidate } from "@jat/shared/clip";
import { CLIP_LIMITS } from "@jat/shared/limits";
import { block, line } from "./fields";

/**
 * LinkedIn's job pages carry no structured data and use generated class names, so this anchors on
 * what a reader sees: the tab title ("Job | Company | LinkedIn"), the company link's label and the
 * "About the job" heading. A field whose anchor is missing is left out, never filled from the page.
 */
export const isLinkedIn = (doc: Document) =>
  /(^|\.)linkedin\.com$/.test(doc.location?.hostname ?? "");

/** The "About the job" block: the first ancestor of its heading that holds more text than the heading. */
function descriptionBox(doc: Document): HTMLElement | undefined {
  const heading = [...doc.querySelectorAll("h2")].find(
    (h) => h.textContent?.trim() === "About the job",
  );
  if (!heading) return undefined;
  const own = heading.textContent?.trim().length ?? 0;
  // biome-ignore-start lint/performance/useDomNodeTextContent: only what the user can see.
  let box = heading.parentElement as HTMLElement | null;
  while (box && box.innerText.trim().length <= own) box = box.parentElement;
  // biome-ignore-end lint/performance/useDomNodeTextContent: see above.
  return box ?? undefined;
}

function description(box: HTMLElement | undefined): string | undefined {
  if (!box) return undefined;
  return block(
    // biome-ignore lint/performance/useDomNodeTextContent: only what the user can see.
    box.innerText
      .replace(/^\s*About the job\s*/, "")
      .replace(/\s*Benefits found in job post[\s\S]*$/, "")
      .replace(/\s*…\s*more\s*$/, ""),
  );
}

const WORK_MODELS: Record<string, BacklogCandidate["work_model"]> = {
  "on-site": "onsite",
  onsite: "onsite",
  hybrid: "hybrid",
  remote: "remote",
};

/**
 * The workplace chip in the job's top card ("On-site", "Hybrid" or "Remote"). It is looked for only
 * in the detail pane, around the company link: the job list beside it shows other jobs' values, and
 * the description is free text.
 */
function workModel(doc: Document, box: HTMLElement | undefined): BacklogCandidate["work_model"] {
  if (!box) return undefined;
  let pane = doc.querySelector('a[aria-label^="Company,"]')?.parentElement;
  while (pane && !pane.contains(box)) pane = pane.parentElement;
  const chip = [...(pane?.querySelectorAll("*") ?? [])].find(
    (e) =>
      e.children.length === 0 &&
      !box.contains(e) &&
      WORK_MODELS[e.textContent?.trim().toLowerCase() ?? ""],
  );
  return WORK_MODELS[chip?.textContent?.trim().toLowerCase() ?? ""];
}

export function fromLinkedIn(doc: Document): BacklogCandidate {
  const box = descriptionBox(doc);
  const parts = doc.title.split(" | ").map((part) => part.trim());
  const fromTitle = parts.length >= 3 && parts.at(-1) === "LinkedIn";
  const label = doc.querySelector('a[aria-label^="Company,"]')?.getAttribute("aria-label");
  return {
    title: fromTitle ? line(parts.slice(0, -2).join(" | "), CLIP_LIMITS.title) : undefined,
    organization: line(
      label?.replace(/^Company,\s*/, "").replace(/\.$/, "") ??
        (fromTitle ? parts.at(-2) : undefined),
      CLIP_LIMITS.organization,
    ),
    description_text: description(box),
    work_model: workModel(doc, box),
  };
}
