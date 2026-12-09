import { listPreRestore } from "../../../../backup/files";
import { restoreState } from "../../../../backup/restore-state";
import { RestoreSection } from "../../../../components/restore-section";
import { dataDir } from "../../../../data-dir";
import { loadRestoreTask } from "../../../../db/repositories/bound";
import { BackupList } from "../backup-list";
import { LoadError } from "../load-error";
import { SettingsPage } from "../settings-page";

export const metadata = { title: "Restore · Settings · Job Application Tracker" };

export default function RestorePage() {
  return (
    <SettingsPage
      title="Restore"
      description="Replace everything here with a backup."
      demoNote="The demo holds no data to restore."
    >
      <Restore />
    </SettingsPage>
  );
}

async function Restore() {
  const dir = dataDir();
  let preRestore: Awaited<ReturnType<typeof listPreRestore>>;
  let task: Awaited<ReturnType<typeof loadRestoreTask>>;
  try {
    [preRestore, task] = await Promise.all([listPreRestore(dir), loadRestoreTask()]);
  } catch {
    return <LoadError>The restore status could not be read.</LoadError>;
  }
  const restore = restoreState(task, dir, Date.now());
  return (
    <div className="flex flex-col gap-6 [&>*+*]:border-t [&>*+*]:border-line [&>*+*]:pt-6">
      {/* Keyed so that dismissing the start-up warning also clears the message here. */}
      <RestoreSection key={restore.failure} {...restore} />
      <BackupList title="Copies made before a restore" files={preRestore}>
        The newest three are kept. Each opens with this install's recovery key.
      </BackupList>
    </div>
  );
}
