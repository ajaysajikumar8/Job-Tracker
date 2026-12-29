"use client";

import { type ReactNode, useRef, useState } from "react";
import { REPO } from "../../demo";
import { localDate } from "../../jobs/table";
import {
  ExportFileError,
  generateRecoveryKey,
  MAX_FILE_BYTES,
  normaliseKey,
  openExport,
  sealExport,
} from "../../local/export-file";
import { mergeRecords } from "../../local/merge";
import { emptyState, resetSample, restore, seed } from "../../local/records";
import {
  checkRoom,
  LimitError,
  type LocalRecord,
  type LocalState,
  liveJobs,
} from "../../local/schema";
import { aheadOfClock } from "../../local/view";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogContent, useReturnFocus } from "../ui/dialog";
import { controlClass, Field, Input, useFieldProps } from "../ui/field";
import { useToast } from "../ui/toast";
import { download } from "./download";
import type { Update } from "./use-local-state";

/** A download the user has not yet confirmed as saved. */
export type PendingExport = { at: number; key: string; changes: number };

type Props = {
  state: LocalState;
  update: Update;
  install: (() => void) | null;
  pending: PendingExport | undefined;
  setPending: (pending: PendingExport | undefined) => void;
};

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col items-start gap-3 border-t border-ink pt-4">
      <h2 className="font-display text-title font-bold tracking-[-0.03em]">{title}</h2>
      {children}
    </section>
  );
}

function FileInput({ onPick }: { onPick: (file: File | undefined) => void }) {
  const field = useFieldProps();
  return (
    <input
      {...field}
      type="file"
      accept=".json,application/json"
      className={`${controlClass} py-2`}
      // Cleared first, so picking a file replaced under the same name is noticed.
      onClick={(event) => {
        event.currentTarget.value = "";
        onPick(undefined);
      }}
      onChange={(event) => onPick(event.target.files?.[0])}
    />
  );
}

