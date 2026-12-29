import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Smoke tests against the read-only demo (ADR 0002) and a throwaway local install. Needs a
// production build first (`pnpm build`). Each has its own port and keeps its data in the system's
// temp folder, so nothing here touches `data/` or a running dev server. Uses the Google Chrome
// already on the machine (GitHub's Ubuntu runners have it), so no browser is downloaded.
const DEMO_URL = "http://127.0.0.1:4840";
const INSTALL_URL = "http://127.0.0.1:4841";
const demoDb = join(tmpdir(), "jat-e2e-demo.db");
const installDir = join(tmpdir(), "jat-e2e-install");

const serve = (url: string) => `pnpm exec next start -H 127.0.0.1 -p ${new URL(url).port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [["list"]],
  use: { channel: "chrome", headless: true },
  projects: [
    { name: "demo", testMatch: "demo.spec.ts", use: { baseURL: DEMO_URL } },
    // The browser edition is used mostly on phones, so it is tested at a phone's size.
    {
      name: "local",
      testMatch: "local.spec.ts",
      use: { baseURL: DEMO_URL, viewport: { width: 390, height: 844 }, hasTouch: true },
    },
    // The clip test checks the first-run screen, so it must be the first to touch the install.
    { name: "install", testMatch: "clip.spec.ts", use: { baseURL: INSTALL_URL } },
    {
      name: "install-screens",
      testMatch: [
        "learn.spec.ts",
        "vacancies.spec.ts",
        "leave-guard.spec.ts",
        "local-install.spec.ts",
      ],
      dependencies: ["install"],
      use: { baseURL: INSTALL_URL },
    },
  ],
  webServer: [
    {
      command: `pnpm exec tsx scripts/make-demo-db.ts "${demoDb}" --force && ${serve(DEMO_URL)}`,
      url: DEMO_URL,
      env: { DEMO_MODE: "1", TURSO_DATABASE_URL: `file:${demoDb}` },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // Cleared here and not in this file's own code, which every test worker runs again.
      command: `rm -rf "${installDir}" && pnpm exec tsx scripts/bootstrap.ts && ${serve(INSTALL_URL)}`,
      url: INSTALL_URL,
      // Every setting that could come from `.env.local` is set, because the process env wins over it.
      env: {
        DEMO_MODE: "0",
        DATA_DIR: installDir,
        RECOVERY_KEY: "e2".repeat(32),
        BACKUP_DIR: "",
        TURSO_DATABASE_URL: "",
        TURSO_AUTH_TOKEN: "",
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
