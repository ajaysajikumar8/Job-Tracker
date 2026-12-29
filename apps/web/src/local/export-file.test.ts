import { describe, expect, it } from "vitest";
import { generateRecoveryKey, MAX_FILE_BYTES, openExport, sealExport } from "./export-file";
import { addJob, emptyState, seed } from "./records";
import type { JobFields } from "./schema";

const fields: JobFields = {
  organisation: "Acme Secretive",
  title: "Engineer",
  sector: "PRIVATE",
  link: "",
  deadlineOn: null,
  followUpOn: null,
  notes: "private note",
};
const state = addJob(seed(emptyState(), 1000), fields, 2000, "mine");
const key = generateRecoveryKey();

const tamper = (file: string, change: (header: Record<string, unknown>) => void) => {
  const header = JSON.parse(file);
  change(header);
  return JSON.stringify(header);
};

describe("export file", () => {
  it("makes a 64 hex character key, different every time", () => {
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(generateRecoveryKey()).not.toBe(key);
  });

  it("round-trips the user's jobs, leaving out sample ones", async () => {
    const file = await sealExport(state.records, key, 3000);
    const opened = await openExport(file, key);
    expect(opened.map((r) => r.id)).toEqual(["mine"]);
  });

  it("holds no readable job text", async () => {
    const file = await sealExport(state.records, key, 3000);
    expect(file).not.toContain("Acme");
    expect(file).not.toContain("private note");
    expect(JSON.parse(file)).toMatchObject({ format: "jat-export", version: 1 });
  });

  it("accepts a key pasted with spaces or capitals", async () => {
    const file = await sealExport(state.records, key, 3000);
    await expect(openExport(file, `  ${key.toUpperCase()} `)).resolves.toHaveLength(1);
  });

  it("can reopen a large export in a non-Latin script", async () => {
    const [job] = state.records.filter((r) => r.id === "mine");
    const many = Array.from({ length: 500 }, (_, i) => ({
      ...job,
      id: `j${i}`,
      notes: "\u0d05".repeat(5000),
    })) as typeof state.records;
    await expect(openExport(await sealExport(many, key, 3000), key)).resolves.toHaveLength(500);
  }, 30_000);

  it("refuses to write a file it could not read back", async () => {
    const huge = [{ id: "x".repeat(MAX_FILE_BYTES), updatedAt: 1, deletedAt: 1 }];
    await expect(sealExport(huge, key, 3000)).rejects.toThrow(/too large/);
  }, 30_000);

  it.each([
    [
      "a wrong key",
      (f: string) => f,
      generateRecoveryKey(),
      /key is wrong, or the file is damaged/,
    ],
    ["a malformed key", (f: string) => f, "abc", /64 characters/],
    ["something else", () => "hello", key, /not a tracker export/],
    ["other JSON", () => '{"a":1}', key, /not a tracker export/],
    ["a cut-off file", (f: string) => f.slice(0, f.length - 30), key, /not a tracker export/],
    [
      "a newer version",
      (f: string) =>
        tamper(f, (h) => {
          h.version = 2;
        }),
      key,
      /newer version/,
    ],
    [
      "edited contents",
      (f: string) =>
        tamper(f, (h) => {
          const data = String(h.data);
          h.data = (data[0] === "A" ? "B" : "A") + data.slice(1);
        }),
      key,
      /key is wrong, or the file is damaged/,
    ],
    ["a huge file", () => "x".repeat(MAX_FILE_BYTES + 1), key, /too large/],
  ])("refuses %s", async (_, change, withKey, message) => {
    const file = await sealExport(state.records, key, 3000);
    await expect(openExport(change(file), withKey)).rejects.toThrow(message);
  });

  it("refuses a well-encrypted file whose records are not valid", async () => {
    const bad = [{ id: "x", nonsense: true }] as never;
    const file = await sealExport(bad, key, 3000);
    await expect(openExport(file, key)).rejects.toThrow(/not valid/);
  });
});
