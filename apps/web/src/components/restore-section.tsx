"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { startRestoreAction } from "../app/(app)/settings/actions";
import { formatSize } from "../backup/format-size";
import { nextView, type RestoreView, startView } from "../backup/restore-poll";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent } from "./ui/dialog";
import { Field, Input } from "./ui/field";

type Props = {
  /** A restore is queued or running. */
  running: boolean;
  /** The restored database is staged and waits for the app to restart. */
  pending: boolean;
  stalled: boolean;
  failure: string | null;
};

const POLL_MS = 1500;
const RECONNECT_MS = 1000;
const KEY_PATTERN = /^[0-9a-fA-F]{64}$/;

/** Choose a backup, type its recovery key, and replace everything with it. */
export function RestoreSection(props: Props) {
  const [view, setView] = useState<RestoreView>(() => startView(props));
  const viewRef = useRef(view);
  viewRef.current = view;
  const { running, pending, stalled, failure, reconnecting } = view;
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"uploading" | "starting">();
  const [error, setError] = useState<string>();

  // While a restore is under way, ask a small status endpoint instead of refreshing the page: the
  // restart that applies it takes the server down for a moment, and a failed page refresh would
  // send the browser to an error page. An unreachable server just means "keep waiting".
  const inProgress = running || pending || reconnecting;
  const poll = useCallback(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    async function tick() {
      let result = null;
      try {
        const response = await fetch("/api/restore/status", { cache: "no-store" });
        if (response.ok) result = await response.json();
      } catch {
        // The server is restarting.
      }
      if (stopped) return;
      const step = nextView(viewRef.current, result);
      setView(step.view);
      if (step.reload) window.location.reload();
      else if (step.keepPolling) timer = setTimeout(tick, result ? POLL_MS : RECONNECT_MS);
    }
    timer = setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => (inProgress ? poll() : undefined), [inProgress, poll]);

  function close() {
    setOpen(false);
    setKey(""); // the key is kept only while the dialog is open
    setError(undefined);
  }

  async function restore() {
    if (!file) return;
    const trimmed = key.trim();
    if (!KEY_PATTERN.test(trimmed)) {
      setError("Enter the 64-character recovery key of that backup.");
      return;
    }
    setError(undefined);
    setBusy("uploading");
    try {
      const response = await fetch("/api/restore/upload", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      });
      const body = (await response.json()) as { upload?: string; error?: string };
      if (!response.ok || !body.upload) {
        setError(body.error ?? "The file could not be uploaded.");
        return;
      }
      setBusy("starting");
      const started = await startRestoreAction({ upload: body.upload, key: trimmed });
      if (!started.ok) {
        setError(started.error);
        return;
      }
      close();
      setView({
        running: true,
        pending: false,
        stalled: false,
        failure: null,
        reconnecting: false,
      });
    } catch {
      setError("The file could not be uploaded.");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-body text-ink-2">
        Replaces everything here with the contents of a backup. A copy of your current data is saved
        first, and the app restarts to finish.
      </p>
      <input
        ref={picker}
        type="file"
        accept=".zip,application/zip"
        aria-label="Backup file"
        className="text-body text-ink-2 file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-sm file:border file:border-ink file:bg-surface file:px-4 file:text-body file:font-semibold file:text-ink hover:file:bg-surface-2 disabled:opacity-50 disabled:file:cursor-not-allowed"
        disabled={running || pending || reconnecting}
        onChange={(event) => {
          setFile(event.target.files?.[0] ?? null);
          setError(undefined);
        }}
      />
      <Button disabled={!file || running || pending || reconnecting} onClick={() => setOpen(true)}>
        Restore…
      </Button>

      {running && !pending && !reconnecting && (
        <p role="status" className="text-body text-ink-2">
          Restoring… this can take a minute.
          {stalled &&
            " Still waiting for the background worker: start the app with pnpm dev or pnpm start."}
        </p>
      )}
      {(pending || reconnecting) && (
        <p role="status" className="text-body font-semibold">
          The restore is ready. The app is restarting to apply it, and this page reloads by itself
          when it is back. If nothing happens after a minute, stop the app and start it again.
        </p>
      )}
      {failure && !running && !pending && !reconnecting && (
        <p role="alert" className="text-body font-semibold text-bad">
          The restore did not go ahead and your data was not changed. {failure}
        </p>
      )}

      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent
          title="Replace everything?"
          description={`This replaces all your data with the contents of ${file?.name ?? "the backup"}${file ? ` (${formatSize(file.size)})` : ""}. Your current data is copied to a pre-restore file first.`}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy !== undefined}>Cancel</Button>
              </DialogClose>
              <Button variant="danger" loading={busy !== undefined} onClick={restore}>
                {busy === "uploading" ? "Uploading…" : "Replace my data"}
              </Button>
            </>
          }
        >
          <Field
            label="Recovery key of this backup"
            hint="The key that was in use when the backup was made. It is not stored."
            error={error}
          >
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              value={key}
              onChange={(event) => setKey(event.target.value)}
            />
          </Field>
        </DialogContent>
      </Dialog>
    </div>
  );
}
