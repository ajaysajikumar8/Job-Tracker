import { isAbsolute, join } from "node:path";
import { findRepoRoot } from "./repo-root";

/**
 * Where the database, backups and restore staging live. `data/` at the repo root unless `DATA_DIR`
 * says otherwise (an absolute path, or one relative to the repo root). A second install, or a
 * Docker volume, only needs this variable.
 */
export function dataDir(): string {
  const root = findRepoRoot();
  const custom = process.env.DATA_DIR?.trim();
  if (!custom) return join(/*turbopackIgnore: true*/ root, "data");
  return isAbsolute(custom) ? custom : join(/*turbopackIgnore: true*/ root, custom);
}

/** Where weekly backups are written (`BACKUP_DIR`, ADR 0011), or undefined when they are off. */
export const backupFolder = (): string | undefined => process.env.BACKUP_DIR?.trim() || undefined;