export function DataPanel({ state, update, install, pending, setPending }: Props) {
  const toast = useToast();
  const file = useRef<File>(undefined);
  const [picked, setPicked] = useState(false);
  const [key, setKey] = useState(state.recoveryKey ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"replace" | "delete">();
  const own =
    liveJobs(state).some((job) => !job.sample) || state.records.some((r) => "deletedAt" in r);

  const focus = useReturnFocus();
  const ask = (what: "replace" | "delete", opener: HTMLElement) => {
    focus.remember(opener);
    setAsking(what);
  };
  /** For changes with nothing more to do on failure than the message already shown. */
  const quietly = (change: Parameters<Update>[0]) =>
    update(change).then(
      () => true,
      () => false,
    );

  async function writeExport() {
    // Taken before the read, so a change made while exporting still counts as not exported.
    const at = Date.now();
    // Made once, and stored before the file that needs it exists.
    const next = await update((held) =>
      held.recoveryKey ? held : { ...held, recoveryKey: generateRecoveryKey() },
    );
    const recoveryKey = next.recoveryKey as string;
    setKey(recoveryKey);
    download(`job-tracker-${localDate()}.json`, await sealExport(next.records, recoveryKey, at));
    setPending({ at, key: recoveryKey, changes: next.changes });
  }

  const exportData = () =>
    writeExport().catch((failure) => {
      toast({
        title: "The export failed",
        description: failure instanceof ExportFileError ? failure.message : undefined,
      });
    });

  /** Only now does the export count: the page cannot know a download was saved. */
  async function confirmExport(done: PendingExport) {
    let recorded = false;
    const stored = await quietly((held) => {
      recorded = held.recoveryKey === done.key;
      return recorded ? { ...held, lastExportAt: done.at, exportedChanges: done.changes } : held;
    });
    if (!stored) return;
    setPending(undefined);
    toast({
      title: recorded
        ? "Export noted."
        : "Your data was deleted since. Keep that key with that file.",
    });
  }

  /** Reads and checks the whole file first, so a bad one changes nothing. */
  async function importData(apply: (records: LocalRecord[], keyUsed: string) => Promise<string>) {
    setError(undefined);
    setBusy(true);
    try {
      if (!file.current) throw new ExportFileError("Choose a file first.");
      if (file.current.size > MAX_FILE_BYTES) throw new ExportFileError("This file is too large.");
      const records = await openExport(await file.current.text(), key);
      toast({ title: await apply(records, normaliseKey(key)) });
    } catch (failure) {
      setError(
        failure instanceof ExportFileError || failure instanceof LimitError
          ? failure.message
          : "The file could not be imported.",
      );
    } finally {
      setBusy(false);
      setAsking(undefined);
    }
  }

  const skew = (records: LocalRecord[]) =>
    aheadOfClock(records, Date.now())
      ? " The file has times in the future, so check the clock on both devices."
      : "";

  const merge = () =>
    importData(async (records, keyUsed) => {
      let counts = { added: 0, updated: 0, removed: 0, deletedHere: 0 };
      await update((held) => {
        const { records: merged, ...rest } = mergeRecords(held.records, records);
        checkRoom(merged);
        counts = rest;
        const changed = rest.added + rest.updated + rest.removed > 0;
        return {
          ...held,
          records: merged,
          recoveryKey: held.recoveryKey ?? keyUsed,
          changes: held.changes + (changed ? 1 : 0),
        };
      });
      const stayed = counts.deletedHere
        ? ` ${counts.deletedHere} deleted here stayed deleted. Replace everything brings them back.`
        : "";
      return `Merged: ${counts.added} added, ${counts.updated} updated, ${counts.removed} removed.${stayed}${skew(records)}`;
    });

  const replace = () =>
    importData(async (records, keyUsed) => {
      // What is here now is what the file holds, so it counts as exported.
      await update((held) => ({
        ...restore(held, records, Date.now()),
        recoveryKey: held.recoveryKey ?? keyUsed,
        changes: held.changes + 1,
        exportedChanges: held.changes + 1,
        lastExportAt: Date.now(),
      }));
      return `Your data was replaced.${skew(records)}`;
    });

  return (
    <div className="flex flex-col gap-8">
      <Block title="How your data is kept">
        <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-ink-2">
          <li>
            Saved only in this browser. Nothing you type is sent to us, and there is no account.
          </li>
          <li>It is not encrypted on this device. Your device lock is what protects it.</li>
          <li>Clearing your browser data deletes it. Export now and then.</li>
          <li>Safari may delete it after 7 days without use, unless added to the Home Screen.</li>
          <li>Export files are encrypted. A lost recovery key cannot be recovered.</li>
        </ul>
      </Block>

      <Block title="Export">
        <p className="text-body text-ink-2">
          Downloads your applications as an encrypted file. Sample ones are left out.
        </p>
        <Button variant="accent" disabled={!own} onClick={exportData}>
          Export
        </Button>
        {pending && (
          <div className="flex flex-col items-start gap-2 border border-ink p-3">
            <p className="text-table">
              Check the file is in your downloads, and save its key:{" "}
              <code className="font-mono [overflow-wrap:anywhere]">{pending.key}</code>
            </p>
            <Button onClick={() => confirmExport(pending)}>I saved the file and the key</Button>
          </div>
        )}
        {state.recoveryKey && (
          <Field
            label="Recovery key"
            hint="Save this in a password manager. The export cannot be opened without it."
            className="w-full"
          >
            <Input readOnly value={state.recoveryKey} className="font-mono" />
          </Field>
        )}
        {state.recoveryKey && (
          <Button
            onClick={() =>
              navigator.clipboard.writeText(state.recoveryKey as string).then(
                () => toast({ title: "Recovery key copied." }),
                () => toast({ title: "Could not copy. Select the key and copy it." }),
              )
            }
          >
            Copy key
          </Button>
        )}
      </Block>

      <Block title="Import">
        <Field label="Export file" className="w-full">
          <FileInput
            onPick={(chosen) => {
              file.current = chosen;
              setPicked(Boolean(chosen));
              setError(undefined);
            }}
          />
        </Field>
        <Field label="Key for this file" error={error} className="w-full">
          <Input
            value={key}
            onChange={(event) => setKey(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </Field>
        <div className="flex flex-wrap gap-3">
          <Button disabled={!picked} loading={busy && !asking} onClick={merge}>
            Merge with this device
          </Button>
          <Button
            variant="danger"
            disabled={!picked || busy}
            onClick={(event) => ask("replace", event.currentTarget)}
          >
            Replace everything
          </Button>
        </div>
      </Block>

      <Block title="This app">
        <p className="text-body text-ink-2">
          To install it on an iPhone, tap Share, then Add to Home Screen. Do this before adding your
          own applications, as the installed app may not see what Safari saved.
        </p>
        <div className="flex flex-wrap gap-3">
          {install && <Button onClick={install}>Install on this device</Button>}
          <Button asChild>
            <a href={`${REPO}/issues/new`} target="_blank" rel="noreferrer">
              Report a bug
            </a>
          </Button>
          <Button asChild>
            <a href={`${REPO}#readme`} target="_blank" rel="noreferrer">
              Install the full version
            </a>
          </Button>
        </div>
        <p className="text-caption text-ink-3">
          Bug reports are public. Do not include anything personal.
        </p>
      </Block>

      <Block title="Privacy">
        <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-ink-2">
          <li>Your applications stay in this browser. We never receive them.</li>
          <li>The site's host may log ordinary request details, such as your IP address.</li>
          <li>This page has no analytics. The landing page and the demo count visits.</li>
          <li>Bug reports are public on GitHub.</li>
        </ul>
      </Block>

      <Block title="Start over">
        <div className="flex flex-wrap gap-3">
          <Button
            onClick={async () => {
              if (await quietly((held) => resetSample(held, Date.now()))) {
                toast({ title: "Sample data loaded." });
              }
            }}
          >
            Load sample data again
          </Button>
          <Button variant="danger" onClick={(event) => ask("delete", event.currentTarget)}>
            Delete my data
          </Button>
        </div>
      </Block>

      <Dialog open={Boolean(asking)} onOpenChange={(value) => !value && setAsking(undefined)}>
        {asking === "replace" ? (
          <DialogContent
            onCloseAutoFocus={focus.onCloseAutoFocus}
            title="Replace everything?"
            description="What is on this device is removed and the file's applications take its place."
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button variant="danger" loading={busy} onClick={replace}>
                  Replace
                </Button>
              </>
            }
          />
        ) : (
          <DialogContent
            onCloseAutoFocus={focus.onCloseAutoFocus}
            title="Delete my data?"
            description="Every application and the recovery key are removed from this device. Export files you already have stay readable only with that key, so save it first."
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  onClick={async () => {
                    if (await quietly(() => seed(emptyState(), Date.now()))) setKey("");
                    setAsking(undefined);
                  }}
                >
                  Delete everything
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </div>
  );
}
