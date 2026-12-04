import { CLIP_LIMITS } from "@jat/shared/limits";

// Small pure helpers for reading fields. No Zod and no DOM access beyond parsing a string, so the
// injected script stays small.

/** One line: trimmed, inner whitespace collapsed, cut to `max`. Undefined when nothing is left. */
export function line(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return cut(value.replace(/\s+/g, " ").trim(), max);
}

/** Running text: lines trimmed, runs of blank lines collapsed, cut to the description limit. */
export function block(value: string): string | undefined {
  const text = value
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cut(text, CLIP_LIMITS.description);
}

export function cut(text: string, max: number): string | undefined {
  // Never leave half of a surrogate pair at the end.
  const short = text
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  return short === "" ? undefined : short;
}

const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");

/** The text of an HTML description, which sites also send entity-escaped. Nothing in it runs. */
export function htmlToText(html: string): string | undefined {
  const escaped = !/<[a-z/]/i.test(html) && /&lt;[a-z/]/i.test(html);
  const markup = escaped ? (parse(html).body.textContent ?? "") : html;
  const broken = markup.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, "$&\n");
  return block(parse(broken).body.textContent ?? "");
}
