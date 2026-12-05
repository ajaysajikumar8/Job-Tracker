import { describe, expect, it } from "vitest";
import { robotsRules } from "./robots";

const AGENT = "JobTrackerBot";
const allows = (text: string) => robotsRules(text, AGENT);

describe("robotsRules", () => {
  it("allows everything when no group applies", () => {
    expect(allows("")("/articles/a")).toBe(true);
    expect(allows("User-agent: OtherBot\nDisallow: /")("/articles/a")).toBe(true);
  });

  it("uses the groups that name the agent, whatever the case, instead of the general ones", () => {
    const text = [
      "User-agent: *",
      "Disallow: /",
      "",
      "User-agent: otherbot",
      "User-agent: jobtrackerbot",
      "Disallow: /private/",
      "",
      "User-agent: JobTrackerBot/1.0",
      "Disallow: /drafts/ # a comment",
    ].join("\r\n");
    expect(allows(text)("/articles/a")).toBe(true);
    expect(allows(text)("/private/a")).toBe(false);
    expect(allows(text)("/drafts/a")).toBe(false);
  });

  it("keeps a named group without rules from falling back to the general one", () => {
    const text = "User-agent: *\nDisallow: /\n\nUser-agent: JobTrackerBot\nDisallow:";
    expect(allows(text)("/articles/a")).toBe(true);
  });

  it("does not end a group at a line it does not know", () => {
    const text = "User-agent: *\nSitemap: https://example.org/s.xml\nUser-agent: x\nDisallow: /a";
    expect(allows(text)("/a")).toBe(false);
  });

  it("lets the longest matching rule decide, and allow win a tie", () => {
    const text = "User-agent: *\nAllow: /example/page/\nDisallow: /example/page/disallowed.gif";
    expect(allows(text)("/example/page/other.gif")).toBe(true);
    expect(allows(text)("/example/page/disallowed.gif")).toBe(false);
    expect(allows("User-agent: *\nDisallow: /a\nAllow: /a")("/a")).toBe(true);
  });

  it("reads * and $", () => {
    const text = "User-agent: *\nDisallow: /*?utm_\nDisallow: /*.pdf$\nDisallow: /home$";
    expect(allows(text)("/articles/a?utm_source=x")).toBe(false);
    expect(allows(text)("/files/a.pdf")).toBe(false);
    expect(allows(text)("/files/a.pdf?page=1")).toBe(true);
    expect(allows(text)("/home")).toBe(false);
    expect(allows(text)("/homes")).toBe(true);
  });

  it("compares percent-encoded and plain spellings as one", () => {
    expect(allows("User-agent: *\nDisallow: /a/%7Eb")("/a/~b")).toBe(false);
    expect(
      allows("User-agent: *\nDisallow: /नौकरी")("/%e0%a4%a8%e0%a5%8c%e0%a4%95%e0%a4%b0%e0%a5%80"),
    ).toBe(false);
  });

  it("always allows robots.txt itself", () => {
    expect(allows("User-agent: *\nDisallow: /")("/robots.txt")).toBe(true);
  });

  it("reads the first 500 KiB, up to a whole line", () => {
    const filler = `# ${"x".repeat(97)}\n`.repeat(5_000);
    const start = "User-agent: *\nDisallow: /early\n";
    // This rule straddles the limit: read in part it would be "Disallow: /", closing everything.
    const upTo = `${start}${filler}`
      .padEnd(500 * 1024 - 12, "#")
      .concat("\nDisallow: /straddling\n");
    const may = allows(`${upTo}Disallow: /late\n`);
    expect(["/early", "/straddling", "/late", "/other"].map(may)).toEqual([
      false,
      true,
      true,
      true,
    ]);
  });

  it("is not stalled by a rule full of wildcards", () => {
    const text = `User-agent: *\nDisallow: /${"a*".repeat(2_000)}b`;
    expect(allows(text)(`/${"a".repeat(20_000)}`)).toBe(true);
  });
});
