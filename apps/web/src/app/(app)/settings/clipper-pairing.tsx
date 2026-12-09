"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Dialog, DialogClose, DialogContent } from "../../../components/ui/dialog";
import { useToast } from "../../../components/ui/toast";
import { createClipTokenAction, revokeClipTokenAction } from "./actions";

type Props = {
  /** The date the current code was made, or null when the clipper is not paired. */
  pairedSince: string | null;
};

type Confirm = "replace" | "revoke";

const COPY = {
  replace: {
    title: "Replace the pairing code?",
    description: "The old code stops working at once. Paste the new one into the extension.",
    action: "Replace",
  },
  revoke: {
    title: "Revoke the pairing code?",
    description: "The extension can no longer send clips until you make a new code.",
    action: "Revoke",
  },
};

export function ClipperPairing({ pairedSince }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  async function run(change: () => Promise<string | null>) {
    setBusy(true);
    setFailed(false);
    try {
      setToken(await change());
      setCopied(false);
      router.refresh();
    } catch {
      setFailed(true);
    }
    setBusy(false);
    setConfirm(null);
  }

  const create = () => run(async () => (await createClipTokenAction()).token);
  const revoke = () =>
    run(async () => {
      await revokeClipTokenAction();
      toast({ title: "Pairing code revoked" });
      return null;
    });

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-body text-ink-2">
        The extension sends clipped jobs to your Backlog. It needs a pairing code from here; the
        code can only add to the Backlog, not read your data.
      </p>
      <p className="font-mono text-small text-ink-2">
        {pairedSince ? `Pairing code made on ${pairedSince}` : "No pairing code"}
      </p>
      {token && (
        <div role="status" className="flex max-w-full flex-col items-start gap-2">
          <code className="max-w-full rounded-sm border border-ink bg-surface-2 px-3 py-2.5 font-mono text-table break-all">
            {token}
          </code>
          <p className="text-small text-warn">
            Copy it now. Only a fingerprint is stored, so it cannot be shown again.
          </p>
          <Button
            onClick={async () => {
              await navigator.clipboard.writeText(token);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {pairedSince ? (
          <>
            <Button onClick={() => setConfirm("replace")}>Replace code</Button>
            <Button variant="danger" onClick={() => setConfirm("revoke")}>
              Revoke
            </Button>
          </>
        ) : (
          <Button variant="accent" loading={busy} onClick={create}>
            Create pairing code
          </Button>
        )}
      </div>
      {failed && (
        <p role="alert" className="text-small font-semibold text-bad">
          That did not work. Is the app still running?
        </p>
      )}
      <Dialog open={confirm !== null} onOpenChange={(open) => !open && !busy && setConfirm(null)}>
        {confirm && (
          <DialogContent
            title={COPY[confirm].title}
            description={COPY[confirm].description}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  loading={busy}
                  onClick={confirm === "replace" ? create : revoke}
                >
                  {COPY[confirm].action}
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </div>
  );
}
