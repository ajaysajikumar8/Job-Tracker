import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const journalSchema = z.object({ entries: z.array(z.object({ tag: z.string() })) });

/**
 * The schema version of this build: how many Drizzle migrations it ships. A backup records the
 * number its database had applied, and a restore refuses one newer than this (ADR 0008).
 */
export function readSchemaVersion(migrationsFolder: string): number {
  const journal = journalSchema.parse(
    JSON.parse(readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8")),
  );
  return journal.entries.length;
}
