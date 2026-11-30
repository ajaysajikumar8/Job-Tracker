import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dataDir } from "./data-dir";
import { findRepoRoot } from "./repo-root";

afterEach(() => vi.unstubAllEnvs());

describe("dataDir", () => {
  it("is data/ at the repo root by default, and when DATA_DIR is empty", () => {
    vi.stubEnv("DATA_DIR", "");
    expect(dataDir()).toBe(join(findRepoRoot(), "data"));
    vi.stubEnv("DATA_DIR", "   ");
    expect(dataDir()).toBe(join(findRepoRoot(), "data"));
  });

  it("takes an absolute path as it is, and a relative one from the repo root", () => {
    vi.stubEnv("DATA_DIR", "/srv/tracker-data");
    expect(dataDir()).toBe("/srv/tracker-data");
    vi.stubEnv("DATA_DIR", "second/data");
    expect(dataDir()).toBe(join(findRepoRoot(), "second", "data"));
  });
});
