import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    vi.stubEnv("TURSO_DATABASE_URL", "libsql://demo.example.turso.io");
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

const loaders = import.meta.glob<Record<string, unknown>>("./**/*.{ts,tsx}");
const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];

/** Source files of one kind, with the loader that imports each one. */
function discover(isKind: (file: string, source: string) => boolean) {
  return sourceFiles(SRC)
    .map((file) => ({ file: relative(SRC, file), source: readFileSync(file, "utf8") }))
    .filter(({ file, source }) => isKind(file, source))
    .map(({ file }) => {
      const load = loaders[`./${file.split("\\").join("/")}`];
      if (!load) throw new Error(`${file}: not importable by the test`);
      return { file, load };
    });
}

describe("demo mode at runtime", () => {
  beforeEach(() => {
    vi.stubEnv("DEMO_MODE", "1");
    vi.stubEnv("TURSO_DATABASE_URL", "libsql://demo.example.turso.io");
  });
  afterEach(() => vi.unstubAllEnvs());

  const actionFiles = discover((_, source) => USE_SERVER.test(source));
  const routeFiles = discover((file) => /(^|\/)route\.tsx?$/.test(file));

  it("finds the endpoints it is meant to check", () => {
    expect(actionFiles.length).toBeGreaterThanOrEqual(6);
    expect(routeFiles.length).toBeGreaterThanOrEqual(4);
  });

  it("every Server Action throws ReadOnlyError when called with nothing", async () => {
    const wrong: string[] = [];
    for (const { file, load } of actionFiles) {
      for (const [name, action] of Object.entries(await load())) {
        if (typeof action !== "function") continue;
        const outcome = await Promise.resolve()
          .then(() => action(undefined, undefined))
          .then(
            () => "resolved",
            (error: unknown) => (error instanceof ReadOnlyError ? "ok" : String(error)),
          );
        if (outcome !== "ok") wrong.push(`${file} ${name}: ${outcome}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("every Route Handler answers 403, whatever its method", async () => {
    const wrong: string[] = [];
    for (const { file, load } of routeFiles) {
      for (const [name, handler] of Object.entries(await load())) {
        if (!HTTP_METHODS.includes(name) || typeof handler !== "function") continue;
        const request = new Request("http://localhost/x", {
          method: name === "HEAD" ? "GET" : name,
        });
        const context = { params: Promise.resolve({ name: "x" }) };
        const status = await Promise.resolve()
          .then(() => handler(request, context) as Response)
          .then(
            (response) => response.status,
            (error: unknown) => String(error),
          );
        if (status !== 403) wrong.push(`${file} ${name}: ${status}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
