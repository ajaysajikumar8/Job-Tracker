import type { BacklogCandidate } from "@jat/shared/clip";
import { CLIP_LIMITS } from "@jat/shared/limits";
import type {} from "./extract/entry";
import { line } from "./extract/fields";

export type PageRead = { sourceUrl: string; candidate: BacklogCandidate; readable: boolean };

/**
 * Reads the tab the user is on. Browser pages, the web store and the PDF viewer refuse injection;
 * there only the address and the tab's title are clipped.
 */
export async function readPage(tab: {
  id: number;
  url: string;
  title?: string;
}): Promise<PageRead> {
  const target = { tabId: tab.id };
  try {
    await chrome.scripting.executeScript({ target, files: ["extract.js"] });
    const [frame] = await chrome.scripting.executeScript({
      target,
      func: () => globalThis.jobTrackerReadPage(),
    });
    if (frame?.result) return { sourceUrl: tab.url, candidate: frame.result, readable: true };
  } catch {
    // Not a page the browser lets an extension read.
  }
  const title = line(tab.title, CLIP_LIMITS.title);
  return { sourceUrl: tab.url, candidate: title ? { title } : {}, readable: false };
}
