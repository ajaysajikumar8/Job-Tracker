"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { embeddingAction } from "../app/(app)/settings/ai-actions";
import type { EmbeddingStatus } from "../db/repositories/embeddings";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent } from "./ui/dialog";
import { Chip } from "./ui/status-chip";

const REFRESH_MS = 3000;
const label = "font-mono text-label tracking-widest text-ink-3 uppercase";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Which = "reembed" | "missing" | "retry";

/** Embedding state: coverage, and the choices that need a person (ADR 0005). */
export function EmbeddingsPanel({
  status,
  cloud,
  ollamaWhere,
}: {
  status: EmbeddingStatus;
  cloud: boolean;
  ollamaWhere: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<Which | null>(null);
  const [asking, setAsking] = useState<"reembed" | "missing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Work is under way: keep the counts fresh.
  useEffect(() => {
    if (status.queued === 0) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [status.queued, router]);

  async function run(which: Which) {
    setBusy(which);
    setProblem(null);
    const result = await embeddingAction(which);
    if (result.ok) {
      setAsking(null);
      router.refresh();
    } else {
      setProblem(result.errors.form ?? "That did not work.");
    }
    setBusy(null);
  }

  const everything = status.jobs.total + (status.profile.eligible ? 1 : 0);
  const done = status.jobs.embedded + (status.profile.embedded ? 1 : 0);
  const cost = cloud
    ? ` Each is made by Ollama ${ollamaWhere} if it has the model, otherwise by your provider (one API call each, which may cost money).`
    : "";

  return (
    <div className="flex flex-col gap-3">
      <h2 className={label}>Embeddings</h2>
      <p className="text-body text-ink-2">
        {done} of {plural(everything, "item", "items")} ready for matching (private jobs with a
        description, and your profile).
        {status.queued > 0 && ` ${status.queued} waiting.`}
      </p>

      {status.state === "paused" && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-sm bg-bad-bg p-4">
          <Chip tone="bad">Paused</Chip>
          <p className="text-body">
            The model <code>{status.pinnedModel ?? status.configuredModel}</code> is not available
            from your provider, so embedding has stopped. What was already made still works. Install
            the model again and try again, or choose another one above and re-embed.
          </p>
          <Button loading={busy === "retry"} disabled={busy !== null} onClick={() => run("retry")}>
            Try again
          </Button>
        </div>
      )}

      {status.mismatch && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-sm bg-warn-bg p-4">
          <Chip tone="warn">Model changed</Chip>
          <p className="text-body">
            The settings say <code>{status.configuredModel}</code>, but the vectors were made with{" "}
            <code>{status.pinnedModel}</code>. Vectors from different models cannot be compared, so
            new items keep using the old model until you re-embed everything.
          </p>
          <Button disabled={busy !== null} onClick={() => setAsking("reembed")}>
            Re-embed everything
          </Button>
        </div>
      )}

      {status.state === "needs_backfill" && (
        <div className="flex flex-col items-start gap-2 rounded-sm bg-surface-2 p-4">
          <p className="text-body">
            {plural(status.missing, "item has", "items have")} no embedding yet.
            {cost}
          </p>
          <Button disabled={busy !== null} onClick={() => setAsking("missing")}>
            Embed them now
          </Button>
        </div>
      )}

      {status.failed > 0 && status.missing > 0 && status.queued === 0 && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-sm bg-bad-bg p-4">
          <Chip tone="bad">Could not embed</Chip>
          <p className="text-body">
            {plural(status.failed, "item was", "items were")} given up on: {status.lastFailure}
          </p>
          <Button
            loading={busy === "missing"}
            disabled={busy !== null}
            onClick={() => run("missing")}
          >
            Try again
          </Button>
        </div>
      )}

      {status.waitingReason && status.state !== "paused" && (
        <p role="status" className="text-small text-ink-2">
          Waiting, and it will try again by itself: {status.waitingReason}
        </p>
      )}

      <Dialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAsking(null);
            setProblem(null);
          }
        }}
      >
        <DialogContent
          title={asking === "reembed" ? "Re-embed everything?" : "Embed what is missing?"}
          description={
            asking === "reembed"
              ? `${plural(everything, "item", "items")} will be embedded again with ${status.configuredModel}.${cost}`
              : `${plural(status.missing, "item", "items")} will be embedded.${cost}`
          }
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="accent"
                loading={busy !== null}
                onClick={() => asking && run(asking)}
              >
                {asking === "reembed" ? "Re-embed" : "Embed"}
              </Button>
            </>
          }
        >
          {problem && (
            <p role="alert" className="text-body font-semibold text-bad">
              Nothing was changed. {problem}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
