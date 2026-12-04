import { afterEach, describe, expect, it, vi } from "vitest";
import { readPage } from "./read-page";

const tab = { id: 7, url: "https://jobs.example.test/1", title: "  A job  " };
const inject = (executeScript: ReturnType<typeof vi.fn>) =>
  vi.stubGlobal("chrome", { scripting: { executeScript } });

afterEach(() => vi.unstubAllGlobals());

describe("readPage", () => {
  it("injects the reader, then runs it", async () => {
    const executeScript = vi.fn().mockResolvedValue([{ result: { title: "Clerk" } }]);
    inject(executeScript);
    expect(await readPage(tab)).toEqual({
      sourceUrl: tab.url,
      candidate: { title: "Clerk" },
      readable: true,
    });
    expect(executeScript).toHaveBeenNthCalledWith(1, {
      target: { tabId: 7 },
      files: ["extract.js"],
    });
    expect(executeScript).toHaveBeenCalledTimes(2);
  });

  it("clips the address and tab title when the page cannot be read", async () => {
    inject(vi.fn().mockRejectedValue(new Error("Cannot access contents of the page")));
    expect(await readPage(tab)).toEqual({
      sourceUrl: tab.url,
      candidate: { title: "A job" },
      readable: false,
    });
  });
});
