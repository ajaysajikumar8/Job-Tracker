"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { startBackupAction } from "./actions";

type Props = {
  /** An export is queued or running. */
  running: boolean;
  /** It has been waiting long enough that the worker is probably not running. */
  stalled: boolean;
  failure: string | null;
};

const POLL_MS = 2000;

/** Starts a backup, then refreshes the page until the worker has finished it. */
export function BackupButton({ running, stalled, failure }: Props) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, router]);

  async function start() {
    setStarting(true);
    await startBackupAction();
    router.refresh();
    setStarting(false);
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="accent" loading={starting || running} onClick={start}>
        {running ? "Backing up…" : "Back up now"}
      </Button>
      {stalled && (
        <p role="status" className="text-small text-warn">
          Still waiting for the background worker. Start the app with <code>pnpm dev</code> or{" "}
          <code>pnpm start</code> so it can build the backup.
        </p>
      )}
      {failure && !running && (
        <p role="alert" className="text-body font-semibold text-bad">
          The last backup failed: {failure}
        </p>
      )}
    </div>
  );
}
