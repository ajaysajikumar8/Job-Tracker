import type { Executor } from "../db/repositories/executor";
import { createBackup } from "./export";
import { type BackupFile, writeBackupFile } from "./files";

/** The `backup_export` task: build an encrypted backup and write it to `data/backups/`. */
export async function runBackupExport(options: {
  db: Executor;
  key: string;
  dataDir: string;
  appVersion: string;
  schemaVersion: number;
  now?: Date;
}): Promise<BackupFile> {
  const { dataDir, now = new Date(), ...rest } = options;
  const { bytes } = await createBackup({ ...rest, now });
  return writeBackupFile(dataDir, bytes, now);
}
