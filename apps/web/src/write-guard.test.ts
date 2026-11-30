import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertWritable, ReadOnlyError } from "./write-guard";

const SRC = import.meta.dirname;
const GUARD = /\bassertWritable\(\)/g;
const USE_SERVER = /^\s*["']use server["']/m;
const ACTION_EXPORT = /^export\s+(?:async\s+function\s+\w+|const\s+\w+\s*=\s*async\b)/gm;
const UNCOUNTABLE_EXPORT = /^export\s+(?:default\b|\{|\*)/m;
const MUTATING_HANDLER =
  /^export\s+(?:async\s+function\s+(?:POST|PUT|PATCH|DELETE)\b|const\s+(?:POST|PUT|PATCH|DELETE)\s*=)/gm;

/** Returns what is wrong with one source file, or an empty list. */
function guardProblems(file: string, source: string): string[] {
  const guards = source.match(GUARD)?.length ?? 0;
  if (/(^|\/)route\.tsx?$/.test(file)) {
    const handlers = source.match(MUTATING_HANDLER)?.length ?? 0;
    return guards < handlers
      ? [`${file}: ${handlers} mutating handler(s), ${guards} guard(s)`]
      : [];
  }
  if (!USE_SERVER.test(source)) return [];
  if (UNCOUNTABLE_EXPORT.test(source)) {
    return [`${file}: use "export async function" per action, not default or re-exports`];
  }
  const actions = source.match(ACTION_EXPORT)?.length ?? 0;
  return guards < actions ? [`${file}: ${actions} action(s), ${guards} guard(s)`] : [];
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("assertWritable", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("throws under DEMO_MODE=1", () => {
    vi.stubEnv("DEMO_MODE", "1");
    expect(() => assertWritable()).toThrow(ReadOnlyError);
  });

  it("passes outside demo mode", () => {
    vi.stubEnv("DEMO_MODE", "0");
    vi.stubEnv("RECOVERY_KEY", "a".repeat(64));
    expect(() => assertWritable()).not.toThrow();
  });

  it("throws on an invalid DEMO_MODE instead of allowing writes", () => {
    vi.stubEnv("DEMO_MODE", "true");
    expect(() => assertWritable()).toThrow();
  });
});

describe("write guard coverage", () => {
  it("every Server Action and mutating Route Handler in src/ calls assertWritable()", () => {
    const problems = sourceFiles(SRC).flatMap((file) =>
      guardProblems(relative(SRC, file), readFileSync(file, "utf8")),
    );
    expect(problems).toEqual([]);
  });

  it("detects an unguarded action", () => {
    const source = `"use server";\nexport async function save() { return 1; }\n`;
    expect(guardProblems("actions.ts", source)).toHaveLength(1);
  });

  it("detects an action file where only one of two actions is guarded", () => {
    const source = `"use server";
export async function a() { assertWritable(); }
export const b = async () => 1;
`;
    expect(guardProblems("actions.ts", source)).toHaveLength(1);
  });

  it("detects an unguarded mutating Route Handler", () => {
    const source = `export async function GET() {}\nexport async function POST() {}\n`;
    expect(guardProblems("app/api/x/route.ts", source)).toHaveLength(1);
  });

  it("rejects exports it cannot count", () => {
    const source = `"use server";\nexport default async function save() { assertWritable(); }\n`;
    expect(guardProblems("actions.ts", source)).toHaveLength(1);
  });

  it("accepts guarded actions and read-only handlers", () => {
    const action = `"use server";\nexport async function save() { assertWritable(); }\n`;
    expect(guardProblems("actions.ts", action)).toEqual([]);
    expect(guardProblems("app/api/x/route.ts", `export async function GET() {}\n`)).toEqual([]);
  });
});
