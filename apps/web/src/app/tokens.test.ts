import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const css = readFileSync(createRequire(import.meta.url).resolve("@jat/shared/tokens.css"), "utf8");

function block(selector: string): Record<string, string> {
  const match = css.match(new RegExp(`^${selector.replace(".", "\\.")} \\{([^}]*)\\}`, "m"));
  if (!match?.[1]) throw new Error(`${selector} block not found in tokens.css`);
  return Object.fromEntries(
    [...match[1].matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]),
  );
}

const light = block(":root");
const themes = { light, dark: { ...light, ...block(".dark") } };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** [foreground, background] pairs that carry text (WCAG AA, 4.5:1). */
const TEXT: [string, string][] = [
  ["ink", "bg"],
  ["ink", "sf"],
  ["ink", "sf2"],
  ["ink2", "bg"],
  ["ink2", "sf"],
  ["ink2", "sf2"],
  ["ink3", "bg"],
  ["ink3", "sf"],
  ["ink3", "sf2"],
  ["ok", "okbg"],
  ["warn", "warnbg"],
  ["bad", "badbg"],
  ["onacc", "acc"],
  ["onacc", "acc-hover"],
  ["bg", "ink"],
];

/** Control borders and focus rings (WCAG 1.4.11, 3:1). */
const NON_TEXT: [string, string][] = [
  ["ink3", "bg"],
  ["ink3", "sf"],
  ["ink", "bg"],
  ["ink", "sf"],
  ["ink", "sf2"],
];

describe.each(Object.entries(themes))("%s theme", (_name, vars) => {
  const ratio = ([fg, bg]: [string, string]) => {
    const [a, b] = [vars[fg], vars[bg]];
    if (!a || !b) throw new Error(`missing token ${fg} or ${bg}`);
    return contrast(a, b);
  };

  it.each(TEXT)("text %s on %s is at least 4.5:1", (fg, bg) => {
    expect(ratio([fg, bg])).toBeGreaterThanOrEqual(4.5);
  });

  it.each(NON_TEXT)("control boundary %s on %s is at least 3:1", (fg, bg) => {
    expect(ratio([fg, bg])).toBeGreaterThanOrEqual(3);
  });
});
