import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Smoke tests against the read-only demo (ADR 0002). Needs a production build first (`pnpm build`).
// The demo database is built fresh into a temp file and served by `next start` on its own port, so
// nothing here touches `data/` or a running dev server. Uses the Google Chrome already on the machine
// (GitHub's Ubuntu runners have it), so no browser is downloaded.
const PORT = 4840;
const demoDb = join(tmpdir(), "jat-e2e-demo.db");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, channel: "chrome", headless: true },
  webServer: {
    command: `pnpm exec tsx scripts/make-demo-db.ts "${demoDb}" --force && pnpm exec next start -H 127.0.0.1 -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    env: { DEMO_MODE: "1", TURSO_DATABASE_URL: `file:${demoDb}` },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
