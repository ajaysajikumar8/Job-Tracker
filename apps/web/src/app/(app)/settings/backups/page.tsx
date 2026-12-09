import { listBackups } from "../../../../backup/files";
import { backupFolder, dataDir } from "../../../../data-dir";
import { loadBackupTask, loadScheduledBackup } from "../../../../db/repositories/bound";
import { STALLED_AFTER_MS } from "../../../../db/repositories/scraper";
import { BackupButton } from "../backup-button";
import { BackupList } from "../backup-list";
import { LoadError } from "../load-error";
import { ScheduledBackups } from "../scheduled-backups";
import { SettingsPage } from "../settings-page";

export const metadata = { title: "Backups · Settings · Job Application Tracker" };

const DAY_MS = 86_400_000;

export default function BackupsPage() {
  return (
    <SettingsPage
      title="Backups"
      description="One encrypted file with everything you entered, to keep anywhere."
      demoNote="The demo holds no data to back up."
    >
      <Backups />
    </SettingsPage>
  );
}

async function Backups() {
  let backups: Awaited<ReturnType<typeof listBackups>>;
  let task: Awaited<ReturnType<typeof loadBackupTask>>;
  let scheduled: Awaited<ReturnType<typeof loadScheduledBackup>>;
  try {
    [backups, task, scheduled] = await Promise.all([
      listBackups(dataDir()),
      loadBackupTask(),
      loadScheduledBackup(),
    ]);
  } catch {
    return <LoadError>The backups could not be listed.</LoadError>;
  }

  const now = Date.now();
  const running = task?.status === "queued" || task?.status === "running";
  const last = backups[0];
  const daysAgo = last ? Math.floor((now - last.createdAt) / DAY_MS) : null;

  return (
    <div className="flex flex-col gap-6 [&>*+*]:border-t [&>*+*]:border-line [&>*+*]:pt-6">
      <p className="text-body text-ink-2">
        The recovery key is <strong>not</strong> inside a backup, and a backup without the key
        cannot be opened.
      </p>
      <div className="flex flex-col gap-3">
        <p className="font-mono text-small text-ink-2">
          {last ? (
            <>
              Last backup {new Date(last.createdAt).toLocaleString()} (
              {daysAgo === 0 ? "today" : `${daysAgo} ${daysAgo === 1 ? "day" : "days"} ago`})
            </>
          ) : (
            "No manual backup yet"
          )}
        </p>
        <BackupButton
          running={running}
          stalled={running && task !== null && now - task.createdAt > STALLED_AFTER_MS}
          failure={task?.status === "failed" ? (task.lastError ?? "unknown error") : null}
        />
      </div>
      <BackupList title="Backups on this computer" files={backups}>
        The backups listed here are never deleted automatically. Remove old ones from{" "}
        <code>data/backups/</code> yourself.
      </BackupList>
      <ScheduledBackups folder={backupFolder()} last={scheduled} />
    </div>
  );
}
