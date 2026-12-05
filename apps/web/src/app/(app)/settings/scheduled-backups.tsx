import type { ScheduledBackup } from "../../../db/validation";

/** Whether weekly backups are on, where they go and how the last one went (ADR 0011). */
export function ScheduledBackups({
  folder,
  last,
}: {
  folder: string | undefined;
  last: ScheduledBackup | undefined;
}) {
  const failure = folder && last?.folder === folder ? last.lastError : null;
  return (
    <div className="flex flex-col gap-1">
      <h3 className="font-mono text-label tracking-widest text-ink-3 uppercase">
        Automatic backups
      </h3>
      {folder ? (
        <>
          <p className="text-body text-ink-2">
            Weekly while the app runs, into <code className="break-all">{folder}</code>. The newest
            eight are kept.
          </p>
          <p className="font-mono text-small text-ink-2">
            {last?.lastOkAt
              ? `Last automatic backup ${new Date(last.lastOkAt).toLocaleString()}`
              : "No automatic backup yet"}
          </p>
        </>
      ) : (
        <p className="text-body text-ink-2">
          Off. Set <code>BACKUP_DIR</code> in <code>.env.local</code> to a folder you copy off this
          computer, then restart the app. The README explains how.
        </p>
      )}
      {failure && (
        <p role="alert" className="text-body font-semibold wrap-break-word text-bad">
          The last automatic backup failed: {failure}. It is tried again in about a day.
        </p>
      )}
    </div>
  );
}
