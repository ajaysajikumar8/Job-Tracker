import { fileURLToPath } from "node:url";
import { z } from "zod";
import pkg from "../../package.json";
import { clientFor } from "../ai/factory";
import { RestoreError, stageRestore, UPLOAD_NAME } from "../backup/restore";
import { runBackupExport } from "../backup/run";
import { runScheduledBackup } from "../backup/scheduled";
import { readSchemaVersion } from "../backup/schema-version";
import { backupFolder, dataDir } from "../data-dir";
import { getAiConfig } from "../db/repositories/ai-config";
import { recomputeAll } from "../db/repositories/eligibility";
import { FIT_SCORE, scoreAllJobs } from "../db/repositories/fit";
import { getResumeFile, setResumeText } from "../db/repositories/resume";
import { SCRAPE_SOURCE, whyNotRun } from "../db/repositories/scraper";
import { scrubPayload } from "../db/repositories/tasks";
import { SCRAPER_SOURCES } from "../db/validation";
import { parseEnv } from "../env";
import { findRepoRoot } from "../repo-root";
import { extractResumeText } from "../resume/extract";
import { runScraper } from "../scraper/run";
import { embedHandlers } from "./embed-handlers";
import { defineHandler, type HandlerRegistry, PermanentTaskError } from "./registry";
import { skillHandlers } from "./skill-handlers";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

export const handlers: HandlerRegistry = {
  ...embedHandlers(clientFor),
  ...skillHandlers(clientFor),
  // Writes an encrypted backup to data/backups/ (ADR 0008). Retrying a failed export is harmless.
  backup_export: defineHandler({
    payload: z.object({}),
    run: async (_payload, { db }) => {
      const env = parseEnv(process.env);
      if (env.DEMO_MODE) throw new PermanentTaskError("Backups are not available in the demo.");
      const file = await runBackupExport({
        db,
        key: env.RECOVERY_KEY,
        dataDir: dataDir(),
        appVersion: pkg.version,
        schemaVersion: readSchemaVersion(migrationsFolder),
      });
      console.log(`[worker] backup_export: wrote ${file.name} (${file.size} bytes)`);
    },
  }),
  // The weekly copy into BACKUP_DIR (ADR 0011). A failure ends the task at once: the scheduler
  // tries again a day later.
  backup_scheduled: defineHandler({
    payload: z.object({}),
    run: async (_payload, { db }) => {
      const env = parseEnv(process.env);
      if (env.DEMO_MODE) throw new PermanentTaskError("Backups are not available in the demo.");
      const folder = backupFolder();
      if (!folder) return;
      try {
        const file = await runScheduledBackup({
          db,
          key: env.RECOVERY_KEY,
          dataDir: dataDir(),
          projectDir: findRepoRoot(),
          folder,
          appVersion: pkg.version,
          schemaVersion: readSchemaVersion(migrationsFolder),
        });
        console.log(`[worker] backup_scheduled: wrote ${file.name} (${file.size} bytes)`);
      } catch (error) {
        throw new PermanentTaskError(error instanceof Error ? error.message : String(error));
      }
    },
  }),
  // One run of the scraper (ADR 0014). The fetcher does the retrying, so a failed run ends the task:
  // a task retried by the runner would visit the site again. Only a shutdown puts it back.
  [SCRAPE_SOURCE]: defineHandler({
    // Runs queued before there were sources carry no `source`: they were FreeJobAlert's.
    payload: z.object({
      source: z.enum(SCRAPER_SOURCES).default("freejobalert"),
      manual: z.boolean().optional(),
      ignoreHold: z.boolean().optional(),
    }),
    run: async ({ source, manual, ignoreHold }, { db, signal }) => {
      if (parseEnv(process.env).DEMO_MODE) {
        throw new PermanentTaskError("Scraping is not available in the demo.");
      }
      const run = await runScraper({
        db,
        signal,
        source,
        manual: manual ? { ignoreHold: !!ignoreHold } : undefined,
      }).catch((error: unknown) => {
        if (signal.aborted) throw error;
        throw new PermanentTaskError(error instanceof Error ? error.message : String(error));
      });
      if (!run) {
        // A run the user asked for must say why it did not happen; an automatic one that was not
        // due is an ordinary race and ends quietly.
        const why = manual && (await whyNotRun(db, source, !!ignoreHold));
        if (why) throw new PermanentTaskError(`Not run: ${why}`);
        return;
      }
      if (run.error) throw new PermanentTaskError(run.error);
      const { listed, matched, opened, created, left } = run.counts;
      console.log(
        `[worker] scrape_source ${source}: ${listed} listed, ${matched} matched, ${opened} opened, ${created} added, ${left} left`,
      );
    },
  }),
  // Replaces all data from an uploaded backup (ADR 0008). It only stages the new database; the
  // launcher restart (exit code 75) is what swaps it in. It never retries, and the typed key is
  // removed from the payload as soon as decryption is over.
  backup_restore: defineHandler({
    payload: z.object({
      upload: z.string().regex(UPLOAD_NAME),
      key: z
        .string()
        .regex(/^[0-9a-fA-F]{64}$/)
        .optional(),
    }),
    retry: false,
    secretFields: ["key"],
    run: async ({ upload, key }, { db, taskId, requestRestart }) => {
      const env = parseEnv(process.env);
      if (env.DEMO_MODE) throw new PermanentTaskError("Restore is not available in the demo.");
      if (!key)
        throw new PermanentTaskError("The recovery key is missing. Start the restore again.");
      try {
        const staged = await stageRestore({
          db,
          dataDir: dataDir(),
          upload,
          backupKey: key,
          runningKey: env.RECOVERY_KEY,
          appVersion: pkg.version,
          schemaVersion: readSchemaVersion(migrationsFolder),
          migrationsFolder,
          scrubKey: () => scrubPayload(db, taskId, ["key"]),
        });
        console.log(`[worker] backup_restore: staged ${staged.stagedFile}, restarting to apply it`);
        requestRestart();
      } catch (error) {
        throw new PermanentTaskError(
          error instanceof RestoreError ? error.message : "The restore failed.",
        );
      }
    },
  }),
  // Local arithmetic on stored vectors (ADR 0005): no provider, so nothing to wait for or retry.
  [FIT_SCORE]: defineHandler({
    payload: z.object({}),
    run: async (_payload, { db }) => {
      if ((await getAiConfig(db)).mode === "none") return; // turned off while the task waited
      await scoreAllJobs(db);
    },
  }),
  // `report` is absent on tasks queued before M6 and then means a quiet recompute.
  recompute_eligibility: defineHandler({
    payload: z.object({ report: z.boolean().default(false) }),
    run: async ({ report }, { db }) => {
      const { evaluated, skipped, changed } = await recomputeAll(db, { report });
      console.log(
        `[worker] recompute_eligibility: ${evaluated} evaluated, ${skipped} skipped, ${changed} changed`,
      );
    },
  }),
  // An unreadable file stores empty text, which the profile page reports; retrying cannot fix it.
  extract_resume_text: defineHandler({
    payload: z.object({ fileId: z.string().min(1) }),
    run: async ({ fileId }, { db }) => {
      const file = await getResumeFile(db, fileId);
      if (!file) return;
      const text = await extractResumeText(file.content, file.mime).catch((error: unknown) => {
        console.log(
          `[worker] extract_resume_text: unreadable file (${error instanceof Error ? error.name : "error"})`,
        );
        return "";
      });
      await setResumeText(db, fileId, text);
    },
  }),
};
