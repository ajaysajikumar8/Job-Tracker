import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

describe("the injected script", () => {
  it("is one small file with no imports, so Zod never slips into it", async () => {
    const result = await build({
      root: fileURLToPath(new URL("../..", import.meta.url)),
      configFile: fileURLToPath(new URL("../../vite.extract.config.ts", import.meta.url)),
      logLevel: "silent",
      build: { write: false },
    });
    const output = [result].flat().flatMap((r) => ("output" in r ? r.output : []));
    expect(output.map((file) => file.fileName)).toEqual(["extract.js"]);
    const code = output[0]?.type === "chunk" ? output[0].code : "";
    expect(code).toContain("jobTrackerReadPage");
    expect(code).not.toMatch(/\bimport\s*[({"'*]/);
    expect(code.length).toBeLessThan(20_000);
  }, 30_000);
});
