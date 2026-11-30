import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    coverage: {
      provider: "v8",
      // The eligibility engine must be fully covered (PHASE-1-PLAN M6); other code is not gated.
      include: ["src/eligibility/**/*.ts"],
      exclude: ["src/eligibility/**/*.test.ts", "src/eligibility/types.ts"],
      thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
    },
  },
});
