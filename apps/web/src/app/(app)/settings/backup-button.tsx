"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { useRefreshWhile, WorkerStalled } from "../../../components/worker-wait";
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

  useRefreshWhile(running, POLL_MS);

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
      {stalled && <WorkerStalled purpose="build the backup" />}
      {failure && !running && (
        <p role="alert" className="text-body font-semibold text-bad">
          The last backup failed: {failure}
        </p>
      )}
    </div>
  );
}
