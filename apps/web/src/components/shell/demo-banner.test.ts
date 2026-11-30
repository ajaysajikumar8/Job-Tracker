import { afterEach, describe, expect, it, vi } from "vitest";
import { DemoBanner } from "./demo-banner";

describe("DemoBanner", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("shows only when DEMO_MODE is exactly 1", () => {
    vi.stubEnv("DEMO_MODE", "1");
    expect(DemoBanner()).not.toBeNull();
    for (const value of ["0", "true", ""]) {
      vi.stubEnv("DEMO_MODE", value);
      expect(DemoBanner()).toBeNull();
    }
  });
});
