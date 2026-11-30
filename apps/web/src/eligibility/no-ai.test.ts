import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// AI never decides government eligibility (ADR 0005, ADR 0010): rules do, and a person can read them.

const here = dirname(fileURLToPath(import.meta.url));
const SPECIFIER = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g;

/** Imports that reach the AI layer: the `ai/` folder, the SDK, or the repositories built on them. */
const AI_IMPORT =
  /(^|\/)ai(\/|$)|^openai(\/|$)|\/(ai-config|embeddings|skills)$|(embed|skill)-handlers$/;

const importsOf = (source: string) => [...source.matchAll(SPECIFIER)].map((m) => m[1] as string);

const engineFiles = readdirSync(here)
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
  .map((name) => join(here, name));
// The repository that stores eligibility results sits outside the engine, so it is checked too.
const files = [...engineFiles, join(here, "../db/repositories/eligibility.ts")];

describe("eligibility uses no AI", () => {
  it("looks at the engine and its repository", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it.each(files)("%s imports nothing from the AI layer", (file) => {
    const found = importsOf(readFileSync(file, "utf8")).filter((s) => AI_IMPORT.test(s));
    expect(found).toEqual([]);
  });

  it("would notice an AI import", () => {
    const sample = `
      import { clientFor } from "../ai/factory";
      import OpenAI from "openai";
      import { getAiConfig } from "./ai-config";
      import { requestEmbedding } from "../db/repositories/embeddings";
      const x = await import("../worker/skill-handlers");
      import { fine } from "./types";
    `;
    expect(importsOf(sample).filter((s) => AI_IMPORT.test(s))).toEqual([
      "../ai/factory",
      "openai",
      "./ai-config",
      "../db/repositories/embeddings",
      "../worker/skill-handlers",
    ]);
  });
});
